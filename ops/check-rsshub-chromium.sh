#!/usr/bin/env bash
set -euo pipefail
browser=$(sed -n 's/^CHROMIUM_EXECUTABLE_PATH=//p' /etc/dafeiyu/rsshub.env)
user=$(systemctl show dafeiyu-rsshub.service -p User --value)
root=$(systemctl show dafeiyu-rsshub.service -p WorkingDirectory --value)
if [[ -z $user || -z $root || -z $browser ]] || ! runuser -u "$user" -- test -x "$browser"; then
  echo 'RSSHub Chromium executable is missing or inaccessible to the service user.' >&2
  exit 1
fi
cd "$root"
runuser -u "$user" -- env CHROMIUM_EXECUTABLE_PATH="$browser" /usr/bin/node - <<'JS'
const { chromium } = require('patchright');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH, headless: true, args: ['--no-sandbox'], timeout: 15000 });
  try {
    const page = await browser.newPage();
    await page.goto('data:text/html,<title>RSSHub Chromium</title>', { timeout: 5000 });
    if (await page.title() !== 'RSSHub Chromium') throw new Error('Chromium page did not load');
    console.log(`RSSHub Chromium ready (${browser.version()})`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
JS
