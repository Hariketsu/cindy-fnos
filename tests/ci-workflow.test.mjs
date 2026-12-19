import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

function workflow(name) {
  const input = read(`.github/workflows/${name}.yml`);
  const parsed = spawnSync('python3', ['-c', `
import json, sys
try:
    import yaml
except ModuleNotFoundError:
    sys.exit(42)
print(json.dumps(yaml.safe_load(sys.stdin)))
`], { input, encoding: 'utf8' });
  // macOS ships Ruby's YAML parser but may not have PyYAML.
  if (parsed.status === 42) {
    return JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e', 'puts JSON.generate(YAML.safe_load(STDIN.read))'], { input }));
  }
  assert.equal(parsed.status, 0, parsed.stderr);
  return JSON.parse(parsed.stdout);
}

const ci = workflow('ci');
const release = workflow('release');
const { verify, build, release: publish } = release.jobs;
const step = (job, text) => job.steps.find(s => s.run?.includes(text));
const action = (job, name) => job.steps.find(s => s.uses?.startsWith(`actions/${name}@`));

function temporaryDirectory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cindy-ci-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(script, cwd, env = {}) {
  const result = spawnSync('bash', ['-eo', 'pipefail', '-c', script], {
    cwd, env: { PATH: process.env.PATH, ...env }, encoding: 'utf8', timeout: 10000,
  });
  if (result.error) throw result.error;
  return result;
}

test('workflows parse, limit triggers and grant write access only to the release job', () => {
  assert.deepEqual(ci.on, { push: { branches: ['main'] }, pull_request: null, workflow_dispatch: null });
  assert.equal(ci.concurrency['cancel-in-progress'], true);
  assert.match(ci.concurrency.group, /\$\{\{ github\.ref \}\}/);
  assert.deepEqual(Object.keys(release.on).sort(), ['push', 'workflow_dispatch']);
  assert.deepEqual(release.on.push.tags, ['v*']);
  const { version, region, publish_release } = release.on.workflow_dispatch.inputs;
  assert.equal(version.type, 'string');
  assert.equal(version.required, false);
  assert.deepEqual(region.options, ['cn', 'global']);
  assert.equal(region.default, 'cn');
  assert.equal(publish_release.type, 'boolean');
  assert.equal(publish_release.default, false);
  for (const workflow of [ci, release]) {
    assert.deepEqual(workflow.permissions, { contents: 'read' });
    for (const job of Object.values(workflow.jobs)) {
      assert.deepEqual(job.permissions ?? workflow.permissions, { contents: job === publish ? 'write' : 'read' });
      for (const { run: script } of job.steps) {
        if (script) execFileSync('bash', ['-n'], { input: script });
      }
    }
  }
  assert.equal(publish.if, "github.event_name == 'push' || inputs.publish_release");
  assert.ok(publish.needs.includes('build'));
  assert.equal(build.needs, 'verify');
});

test('CI and release verify every local test directory and script on the Host Node version', () => {
  const nodeVersion = read('scripts/build-host.sh').match(/^NODE_VERSION=(\S+)/m)[1];
  for (const job of [ci.jobs['test-and-lint'], verify, build]) {
    assert.equal(action(job, 'setup-node').with['node-version'], nodeVersion);
  }
  for (const job of [ci.jobs['test-and-lint'], verify]) {
    const dirs = ['adapter/test', 'bridge/test', 'tests'];
    assert.equal(step(job, 'node --test').run, `node --test ${dirs.map(dir => `'${dir}/**/*.test.mjs'`).join(' ')}`);
    const { run: lint } = step(job, 'bash -n');
    for (const glob of ['scripts/*.sh', 'scripts/lib/*.sh', 'scripts/dev-vm/*.sh', 'scripts/fnpack', 'fpk/cmd/*', 'tests/*.sh']) {
      assert.ok(lint.includes(glob), glob);
    }
    assert.match(lint, /for script in .*; do\s+bash -n "\$script"\s+done/);
    assert.match(lint, /^python3 -m py_compile scripts\/lib\/check-renderer\.py$/m);
  }
});

