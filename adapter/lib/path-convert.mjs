// fnOS Open API (trim.file.path scope). Labels are for display only and
// must never replace the original path in a file operation.
import http from 'node:http';

const OPEN_API_SOCKET = '/var/run/trim_open_gateway_apiscope.socket';
const CONTROL = /[\x00-\x1F\x7F]/;

function isSafePath(value) {
  return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//')
    && !CONTROL.test(value) && !/\/\.{1,2}(?:\/|$)/.test(value);
}

function isLabel(value) {
  return typeof value === 'string' && value.trim() !== '' && !CONTROL.test(value);
}

export function formatDisplayPath(absPath, semanticPath) {
  return isLabel(semanticPath) ? semanticPath : absPath;
}

function post(socketPath, token, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const req = http.request({
      socketPath, method: 'POST', path: '/api/v1/trimapp',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
    }, res => {
      res.on('error', reject);
      if (res.statusCode !== 200) {
        res.destroy();
        resolve(null);
        return;
      }
      const chunks = [];
      let size = 0;
      res.on('data', chunk => {
        size += chunk.length;
        if (size > 64 * 1024) {
          res.destroy();
          resolve(null);
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    });
    req.on('error', reject);
    req.end(JSON.stringify(body));
  });
}

export function createPathConverter({
  socketPath = OPEN_API_SOCKET, env = process.env, timeoutMs = 1500, cacheSize = 128, ttlMs = 30_000,
} = {}) {
  const cache = new Map();
  let requestId = 0;

  async function convertPath(absPath, options = {}) {
    try {
      // Read credentials on every call. Never fall back to HTTP over TCP.
      const token = env.TRIM_API_TOKEN;
      if (!token || !isSafePath(socketPath) || !isSafePath(absPath)) return null;
      const appName = env.TRIM_APPNAME || 'cindy';
      const language = options.language || env.TRIM_SYS_LANGUAGE || 'zh-CN';
      if (typeof language !== 'string' || !language.trim() || CONTROL.test(language)) return null;

      // User IDs partition local results only. The Open API authenticates the app.
      const key = JSON.stringify([appName, options.userId, language, absPath]);
      const hit = cache.get(key);
      if (hit) {
        cache.delete(key);
        if (hit.expires > Date.now()) {
          cache.set(key, hit);
          return hit.label;
        }
      }

      const reqId = String(++requestId);
      const text = await post(socketPath, token, {
        reqId, req: 'trim.file.convertPath', appName, data: { path: [absPath], language },
      }, timeoutMs);
      if (!text) return null;
      const reply = JSON.parse(text);
      if (reply?.code !== 0) return null;
      if (reply.reqId != null && reply.reqId !== reqId) return null;
      const items = Array.isArray(reply.data)
        ? reply.data
        : reply.data?.status === 0 && Array.isArray(reply.data.result)
          ? reply.data.result
          : null;
      if (!items) return null;
      const label = items.find(item => item?.path === absPath)?.semanticPath;
      if (!isLabel(label)) return null;

      cache.set(key, { label, expires: Date.now() + ttlMs });
      if (cache.size > cacheSize) cache.delete(cache.keys().next().value);
      return label;
    } catch {
      return null;
    }
  }

  return { convertPath };
}
