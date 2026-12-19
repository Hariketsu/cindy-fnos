import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildPackage } from './fixtures.mjs';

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