test('patch notes must be nonempty and precede the diff', t => {
  const { run: headers } = step(ci.jobs['test-and-lint'], 'Upstream issue');
  assert.equal(run(headers, root).status, 0);
  const dir = temporaryDirectory(t);
  fs.mkdirSync(path.join(dir, 'patches'));
  for (const invalid of ['', '# Upstream issue: TBD\n# Removal:   ', '# Removal: later\ndiff --git a/a b/a\n# Upstream issue: TBD']) {
    fs.writeFileSync(path.join(dir, 'patches/0001.patch'), invalid);
    assert.equal(run(headers, dir).status, 1, invalid);
  }
});

test('CI fetches the locked commit without LFS and advances the index for each patch', () => {
  const { env, run: apply } = step(ci.jobs['verify-upstream-patches'], 'git init');
  assert.equal(env.GIT_LFS_SKIP_SMUDGE, '1');
  assert.match(apply, /commit=\$\(sed .*commit=.* upstream\.lock\)/);
  assert.match(apply, /https:\/\/github\.com\/makecindy\/cindy\.git/);
  assert.match(apply, /fetch --depth=1 --no-tags "\$repository" "\$commit"/);
  assert.match(apply, /checkout --detach "\$commit"\s+for patch in "\$PWD"\/patches\/\*\.patch; do/);
  assert.match(apply, /apply --index --check "\$patch"\s+git -C "\$upstream" apply --index "\$patch"\s+done/);
});

test('release derives package versions from dispatch or tag and rejects unsafe metadata', t => {
  const dir = temporaryDirectory(t);
  const output = path.join(dir, 'outputs');
  const metadata = verify.steps.find(s => s.id === 'metadata');
  assert.equal(metadata.env.VERSION, '${{ inputs.version }}');
  assert.equal(release.env.CINDY_HOST_REGION, "${{ inputs.region || 'cn' }}");
  function resolve(version, refType, refName, region = 'cn') {
    fs.writeFileSync(output, '');
    return run(metadata.run, root, {
      VERSION: version, GITHUB_REF_TYPE: refType, GITHUB_REF_NAME: refName, CINDY_HOST_REGION: region, GITHUB_OUTPUT: output,
    });
  }
  for (const [version, type, ref, expected] of [
    ['', 'tag', 'v0.3.0', '0.3.0'], ['', 'branch', 'v1.0.0', '0.0.0-ci'], ['1.0.0-rc.1', 'branch', 'main', '1.0.0-rc.1'],
  ]) {
    const result = resolve(version, type, ref, 'global');
    assert.equal(result.status, 0, result.stderr);
    const lock = read('upstream.lock');
    const values = fs.readFileSync(output, 'utf8').trim().split('\n');
    assert.deepEqual(values, [`version=${expected}`, ...lock.match(/^(version|commit)=.+$/gm).map(line => `upstream_${line}`)]);
  }
  for (const version of ['../1.0.0', '1.2', '1.0.0\nversion=2', '1.2.3; exit 0']) {
    assert.equal(resolve(version, 'branch', 'main').status, 1);
  }
  assert.equal(resolve('', 'tag', 'vbad').status, 1);
  assert.equal(resolve('1.2.3', 'branch', 'main', 'unknown').status, 1);
});

