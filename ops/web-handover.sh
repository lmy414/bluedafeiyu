#!/usr/bin/env bash
# Sourced under the deployment lock. Only the root-owned map is read by nginx.
route_dir=/run/dafeiyu-v2-switch
standby_units=(dafeiyu-v2-standby-web.service dafeiyu-v2-standby-api.service)
standby_started=0

handover_failure() {
  if [[ -f $route_dir/web-active.map ]]; then
    printf 'Keep the previous version online. Verify the standby and retry the reviewed deployment.\n' >&2
  elif [[ -f $route_dir/previous ]]; then
    printf 'Verify nginx worker drain before stopping the retained standby.\n' >&2
  elif (( standby_started )); then
    systemctl stop "${standby_units[@]}" || true
    remove_standby_builds || true
  fi
}

remove_standby_builds() {
  as_service_user rm -rf -- "$root/apps/web/.build/standby" "$root/apps/api/.build/standby" "$root/apps/api/.build/standby-admin"
}

ready_pair() {
  local web=$1 api=$2 url status attempt
  for url in "http://127.0.0.1:$api/api/v1/health" "http://127.0.0.1:$web/" "http://127.0.0.1:$web/en/categories/standing"; do
    for ((attempt = 1; attempt <= 15; attempt++)); do
      status=$(curl --silent --noproxy '*' --connect-timeout 1 --max-time 5 --output /dev/null --write-out '%{http_code}' "$url") || status=000
      [[ $status == 200 ]] && break
      sleep 0.3
    done
    if [[ $status != 200 ]]; then
      printf 'Not switching: readiness failed for %s (HTTP %s).\n' "$url" "$status" >&2
      return 1
    fi
  done
}

nginx_workers() {
  ps -o pid=,args= --ppid "$1" | awk '/nginx: worker process/ {print $1}'
}

switch_route() {
  local slot=$1 web=$2 api=$3 master workers pid busy attempt
  local marker="$route_dir/web-active.map"
  [[ $slot == primary || $slot == standby ]] || return 1
  ready_pair "$web" "$api" || return 1
  master=$(systemctl show nginx.service -p MainPID --value)
  [[ $master =~ ^[1-9][0-9]*$ ]] || return 1
  workers=$(nginx_workers "$master")
  [[ -n $workers ]] || return 1
  if [[ $slot == standby ]]; then
    printf '~^ standby;\n' > "$route_dir/next"
    mv -f "$route_dir/next" "$marker"
  else
    mv "$marker" "$route_dir/previous"
  fi
  if ! nginx -t || ! systemctl reload nginx.service; then
    if [[ $slot == standby ]]; then rm -f "$marker"; else mv "$route_dir/previous" "$marker"; fi
    return 1
  fi
  # Reload returns before old workers finish their requests. Never stop their
  # upstream until all of them have exited and a new generation is running.
  for ((attempt = 0; attempt < 650; attempt++)); do
    busy=0
    for pid in $workers; do
      if kill -0 "$pid" 2>/dev/null; then busy=1; fi
    done
    if (( ! busy )) && [[ -n $(nginx_workers "$master") ]]; then
      printf 'Nginx switched to %s. Previous workers drained.\n' "$slot"
      return 0
    fi
    sleep 0.2
  done
  printf 'Cannot confirm nginx worker drain. Keep both versions running.\n' >&2
  return 1
}

start_standby() {
  local kind=$1 entry=$2
  shift 2
  systemd-run --quiet --collect --unit="dafeiyu-v2-standby-$kind.service" \
    --uid="$service_user" --gid="$service_user" --working-directory="$root/apps/$kind" \
    --property="EnvironmentFile=$env_dir/$kind.env" --property=UMask=0027 \
    --property=NoNewPrivileges=yes --property=PrivateTmp=yes --property=ProtectSystem=strict \
    --property=ProtectHome=yes --property=Restart=on-failure --property=RestartSec=3s \
    /usr/bin/env HOST=127.0.0.1 "$@" /usr/bin/node "$entry"
}

prepare_handover() {
  local config kind unit
  config=$(nginx -T) || die 'Check nginx before deploying.'
  [[ $config == *'include /run/dafeiyu-v2-switch/web-*.map;'* &&
     $(grep -Fc "proxy_pass http://\$dafeiyu_v2_web;" <<< "$config") -ge 3 &&
     $(grep -Fc "proxy_pass http://\$dafeiyu_v2_api;" <<< "$config") -ge 3 ]] || die 'Install the nginx handover maps and proxy settings first.'
  install -d -m 0755 -o root -g root "$route_dir"
  if [[ -f $route_dir/web-active.map ]]; then
    for unit in "${standby_units[@]}"; do systemctl is-active --quiet "$unit" || die 'Inspect the previous standby before resuming.'; done
    switch_route standby 4333 4334
    return
  fi
  [[ ! -e $route_dir/previous ]] || die 'Verify nginx and the retained standby before cleanup.'
  if ! systemctl is-active --quiet dafeiyu-v2-web.service; then
    [[ ! -e $root/apps/web/dist/server/entry.mjs ]] || die 'An existing Web installation is inactive. Inspect it before deploying.'
    log 'First installation, no running Web version to hand over.'
    return
  fi
  local sockets
  sockets=$(ss -ltnH '( sport = :4333 or sport = :4334 )')
  [[ -z $sockets ]] || die 'Standby ports already in use.'
  for unit in "${standby_units[@]}"; do
    [[ $(systemctl show "$unit" -p LoadState --value) == not-found ]] || die 'Inspect existing standby units before retrying.'
  done
  for kind in web api; do
    [[ ! -e $root/apps/$kind/.build/standby ]] || die 'Inspect existing standby build before retrying.'
  done
  [[ ! -e $root/apps/api/.build/standby-admin ]] || die 'Inspect existing standby admin build before retrying.'
  standby_started=1
  for kind in api web; do
    as_service_user mkdir -p "$root/apps/$kind/.build"
    as_service_user cp -aT "$root/apps/$kind/dist" "$root/apps/$kind/.build/standby"
  done
  as_service_user cp -aT "$root/apps/admin/dist" "$root/apps/api/.build/standby-admin"
  start_standby api .build/standby/index.js PORT=4334 "ADMIN_DIST_DIR=$root/apps/api/.build/standby-admin"
  start_standby web .build/standby/server/entry.mjs PORT=4333 API_BASE_URL=http://127.0.0.1:4334
  switch_route standby 4333 4334
}

finish_handover() {
  if [[ -f $route_dir/web-active.map ]]; then
    switch_route primary 4330 4331
    systemctl stop "${standby_units[@]}"
    rm -f "$route_dir/previous"
    standby_started=0
    remove_standby_builds
  else
    ready_pair 4330 4331
  fi
}
