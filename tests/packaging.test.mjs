import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { test } from 'node:test';
import { artwork, buildPackage, renderer, sandbox } from './fixtures.mjs';

const read = file => fs.readFileSync(file, 'utf8');

for (const [arch, platform, login, image] of [
  ['amd64', 'x86', undefined, 'webp'],
  ['arm64', 'arm', '0', 'png'],
  ['amd64', 'x86', '1', 'png'],
]) {
  test(`FPK ${arch}, ${image}, CINDY_FNOS_ADAPTER_LOGIN=${login ?? 'unset'}`, t => {
    const file = buildPackage(t, { arch, login, image }).unpack();
    const main = read(file('cmd/main'));
    assert.match(main, /adapter\/server\.mjs/);
    if (login === '1') assert.match(main, /CINDY_FNOS_MAIN="\$\{SELF\}"/);
    else assert.doesNotMatch(main, /CINDY_FNOS_MAIN/);
    const manifest = read(file('manifest'));
    assert.match(manifest, /^version=0\.2\.1$/m);
    assert.match(manifest, new RegExp(`^platform=${platform}$`, 'm'));
    assert.doesNotMatch(manifest, /@VERSION@|@PLATFORM@/);
    assert.match(manifest, /^micro_app=true$/m);
    assert.match(manifest, /^desc=在飞牛 NAS（fnOS）上原生运行 Cindy AI Agent（非官方社区移植）$/m);
    for (const name of ['LICENSE', 'NOTICE', 'THIRD_PARTY_NOTICES.md']) {
      assert.equal(read(file(`app/legal/${name}`)), read(new URL(`../${name}`, import.meta.url)));
    }
    const scopes = JSON.parse(read(file('config/resource')))['api-scope'];
    for (const scope of ['trim.file.path', 'trim.file.sharedAccess', 'trim.file.userAccess']) assert.ok(scopes.includes(scope), scope);
    assert.equal(read(file('app/adapter/bridge/fnos-bridge.js')), read(new URL('../bridge/fnos-bridge.js', import.meta.url)));
    assert.equal(read(file('app/adapter/bridge/sdk.js')), 'export class TrimApp {}');
    assert.ok(!fs.existsSync(file('app/adapter/test')));
    for (const name of artwork) assert.equal(read(file(`app/adapter/brand/${name}.${image}`)), `${name} ${image}`);
  });
}

for (const [region, edition] of [['cn', '中国大陆版'], ['global', '国际版']]) {
  test(`FPK locks the install wizard and fallback region to the ${region} Host tarball`, t => {
    const file = buildPackage(t, { release: { region } }).unpack();
    const wizard = JSON.parse(read(file('wizard/install')));
    const items = wizard.flatMap(step => step.items);
    const fields = items.filter(item => item.field === 'wizard_region');
    assert.equal(fields.length, 1);
    const [field] = fields;
    assert.equal(field.type, 'radio');
    assert.equal(field.initValue, region);
    assert.deepEqual(field.options, [{ label: edition, value: region }]);
    assert.ok(items.some(item => item.type === 'tips' && item.helpText.includes(edition)));
    assert.doesNotMatch(JSON.stringify(wizard), /选择 Cindy 版本|@\w+@/);

    // A custom parameter must not change the edition stored for legacy launches.
    for (const value of [region, undefined, region === 'cn' ? 'global' : 'cn']) {
      const etc = file(`etc-${value}`);
      fs.mkdirSync(etc);
      const result = spawnSync('bash', [file('cmd/install_callback')], {
        encoding: 'utf8', env: { TRIM_PKGETC: etc, wizard_region: value },
      });
      assert.equal(result.status, 0, result.stderr);
      assert.equal(read(`${etc}/region`).trim(), region);
    }
    const existing = region === 'cn' ? 'global' : 'cn';
    const etc = file('etc-existing');
    fs.mkdirSync(etc);
    fs.writeFileSync(`${etc}/region`, existing);
    const result = spawnSync('bash', [file('cmd/install_callback')], { env: { TRIM_PKGETC: etc, wizard_region: region } });
    assert.equal(result.status, 0);
    assert.equal(read(`${etc}/region`), existing);
  });
}

for (const empty of ['fpk/wizard/install', 'fpk/cmd/install_callback']) {
  test(`FPK refuses to ship an unbound region in ${empty}`, t => rejectsPackage(t, { empty }, /@REGION@/));
}

