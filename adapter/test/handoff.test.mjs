import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { createAdapter } from '../lib/adapter.mjs';
import { request, tempDir } from './helpers.mjs';

const prefix = '/app/cindy';
const handoff = `${prefix}/_fnos/handoff`;
const selection = (...paths) => `${handoff}?${new URLSearchParams(paths.map(p => ['path', p]))}`;

// No Host or credentials: a handoff only displays paths, even while Cindy is starting.
async function client(t, options = {}) {
  const dir = tempDir();
  const socketPath = path.join(dir, 'app.sock');
  const adapter = createAdapter({ dataDir: dir, socketPath, log: false, ...options });
  await adapter.listen();
  t.after(async () => {
    await adapter.close(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return (path, init) => request(socketPath, { path, ...init });
}

test('fnOS registers a hidden admin-only file handler on the Cindy gateway', () => {
  const config = JSON.parse(fs.readFileSync(new URL('../../fpk/app/ui/config', import.meta.url), 'utf8'));
  const entry = config['.url']['cindy.handoff'];
  assert.ok(entry);
  assert.equal(entry.title, '交给 Cindy');
  assert.equal(entry.type, 'iframe');
  assert.equal(entry.gatewayPrefix, prefix);
  assert.equal(entry.gatewaySocket, 'app.sock');
  assert.equal(entry.url, handoff);
  assert.equal(entry.noDisplay, true);
  assert.equal(entry.allUsers, false);
  assert.equal(entry.control.accessPerm, 'readonly');
  assert.equal(new Set(entry.fileTypes).size, entry.fileTypes.length);
  for (const ext of entry.fileTypes) assert.match(ext, /^[a-z0-9]+$/);
  for (const ext of ['txt', 'md', 'json', 'ts', 'py', 'csv', 'pdf', 'docx', 'webp', 'zip']) {
    assert.ok(entry.fileTypes.includes(ext), ext);
  }
});

test('gateway identity, admin and Origin checks precede path resolution', async t => {
  const seen = [];
  const get = await client(t, { pathLabelResolver: file => seen.push(file) });
  const url = selection('/vol1/private.txt');
  for (const init of [{ gateway: false }, { headers: { 'x-trim-isadmin': 'false' } }, { headers: { origin: 'https://other.example' } }]) {
    const res = await get(url, init);
    assert.equal(res.status, 403);
    assert.doesNotMatch(res.body, /private\.txt/);
  }
  assert.equal((await get(url, { method: 'POST' })).status, 404);
  assert.deepEqual(seen, []);
  assert.equal((await get(url)).status, 200);
  assert.deepEqual(seen, ['/vol1/private.txt']);
});

test('a file is shown with its exact basename and path and opens under the configured prefix', async t => {
  const get = await client(t, { prefix: '/custom/' });
  const file = '/vol1/1000/项目/第 1 版 + 50% #1..md';
  const url = selection(file).replace(prefix, '/custom');
  const res = await get(url);
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^text\/html; charset=utf-8/);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.ok(res.body.includes(`>${path.posix.basename(file)}<`));
  assert.ok(res.body.includes(`>${file}<`));
  assert.match(res.body, /复制文件路径/);
  assert.match(res.body, /复制提示词/);
  assert.match(res.body, /href="\/custom\/#\/cc-agent\/new"[^>]*>在 Cindy 中打开/);
  const head = await get(url, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.body, '');
});

test('invalid or mixed selections return a Chinese error without reflecting or resolving any path', async t => {
  const seen = [];
  const get = await client(t, { pathLabelResolver: file => seen.push(file) });
  const invalid = ['', 'relative', 'C:\\file.txt', '/', '//host/file', '/vol1/', '/vol1/./x', '/vol1/../x', '/..',
    '/vol1/a\0b', '/vol1/a\nb', '/vol1/a\tb', '/vol1/a\u007fb', '/vol1/a\u0085b', '<script>alert(1)</script>'];
  for (const url of [handoff, ...invalid.map(value => selection(value)), selection('/private.txt', '/vol1/../x')]) {
    const res = await get(url);
    assert.equal(res.status, 400, url);
    assert.match(res.headers['content-type'], /^text\/html/);
    assert.match(res.body, /文件路径/);
    assert.match(res.body, /文件管理器/);
    assert.doesNotMatch(res.body, /private\.txt|<script|sessionStorage/);
  }
  assert.deepEqual(seen, []);
});

test('paths and optional display labels are escaped as text, never embedded in scripts', async t => {
  const get = await client(t, { pathLabelResolver: async () => '存储空间 <img src=x onerror="bad()"> & 我的文件' });
  const res = await get(selection(`/vol1/</script><script>alert("x"&'y')</script>.md`));
  assert.equal(res.status, 200);
  assert.match(res.body, /&lt;\/script&gt;&lt;script&gt;alert\(&quot;x&quot;&amp;&#39;y&#39;\)&lt;\/script&gt;\.md/);
  assert.match(res.body, /存储空间 &lt;img src=x onerror=&quot;bad\(\)&quot;&gt; &amp; 我的文件/);
  assert.doesNotMatch(res.body, /<img|<script>alert/);
  const scripts = [...res.body.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  assert.doesNotMatch(scripts[0][1], /vol1|alert|bad\(/);
});

test('repeated paths stay in order and remain usable when one label lookup fails', async t => {
  const get = await client(t, { pathLabelResolver: async file => {
    if (file === '/vol1/a.txt') throw new Error('private resolver details');
    return '共享文件/b.txt';
  } });
  const res = await get(selection('/vol1/a.txt', '/vol2/b.txt'));
  assert.equal(res.status, 200);
  assert.match(res.body, /选择.*文件/);
  assert.match(res.body, /\/vol1\/a\.txt[\s\S]*\/vol2\/b\.txt/);
  assert.match(res.body, /共享文件\/b\.txt/);
  assert.doesNotMatch(res.body, /private resolver details/);
  assert.equal(res.body.match(/type="radio"/g)?.length, 2);
});

test('copy and open use the selected raw path, including an HTTP clipboard fallback', async t => {
  const get = await client(t, { pathLabelResolver: () => '显示路径' });
  const selected = '/vol2/第二个文件.md';
  const res = await get(selection('/vol1/a.txt', selected));
  assert.equal(res.status, 200);
  const elements = Object.fromEntries([...res.body.matchAll(/\bid="([\w-]+)"/g)].map(([, id]) => [id, {}]));
  const copied = [], stored = new Map();
  const navigator = { clipboard: { writeText: async text => copied.push(text) } };
  const document = {
    getElementById: id => elements[id],
    querySelector: selector => {
      assert.match(selector, /:checked/);
      return { value: selected };
    },
    execCommand: command => { assert.equal(command, 'copy'); return false; },
  };
  vm.runInNewContext(res.body.match(/<script\b[^>]*>([\s\S]*?)<\/script>/)[1], {
    document, navigator, sessionStorage: { setItem: (key, value) => stored.set(key, value) },
  });
  await elements.path.onclick();
  await elements.prompt.onclick();
  assert.equal(copied[0], selected);
  assert.ok(copied[1].includes(selected) && copied[1] !== selected);
  assert.equal(stored.size, 0);
  elements.open.onclick();
  assert.equal(stored.get('cindy_fnos_handoff_path'), selected);
  delete navigator.clipboard;
  let highlighted = false;
  elements.manual.select = () => { highlighted = true; };
  await elements.prompt.onclick();
  assert.equal(elements.manual.value, copied[1]);
  assert.equal(elements.manual.hidden, false);
  assert.ok(highlighted);
  assert.match(elements.status.textContent, /手动复制/);
  elements.files.onchange();
  assert.equal(elements.manual.hidden, true);
  assert.equal(elements.status.textContent, '');
});
