#!/usr/bin/env bash
set -euo pipefail
set -a
. /run/dafeiyu-model.env
. /run/dafeiyu-bridge.env
set +a
: "${OPENKODO_API_KEY:?OpenKodo credential missing}"
: "${HERMES_REVIEW_TOKEN:?Review credential missing}"
: "${ADMIN_WORKER_TOKEN:?Admin worker credential missing}"
export PYTHONPATH=/opt/hermes
if [[ ${1:-} == setup || ${1:-} == queue ]]; then
  exec /opt/hermes/.venv/bin/python /opt/dafeiyu/setup-review.py "$@"
fi
exec /opt/hermes/.venv/bin/hermes cron "$@"
