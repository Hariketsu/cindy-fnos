import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const script = fileURLToPath(new URL('../scripts/prune-host.mjs', import.meta.url));

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function createRelease(t, includeChromium) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindy-prune-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const write = (name, body = name) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };

  write('release.json', JSON.stringify({ harnesses: [] }));
  write('node_modules/example/package.json', JSON.stringify({ main: 'dist/index.js' }));
  write('node_modules/example/dist/index.js', 'kept runtime');
  write('node_modules/example/LICENSE', 'kept license');
  write('node_modules/example/types.d.ts', 'removed types');
  write('node_modules/example/source.map', 'removed map');
  write('node_modules/example/docs.md', 'removed docs');
  write('node_modules/example/dist-types/index.d.ts', 'removed type tree');
  write('node_modules/example/dist-es/index.js', 'removed ESM duplicate');
  write('node_modules/example/test/example.js', 'removed test');
  write('node_modules/@anthropic-ai/claude-agent-sdk/package.json', JSON.stringify({ main: 'dist/index.js' }));
  write(
    'node_modules/@anthropic-ai/claude-agent-sdk/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/bin/claude',
    'removed native binary',
  );

  if (includeChromium) {
    write('resources/chromium/chrome', Buffer.from('chrome bytes\0'));
    write('resources/chromium/resources.pak', Buffer.from('resources bytes\0'));
    write('resources/chromium/WidevineCdm/manifest.json', '{}');
    write('resources/chromium/WidevineCdm/libwidevinecdm.so', 'widevine');
    for (const locale of ['en-US', 'zh-CN', 'zh-TW', 'fr', 'ja', 'en-US_FEMININE']) {
      write(`resources/chromium/locales/${locale}.pak`, `${locale} bytes`);
    }
    write('resources/chromium/locales/README.txt', 'keep non-pak files');
    write('resources/chromium/locales/nested/keep.pak', 'keep subdirectories');
  }

  return { root, write };
}

test('prunes Chromium without changing the runtime files or checksum inventory', t => {
  const { root } = createRelease(t, true);
  const original = new Map();
  for (const name of [
    'resources/chromium/chrome',
    'resources/chromium/resources.pak',
    'resources/chromium/locales/en-US.pak',
    'resources/chromium/locales/zh-CN.pak',
    'resources/chromium/locales/zh-TW.pak',
    'resources/chromium/locales/README.txt',
    'resources/chromium/locales/nested/keep.pak',
  ]) {
    original.set(name, fs.readFileSync(path.join(root, name)));
  }

  execFileSync(process.execPath, [script, root], { encoding: 'utf8' });

  for (const [name, bytes] of original) assert.deepEqual(fs.readFileSync(path.join(root, name)), bytes, name);
  for (const name of [
    'resources/chromium/WidevineCdm',
    'resources/chromium/locales/fr.pak',
    'resources/chromium/locales/ja.pak',
    'resources/chromium/locales/en-US_FEMININE.pak',
  ]) assert.equal(fs.existsSync(path.join(root, name)), false, name);

  assert.equal(fs.readFileSync(path.join(root, 'node_modules/example/LICENSE'), 'utf8'), 'kept license');
  for (const name of [
    'node_modules/example/types.d.ts',
    'node_modules/example/source.map',
    'node_modules/example/docs.md',
  ]) assert.equal(fs.existsSync(path.join(root, name)), false, name);

  const checksums = JSON.parse(fs.readFileSync(path.join(root, 'SHA256SUMS.json'), 'utf8'));
  for (const name of [
    'resources/chromium/chrome',
    'resources/chromium/locales/en-US.pak',
    'resources/chromium/locales/zh-CN.pak',
    'resources/chromium/locales/zh-TW.pak',
  ]) assert.equal(checksums[name], sha256(path.join(root, name)), name);
  assert.equal(checksums['pruned.json'], sha256(path.join(root, 'pruned.json')));

  for (const name of [
    'resources/chromium/WidevineCdm/manifest.json',
    'resources/chromium/WidevineCdm/libwidevinecdm.so',
    'resources/chromium/locales/fr.pak',
    'resources/chromium/locales/ja.pak',
    'resources/chromium/locales/en-US_FEMININE.pak',
    'node_modules/example/types.d.ts',
    'node_modules/example/source.map',
    'node_modules/example/docs.md',
    'node_modules/example/dist-types/index.d.ts',
    'node_modules/example/dist-es/index.js',
    'node_modules/example/test/example.js',
    'node_modules/@anthropic-ai/claude-agent-sdk/node_modules/@anthropic-ai/claude-agent-sdk-linux-x64/bin/claude',
  ]) assert.equal(Object.hasOwn(checksums, name), false, name);

  const pruned = JSON.parse(fs.readFileSync(path.join(root, 'pruned.json'), 'utf8'));
  const expectedCounts = {
    'types directory (dist-types)': 1,
    'unused ESM duplicate (dist-es)': 1,
    'package test/example directory': 1,
    'type declarations (.d.ts)': 1,
    'source maps (.map)': 1,
    'markdown docs': 1,
    'Claude Code native binary (harness not bundled)': 1,
    'Chromium Widevine DRM plugin': 2,
    'unused Chromium locales': 3,
  };
  assert.deepEqual(Object.keys(pruned.removed).sort(), Object.keys(expectedCounts).sort());
  for (const [rule, count] of Object.entries(expectedCounts)) {
    assert.equal(pruned.removed[rule].files, count, rule);
    assert.ok(pruned.removed[rule].bytes > 0, rule);
  }
  assert.equal(pruned.total.files, 12);
});

test('succeeds when a release has no Chromium resources', t => {
  const { root } = createRelease(t, false);

  execFileSync(process.execPath, [script, root], { encoding: 'utf8' });

  assert.equal(fs.existsSync(path.join(root, 'resources/chromium')), false);
  const pruned = JSON.parse(fs.readFileSync(path.join(root, 'pruned.json'), 'utf8'));
  assert.equal(Object.hasOwn(pruned.removed, 'Chromium Widevine DRM plugin'), false);
  assert.equal(Object.hasOwn(pruned.removed, 'unused Chromium locales'), false);
  assert.ok(fs.existsSync(path.join(root, 'SHA256SUMS.json')));
});
