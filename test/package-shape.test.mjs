/**
 * Display-contract guard, same family rules as the other iasiv5 plugins.
 *
 * DSH Plugin Manager reads the title, description and icon of this bundle from
 * package.json (top-level `icon`, `./icon` and `./locale/*.json` exports) and the
 * locale files, without activating the plugin. A missing export silently falls
 * back to the raw package name and the generic artwork; this file pins the contract.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');
const pkg = JSON.parse(read('package.json'));

test('icon is declared at top level and exported as ./icon', () => {
  assert.equal(pkg.icon, './icon.svg');
  assert.equal(pkg.exports['./icon'], './icon.svg');
  assert.ok(existsSync(join(ROOT, 'icon.svg')), 'icon.svg exists');
  assert.ok(statSync(join(ROOT, 'icon.svg')).size <= 256 * 1024, 'icon within 256 KiB');
});

test('locale JSON is exported; zh and en carry matching meta fields', () => {
  assert.equal(pkg.exports['./locale/*.json'], './locale/*.json');
  const zh = JSON.parse(read('locale/zh.json'));
  const en = JSON.parse(read('locale/en.json'));
  for (const locale of [zh, en]) {
    assert.ok(locale.meta.title && locale.meta.title.trim(), 'meta.title present');
    assert.ok(locale.meta.description && locale.meta.description.trim(), 'meta.description present');
    assert.ok(!('detail' in locale.meta), 'no meta.detail: the README is the detail page');
    assert.ok(locale.meta.title.includes(pkg.name), 'title names the package (family convention)');
  }
  assert.deepEqual(Object.keys(zh.meta).sort(), Object.keys(en.meta).sort(), 'zh/en key parity');
});

test('files allowlist ships everything the manifest references', () => {
  for (const entry of ['index.js', 'cordis.patch.yml', 'locale/*.json', 'icon.svg', 'README.md', 'LICENSE']) {
    assert.ok(pkg.files.includes(entry), `files includes ${entry}`);
  }
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
});

test('icon.svg is a self-contained 36px glyph: no tile, no scripts, styles or text', () => {
  const svg = read('icon.svg');
  assert.match(svg, /<svg[^>]*width="36"[^>]*height="36"/);
  assert.match(svg, /viewBox="0 0 36 36"/);
  for (const banned of ['<style', '<script', '<text', '<foreignObject', '<image', 'onload=', 'onclick=']) {
    assert.ok(!svg.includes(banned), `no ${banned}`);
  }
  const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
  for (const [, ref] of svg.matchAll(/url\(#([^)]+)\)/g)) {
    assert.ok(ids.includes(ref), `url(#${ref}) resolves to a defined id`);
  }
});

test('README is Chinese-first with an English summary at the end', () => {
  const readme = read('README.md');
  assert.match(readme.split('\n')[0], /^# /);
  const cn = readme.indexOf('\n## 为什么');
  const en = readme.indexOf('\n## English summary');
  assert.ok(cn > -1, 'Chinese body present');
  assert.ok(en > cn, 'English summary follows the Chinese body');
});