for (const [reason, options] of [
  ['missing metadata', { omit: 'cindy-host/release.json' }],
  ['invalid JSON', { empty: 'cindy-host/release.json' }],
  ['missing region', { release: {} }],
  ['a non-string region', { release: { region: ['cn'] } }],
  ['an unknown region', { release: { region: 'us' } }],
]) {
  test(`FPK rejects Host release.json with ${reason}`, t => rejectsPackage(t, options, /release\.json.*region/));
}

test('cmd/main honors the packaged login region even with a conflicting inherited environment', t => {
  const file = buildPackage(t, { login: '1', release: { region: 'global' } }).unpack();
  fs.mkdirSync(file('var/logs'), { recursive: true });
  fs.mkdirSync(file('var/run'));
  fs.mkdirSync(file('etc'));
  fs.writeFileSync(file('etc/region'), 'cn');
  fs.unlinkSync(file('app/host/bin/node'));
  fs.symlinkSync(process.execPath, file('app/host/bin/node'));
  // Only the Host CLI is synthetic. Use the real lifecycle script and release reader.
  fs.writeFileSync(file('app/host/cindy-host'), `#!/bin/sh
[ "$1" = login ] || exit 0
printf '%s %s\\n' "$2" "\${CINDY_HOST_REGION:-packaged}"
`);
  const result = spawnSync('bash', [file('cmd/main'), 'host-login', 'apple'], {
    encoding: 'utf8', timeout: 5000,
    env: {
      TRIM_APPDEST: file('app'), TRIM_PKGVAR: file('var'), TRIM_PKGETC: file('etc'),
      TRIM_PKGHOME: file('.'), CINDY_HOST_REGION: 'cn',
    },
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^--method=apple (packaged|global)\n$/);
});

function rejectsPackage(t, options, diagnostic) {
  const result = buildPackage(t, options);
  assert.notEqual(result.status, 0, 'invalid build succeeded');
  assert.match(result.stderr, diagnostic);
  assert.ok(!fs.existsSync(result.output));
}

const entry = '<script src="/app/cindy/assets/index-ABC.js"></script>';
for (const [reason, html] of [
  ['an entirely root-based build', renderer.replaceAll('/app/cindy/assets/', '/assets/')],
  ['root entry alongside a valid script', entry + renderer.replace('/app/cindy/assets/index-ABC.js', '/assets/index-ABC.js')],
  ['root modulepreload', renderer.replace('/app/cindy/assets/vendor', '/assets/vendor')],
  ['root stylesheet', renderer.replace('/app/cindy/assets/index-ABC.css', '/assets/index-ABC.css')],
  ['a commented-out entry', `<!-- ${entry} -->`],
  ['markup in a script string', `<script>const placeholder = '${entry.replace('</script>', '')}'</script>`],
  ['a data-src attribute', entry.replace(' src=', ' data-src=')],
  ['an escaping asset', renderer.replace('vendor-DEF', '../../../assets/vendor-DEF')],
  ['an encoded dot segment', renderer.replace('vendor-DEF', '%2e%2e/vendor-DEF')],
  ['a non-executable entry', entry.replace('<script ', '<script type="application/json" ')],
  ['a template-only entry', `<template>${entry}</template>`],
  ['a noscript-only entry', `<noscript>${entry}</noscript>`],
  ['an external document base', renderer.replace('<head>', '<head><base href="https://other.example/">')],
]) {
  test(`FPK rejects ${reason}`, t => rejectsPackage(t, { html }, /CINDY_WEB_BASE/));
}

test('FPK accepts real HTML attributes and ignores stale examples in comments', t => {
  const html = `<!-- <script src="/assets/old.js"></script> -->` + renderer
    .replace('src="/app/cindy/assets/index-ABC.js"', "\n SRC = '/app/cindy/assets/index-ABC.js?v=2'");
  buildPackage(t, { html }).unpack();
});

for (const [omit, diagnostic] of [
  ['cindy-host/resources/web/assets/slogan-dark@2x-hash.png', /slogan-dark@2x/],
  ['cindy-host/resources/web/assets/vendor-DEF.js', /vendor-DEF\.js/],
  ['cindy-host/resources/web/shim.js', /shim\.js/],
  ['bridge/fnos-bridge.js', /fnos-bridge\.js/],
  ['LICENSE', /LICENSE/],
  ['NOTICE', /NOTICE/],
  ['THIRD_PARTY_NOTICES.md', /THIRD_PARTY_NOTICES/],
]) {
  test(`FPK rejects missing ${omit}`, t => rejectsPackage(t, { omit }, diagnostic));
}

test('FPK rejects an empty startup probe', t => {
  rejectsPackage(t, { empty: 'adapter/check-startup.mjs' }, /check-startup\.mjs/);
});

test('FPK rejects an empty login image', t => {
  rejectsPackage(t, { empty: 'cindy-host/resources/web/assets/hero@2x-hash.png' }, /hero@2x/);
});

test('offline FPK without an SDK warns and retains the bridge fallback', t => {
  const result = buildPackage(t, { omit: 'build/cache/trimjs-web-app-0.6.0.js' });
  const file = result.unpack();
  assert.match(result.stderr, /SDK/);
  assert.ok(fs.existsSync(file('app/adapter/bridge/fnos-bridge.js')));
  assert.ok(!fs.existsSync(file('app/adapter/bridge/sdk.js')));
});

for (const [source, locked, override, expected] of [
  ['the pinned version', undefined, undefined, '0.1.192'],
  ['an updated lock', '1.2.3', undefined, '1.2.3'],
  ['an explicit override', '1.2.3', '1.2.4-rc_1.a-b', '1.2.4-rc_1.a-b'],
]) {
  test(`Host build forwards CINDY_HOST_VERSION from ${source}`, t => {
    const { run, file, write } = sandbox(t);
    if (locked) write('upstream.lock', read(file('upstream.lock')).replace(/^version=.*$/m, `version=${locked}`));
    const result = run('build-host', 'amd64', { CINDY_HOST_VERSION: override });
    assert.equal(result.status, 0, result.stderr);
    const build = read(file('machine-command')).split('\n').find(line => line.includes('pnpm --filter @cindy/host build'));
    assert.ok(build.split('pnpm')[0].split(/\s+/).includes(`CINDY_HOST_VERSION=${expected}`), build);
  });
}

for (const version of [undefined, '', 'v0.1.192', '1.2', '1.2.3-', '1.2.3+meta', '1.2.3; exit 0', '1.2.3\nwhoami']) {
  test(`Host rejects ${version === undefined ? 'a malformed lock version' : JSON.stringify(version)} before starting the machine`, t => {
    const { run, file, write } = sandbox(t);
    if (version === undefined) write('upstream.lock', read(file('upstream.lock')).replace(/^version=.*$/m, 'version=bad'));
    const result = run('build-host', 'amd64', { CINDY_HOST_VERSION: version });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CINDY_HOST_VERSION/);
    assert.ok(!fs.existsSync(file('machine-started')));
    assert.ok(!fs.existsSync(file('machine-command')));
  });
}

