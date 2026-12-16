"""Exercise the real Astro build and nginx handoff on disposable loopback ports."""

import collections
import contextlib
import os
from pathlib import Path
import shutil
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests/e2e'))
from support import LOOPBACK, MockHandler, MockServer, MockState, build_fixtures, free_port

NGINX = os.environ.get('NGINX_BIN') or shutil.which('nginx')
PATHS = ('/', '/en/categories/standing')
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


class FixtureHandler(MockHandler):
    def do_GET(self):
        if self.path == '/api/v1/health':
            return self._json(200, {'ok': True})
        return super().do_GET()


def origin(port):
    return f'http://{LOOPBACK}:{port}'


def fetch(port, path):
    start = time.monotonic()
    try:
        with HTTP.open(origin(port) + path, timeout=6) as response:
            code = response.status if b'<h1' in response.read() else 'invalid-page'
            upstream = response.headers.get('X-Test-Upstream')
    except urllib.error.HTTPError as error:
        code, upstream = error.code, None
    except OSError:
        code, upstream = 'connection-error', None
    return code, upstream, round((time.monotonic() - start) * 1000, 1)


def stop(process):
    if process.poll() is None:
        process.terminate()
        process.wait(timeout=10)


def run(stack, temp):
    if not NGINX:
        raise RuntimeError('Provide an nginx executable on PATH or set NGINX_BIN')
    ports = set()
    while len(ports) < 4:
        ports.add(free_port(ports))
    api, primary, standby, edge = sorted(ports)
    mock = MockServer((LOOPBACK, api), MockState(*build_fixtures(origin(api))))
    mock.RequestHandlerClass = FixtureHandler
    threading.Thread(target=mock.serve_forever, daemon=True).start()
    stack.callback(mock.server_close)
    stack.callback(mock.shutdown)

    def ready(port, target=None):
        for _ in range(120):
            rows = [fetch(port, path) for path in PATHS]
            if all(code == 200 and (not target or peer == f'{LOOPBACK}:{target}') for code, peer, _ in rows):
                return
            time.sleep(0.05)
        raise AssertionError(f'No ready version on {port}: {rows}')

    def web(port):
        env = {**os.environ, 'PORT': str(port), 'HOST': LOOPBACK, 'API_BASE_URL': origin(api),
               'PUBLIC_SITE_URL': origin(edge), 'NODE_ENV': 'production'}
        proc = subprocess.Popen(['node', 'start.mjs'], cwd=ROOT / 'apps/web', env=env, stdout=subprocess.DEVNULL)
        stack.callback(stop, proc)
        ready(port)
        return proc

    live = web(primary)
    maps = (ROOT / 'ops/nginx/dafeiyu-v2-handover.conf').read_text().replace('/run/dafeiyu-v2-switch', str(temp))
    for old, new in [(4330, primary), (4333, standby), (4331, api), (4334, api)]:
        maps = maps.replace(f':{old};', f':{new};')
    (temp / 'nginx.conf').write_text(f'''worker_processes 1;
pid {temp}/nginx.pid;
error_log {temp}/error.log warn;
events {{worker_connections 512;}}
http {{
  access_log off;
  client_body_temp_path {temp}/cb;
  proxy_temp_path {temp}/pt;
  fastcgi_temp_path {temp}/ft;
  uwsgi_temp_path {temp}/ut;
  scgi_temp_path {temp}/st;
  {maps}
  server {{
    listen {LOOPBACK}:{edge};
    location / {{
      proxy_pass http://$dafeiyu_v2_web;
      proxy_set_header Host $host;
      add_header X-Test-Upstream $upstream_addr always;
    }}
  }}
}}
''')
    proxy = subprocess.Popen([NGINX, '-p', temp, '-e', temp / 'error.log', '-c', temp / 'nginx.conf', '-g', 'daemon off;'])
    stack.callback(stop, proxy)
    ready(edge, primary)

    def switch(mode, target, success=True):
        # Use the real probes, map and drain loop. Only the service manager is replaced.
        script = '''set -euo pipefail
source ops/web-handover.sh
nginx() { "$NGINX_BIN" -p "$D" -e "$D/error.log" -c "$D/nginx.conf" "$@"; }
systemctl() {
  case "$1" in
    show) cat "$D/nginx.pid" ;;
    reload) nginx -s reload ;;
    *) exit 99 ;;
  esac
}
route_dir="$D"
switch_route "$1" "$2" "$3"
'''
        result = subprocess.run(['bash', '-c', script, 'test', mode, str(target), str(api)], cwd=ROOT,
                                env={**os.environ, 'D': str(temp), 'NGINX_BIN': NGINX}, timeout=30)
        if (result.returncode == 0) != success:
            raise AssertionError(f'unexpected switch result for {mode}: {result.returncode}')

    measurements = collections.defaultdict(list)
    done = threading.Event()
    phase = 'restart'

    def load(path):
        while not done.is_set():
            measurements[phase, path].append(fetch(edge, path))
            time.sleep(0.025)

    threads = [threading.Thread(target=load, args=(path,), daemon=True) for path in PATHS]
    for thread in threads:
        thread.start()
    stack.callback(done.set)
    time.sleep(0.4)
    stop(live)
    live = web(primary)
    time.sleep(0.4)
    phase = 'handover'
    spare = web(standby)
    switch('standby', standby)
    stop(live)
    ready(edge, standby)
    phase = 'unready'
    switch('primary', primary, success=False)
    ready(edge, standby)
    phase = 'rollback'
    web(primary)
    switch('primary', primary)
    stop(spare)
    ready(edge, primary)
    time.sleep(0.4)
    done.set()
    for thread in threads:
        thread.join()
    for (name, path), rows in measurements.items():
        times = [row[2] for row in rows]
        print(name, path, dict(collections.Counter(row[0] for row in rows)), 'ms min/median/max',
              min(times), statistics.median(times), max(times))
    for path in PATHS:
        for name in ['handover', 'unready', 'rollback']:
            rows = measurements[name, path]
            assert rows and all(row[0] == 200 for row in rows), (name, path)


if __name__ == '__main__':
    with contextlib.ExitStack() as resources:
        run(resources, Path(resources.enter_context(tempfile.TemporaryDirectory())))
