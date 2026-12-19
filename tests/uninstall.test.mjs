import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { buildPackage } from './fixtures.mjs';

function pngTopLeftAlpha(buf) {
  const idat = [];
  for (let offset = 8; offset < buf.length;) {
    const length = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    if (type === 'IDAT') idat.push(buf.subarray(offset + 8, offset + 8 + length));
    offset += 12 + length;
  }
  const raw = zlib.inflateSync(Buffer.concat(idat));
  // First scanline byte is the filter type (0=None, 1=Sub, 2=Up, 3=Avg, 4=Paeth);
  // for pixel (0,0) all left/up neighbors are 0, so byte 4 is always the exact alpha.
  return raw[4];
}

test('FPK uninstall wizard defaults to preserving Cindy data and credentials', t => {
  const file = buildPackage(t).unpack();
  const wizard = JSON.parse(fs.readFileSync(file('wizard/uninstall'), 'utf8'));
  assert.equal(wizard.length, 1);
  assert.match(wizard[0].stepTitle, /卸载 Cindy/);
  const { items } = wizard[0];
  const fields = items.filter(item => item.field);
  assert.equal(fields.length, 1);
  const [choice] = fields;
  assert.equal(choice.type, 'radio');
  assert.equal(choice.field, 'wizard_remove_data');
  assert.equal(choice.initValue, 'keep');
  assert.deepEqual(choice.options.map(option => option.value), ['keep', 'delete']);
  assert.match(choice.options[0].label, /保留/);
  assert.match(choice.options[1].label, /删除/);
  assert.ok(choice.rules.some(rule => rule.required && rule.message));
  const warning = items.find(item => item.type === 'tips').helpText;
  for (const term of ['对话记录', '本地数据库', '登录凭据', '无法恢复', '共享工作区']) {
    assert.ok(warning.includes(term), term);
  }
});

test('FPK package and launcher use matching 64px and 256px RGBA icons', t => {
  const file = buildPackage(t).unpack();
  for (const [size, name] of [[64, 'ICON.PNG'], [256, 'ICON_256.PNG']]) {
    const icon = fs.readFileSync(file(name));
    const launcher = fs.readFileSync(file(`app/ui/images/icon_${size}.png`));
    assert.ok(icon.equals(launcher), `${name} differs from its launcher icon`);
    assert.ok(icon.length <= 1024 * 1024, name);
    assert.equal(icon.toString('hex', 0, 8), '89504e470d0a1a0a', name);
    assert.equal(icon.readUInt32BE(8), 13, name);
    assert.equal(icon.toString('ascii', 12, 16), 'IHDR', name);
    assert.equal(icon.readUInt32BE(16), size, `${name} width`);
    assert.equal(icon.readUInt32BE(20), size, `${name} height`);
    assert.equal(icon[25], 6, `${name} must have an RGBA color type`);
    assert.equal(pngTopLeftAlpha(icon), 0, `${name} must use rounded transparent corners (fnOS icon guideline)`);
  }
});

const script = fileURLToPath(new URL('./uninstall.test.sh', import.meta.url));
for (const scenario of [
  'unset', 'keep', 'empty', 'unknown', 'upgrade', 'delete',
  'unsafe-var', 'unsafe-etc', 'unsafe-home', 'wrong-volume', 'missing-home',
  'symlink-root', 'symlink-parent', 'permission-error',
]) {
  test(`Cindy uninstall hooks: ${scenario}`, t => {
    if (scenario === 'permission-error' && process.getuid() === 0) return t.skip('root bypasses directory permissions');
    execFileSync('bash', [script, scenario], { timeout: 10000 });
  });
}
