import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../', import.meta.url));
export const artwork = ['hero@2x', 'wordmark@2x', 'wordmark-dark@2x', 'slogan@2x', 'slogan-dark@2x'];
export const renderer = `<!doctype html><html><head><meta charset="utf-8"><title>Cindy</title>
<script type="module" crossorigin src="/app/cindy/assets/index-ABC.js"></script>
<link rel="modulepreload" crossorigin href="/app/cindy/assets/vendor-DEF.js">
<link rel="stylesheet" crossorigin href="/app/cindy/assets/index-ABC.css">
</head><body><div id="root"></div></body></html>`;

export function sandbox(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cindy-build-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = name => path.join(root, name);
  function write(name, body, mode) {
    fs.mkdirSync(path.dirname(file(name)), { recursive: true });
    fs.writeFileSync(file(name), body, { mode });
  }
  for (const name of ['scripts', 'upstream.lock', 'fpk', 'adapter', 'bridge', 'LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
    fs.cpSync(path.join(repo, name), file(name), { recursive: true });
  }
  // Capture the exact staged tree at the fnpack boundary without downloading tools.
  write('scripts/fnpack', `#!/bin/sh
set -eu
[ "$1" = build ] && [ "$2" = --directory ] || exit 2
tar -cf "$PWD/cindy.fpk" -C "$3" .
`, 0o755);
  write('build/cache/trimjs-web-app-0.6.0.js', 'export class TrimApp {}');
  write('bin/npm', '#!/bin/sh\nexit 1\n', 0o755); // Offline even with a cold cache.
  // Capture the complete machine command, stopping before any VM, container or download.
  write('scripts/lib/build-machine.sh', `cindy_free_gb() { echo 100; }
cindy_ensure_machine() { touch "$ROOT/machine-started"; }
cindy_run_in_machine() { printf '%s\\n' "$2" > "$ROOT/machine-command"; }
`);
  function run(script, arch, env = {}) {
    const result = spawnSync('bash', [file(`scripts/${script}.sh`), arch], {
      cwd: root, encoding: 'utf8', timeout: 15000,
      env: { PATH: `${file('bin')}:${process.env.PATH}`, HOME: root, TMPDIR: root, ...env },
    });
    if (result.error) throw result.error;
    assert.equal(result.signal, null, result.stderr);
    return result;
  }
  return { file, write, run };
}

export function buildPackage(t, { arch = 'amd64', login, html = renderer, image = 'png', release = { region: 'cn' }, omit, empty } = {}) {
  const { file, write, run } = sandbox(t);
  const web = 'cindy-host/resources/web';
  write('cindy-host/cindy-host', '#!/bin/sh\n');
  write('cindy-host/release.json', JSON.stringify(release));
  write('cindy-host/bin/node', 'fixture');
  write(`${web}/index.html`, html);
  write(`${web}/shim.js`, 'window.electronAPI = { base: window.__CINDY_BASE__ };');
  write(`${web}/assets/index-ABC.js`, 'import "./vendor-DEF.js";');
  write(`${web}/assets/vendor-DEF.js`, 'export const vendor = true;');
  write(`${web}/assets/index-ABC.css`, 'body { margin: 0 }');
  for (const name of artwork) write(`${web}/assets/${name}-hash.${image}`, `${name} ${image}`);
  if (omit) fs.unlinkSync(file(omit));
  if (empty) fs.writeFileSync(file(empty), '');
  fs.mkdirSync(file('build/host'));
  execFileSync('tar', ['-czf', file(`build/host/cindy-host-linux-${arch}.tar.gz`), '-C', file('.'), 'cindy-host']);
  const result = run('build-fpk', arch, { CINDY_FNOS_VERSION: '0.2.1', CINDY_FNOS_ADAPTER_LOGIN: login });
  const region = release.region ?? 'cn';
  const output = file(`build/fpk/cindy-0.2.1-${region}-${arch}.fpk`);
  return {
    ...result, output,
    unpack() {
      assert.equal(result.status, 0, result.stderr);
      fs.mkdirSync(file('package'));
      execFileSync('tar', ['-xf', output, '-C', file('package')]);
      return name => file(`package/${name}`);
    },
  };
}
