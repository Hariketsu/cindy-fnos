import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { createPathConverter, formatDisplayPath } from '../lib/path-convert.mjs';
import { tempDir } from './helpers.mjs';

const file = '/vol1/1000/照片/旅行 #1.jpg';
const label = '存储空间1/admin 的文件/照片/旅行 #1.jpg';

function socketFor(t) {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return path.join(dir, 'api.sock');
}

async function gateway(t, respond = (res, reply) => res.end(JSON.stringify(reply))) {
  const socketPath = socketFor(t);
  const env = { TRIM_APPNAME: 'test-app', TRIM_API_TOKEN: 'test-only', TRIM_SYS_LANGUAGE: 'zh-CN' };
  const requests = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    req.setEncoding('utf8');
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    requests.push({ method: req.method, url: req.url, headers: req.headers, body: request });
    res.setHeader('content-type', 'application/json');
    respond(res, {
      reqId: request.reqId, code: 0, msg: '',
      data: { status: 0, result: [{ path: request.data.path[0], semanticPath: label }] },
    });
  });
  server.listen(socketPath);
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { env, requests, socketPath };
}

test('convertPath uses the fnOS HTTP socket, bearer and localized path array', async t => {
  const api = await gateway(t);
  const { convertPath } = createPathConverter(api);
  assert.equal(await convertPath(file, { userId: '1000' }), label);
  const [req] = api.requests;
  assert.equal(req.method, 'POST');
  assert.equal(req.url, '/api/v1/trimapp');
  assert.equal(req.headers.authorization, 'Bearer test-only');
  assert.equal(req.headers['content-type'], 'application/json');
  assert.equal(typeof req.body.reqId, 'string');
  assert.ok(req.body.reqId);
  assert.deepEqual(req.body, {
    reqId: req.body.reqId, req: 'trim.file.convertPath', appName: 'test-app',
    data: { path: [file], language: 'zh-CN' },
  });
  api.env.TRIM_API_TOKEN = 'rotated';
  api.env.TRIM_SYS_LANGUAGE = 'en-US';
  await convertPath('/vol1/1000');
  assert.equal(api.requests[1].headers.authorization, 'Bearer rotated');
  assert.equal(api.requests[1].body.data.language, 'en-US');
  delete api.env.TRIM_SYS_LANGUAGE;
  delete api.env.TRIM_APPNAME;
  await convertPath('/vol1');
  assert.equal(api.requests[2].body.appName, 'cindy');
  assert.equal(api.requests[2].body.data.language, 'zh-CN');
  delete api.env.TRIM_API_TOKEN;
  assert.equal(await convertPath('/vol1'), null);
});

test('invalid paths and absent credentials never reach the gateway', async t => {
  const api = await gateway(t);
  const { convertPath } = createPathConverter(api);
  for (const input of [null, 1, {}, '', 'relative', '//server/share', '/vol1/../etc', '/vol1/..', '/./file', '/a\0b', '/a\nb']) {
    assert.equal(await convertPath(input), null);
  }
  delete api.env.TRIM_API_TOKEN;
  assert.equal(await convertPath(file), null);
  assert.equal(api.requests.length, 0);
});

test('missing or disabled socket returns null without sending credentials over TCP', async t => {
  for (const socketPath of [socketFor(t), '']) {
    const { convertPath } = createPathConverter({ socketPath, env: { TRIM_API_TOKEN: 'test-only' } });
    assert.equal(await convertPath(file), null);
  }
});

test('rejects HTTP, business and conversion failures, malformed or mismatched results, and retries', async t => {
  const failures = [
    (res, reply) => { res.statusCode = 403; return reply; },
    (_, reply) => ({ ...reply, reqId: 'wrong-id' }),
    (_, reply) => ({ ...reply, code: 200003 }),
    (_, reply) => ({ ...reply, data: { ...reply.data, status: 1 } }),
    () => ({ code: 0, data: { status: 0 } }),
    () => ({ code: 0, data: { status: 0, result: [{ path: '/other', semanticPath: label }] } }),
    () => ({ code: 0, data: { status: 0, result: [{ path: file, semanticPath: ' ' }] } }),
    () => null,
  ];
  const api = await gateway(t, (res, reply) => {
    const fail = failures[api.requests.length - 1];
    const body = fail ? fail(res, reply) : reply;
    res.end(body ? JSON.stringify(body) : 'not JSON');
  });
  const { convertPath } = createPathConverter(api);
  for (let i = 0; i < failures.length; i++) assert.equal(await convertPath(file), null);
  assert.equal(await convertPath(file), label);
  assert.equal(api.requests.length, failures.length + 1);
});

test('a stalled response body is aborted by the deadline', { timeout: 3000 }, async t => {
  const api = await gateway(t, res => res.write('{'));
  const { convertPath } = createPathConverter({ ...api, timeoutMs: 100 });
  assert.equal(await convertPath(file), null);
  assert.equal(api.requests.length, 1);
});

test('a dropped connection or oversized response cannot break the next conversion', async t => {
  const api = await gateway(t, (res, reply) => {
    if (api.requests.length === 1) return res.destroy();
    if (api.requests.length === 2) reply.msg = 'x'.repeat(128 * 1024);
    res.end(JSON.stringify(reply));
  });
  const { convertPath } = createPathConverter(api);
  assert.equal(await convertPath(file), null);
  assert.equal(await convertPath(file), null);
  assert.equal(await convertPath(file), label);
});

test('cache hits are scoped to the caller and current display language', async t => {
  const api = await gateway(t);
  const { convertPath } = createPathConverter(api);
  const options = { userId: '1000', language: 'en-US' };
  assert.equal(await convertPath(file, options), label);
  assert.equal(await convertPath(file, options), label);
  await convertPath(file, { ...options, userId: '1001' });
  await convertPath(file, { ...options, language: 'zh-CN' });
  assert.deepEqual(api.requests.map(r => r.body.data.language), ['en-US', 'en-US', 'zh-CN']);
});

test('cache evicts the least recently used path and expires even frequently read labels', async t => {
  const api = await gateway(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const { convertPath } = createPathConverter({ ...api, cacheSize: 2, ttlMs: 1000 });
  for (const name of ['/a', '/b', '/a', '/c', '/a', '/b']) await convertPath(name);
  now += 999;
  await convertPath('/a');
  now++;
  await convertPath('/a');
  assert.deepEqual(api.requests.map(r => r.body.data.path[0]), ['/a', '/b', '/c', '/b', '/a']);
});

test('convertPath accepts direct-array data responses returned by fnOS 1.2 gateway', async t => {
  const api = await gateway(t, (res, _reply) => {
    const target = api.requests.at(-1).body.data.path[0];
    res.end(JSON.stringify({ code: 0, data: [{ path: target, semanticPath: label }], msg: '' }));
  });
  const { convertPath } = createPathConverter(api);
  assert.equal(await convertPath(file, { userId: '1000' }), label);
});

test('formatDisplayPath uses a valid label or keeps the literal path', () => {
  assert.equal(formatDisplayPath(file, label), label);
  assert.equal(formatDisplayPath(file, null), file);
  assert.equal(formatDisplayPath(file, '\n'), file);
  assert.equal(formatDisplayPath('/vol7/@appshare/unknown'), '/vol7/@appshare/unknown');
});
