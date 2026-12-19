import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { describe, test } from 'node:test';

const require = createRequire(import.meta.url);
const { installFnosBridge, extractPickedPath, normalizePrefix } = require('../fnos-bridge.js');

function makeWindow(overrides = {}) {
  const opened = [];
  const fallback = [];
  const baseApi = {
    dialog: {
      showOpenDirectory: async () => { fallback.push('showOpenDirectory'); return { success: false, path: null }; },
      showOpenFile: async () => { fallback.push('showOpenFile'); return { success: false, path: null }; },
      showOpenResource: async () => { fallback.push('showOpenResource'); return { success: false, path: null, kind: null }; },
    },
    openPath: async p => { fallback.push(['openPath', p]); return { fallback: true }; },
    showItemInFolder: async p => { fallback.push(['showItemInFolder', p]); return { fallback: true }; },
    ping: () => 'pong',
  };
  const win = Object.assign(new EventTarget(), {
    CustomEvent,
    __CINDY_BASE__: '/app/cindy/',
    electronAPI: baseApi,
    document: { title: 'Cindy', documentElement: { dataset: {} }, querySelector: () => null },
    open: (url) => { opened.push(url); },
    ...overrides,
  });
  win.top = overrides.inIframe === false ? win : {};
  return { win, opened, fallback };
}

