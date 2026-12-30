import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createAdapter, injectIndex } from '../lib/adapter.mjs';
import { ROUTES, matchRoute } from '../lib/routes.mjs';
import { request, startFakeHost, tempDir, GATEWAY_HEADERS } from './helpers.mjs';

const PREFIX = '/app/cindy';

function parsePolicy(raw) {
  const entries = raw.split(';').map(d => d.trim()).filter(Boolean).map(d => d.split(/\s+/));
  const csp = Object.fromEntries(entries.map(([name, ...values]) => [name, values.join(' ')]));
  assert.equal(entries.length, Object.keys(csp).length, 'duplicate directives are ignored by browsers');
  return csp;
}

function policy(res) {
  const all = res.headers['content-security-policy'].split(/,\s*/);
  const csp = parsePolicy(all[0]);
  assert.equal(csp['default-src'], "'none'");
  assert.equal(csp['frame-ancestors'], "'self'");
  assert.equal(csp['object-src'], "'none'");
  assert.equal(csp['base-uri'], "'self'");
  assert.equal(csp['form-action'], "'self'");
  assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
  for (const hostPolicy of all.slice(1)) {
    assert.doesNotMatch(hostPolicy, /\bframe-ancestors\b/i, 'Host frame-ancestors must never block fnOS iframe');
  }
  return csp;
}

function adapterPagePolicy(res, scripted = false) {
  const csp = policy(res);
  const nonce = res.body.match(/<style nonce="([\w+/=]+)">/)?.[1];
  assert.ok(nonce && Buffer.from(nonce, 'base64').length >= 16);
  assert.equal(csp['style-src'], `'nonce-${nonce}'`);
  assert.equal(csp['script-src'], scripted ? `'nonce-${nonce}'` : "'none'");
  if (scripted) assert.ok(res.body.includes(`<script nonce="${nonce}">`));
  else assert.doesNotMatch(res.body, /<script\b/);
  assert.equal(csp['img-src'], "'self'");
  assert.equal(csp['connect-src'], "'self'");
  return nonce;
}

test('injection rewrites /boot.js and /shim.js, injects external base before both, preserves nonce/defer, and is idempotent', () => {
  const boot = '<script nonce="abc" src="/boot.js?v=214"></script>';
  const other = `<script data-example=' src="/shim.js" src="/boot.js"' src="${PREFIX}/assets/app.js"></script>`;
  const shim = '<script defer nonce="abc" src="/shim.js"></script>';
  const inject = html => injectIndex(html, PREFIX, ['/_fnos/fnos-bridge.js']);

  // Standard v0.1.214 Host layout: /boot.js followed by /shim.js, no inline scripts injected.
  const comment = '<!-- <script src="/boot.js"></script><script src="/shim.js"></script> -->';
  const html = inject(`${comment}${boot}${other}${shim}`);
  const expectedBase = `<script nonce="abc" src="${PREFIX}/_fnos/base.js"></script>`;
  assert.ok(html.startsWith(comment + expectedBase + boot.replace('/boot.js', `${PREFIX}/boot.js`) + other + shim.replace('/shim.js', `${PREFIX}/shim.js`)), html);
  assert.doesNotMatch(html, /window\.__CINDY_BASE__/);
  const extra = html.slice(html.lastIndexOf('<script'));
  assert.match(extra, /\bdefer\b/);
  assert.match(extra, /nonce="abc"/);
  assert.ok(extra.includes(`src="${PREFIX}/_fnos/fnos-bridge.js"`));
  assert.equal(inject(html), html);

  // Shim-only layout still gets an external base script before /shim.js (never inline).
  const shimOnly = inject(shim);
  assert.match(shimOnly, new RegExp(`<script nonce="abc" defer src="${PREFIX}/_fnos/base\\.js"></script>`));
  assert.doesNotMatch(shimOnly, /window\.__CINDY_BASE__/);
  assert.equal(inject(shimOnly), shimOnly);

  // An existing Host base script (external or inline) is preserved without duplicating /_fnos/base.js.
  const existingBase = `<script nonce="abc" src="${PREFIX}/_fnos/base.js"></script>`;
  assert.equal(inject(existingBase + boot + shim).split('/_fnos/base.js').length, 2);
  const inlineBase = `<script nonce="abc">window.__CINDY_BASE__ = '${PREFIX}';</script>`;
  assert.ok(!inject(inlineBase + boot + shim).includes('/_fnos/base.js'));
});

