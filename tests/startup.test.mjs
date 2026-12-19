import { execFile } from 'node:child_process';
import { describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { startFakeHost } from '../adapter/test/helpers.mjs';

const script = fileURLToPath(new URL('./startup.test.sh', import.meta.url));

describe('cmd/main start', { concurrency: 4 }, () => {
  for (const scenario of ['host-exit', 'bind-error', 'retry-bind-error', 'data-dir',
    'key-missing', 'key-empty', 'key-create', 'key-blank', 'key-symlink',
    'endpoint-timeout', 'socket-timeout', 'delayed-endpoint']) {
    test(scenario, async t => {
      const host = await startFakeHost({ token: 'fixture-token' });
      t.after(() => host.close());
      await promisify(execFile)('bash', [script, scenario], {
        timeout: 40000,
        env: { ...process.env, NODE: process.execPath, HOST_PORT: String(host.port) },
      });
    });
  }
});
