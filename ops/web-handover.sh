#!/usr/bin/env bash
# Sourced under the deployment lock. Only the root-owned map is read by nginx.
route_dir=/run/dafeiyu-v2-switch
standby_units=(dafeiyu-v2-standby-web.service dafeiyu-v2-standby-api.service)
standby_started=0
# Hashed build assets outlive the build that produced them: HTML is cached for up
# to 60 s in browsers plus 300 s at the edge and 600 s of stale-while-revalidate.
asset_retention_dir="$root/apps/web/.build/assets"
asset_cache_dir="$root/apps/web/dist/client/_astro"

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

# Retention is opt-out: an unset, non-numeric or out-of-range value keeps the
# documented default instead of failing the deployment.
astro_asset_generations() {
  local value=${DAFEIYU_V2_ASTRO_GENERATIONS:-2}
  if [[ ! $value =~ ^[0-9]$ ]]; then value=2; fi
  printf '%s' "$value"
}

astro_asset_generations_kept() {
  local dir
  for dir in "$asset_retention_dir"/gen-*; do
    if [[ -d $dir ]]; then printf '%s\n' "$dir"; fi
  done | LC_ALL=C sort -r
}

astro_asset_already_retained() {
  local relative=$1 skip=$2 dir
  for dir in "$asset_retention_dir"/gen-*; do
    if [[ $dir != "$skip" && -e $dir/$relative ]]; then return 0; fi
  done
  return 1
}

astro_asset_next_generation() {
  local dir name max=0 candidate
  for dir in "$asset_retention_dir"/gen-*; do
    name=${dir##*/gen-}
    if [[ $name =~ ^[0-9]{1,6}$ ]] && (( 10#$name > max )); then max=$((10#$name)); fi
  done
  if (( max >= 999999 )); then max=0; fi
  candidate=$(printf 'gen-%06d' $((max + 1)))
  if [[ ! -e $asset_retention_dir/$candidate ]]; then
    printf '%s' "$candidate"
    return 0
  fi
  return 1
}

prune_astro_assets() {
  local keep=$1 index=0 dir
  while IFS= read -r dir; do
    index=$((index + 1))
    if (( index > keep )) && ! as_service_user rm -rf -- "$dir"; then
      printf 'Cannot prune %s; retained asset generations exceed the configured limit.\n' "$dir" >&2
      continue
    fi
  done < <(astro_asset_generations_kept)
  return 0
}

# Archive the hashed assets of the build that is about to be replaced. Runs before
# the build that empties apps/web/dist; never fatal, so a missing dist or a
# permission error degrades to the previous behaviour of dropping the old hashes.
# Files already held by an older generation are skipped: a generation only keeps
# what its own build produced, which keeps dist and the retained copies bounded.
retain_astro_assets() {
  local keep generation target relative source archived=0
  keep=$(astro_asset_generations)
  if (( keep == 0 )); then
    as_service_user rm -rf -- "$asset_retention_dir" || true
    return 0
  fi
  # A first installation has no dist yet; that is not a fault worth reporting.
  if [[ ! -d $asset_cache_dir ]]; then
    if [[ -d $root/apps/web/dist ]]; then
      printf 'No %s to retain; old hashed assets will not outlive this deployment.\n' "$asset_cache_dir" >&2
    fi
    return 0
  fi
  if ! as_service_user mkdir -p "$asset_retention_dir"; then
    printf 'Cannot create %s; old hashed assets will not outlive this deployment.\n' "$asset_retention_dir" >&2
    return 0
  fi
  if ! generation=$(astro_asset_next_generation); then
    printf 'Cannot number a retained asset generation in %s; old hashed assets will not outlive this deployment.\n' "$asset_retention_dir" >&2
    return 0
  fi
  target=$asset_retention_dir/$generation
  while IFS= read -r -d '' source; do
    relative=${source#"$asset_cache_dir"/}
    if astro_asset_already_retained "$relative" "$target"; then continue; fi
    if ! as_service_user mkdir -p "$(dirname "$target/$relative")" ||
      ! as_service_user cp -p -- "$source" "$target/$relative"; then
      printf 'Cannot archive %s; old hashed assets will not outlive this deployment.\n' "$source" >&2
      as_service_user rm -rf -- "$target" || true
      return 0
    fi
    archived=$((archived + 1))
  done < <(find "$asset_cache_dir" -type f -print0)
  # Nothing new means every asset is already retained; do not spend a generation.
  if (( archived == 0 )); then
    as_service_user rm -rf -- "$target" || true
  fi
  prune_astro_assets "$keep"
}

# Copy retained generations back into the new build. Files written by the build
# always win; an older file is only restored where the build has no entry.
restore_astro_assets() {
  local dir source relative restored=0
  if [[ ! -d $asset_retention_dir || ! -d $root/apps/web/dist/client ]]; then
    return 0
  fi
  while IFS= read -r dir; do
    while IFS= read -r -d '' source; do
      relative=${source#"$dir"/}
      if [[ -e $asset_cache_dir/$relative ]]; then
        continue
      fi
      if as_service_user mkdir -p "$(dirname "$asset_cache_dir/$relative")" &&
        as_service_user cp -p -- "$source" "$asset_cache_dir/$relative"; then
        restored=$((restored + 1))
      else
        printf 'Cannot restore %s; cached HTML may still request it.\n' "$relative" >&2
      fi
    done < <(find "$dir" -type f -print0)
  done < <(astro_asset_generations_kept)
  printf 'Retained /_astro assets: restored %s file(s) of previous builds.\n' "$restored"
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
