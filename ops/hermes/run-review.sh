#!/usr/bin/env bash
set -euo pipefail
dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
state=/var/lib/dafeiyu-v2-editorial
image=${DAFEIYU_HERMES_IMAGE:-hermes-webui:runtime-before-slim-20261124}
case "${1:-}" in
  tick) container=dafeiyu-v2-editorial ;;
  setup|queue|list|runs|status) container=dafeiyu-v2-editorial-admin ;;
  *) exit 64 ;;
esac
exec docker run --rm --name "$container" --network host \
  --env HOME=/home/agent --env HERMES_HOME=/home/agent/.hermes --env HERMES_CRON_TIMEOUT=210 \
  --mount "type=bind,src=$state,dst=/home/agent/.hermes" \
  --mount "type=bind,src=$dir,dst=/opt/dafeiyu,readonly" \
  --mount type=bind,src=/etc/dafeiyu-v2/hermes-model.env,dst=/run/dafeiyu-model.env,readonly \
  --mount type=bind,src=/etc/dafeiyu-v2/hermes-bridge.env,dst=/run/dafeiyu-bridge.env,readonly \
  --entrypoint /bin/bash "$image" /opt/dafeiyu/container.sh "$@"
