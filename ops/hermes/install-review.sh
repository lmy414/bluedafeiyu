#!/usr/bin/env bash
set -euo pipefail
dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
target=/var/lib/dafeiyu-v2-editorial
umask 077
install -d -m 0700 "$target" "$target/plugins/dafeiyu-editorial" "$target/skills/dafeiyu-editorial"
install -m 0600 "$dir/config.yaml" "$target/config.yaml"
install -m 0600 "$dir/editorial-plugin/"{__init__.py,plugin.yaml} "$target/plugins/dafeiyu-editorial/"
install -m 0600 "$dir/editorial-skill/SKILL.md" "$target/skills/dafeiyu-editorial/SKILL.md"
bridge=$(mktemp /etc/dafeiyu-v2/.hermes-bridge.XXXXXX)
trap 'rm -f "$bridge"' EXIT
grep -E '^(HERMES_REVIEW_TOKEN|ADMIN_WORKER_TOKEN)=' /etc/dafeiyu-v2/api.env > "$bridge"
if [[ -r /etc/dafeiyu-v2/issue.env ]]; then
  grep -E '^SUBMISSION_GITHUB_TOKEN=' /etc/dafeiyu-v2/issue.env >> "$bridge" || true
fi
mv -T "$bridge" /etc/dafeiyu-v2/hermes-bridge.env
bash "$dir/run-review.sh" setup
