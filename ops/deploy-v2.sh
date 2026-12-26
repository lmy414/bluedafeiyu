#!/usr/bin/env bash
set -euo pipefail

root=/srv/new-business/dafeiyu-v2
env_dir=/etc/dafeiyu-v2
branch=main
service_user=dafeiyu-v2
expected=${EXPECTED_SHA:-}
previous=''
finished=0

die() { printf '%s\n' "$*" >&2; exit 1; }

log() {
  printf '%s\n' "$*"
  if command -v logger >/dev/null 2>&1; then
    logger --tag dafeiyu-v2-deploy -- "$*" || true
  fi
}

report_failure() {
  local status=$?
  if ((finished)); then
    return 0
  fi
  if declare -F handover_failure >/dev/null; then handover_failure; fi
  printf 'Deployment of %s from %s failed (exit %s); the checkout and running services are not verified. Inspect the checkout and service logs before retrying or rolling back.\n' \
    "${expected:-unknown}" "${previous:-unknown}" "$status" >&2
  return 0
}

[[ $expected =~ ^[0-9a-f]{40}$ ]] || die 'Set EXPECTED_SHA to the full 40-character lowercase commit on origin/main.'
[[ ${EUID:-} == 0 ]] || die 'Run the deployment as root to install units and restart services.'
[[ -d "$root/.git" ]] || die "Provision a Git checkout at $root first."
[[ -r "$env_dir/api.env" && -r "$env_dir/web.env" ]] || die "Provision api.env and web.env in $env_dir first."
pnpm=$(command -v pnpm) || die 'pnpm is required on the system PATH.'
[[ -x /usr/bin/node ]] || die 'The systemd units require /usr/bin/node.'

exec 9>/run/lock/dafeiyu-v2-deploy.lock
flock -n 9 || die 'Another v2 deployment is running.'

as_service_user() {
  runuser -u "$service_user" -- "$@"
}

with_env() {
  local env_file=$1 workdir=$2
  shift 2
  systemd-run --quiet --pipe --wait --collect \
    --uid="$service_user" --gid="$service_user" --working-directory="$workdir" \
    --property="EnvironmentFile=$env_file" --property=UMask=0027 \
    --setenv="PATH=$(dirname "$pnpm"):/usr/local/bin:/usr/bin:/bin" "$@"
}

cd "$root"
previous=$(as_service_user git rev-parse --verify 'HEAD^{commit}') || die 'Read the current HEAD before deploying.'
log "Deploying $branch@$expected (previous $previous)."
trap report_failure EXIT

[[ -r "$root/ops/verify-deploy-target.sh" ]] || die 'Missing ops/verify-deploy-target.sh in the checkout.'
verified=$(as_service_user bash "$root/ops/verify-deploy-target.sh" "$root" "$expected" --apply) \
  || die "Deployment target check failed; resolve the error and rerun. Previous HEAD was $previous."
[[ $verified == "$expected" ]] || die "Deployment target check returned '$verified' instead of $expected."

deployed=$(as_service_user git rev-parse --verify 'HEAD^{commit}') || die 'Read HEAD after the fast-forward.'
[[ $deployed == "$expected" ]] || die "Expected HEAD $expected after the fast-forward but found $deployed."
log "Verified checkout at $branch@$deployed (previous $previous); installing, migrating and checking services."
bash "$root/ops/check-rsshub-chromium.sh"
# Snapshot and serve the current builds before any live dist files are replaced.
source "$root/ops/web-handover.sh"
prepare_handover
# Archive the hashed assets of the build that is about to be replaced, then restore
# them after the build. Cached HTML keeps requesting those hashes for about 15 min.
retain_astro_assets
as_service_user "$pnpm" install --frozen-lockfile

for package in shared api admin; do
  as_service_user "$pnpm" --filter "@dafeiyu/$package" run build
done
with_env "$env_dir/web.env" "$root" "$pnpm" --filter @dafeiyu/web run build
# Serve the hashed assets of retained builds before Web serves the new build, so
# HTML cached with the previous hashes keeps working after the switch.
restore_astro_assets
log 'Restored retained /_astro assets of previous builds into the new build.'
with_env "$env_dir/api.env" "$root/apps/api" "$pnpm" run db:migrate

for unit in "$root"/ops/systemd/dafeiyu-v2-*.{service,timer}; do
  install -m 0644 "$unit" /etc/systemd/system/
done
systemctl daemon-reload

wait_for_200() {
  local url=$1 unit=$2 status
  for ((attempt = 1; attempt <= 30; attempt++)); do
    status=$(curl --silent --noproxy '*' --connect-timeout 2 --max-time 3 --output /dev/null --write-out '%{http_code}' "$url") || status=000
    if [[ $status == 200 ]]; then
      printf 'HTTP 200 %s\n' "$url"
      return
    fi
    sleep 1
  done
  die "Health check failed for $url (HTTP $status). Inspect journalctl -u $unit."
}

systemctl restart dafeiyu-v2-api.service
wait_for_200 http://127.0.0.1:4331/api/v1/health dafeiyu-v2-api.service
systemctl restart dafeiyu-v2-web.service
wait_for_200 http://127.0.0.1:4330/ dafeiyu-v2-web.service
systemctl enable --now dafeiyu-v2-publication-retry.timer

if [[ -s "$env_dir/hermes-model.env" ]]; then
  bash "$root/ops/hermes/install-review.sh"
  systemctl enable --now dafeiyu-v2-editorial.timer
fi

# Only report success after every install, migration and service check above has passed.
final=$(as_service_user git rev-parse --verify 'HEAD^{commit}') || die 'Read HEAD after the service checks.'
[[ $final == "$expected" ]] || die "Expected HEAD $expected at the end of the deployment but found $final."
finish_handover
finished=1
log "Deployed $branch@$final from $previous; install, migrations and service checks passed."
log "Rollback: land a reviewed revert PR for $final and deploy it normally after checking migration compatibility. Keep $previous as the previous deployed commit."