test('native build matrix forwards the validated version, architecture and edition', () => {
  assert.deepEqual(build.strategy.matrix.include, [
    { arch: 'amd64', runner: 'ubuntu-latest' }, { arch: 'arm64', runner: 'ubuntu-24.04-arm' },
  ]);
  assert.equal(build['runs-on'], '${{ matrix.runner }}');
  assert.equal(build.env.ARCH, '${{ matrix.arch }}');
  assert.equal(build.env.CINDY_BUILD_BACKEND, 'docker');
  assert.equal(build.env.CINDY_FNOS_VERSION, '${{ needs.verify.outputs.version }}');
  assert.equal(verify.outputs.version, '${{ steps.metadata.outputs.version }}');
  assert.ok(step(build, 'dpkg --print-architecture').run.includes('!= "$ARCH"'));
  assert.ok(step(build, 'npm pack').run.includes('@trimjs/web-app@0.6.0'));
  assert.equal(step(build, './scripts/build-host.sh').run, './scripts/build-host.sh "$ARCH"');
  assert.equal(step(build, './scripts/build-fpk.sh').run, './scripts/build-fpk.sh "$ARCH"');
  const upload = action(build, 'upload-artifact');
  assert.equal(upload.uses, 'actions/upload-artifact@v4');
  assert.match(upload.with.path, /\.fpk\n.*\.fpk\.sha256/);
  assert.equal(action(publish, 'download-artifact').with['merge-multiple'], true);
});

test('release requires intact packages for both architectures and publishes portable checksums', t => {
  const dir = temporaryDirectory(t);
  const checksum = step(build, 'sha256sum');
  assert.equal(checksum['working-directory'], 'build/fpk');
  const combine = () => run(step(publish, 'sha256sum').run, dir, { VERSION: '0.3.0' });
  for (const arch of ['amd64', 'arm64']) {
    fs.writeFileSync(path.join(dir, `cindy-0.3.0-${arch}.fpk`), arch);
    const result = run(checksum.run, dir, { ARCH: arch, CINDY_FNOS_VERSION: '0.3.0' });
    assert.equal(result.status, 0, result.stderr);
    if (arch === 'amd64') assert.notEqual(combine().status, 0);
  }
  assert.equal(combine().status, 0);
  execFileSync('sha256sum', ['-c', 'SHA256SUMS.txt'], { cwd: dir });
  fs.appendFileSync(path.join(dir, 'cindy-0.3.0-arm64.fpk'), 'corrupt');
  assert.notEqual(combine().status, 0);
});

test('release targets the built commit and refuses deleted or moved tags', t => {
  const dir = temporaryDirectory(t);
  const create = step(publish, 'gh release create');
  assert.equal(create.env.UPSTREAM_VERSION, '${{ needs.verify.outputs.upstream_version }}');
  assert.equal(create.env.UPSTREAM_COMMIT, '${{ needs.verify.outputs.upstream_commit }}');
  fs.writeFileSync(path.join(dir, 'gh'), `#!/bin/sh
case "$1 $2" in
  'api repos/test/repo/git/matching-refs/tags/v0.3.0') echo "$REFS" ;;
  'api repos/test/repo/commits/refs/tags/v0.3.0') echo "$COMMIT" ;;
  'release create') printf '%s\\n' "$@" ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });
  function invoke(event, refs, commit) {
    return run(create.run, dir, {
      PATH: `${dir}:${process.env.PATH}`, GH_REPO: 'test/repo', VERSION: '0.3.0', GITHUB_EVENT_NAME: event,
      GITHUB_SHA: 'built', REFS: refs, COMMIT: commit, CINDY_HOST_REGION: 'global',
      UPSTREAM_VERSION: '1.2.3', UPSTREAM_COMMIT: 'locked',
    });
  }
  const tag = 'refs/tags/v0.3.0';
  assert.equal(invoke('push', `${tag}-beta`, 'built').status, 1);
  assert.equal(invoke('workflow_dispatch', tag, 'other').status, 1);
  for (const result of [invoke('push', tag, 'built'), invoke('workflow_dispatch', '', '')]) {
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^release\ncreate\nv0\.3\.0\n--target\nbuilt\n/);
    assert.match(result.stdout, /global edition[\s\S]*v1\.2\.3.*commit\/locked/);
    assert.match(result.stdout, /cindy-0\.3\.0-amd64\.fpk\ncindy-0\.3\.0-arm64\.fpk\nSHA256SUMS\.txt\n$/);
  }
});