test('ROUTES explicitly includes GET/HEAD /boot.js and rejects POST /boot.js', () => {
  assert.ok(ROUTES.some(r => r.exact === '/boot.js' && r.methods.includes('GET') && r.methods.includes('HEAD')));
  assert.ok(matchRoute('GET', '/boot.js'));
  assert.ok(matchRoute('HEAD', '/boot.js'));
  assert.equal(matchRoute('POST', '/boot.js'), null);
});

async function startAdapter(options) {
  const dir = tempDir();
  const socketPath = path.join(dir, 'app.sock');
  const adapter = createAdapter({ socketPath, prefix: PREFIX, log: false, warn: () => {}, ...options });
  await adapter.listen();
  return { adapter, socketPath, close: () => adapter.close(0) };
}

describe('adapter with a fixed Host port', () => {
  let host, ctx, dataDir;
  before(async () => {
    dataDir = tempDir();
    fs.writeFileSync(path.join(dataDir, 'host-api-token'), 'token-1\n', { mode: 0o600 });
    host = await startFakeHost({ token: 'token-1' });
    ctx = await startAdapter({ dataDir, hostPort: host.port });
  });
  after(async () => { await ctx.close(); await host.close(); });

  const seenPaths = () => host.seen.map(s => s.path);

  test('strips the prefix with and without trailing slash, and accepts unprefixed paths', async () => {
    for (const p of [`${PREFIX}/health`, '/health']) {
      const res = await request(ctx.socketPath, { path: p });
      assert.equal(res.status, 200, p);
    }
    host.seen.length = 0;
    for (const p of [PREFIX, `${PREFIX}/`, '/']) {
      const res = await request(ctx.socketPath, { path: p });
      assert.equal(res.status, 200, p);
    }
    assert.deepEqual(seenPaths(), ['/', '/', '/']);
  });

  test('non-admin gets the 403 page and nothing reaches the Host', async () => {
    host.seen.length = 0;
    const res = await request(ctx.socketPath, { path: `${PREFIX}/`, headers: { 'x-trim-isadmin': 'false' } });
    assert.equal(res.status, 403);
    assert.match(res.headers['content-type'], /text\/html/);
    assert.match(res.body, /仅飞牛管理员可以使用 Cindy/);
    adapterPagePolicy(res);
    assert.equal(host.seen.length, 0);
  });

  test('missing X-Trim-Userid gets 403', async () => {
    const { 'x-trim-userid': _, ...headers } = GATEWAY_HEADERS;
    const res = await request(ctx.socketPath, { path: `${PREFIX}/`, headers, gateway: false });
    assert.equal(res.status, 403);
  });

  test('gateway-shaped POST is accepted by the Host with rewritten Host/Origin and bearer', async () => {
    host.seen.length = 0;
    const res = await request(ctx.socketPath, {
      method: 'POST', path: `${PREFIX}/api/echo`, body: '{"x":1}',
      headers: { origin: 'http://192.0.2.10:5666', 'content-type': 'application/json', cookie: 'language=zh', authorization: 'Bearer evil', 'x-cindy-host-instance': 'i' },
    });
    assert.equal(res.status, 200, res.body);
    const echo = JSON.parse(res.body);
    assert.equal(echo.body, '{"x":1}');
    assert.equal(echo.headers.host, `127.0.0.1:${host.port}`);
    assert.equal(echo.headers.origin, undefined);
    assert.equal(echo.headers.cookie, undefined);
    assert.equal(echo.headers['x-cindy-host-instance'], undefined);
    assert.equal(echo.headers['x-forwarded-proto'], 'http');
    assert.ok(!Object.keys(echo.headers).some(h => h.startsWith('x-trim-')));
    assert.equal(echo.headers.authorization, 'Bearer token-1');
  });

  test('cross-origin POST is rejected before the Host', async () => {
    host.seen.length = 0;
    const res = await request(ctx.socketPath, { method: 'POST', path: `${PREFIX}/api/echo`, body: '{}', headers: { origin: 'http://evil.example' } });
    assert.equal(res.status, 403);
    assert.equal(host.seen.length, 0);
  });

  for (const [proto, gateway, standard] of [['http', 5666, 80], ['https', 5667, 443]]) {
    const origin = `${proto}://nas.example`;
    async function check(status, source, headers = {}) {
      host.seen.length = 0;
      const res = await request(ctx.socketPath, {
        method: 'POST', path: `${PREFIX}/api/echo`, body: '{}',
        headers: { host: 'NAS.example', 'x-forwarded-proto': proto, origin: source, ...headers },
      });
      assert.equal(res.status, status, JSON.stringify({ source, headers }));
      if (status === 403) {
        assert.deepEqual(JSON.parse(res.body), { error: 'origin_not_allowed' });
        assert.equal(host.seen.length, 0);
      } else {
        assert.equal(host.seen[0].headers['x-forwarded-proto'], proto);
        assert.equal(host.seen[0].headers['x-forwarded-host'], undefined);
      }
    }

    test(`${proto} with a stripped Host port accepts only the matching gateway and default ports`, async () => {
      await check(200, `${origin}:${gateway}`);
      await check(200, origin);
      await check(200, `${origin}:${standard}`);
      await check(403, `${origin}:9999`);
      await check(403, `${origin}:${proto === 'http' ? 5667 : 5666}`);
      await check(403, `${proto === 'http' ? 'https' : 'http'}://nas.example`);
      await check(403, origin, { 'sec-fetch-site': 'same-site' });
    });

    test(`${proto} normalizes explicit default ports and respects an explicit Host port`, async () => {
      const host = `nas.example:${standard}`;
      await check(200, origin, { host });
      await check(200, `${origin}:${standard}`, { host });
      await check(403, `${origin}:${gateway}`, { host });
      await check(403, origin, { host: `nas.example:${gateway}` });
      await check(200, `${origin}:8080`, { host: 'nas.example:8080', 'sec-fetch-site': 'same-origin' });
      await check(200, `${proto}://[::1]:${gateway}`, { host: `[::1]:${gateway}` });
      await check(403, `${proto}://[::1]:9999`, { host: `[::1]:${gateway}` });
    });

    test(`${proto} X-Forwarded-Host can narrow the accepted origin but cannot override Host`, async () => {
      const forwarded = { 'x-forwarded-host': `nas.example:${gateway}` };
      await check(200, `${origin}:${gateway}`, forwarded);
      await check(403, origin, forwarded);
      await check(403, `${origin}:${gateway}`, { ...forwarded, host: `nas.example:${standard}` });
      await check(403, `${origin}:9999`, { 'x-forwarded-host': 'nas.example:9999' });
      await check(403, origin, { 'x-forwarded-host': 'other.example' });
      await check(403, origin, { 'x-forwarded-host': 'nas.example, other.example' });
    });

    test(`${proto} rejects malformed Origin and ambiguous forwarded protocol`, async () => {
      for (const source of [`${origin}/path`, `${proto}://user@nas.example`, `${origin}?a`, 'null']) {
        await check(403, source);
      }
      await check(403, origin, { 'x-forwarded-proto': '' });
      await check(403, origin, { 'x-forwarded-proto': 'https, http' });
    });
  }

  test('denied routes never reach the Host', async () => {
    host.seen.length = 0;
    const cases = [
      ['POST', `${PREFIX}/control/stop`], ['POST', `${PREFIX}/web/pair`], ['POST', `${PREFIX}/web/session`],
      ['GET', `${PREFIX}/connect`], ['GET', `${PREFIX}/connect.js`], ['POST', `${PREFIX}/logout`],
      ['GET', `${PREFIX}/sessions`], ['GET', `${PREFIX}/me`], ['GET', `${PREFIX}/plugins`],
      ['GET', `${PREFIX}/../control/stop`], ['GET', `${PREFIX}/%2e%2e/control/stop`], ['DELETE', `${PREFIX}/api/x`],
      ['GET', `${PREFIX}/api/x`], ['GET', '/control/platform/socket'],
    ];
    for (const [method, p] of cases) {
      const res = await request(ctx.socketPath, { method, path: p });
      assert.equal(res.status, 404, `${method} ${p}`);
    }
    assert.equal(host.seen.length, 0);
  });

  test('WebSocket upgrades are rejected without reaching the Host', async () => {
    host.seen.length = 0;
    const status = await new Promise((resolve, reject) => {
      const req = http.request({ socketPath: ctx.socketPath, path: `${PREFIX}/control/platform/socket`,
        headers: { ...GATEWAY_HEADERS, connection: 'Upgrade', upgrade: 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==' } });
      req.on('response', res => { res.resume(); resolve(res.statusCode); });
      req.on('upgrade', () => resolve(101));
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 404);
    assert.equal(host.seen.length, 0);
  });

  test('replaces XFO/CSP, strips Set-Cookie, keeps redirects under the prefix', async () => {
    const res = await request(ctx.socketPath, { path: `${PREFIX}/assets/app.js` });
    assert.equal(res.status, 200);
    assert.equal(policy(res)['script-src'], "'self'");
    assert.equal(res.headers['set-cookie'], undefined);
    const moved = await request(ctx.socketPath, { path: `${PREFIX}/assets/moved.js` });
    assert.equal(moved.status, 302);
    assert.equal(moved.headers.location, `${PREFIX}/assets/app.js`);
  });

  test('renderer CSP disallows inline scripts, strips Host frame-ancestors none, and permits wasm and blob fetches', async () => {
    const res = await request(ctx.socketPath, { path: `${PREFIX}/index.html` });
    assert.equal(res.status, 200);
    assert.ok(res.body.includes(`<script src="${PREFIX}/_fnos/base.js"></script><script src="${PREFIX}/boot.js"></script><script src="${PREFIX}/shim.js"></script>`), res.body);
    assert.doesNotMatch(res.body, /<script(?![^>]*\bsrc=)/i, 'index.html must not contain inline scripts under HOST_WEB_APP_CSP');
    const csp = policy(res);
    assert.equal(csp['script-src'], "'self' 'wasm-unsafe-eval'");
    assert.equal(csp['script-src-attr'], "'none'");
    assert.equal(csp['style-src'], "'self' 'unsafe-inline'");
    assert.equal(csp['img-src'], "'self' data: blob: https:");
    assert.equal(csp['font-src'], "'self' data:");
    assert.equal(csp['worker-src'], "'self' blob:");
    assert.equal(csp['frame-src'], "'self' blob:");
    assert.equal(csp['connect-src'], "'self' blob:");
    assert.equal(res.headers['content-security-policy'].match(/frame-ancestors/gi)?.length, 1);
  });

  test('serves /_fnos/base.js with strict script headers and admin gate, and proxies /boot.js with Sec-Fetch-Site', async () => {
    const baseRes = await request(ctx.socketPath, { path: `${PREFIX}/_fnos/base.js` });
    assert.equal(baseRes.status, 200);
    assert.equal(baseRes.headers['content-type'], 'application/javascript; charset=utf-8');
    assert.equal(baseRes.headers['x-content-type-options'], 'nosniff');
    assert.equal(baseRes.headers['cache-control'], 'no-store');
    assert.equal(baseRes.headers['cross-origin-resource-policy'], 'same-origin');
    assert.equal(baseRes.body, `window.__CINDY_BASE__="${PREFIX}";\n`);

    const baseHead = await request(ctx.socketPath, { method: 'HEAD', path: `${PREFIX}/_fnos/base.js` });
    assert.equal(baseHead.status, 200);
    assert.equal(baseHead.body, '');
    assert.equal(Number(baseHead.headers['content-length']), Buffer.byteLength(baseRes.body));

    assert.equal((await request(ctx.socketPath, { path: `${PREFIX}/_fnos/base.js`, headers: { 'x-trim-isadmin': 'false' } })).status, 403);
    assert.equal((await request(ctx.socketPath, { method: 'POST', path: `${PREFIX}/_fnos/base.js`, body: '' })).status, 404);

    host.seen.length = 0;
    const bootRes = await request(ctx.socketPath, { path: `${PREFIX}/boot.js`, headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(bootRes.status, 200);
    assert.match(bootRes.headers['content-type'], /javascript/);
    assert.equal(bootRes.headers['cross-origin-resource-policy'], 'same-origin');
    assert.match(bootRes.body, /^window\.__cindyBoot=/);
    assert.equal(host.seen[0].path, '/boot.js');
    assert.equal(host.seen[0].headers['sec-fetch-site'], 'same-origin');
    assert.equal(host.seen[0].headers.authorization, 'Bearer token-1');

    const bootHead = await request(ctx.socketPath, { method: 'HEAD', path: `${PREFIX}/boot.js`, headers: { 'sec-fetch-site': 'same-origin' } });
    assert.equal(bootHead.status, 200);
    assert.equal(bootHead.body, '');

    const crossSiteBoot = await request(ctx.socketPath, { path: `${PREFIX}/boot.js`, headers: { 'sec-fetch-site': 'cross-site' } });
    assert.equal(crossSiteBoot.status, 403);
  });

  test('proxied API responses do not grant inline script execution', async () => {
    const res = await request(ctx.socketPath, { method: 'POST', path: `${PREFIX}/api/echo`, body: '{}' });
    assert.equal(res.status, 200);
    const csp = policy(res);
    assert.equal(csp['script-src'], "'self'");
    assert.equal(csp['connect-src'], "'self'");
  });

  test('Host restrictions still apply alongside the Adapter policy except for frame ancestry', async () => {
    host.server.prependOnceListener('request', (_, res) => {
      res.setHeader('content-security-policy', ["default-src 'none'; frame-ancestors 'none'", "FRAME-ANCESTORS *; sandbox"]);
    });
    const res = await request(ctx.socketPath, { path: `${PREFIX}/assets/app.js` });
    const policies = res.headers['content-security-policy'].split(/,\s*/);
    assert.ok(policies.includes("default-src 'none'"));
    assert.ok(policies.includes('sandbox'));
    assert.ok(policies.some(p => p.includes("object-src 'none'") && p.includes("frame-ancestors 'self'")));
    assert.equal(res.headers['content-security-policy'].match(/frame-ancestors/gi)?.length, 1);
  });

  for (const url of ['login', 'handoff?path=/vol1/note.md']) {
    test(`Adapter ${url} uses fresh, matching script and style nonces`, async t => {
      const local = await startAdapter({ dataDir, loginCommand: 'unused' });
      t.after(local.close);
      const get = () => request(local.socketPath, { path: `${PREFIX}/_fnos/${url}` });
      const first = await get();
      assert.equal(first.status, 200);
      assert.notEqual(adapterPagePolicy(first, true), adapterPagePolicy(await get(), true));
    });
  }

  test('invalid handoff disallows scripts', async () => {
    const res = await request(ctx.socketPath, { path: `${PREFIX}/_fnos/handoff?path=invalid` });
    assert.equal(res.status, 400);
    adapterPagePolicy(res);
  });

  test('injects external base and prefixed boot and shim into index.html', async () => {
    const res = await request(ctx.socketPath, { path: `${PREFIX}/`, headers: { accept: 'text/html' } });
    assert.equal(res.status, 200);
    assert.ok(res.body.includes(`<script src="${PREFIX}/_fnos/base.js"></script><script src="${PREFIX}/boot.js"></script><script src="${PREFIX}/shim.js"></script>`), res.body);
    assert.ok(!res.body.includes('src="/boot.js"'));
    assert.ok(!res.body.includes('src="/shim.js"'));
    assert.equal(Number(res.headers['content-length']), Buffer.byteLength(res.body));
    assert.equal(res.headers['set-cookie'], undefined);
    assert.equal(res.headers['x-frame-options'], 'SAMEORIGIN');
  });

  test('injects fnos-bridge and serves bridge scripts when bridgeDir is populated', async () => {
    const bridgeDir = tempDir();
    fs.writeFileSync(path.join(bridgeDir, 'fnos-bridge.js'), 'window.__bridgeLoaded=true;');
    fs.writeFileSync(path.join(bridgeDir, 'sdk.js'), 'export class TrimApp {}');
    fs.writeFileSync(path.join(bridgeDir, 'secret.js'), 'nope');
    const bCtx = await startAdapter({ dataDir, hostPort: host.port, bridgeDir });
    try {
      const idx = await request(bCtx.socketPath, { path: `${PREFIX}/`, headers: { accept: 'text/html' } });
      assert.equal(idx.status, 200);
      assert.ok(idx.body.includes(`<script src="${PREFIX}/shim.js"></script><script src="${PREFIX}/_fnos/fnos-bridge.js"></script>`), idx.body);
      const bridgeRes = await request(bCtx.socketPath, { path: `${PREFIX}/_fnos/fnos-bridge.js` });
      assert.equal(bridgeRes.status, 200);
      assert.match(bridgeRes.headers['content-type'], /text\/javascript/);
      assert.equal(bridgeRes.body, 'window.__bridgeLoaded=true;');
      const sdkRes = await request(bCtx.socketPath, { path: `${PREFIX}/_fnos/sdk.js` });
      assert.equal(sdkRes.status, 200);
      assert.equal((await request(bCtx.socketPath, { path: `${PREFIX}/_fnos/secret.js` })).status, 404);
    } finally { await bCtx.close(); }
  });

  test('SSE events arrive incrementally', async () => {
    const start = Date.now();
    const times = await new Promise((resolve, reject) => {
      const stamps = [];
      const req = http.request({ socketPath: ctx.socketPath, path: `${PREFIX}/events?protocol=2`, headers: GATEWAY_HEADERS }, res => {
        assert.equal(res.headers['content-type'], 'text/event-stream; charset=utf-8');
        let buf = '';
        res.setEncoding('utf8');
        res.on('data', chunk => {
          buf += chunk;
          for (const _ of buf.matchAll(/^data: /gm)) stamps.push(Date.now() - start);
          buf = buf.replace(/^data: /gm, '');
        });
        res.on('end', () => resolve({ stamps, end: Date.now() - start }));
      });
      req.on('error', reject);
      req.end();
    });
    assert.equal(times.stamps.length, 5);
    assert.ok(times.stamps[0] < 600, `first event at ${times.stamps[0]}ms`);
    assert.ok(times.end - times.stamps[0] >= 600, `first ${times.stamps[0]}ms, end ${times.end}ms`);
  });

  test('client abort closes the upstream SSE request', async () => {
    const closed = new Promise(resolve => host.server.once('request', req => req.on('close', resolve)));
    await new Promise((resolve, reject) => {
      const req = http.request({ socketPath: ctx.socketPath, path: `${PREFIX}/events`, headers: GATEWAY_HEADERS }, res => {
        res.once('data', () => { req.destroy(); resolve(); });
      });
      req.on('error', () => {});
      req.end();
      setTimeout(() => reject(new Error('no data')), 1000);
    });
    await closed;
  });

  test('re-reads the token after a 401 and retries GET', async () => {
    host.token = 'token-2';
    fs.writeFileSync(path.join(dataDir, 'host-api-token'), 'token-2\n');
    host.seen.length = 0;
    const res = await request(ctx.socketPath, { path: `${PREFIX}/assets/app.js` });
    assert.equal(res.status, 200);
    // First attempt used the cached (stale) token and got 401; the retry used the new one.
    assert.deepEqual(host.seen.map(s => s.headers.authorization), ['Bearer token-1', 'Bearer token-2']);
  });

  test('host_stopping becomes the 503 page for navigations and JSON for API calls', async () => {
    host.stopping = true;
    try {
      const page = await request(ctx.socketPath, { path: `${PREFIX}/`, headers: { accept: 'text/html,*/*' } });
      assert.equal(page.status, 503);
      assert.match(page.body, /Cindy 正在启动或暂时不可用/);
      adapterPagePolicy(page);
      const api = await request(ctx.socketPath, { method: 'POST', path: `${PREFIX}/api/echo`, body: '{}', headers: { accept: 'application/json' } });
      assert.equal(api.status, 503);
      assert.deepEqual(JSON.parse(api.body), { error: 'host_unavailable' });
    } finally { host.stopping = false; }
  });
});

describe('Host down and endpoint discovery', () => {
  test('connection refused gives 503 HTML vs JSON without leaking details', async () => {
    const dataDir = tempDir();
    fs.writeFileSync(path.join(dataDir, 'host-api-token'), 'secret-token');
    const dead = await startFakeHost({ token: 'x' });
    const port = dead.port;
    await dead.close();
    const ctx = await startAdapter({ dataDir, hostPort: port });
    try {
      const page = await request(ctx.socketPath, { path: `${PREFIX}/`, headers: { accept: 'text/html' } });
      assert.equal(page.status, 503);
      assert.match(page.headers['content-type'], /text\/html/);
      const api = await request(ctx.socketPath, { method: 'POST', path: `${PREFIX}/api/x`, body: '{}' });
      assert.equal(api.status, 503);
      assert.deepEqual(JSON.parse(api.body), { error: 'host_unavailable' });
      for (const r of [page, api]) {
        assert.ok(!r.body.includes('secret-token') && !r.body.includes('ECONNREFUSED') && !r.body.includes(String(port)));
      }
    } finally { await ctx.close(); }
  });

  test('discovers the port from host-endpoint.json and re-discovers after a restart', async () => {
    const dataDir = tempDir();
    const writeEndpoint = (record) => fs.writeFileSync(path.join(dataDir, 'host-endpoint.json'), JSON.stringify(record));
    fs.writeFileSync(path.join(dataDir, 'host-api-token'), 'a');
    const ctx = await startAdapter({ dataDir });
    const first = await startFakeHost({ token: 'a' });
    try {
      // Missing file: Host unavailable.
      assert.equal((await request(ctx.socketPath, { path: `${PREFIX}/health` })).status, 503);
      // Invalid file (wrong host): still unavailable.
      writeEndpoint({ baseUrl: `http://192.0.2.1:${first.port}`, pid: 1 });
      assert.equal((await request(ctx.socketPath, { path: `${PREFIX}/health` })).status, 503);

      writeEndpoint({ baseUrl: `http://127.0.0.1:${first.port}`, pid: 100, instanceId: 'one' });
      let res = await request(ctx.socketPath, { method: 'POST', path: `${PREFIX}/api/echo`, body: '{}', headers: { origin: 'http://192.0.2.10:5666' } });
      assert.equal(res.status, 200, res.body);
      assert.equal(JSON.parse(res.body).headers.host, `127.0.0.1:${first.port}`);

      // Host restarts on a new port with a new token.
      await first.close();
      const second = await startFakeHost({ token: 'b' });
      try {
        fs.writeFileSync(path.join(dataDir, 'host-api-token'), 'b');
        writeEndpoint({ baseUrl: `http://127.0.0.1:${second.port}`, pid: 101, instanceId: 'two' });
        res = await request(ctx.socketPath, { method: 'POST', path: `${PREFIX}/api/echo`, body: '{"y":2}', headers: { origin: 'http://192.0.2.10:5666' } });
        assert.equal(res.status, 200, res.body);
        const echo = JSON.parse(res.body);
        assert.equal(echo.body, '{"y":2}');
        assert.equal(echo.headers.host, `127.0.0.1:${second.port}`);
        assert.equal(echo.headers.authorization, 'Bearer b');
      } finally { await second.close(); }
    } finally { await ctx.close(); }
  });

  test('serves /_fnos/path-label and uses pathConverter for /_fnos/handoff', async () => {
    const calls = [];
    const pathConverter = {
      async convertPath(absPath, opts) {
        calls.push({ absPath, opts });
        if (absPath === '/vol1/1000/docs/plan.md') return '存储空间 1/docs/plan.md';
        return null;
      },
    };
    const ctx = await startAdapter({ hostPort: 1, pathConverter });
    try {
      const ok = await request(ctx.socketPath, {
        path: `${PREFIX}/_fnos/path-label?path=${encodeURIComponent('/vol1/1000/docs/plan.md')}&language=zh-CN`,
      });
      assert.equal(ok.status, 200);
      assert.deepEqual(JSON.parse(ok.body), { label: '存储空间 1/docs/plan.md' });
      assert.deepEqual(calls[0], { absPath: '/vol1/1000/docs/plan.md', opts: { userId: '1000', language: 'zh-CN' } });

      const fallback = await request(ctx.socketPath, {
        path: `${PREFIX}/_fnos/path-label?path=${encodeURIComponent('/vol1/1000/other.txt')}`,
      });
      assert.equal(fallback.status, 200);
      assert.deepEqual(JSON.parse(fallback.body), { label: '/vol1/1000/other.txt' });

      const bad = await request(ctx.socketPath, { path: `${PREFIX}/_fnos/path-label?path=../etc/passwd` });
      assert.equal(bad.status, 400);

      const nonAdmin = await request(ctx.socketPath, {
        path: `${PREFIX}/_fnos/path-label?path=/vol1/1000/docs/plan.md`,
        headers: { 'x-trim-isadmin': 'false' },
      });
      assert.equal(nonAdmin.status, 403);

      const handoff = await request(ctx.socketPath, {
        path: `${PREFIX}/_fnos/handoff?path=${encodeURIComponent('/vol1/1000/docs/plan.md')}`,
      });
      assert.equal(handoff.status, 200);
      assert.match(handoff.body, /存储空间 1\/docs\/plan\.md/);
    } finally { await ctx.close(); }
  });
});