test('Host rejects unknown architecture before starting the machine', t => {
  const { run, file } = sandbox(t);
  const result = run('build-host', 'x86_64');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /amd64/);
  assert.ok(!fs.existsSync(file('machine-command')));
});

test('FPK rejects unknown architecture instead of producing an ARM manifest', t => {
  rejectsPackage(t, { arch: 'x86_64' }, /amd64/);
});

test('FPK refuses a typo that would enable the CLI login page', t => {
  rejectsPackage(t, { login: 'false' }, /CINDY_FNOS_ADAPTER_LOGIN/);
});

for (const [base, expected] of [[undefined, '/app/cindy/'], ['/', null], ['/custom/v1.2/', '/custom/v1.2/']]) {
  test(`Host Vite command with CINDY_WEB_BASE=${base ?? 'unset'}`, t => {
    const { run, file } = sandbox(t);
    const result = run('build-host', 'amd64', { CINDY_WEB_BASE: base, CINDY_HOST_REGION: 'global' });
    assert.equal(result.status, 0, result.stderr);
    const command = read(file('machine-command'));
    const vite = command.split('\n').find(line => line.includes('vite build'));
    assert.match(vite, /VITE_CINDY_AUTH_REGION=global\b/);
    assert.match(command, /@cindy\/host build .*--region global\b/);
    if (expected) assert.ok(vite.split(/\s+/).includes(`--base=${expected}`), vite);
    else assert.doesNotMatch(vite, /--base\b/);
  });
}

for (const base of ['app/cindy/', '/app/cindy', '//other/', '/app/../cindy/', '/app/./cindy/', '/bad path/']) {
  test(`Host rejects malformed base ${base} before starting the machine`, t => {
    const { run, file } = sandbox(t);
    const result = run('build-host', 'arm64', { CINDY_WEB_BASE: base });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /CINDY_WEB_BASE/);
    assert.ok(!fs.existsSync(file('machine-command')));
  });
}