describe('fnos-bridge', () => {
  test('normalizes same-origin prefix and rejects unsafe values', () => {
    assert.equal(normalizePrefix('/app/cindy/'), '/app/cindy');
    assert.equal(normalizePrefix('/'), '');
    assert.equal(normalizePrefix('//evil.example'), '');
    assert.equal(normalizePrefix('https://evil.example'), '');
    assert.equal(normalizePrefix('/\t/evil.example'), '');
    assert.equal(normalizePrefix(42), '');
  });

  test('accepts only absolute local paths from a successful picker', () => {
    assert.equal(extractPickedPath({ code: 0, data: ['/vol1/1000/work'] }), '/vol1/1000/work');
    assert.equal(extractPickedPath({ code: 0, data: ['relative', '//server/share', '/vol1/a\nb'] }), null);
    assert.equal(extractPickedPath({ code: 0, data: [] }), null);
    assert.equal(extractPickedPath({ code: 1, data: ['/vol1/1000/work'] }), null);
    assert.equal(extractPickedPath(null), null);
  });

  test('activates in iframe when getPlatformConfig succeeds and routes native calls to SDK', async () => {
    const calls = [];
    class FakeTrimApp {
      async ready() { calls.push(['ready']); }
      async getPlatformConfig() { calls.push(['getPlatformConfig']); return { theme: 'dark', language: 'zh-CN' }; }
      async setTitle(title) { calls.push(['setTitle', title]); }
      async pickSharedFile(opts) {
        calls.push(['pickSharedFile', opts]);
        return { code: 0, data: ['/vol1/1000/project.v2'] };
      }
      async pickUserFile(opts) {
        calls.push(['pickUserFile', opts]);
        return { code: 0, data: ['/vol1/1000/README'] };
      }
      async openFile(p) { calls.push(['openFile', p]); }
      async openFileManager(p) { calls.push(['openFileManager', p]); }
    }

    const { win, opened, fallback } = makeWindow();
    const { state, ready } = installFnosBridge(win, { inIframe: true, loadSdk: async () => ({ TrimApp: FakeTrimApp }) });
    await ready;
    assert.equal(state.active, true);
    assert.deepEqual(state.config, { theme: 'dark', language: 'zh-CN' });
    assert.equal(win.electronAPI.ping(), 'pong');

    assert.deepEqual(await win.electronAPI.dialog.showOpenDirectory(), { success: true, path: '/vol1/1000/project.v2' });
    assert.deepEqual(await win.electronAPI.dialog.showOpenFile(), { success: true, path: '/vol1/1000/README' });
    assert.deepEqual(await win.electronAPI.dialog.showOpenResource(), { success: true, path: '/vol1/1000/project.v2', kind: 'directory' });
    assert.deepEqual(await win.electronAPI.openPath('https://example.com/docs'), { success: true });
    assert.deepEqual(opened, ['https://example.com/docs']);
    assert.deepEqual(await win.electronAPI.openPath('/vol1/1000/report.pdf'), { success: true });
    assert.deepEqual(await win.electronAPI.showItemInFolder({ filePath: '/vol1/1000/project' }), { success: true });
    assert.deepEqual(fallback, []);
    assert.deepEqual(calls, [
      ['ready'],
      ['getPlatformConfig'],
      ['setTitle', 'Cindy'],
      ['pickSharedFile', {}],
      ['pickUserFile', { directory: false }],
      ['pickSharedFile', {}],
      ['openFile', '/vol1/1000/report.pdf'],
      ['openFileManager', '/vol1/1000/project'],
    ]);
  });

  test('silently falls back to base electronAPI outside iframe (standalone tab)', async () => {
    let loaded = false;
    const { win, fallback } = makeWindow({ inIframe: false });
    const { state, ready } = installFnosBridge(win, { inIframe: false, loadSdk: async () => { loaded = true; return {}; } });
    await ready;
    assert.equal(loaded, false);
    assert.equal(state.active, false);
    assert.equal(state.platformConfig, null);
    assert.deepEqual(win.document.documentElement.dataset, {});
    assert.deepEqual(await win.electronAPI.dialog.showOpenDirectory(), { success: false, path: null });
    assert.deepEqual(await win.electronAPI.openPath('/vol1/1000/a.txt'), { fallback: true });
    assert.deepEqual(await win.electronAPI.showItemInFolder({ filePath: '/vol1/1000' }), { fallback: true });
    assert.deepEqual(fallback, ['showOpenDirectory', ['openPath', '/vol1/1000/a.txt'], ['showItemInFolder', { filePath: '/vol1/1000' }]]);
  });

  test('a missing or cancelled file picker never asks for a shared directory grant', async () => {
    for (const available of [false, true]) {
      let shared = 0;
      class TrimApp {
        async getPlatformConfig() { return { theme: 'dark' }; }
        async pickSharedFile() { shared++; return { code: 0, data: ['/vol1/work'] }; }
      }
      if (available) TrimApp.prototype.pickUserFile = async () => ({ code: 1, data: [] });
      const { win, fallback } = makeWindow();
      const { ready } = installFnosBridge(win, { loadSdk: async () => ({ TrimApp }) });
      await ready;
      assert.deepEqual(await win.electronAPI.dialog.showOpenFile(), { success: false, path: null });
      assert.equal(shared, 0);
      assert.deepEqual(fallback, available ? [] : ['showOpenFile']);
    }
  });

  test('standalone URL handling stays with the shim', async () => {
    const { win, opened, fallback } = makeWindow({ inIframe: false });
    await installFnosBridge(win).ready;
    assert.deepEqual(await win.electronAPI.openPath('https://example.org'), { fallback: true });
    assert.deepEqual(fallback, [['openPath', 'https://example.org']]);
    assert.deepEqual(opened, []);
  });

  test('publishes initial and changed platform snapshots without overwriting Cindy preferences', async () => {
    const initial = { theme: 'dark', language: 'zh-CN', systemVersion: '1.2.1010' };
    const handlers = new Map();
    class TrimApp {
      isWeb = true;
      isStandaloneWeb = false;
      async getPlatformConfig() { return initial; }
      async $on(event, cb) { handlers.set(event, cb); }
      async $off(event, cb) { if (handlers.get(event) === cb) handlers.delete(event); }
    }
    const { win } = makeWindow();
    const root = win.document.documentElement;
    root.lang = 'de';
    root.dataset.theme = 'light';
    const saved = new Map([['theme', 'light'], ['language', 'de']]);
    win.localStorage = { getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value) };
    const events = [];
    const seen = [];
    win.addEventListener('fnos:platform-change', event => events.push(event.detail));
    const { ready } = installFnosBridge(win, { loadSdk: async () => ({ TrimApp }) });
    const bridge = win.__fnosBridge;
    bridge.onPlatformChange(() => { throw new Error('broken listener'); });
    const unsubscribe = bridge.onPlatformChange(config => seen.push(config));
    await ready;
    assert.deepEqual(bridge.platformConfig, initial);
    assert.deepEqual(root.dataset, { theme: 'light', fnosTheme: 'dark', fnosLanguage: 'zh-CN' });
    assert.deepEqual([...handlers.keys()].sort(), ['os/language', 'os/theme']);
    handlers.get('os/theme')('light');
    unsubscribe();
    handlers.get('os/language')('en-US');
    handlers.get('os/language')('en-US');
    handlers.get('os/theme')('invalid');
    handlers.get('os/language')(null);
    const light = { ...initial, theme: 'light' };
    const latest = { ...light, language: 'en-US' };
    assert.deepEqual(bridge.platformConfig, latest);
    assert.deepEqual(seen, [initial, light]);
    assert.deepEqual(events, [initial, light, latest]);
    assert.deepEqual(root.dataset, { theme: 'light', fnosTheme: 'light', fnosLanguage: 'en-US' });
    assert.equal(root.lang, 'de');
    assert.deepEqual([...saved], [['theme', 'light'], ['language', 'de']]);
    win.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }));
    await Promise.resolve();
    assert.equal(handlers.size, 2);
    win.dispatchEvent(new Event('pagehide'));
    await Promise.resolve();
    assert.equal(handlers.size, 0);
  });

  test('a page closed during SDK startup never registers host event listeners', async () => {
    const subscriptions = [];
    class TrimApp {
      async getPlatformConfig() { return { theme: 'light' }; }
      $on(event) { subscriptions.push(event); }
    }
    const { win } = makeWindow();
    const { ready } = installFnosBridge(win, { loadSdk: async () => ({ TrimApp }) });
    win.dispatchEvent(new Event('pagehide'));
    await ready;
    assert.deepEqual(subscriptions, []);
    assert.deepEqual(win.document.documentElement.dataset, {});
  });

  test('cleans up late subscriptions without blocking native calls on a slow event bus', async () => {
    const released = [];
    let finish;
    const pending = new Promise(resolve => { finish = resolve; });
    class TrimApp {
      async getPlatformConfig() { return { theme: 'light' }; }
      async $on(event, cb) {
        await pending;
        cb('dark');
        return () => released.push(event);
      }
      async openFile() {}
    }
    const { win } = makeWindow();
    const { state, ready } = installFnosBridge(win, { loadSdk: async () => ({ TrimApp }) });
    await ready;
    assert.deepEqual(await win.electronAPI.openPath('/vol1/a'), { success: true });
    win.dispatchEvent(new Event('pagehide'));
    finish();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(released.sort(), ['os/language', 'os/theme']);
    assert.deepEqual(state.platformConfig, { theme: 'light' });
  });

  test('missing or unsupported SDK event methods still allow initial hints and title updates', async () => {
    for (const flags of [null, { isWeb: false }, { isStandaloneWeb: true }]) {
      const calls = [];
      class TrimApp {
        async getPlatformConfig() { return { language: 'zh-CN' }; }
        async setTitle(title) { calls.push(title); }
      }
      if (flags) Object.assign(TrimApp.prototype, flags, { $on: () => calls.push('unsupported') });
      let mutation;
      const { win } = makeWindow({ MutationObserver: class {
        constructor(cb) { mutation = cb; }
        observe() {}
      } });
      win.document.querySelector = () => ({});
      const { state, ready } = installFnosBridge(win, { loadSdk: async () => ({ TrimApp }) });
      await ready;
      assert.equal(state.active, true);
      assert.deepEqual(win.document.documentElement.dataset, { fnosLanguage: 'zh-CN' });
      win.document.title = 'Next';
      mutation();
      mutation();
      assert.deepEqual(calls, ['Cindy', 'Next']);
    }
  });

  test('a failed subscription leaves other events and native methods available', async () => {
    for (const asyncFailure of [false, true]) {
      let changeLanguage;
      class TrimApp {
        async getPlatformConfig() { return { theme: 'light', language: 'zh-CN' }; }
        $on(event, callback) {
          if (event === 'os/language') { changeLanguage = callback; return; }
          if (asyncFailure) return Promise.reject(new Error('unsupported'));
          throw new Error('unsupported');
        }
        async $off() { throw new Error('host already closed'); }
        async openFileManager() {}
      }
      const { win } = makeWindow();
      const { state, ready } = installFnosBridge(win, { loadSdk: async () => ({ TrimApp }) });
      await ready;
      changeLanguage('en-US');
      assert.equal(state.platformConfig.language, 'en-US');
      assert.deepEqual(await win.electronAPI.showItemInFolder('/vol1/a'), { success: true });
      win.dispatchEvent(new Event('pagehide'));
    }
  });

  test('resolveDisplayPath encodes the path and current UI language under the same-origin prefix', async () => {
    let changeLanguage;
    class TrimApp {
      async getPlatformConfig() { return { language: 'zh-CN' }; }
      $on(event, callback) { if (event === 'os/language') changeLanguage = callback; }
    }
    const calls = [];
    const label = 'Storage 1/Photos/a & b.jpg';
    const { win } = makeWindow({ fetch: async (url, options) => {
      calls.push({ url, options });
      return Response.json({ label });
    } });
    await installFnosBridge(win, { loadSdk: async () => ({ TrimApp }) }).ready;
    changeLanguage('en-US');
    const path = '/vol1/1000/相册/a & b?#%.jpg';
    assert.equal(await win.__fnosBridge.resolveDisplayPath(path), label);
    const [{ url, options }] = calls;
    assert.equal(url, `/app/cindy/_fnos/path-label?path=${encodeURIComponent(path)}&language=en-US`);
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.redirect, 'error');
  });

  test('standalone path lookup falls back on missing routes, bad data and network errors', async () => {
    const { win } = makeWindow({ inIframe: false, __CINDY_BASE__: '//external.example' });
    await installFnosBridge(win).ready;
    const path = '/vol1/a';
    const calls = [];
    const failures = [
      () => Response.json({ label: 'ignored' }, { status: 404 }),
      () => new Response('<html>'),
      () => Response.json({ label: ' ' }),
      () => Response.json({ label: ['unexpected'] }),
      () => Response.json({ label: 'line\nbreak' }),
      () => { throw new Error('offline'); },
    ];
    for (const reply of failures) {
      win.fetch = async url => { calls.push(url); return reply(); };
      assert.equal(await win.__fnosBridge.resolveDisplayPath(path), path);
    }
    for (const invalid of ['relative', '//host/path', '/a/../b']) {
      assert.equal(await win.__fnosBridge.resolveDisplayPath(invalid), invalid);
    }
    assert.deepEqual(calls, Array(failures.length).fill('/_fnos/path-label?path=%2Fvol1%2Fa'));
    win.fetch = async () => Response.json({ label: 'Storage 1/a' });
    assert.equal(await win.__fnosBridge.resolveDisplayPath(path), 'Storage 1/a');
  });

  test('consumeHandoffPath reads only the handoff key once and discards unsafe entries', async () => {
    const key = 'cindy_fnos_handoff_path';
    const store = new Map([[key, '/vol1/my file'], ['other', 'keep']]);
    const { win } = makeWindow({ inIframe: false, sessionStorage: {
      getItem: name => store.get(name) ?? null,
      removeItem: name => store.delete(name),
    } });
    await installFnosBridge(win).ready;
    assert.equal(win.__fnosBridge.consumeHandoffPath(), '/vol1/my file');
    assert.equal(win.__fnosBridge.consumeHandoffPath(), null);
    for (const invalid of ['relative', '/vol1/../etc', '//server/share', '/a\0b']) {
      store.set(key, invalid);
      assert.equal(win.__fnosBridge.consumeHandoffPath(), null);
      assert.equal(store.has(key), false);
    }
    assert.deepEqual([...store], [['other', 'keep']]);
  });

  test('restricted sessionStorage does not interfere with bridge activation', async () => {
    const { win } = makeWindow();
    Object.defineProperty(win, 'sessionStorage', { get() { throw new Error('blocked'); } });
    class TrimApp { async getPlatformConfig() { return { theme: 'dark' }; } }
    await installFnosBridge(win, { loadSdk: async () => ({ TrimApp }) }).ready;
    assert.equal(win.__fnosBridge.active, true);
    assert.equal(win.__fnosBridge.consumeHandoffPath(), null);
  });

  test('falls back cleanly when getPlatformConfig fails', async () => {
    class BrokenTrimApp {
      async ready() {}
      async getPlatformConfig() { throw new Error('Host bridge is not available'); }
    }
    const { win, fallback } = makeWindow();
    const { state, ready } = installFnosBridge(win, { inIframe: true, loadSdk: async () => ({ TrimApp: BrokenTrimApp }) });
    await ready;
    assert.equal(state.active, false);
    assert.deepEqual(await win.electronAPI.dialog.showOpenDirectory(), { success: false, path: null });
    assert.deepEqual(fallback, ['showOpenDirectory']);
  });
});
