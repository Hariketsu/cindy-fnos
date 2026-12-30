import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import { test } from 'node:test';
import vm from 'node:vm';
import { gzipSync } from 'node:zlib';
import { HOST_WEB_APP_CSP, request } from '../adapter/test/helpers.mjs';
import { buildPackage } from './fixtures.mjs';

const prefix = '/app/cindy';
const page = new URL(`http://192.0.2.10:5666${prefix}/`);
const baseUrl = `${prefix}/_fnos/base.js`;
const bridge = `${prefix}/_fnos/fnos-bridge.js`;
const boot = '<script src="/boot.js"></script>';
const prefixedBoot = `<script src="${prefix}/boot.js"></script>`;
const base = `<script src="${baseUrl}"></script>`;
const shim = '<script src="/shim.js"></script>';
const prefixed = `<script src="${prefix}/shim.js"></script>`;
const mime = { js: 'text/javascript', css: 'text/css' };

// Parse this controlled fixture independently of the packaging guard. Resolve as a browser
// would before making a socket request: the Adapter also accepts prefix-stripped paths.
async function fetchAssets(socket, html) {
  const fetched = new Map();
  const markup = html.replace(/<!--[\s\S]*?-->/g, '');
  const href = /<base\s+[^>]*?\bhref\s*=\s*["']([^"']*)["']/i.exec(markup)?.[1];
  const documentBase = new URL(href ?? '', page);
  const tags = markup.matchAll(/<(script|link)\s+([^>]+)>/gi);
  for (const [, tag, attrs] of tags) {
    const key = tag.toLowerCase() === 'script' ? 'src' : 'href';
    const attr = new RegExp(`(?:^|\\s)${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s]+))`, 'i').exec(attrs);
    if (!attr) continue;
    const url = new URL(attr[1] ?? attr[2] ?? attr[3], documentBase);
    assert.equal(url.origin, page.origin, `external asset ${url}`);
    assert.ok(url.pathname.startsWith(page.pathname), `escaped gateway ${url.pathname}`);
    const path = url.pathname + url.search;
    const res = await request(socket, { path, headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(res.status, 200, path);
    const expected = /\.css$/.test(url.pathname) ? /^text\/css\b/i : /^(?:application|text)\/javascript\b/i;
    assert.match(res.headers['content-type'] ?? '', expected, path);
    assert.ok(res.body.length, `empty asset ${path}`);
    assert.ok(!fetched.has(path), `duplicate tag ${path}`);
    fetched.set(path, res.body);
  }
  return fetched;
}

test('native web login through the packaged Adapter', async t => {
  const file = buildPackage(t).unpack();
  const web = name => fs.readFileSync(file(`app/host/resources/web/${name}`), 'utf8');
  const index = scripts => web('index.html').replace('<head>', `<head>${scripts}`);
  let html = index(boot + shim);
  const seen = [];
  const host = http.createServer((req, res) => {
    seen.push({ url: req.url, headers: req.headers });
    const send = (status, type, body, extra = {}) => {
      res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'content-length': Buffer.byteLength(body), ...extra });
      res.end(body);
    };
    if (req.headers.authorization !== 'Bearer local-test') return send(401, 'text/plain', 'unauthorized');
    if (req.url === '/health') return send(200, 'application/json', '{"status":"ok","account":{"authenticated":false}}');
    if (req.method === 'POST' && req.url === '/api/auth/web-login/begin') {
      return send(200, 'application/json', '{"success":true,"state":{"step":"identifier"}}');
    }
    if (req.url === '/events?protocol=2') return send(200, 'text/event-stream', 'event: host_stream\ndata: {"type":"ready"}\n\n');
    if (req.url === '/') {
      if (req.headers['accept-encoding']?.includes('gzip')) {
        res.setHeader('content-encoding', 'gzip');
        return send(200, 'text/html', gzipSync(html), { 'content-security-policy': HOST_WEB_APP_CSP });
      }
      return send(200, 'text/html', html, { 'content-security-policy': HOST_WEB_APP_CSP });
    }
    if (req.url === '/index.html') return send(200, 'text/html', web('index.html'));
    const path = new URL(req.url, 'http://127.0.0.1').pathname;
    if (path === '/boot.js') {
      const fetchSite = req.headers['sec-fetch-site'];
      if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
        return send(403, 'application/json', '{"error":"origin_not_allowed"}');
      }
      return send(200, 'text/javascript', 'window.__cindyBoot={ownerGeneration:0};\n', {
        'cross-origin-resource-policy': 'same-origin',
      });
    }
    if (path === '/assets/fallback.js') return send(200, 'text/html', html);
    if (path === '/shim.js' || /^\/assets\/[\w.-]+\.(js|css)$/.test(path)) {
      if (fs.existsSync(file(`app/host/resources/web${path}`))) return send(200, mime[path.split('.').at(-1)], web(path));
    }
    send(404, 'text/plain', 'missing');
  });
  host.listen(0, '127.0.0.1');
  await once(host, 'listening');
  t.after(() => new Promise(resolve => { host.close(resolve); host.closeAllConnections(); }));
  fs.writeFileSync(file('host-api-token'), 'local-test\n');
  fs.writeFileSync(file('host-endpoint.json'), JSON.stringify({
    baseUrl: `http://127.0.0.1:${host.address().port}`, pid: process.pid, instanceId: 'synthetic',
  }));
  const socket = file('app.sock');
  const child = spawn(process.execPath, [file('app/adapter/server.mjs')], {
    env: { CINDY_FNOS_HOST_DATA_DIR: file('.'), CINDY_FNOS_SOCKET: socket, CINDY_FNOS_LOG: '0' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const closed = once(child, 'close');
  t.after(async () => { child.kill('SIGTERM'); await closed; });
  await Promise.race([
    once(child.stdout, 'data', { signal: AbortSignal.timeout(5000) }),
    closed.then(([code]) => { throw new Error(`Adapter exited before listening (${code})`); }),
  ]);
  const get = (path = page.pathname, headers) => request(socket, { path, headers });

  await t.test('signed-out admins get the UI, external base, boot, shim, real bridge, entry, preload and CSS without inline scripts', async () => {
    const health = await get(`${prefix}/health`);
    assert.equal(JSON.parse(health.body).account.authenticated, false);
    assert.equal((await get(`${prefix}/_fnos/login`)).status, 404);
    const res = await get();
    assert.equal(res.status, 200);
    assert.equal(res.headers.location, undefined);
    assert.match(res.headers['content-type'], /^text\/html\b/);
    assert.equal(Number(res.headers['content-length']), Buffer.byteLength(res.body));
    assert.ok(res.body.includes(base + prefixedBoot + prefixed + `<script src="${bridge}"></script>`), res.body);
    assert.doesNotMatch(res.body, /<script(?![^>]*\bsrc=)/i, 'injected HTML must not contain inline scripts');
    assert.equal(res.headers['content-security-policy'].match(/frame-ancestors/gi)?.length, 1);
    assert.match(res.headers['content-security-policy'], /frame-ancestors 'self'/);
    const assets = await fetchAssets(socket, res.body);
    assert.deepEqual([...assets.keys()], [
      baseUrl, `${prefix}/boot.js`, `${prefix}/shim.js`, bridge, `${prefix}/assets/index-ABC.js`,
      `${prefix}/assets/vendor-DEF.js`, `${prefix}/assets/index-ABC.css`,
    ]);
    const bridgeSource = fs.readFileSync(new URL('../bridge/fnos-bridge.js', import.meta.url), 'utf8');
    for (const [url, content] of assets) {
      if (url === baseUrl) assert.equal(content, `window.__CINDY_BASE__="${prefix}";\n`);
      else if (url === `${prefix}/boot.js`) assert.equal(content, 'window.__cindyBoot={ownerGeneration:0};\n');
      else assert.equal(content, url === bridge ? bridgeSource : web(url.slice(prefix.length)), url);
    }
    // Execute the classic bootstrap scripts in document order, as in a standalone tab.
    const win = { document: {} };
    win.window = win.top = win;
    for (const [, src] of res.body.matchAll(/<script src="([^"]+)"><\/script>/g)) {
      vm.runInNewContext(assets.get(src), win);
    }
    assert.equal(win.__CINDY_BASE__, prefix);
    assert.deepEqual({ ...win.__cindyBoot }, { ownerGeneration: 0 });
    assert.equal(win.electronAPI.base, prefix);
    assert.equal(win.__fnosBridge.active, false);
    const sdk = await get(`${prefix}/_fnos/sdk.js`);
    assert.equal(sdk.status, 200);
    assert.match(sdk.headers['content-type'], /^text\/javascript\b/);
    assert.equal(sdk.body, 'export class TrimApp {}');
  });

  await t.test('preserves an existing base and places one bridge after the shim', async () => {
    html = index(base + prefixedBoot + prefixed);
    const res = await get();
    assert.equal(res.body.split(baseUrl).length, 2);
    assert.ok(res.body.includes(`${base}${prefixedBoot}${prefixed}<script src="${bridge}"></script>`), res.body);
    await fetchAssets(socket, res.body);
  });

  await t.test('rewrites live boot and shim only, preserving attributes, query and script order', async () => {
    const comment = `<!-- ${boot}${shim} -->`;
    html = index(`${comment}<script nonce="abc" src = '/boot.js?v=214'></script><script nonce="abc" src = '/shim.js?v=214'></script>`);
    const res = await get();
    assert.ok(res.body.includes(comment), res.body);
    assert.match(res.body, /<script nonce="abc" src="\/app\/cindy\/_fnos\/base\.js"><\/script>/);
    assert.match(res.body, /<script nonce="abc" src\s*=\s*['"]\/app\/cindy\/boot\.js\?v=214['"]><\/script>/);
    assert.match(res.body, /<script nonce="abc" src\s*=\s*['"]\/app\/cindy\/shim\.js\?v=214['"]><\/script>/);
    const assets = await fetchAssets(socket, res.body);
    assert.deepEqual([...assets.keys()].slice(0, 4), [baseUrl, `${prefix}/boot.js?v=214`, `${prefix}/shim.js?v=214`, bridge]);
    assert.ok(seen.some(call => call.url === '/boot.js?v=214'));
    assert.ok(seen.some(call => call.url === '/shim.js?v=214'));
  });

  for (const path of [page.pathname, `${prefix}/index.html`]) {
    await t.test(`browser navigation to ${path} receives the injected Host entry even with gzip enabled`, async () => {
      html = index(boot + shim);
      const res = await get(path, { 'accept-encoding': 'gzip, br' });
      assert.equal(res.status, 200);
      assert.equal(seen.at(-1).url, '/');
      assert.equal(res.headers['content-encoding'], undefined);
      assert.ok(res.body.includes(base + prefixedBoot + prefixed), res.body);
      assert.ok((await fetchAssets(socket, res.body)).has(bridge));
    });
  }

  await t.test('asset checks catch a blank screen even with HTTP 200 and routable root assets', async () => {
    for (const name of ['index-ABC.js', 'vendor-DEF.js', 'index-ABC.css']) {
      html = index(boot + shim).replace(`${prefix}/assets/${name}`, `/assets/${name}`);
      const res = await get();
      assert.equal(res.status, 200);
      await assert.rejects(fetchAssets(socket, res.body), /escaped gateway \/assets\//);
    }
  });

  await t.test('an external document base moves even prefixed URLs off the gateway', async () => {
    html = index(boot + shim).replace('<head>', '<head><base href="https://other.example/">');
    const res = await get();
    assert.equal(res.status, 200);
    await assert.rejects(fetchAssets(socket, res.body), /external asset/);
  });

  await t.test('asset checks catch missing bundles and HTML served as JavaScript', async () => {
    for (const name of ['missing.js', 'fallback.js']) {
      html = index(boot + shim).replace('vendor-DEF.js', name);
      const res = await get();
      assert.equal(res.status, 200);
      await assert.rejects(fetchAssets(socket, res.body), { code: 'ERR_ASSERTION', message: new RegExp(name) });
    }
  });

  await t.test('gateway identity is required even for local assets, and login, boot and SSE stay web requests', async () => {
    seen.length = 0;
    for (const path of [page.pathname, baseUrl, `${prefix}/boot.js`, bridge, `${prefix}/_fnos/sdk.js`, `${prefix}/events?protocol=2`]) {
      assert.equal((await request(socket, { path, gateway: false })).status, 403, path);
      assert.equal((await get(path, { 'x-trim-isadmin': 'false' })).status, 403, path);
    }
    assert.equal(seen.length, 0);
    const headers = { origin: page.origin, 'x-cindy-host-instance': 'synthetic', 'content-type': 'application/json' };
    const login = await request(socket, { method: 'POST', path: `${prefix}/api/auth/web-login/begin`, body: '{}', headers });
    assert.equal(login.status, 200);
    assert.equal(JSON.parse(login.body).state.step, 'identifier');
    const bootCrossSite = await get(`${prefix}/boot.js`, { 'sec-fetch-site': 'cross-site' });
    assert.equal(bootCrossSite.status, 403);
    const bootOk = await get(`${prefix}/boot.js`, { 'sec-fetch-site': 'same-origin' });
    assert.equal(bootOk.status, 200);
    const events = await get(`${prefix}/events?protocol=2`, headers);
    assert.equal(events.status, 200);
    assert.match(events.headers['content-type'], /^text\/event-stream\b/);
    assert.match(events.body, /event: host_stream\ndata: {"type":"ready"}\n\n/);
    assert.deepEqual(seen.map(call => call.url), ['/api/auth/web-login/begin', '/boot.js', '/boot.js', '/events?protocol=2']);
    for (const call of seen) {
      assert.equal(call.headers['x-cindy-host-instance'], undefined);
      assert.equal(call.headers.origin, undefined);
      assert.equal(call.headers.authorization, 'Bearer local-test');
    }
  });
});
