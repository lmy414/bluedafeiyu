import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import test from 'node:test';

const file = path => readFileSync(new URL(path, import.meta.url), 'utf8');

function luminance(hex) {
  const linear = hex.match(/../g).map(pair => {
    const value = parseInt(pair, 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

const tokens = file('../../shared/src/design/tokens.css');
for (const [name, selector] of [['light', ':root {'], ['dark', ':root[data-theme="dark"] {']]) {
  test(name + ' theme text, focus and form boundaries have sufficient contrast', () => {
    const source = tokens.split(selector)[1].split('}')[0];
    const colors = new Map([...source.matchAll(/--([\w-]+): #([\da-f]+);/gi)].map(([, key, hex]) =>
      [key, luminance(hex.length === 3 ? hex.replace(/./g, '$&$&') : hex)]));
    function check(a, b, minimum) {
      const [x, y] = [colors.get(a), colors.get(b)];
      const ratio = (Math.max(x, y) + .05) / (Math.min(x, y) + .05);
      assert.ok(ratio >= minimum, name + ' ' + a + '/' + b + ' ' + ratio.toFixed(2));
    }
    for (const bg of ['card', 'background', 'muted']) {
      for (const fg of ['foreground', 'muted-foreground']) check(fg, bg, 4.5);
      check('field-border', bg, 3);
      check('primary', bg, 3);
    }
    for (const bg of ['primary', 'secondary', 'accent']) check(bg + '-foreground', bg, 4.5);
  });
}

test('both applications use the shared controls and theme', () => {
  for (const app of ['web', 'admin']) {
    const root = '../../../apps/' + app + '/src/';
    const sources = readdirSync(new URL(root, import.meta.url), { recursive: true })
      .filter(path => /\.(astro|tsx?|css)$/.test(path))
      .map(path => [path, file(root + path.replaceAll('\\', '/'))]);
    for (const [path, source] of sources) {
      assert.doesNotMatch(source, /\b(console-btn|icon-button|ui-select|filter-pill|spec-tag)\b/, path);
      assert.doesNotMatch(source, /var\(--(?:ink|bg|panel|surface|line-strong|accent-dark|primary-ink)\)/, path);
      assert.doesNotMatch(source, /from ['"](?:@base-ui\/|@radix-ui\/|next\/link)/, path);
      if (path.endsWith('.tsx')) assert.doesNotMatch(source, /<(?:button|select|textarea|input)\b/, path);
      if (path.endsWith('.astro')) {
        for (const button of source.matchAll(/<button\b[^>]*>/g)) {
          assert.match(button[0], /data-slot="button"/, path);
          assert.match(button[0], /class(?::list)?=\{\[?ui\./, path);
        }
        const scriptEnabled = source.replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
        assert.doesNotMatch(scriptEnabled, /<(?:select|textarea)\b/, path);
      }
    }
    const all = sources.map(([, source]) => source).join('\n');
    assert.match(all, /@dafeiyu\/ui\/theme\.css/);
    assert.match(all, /@dafeiyu\/shared\/tokens\.css/);
  }
});
