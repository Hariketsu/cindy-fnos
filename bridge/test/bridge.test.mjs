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
  const win = {
    __CINDY_BASE__: '/app/cindy/',
    electronAPI: baseApi,
    document: { title: 'Cindy', querySelector: () => null },
    open: (url) => { opened.push(url); },
    ...overrides,
  };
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

  test('extracts picked path only on code 0 with non-empty string', () => {
    assert.equal(extractPickedPath({ code: 0, data: ['/vol1/1000/work'] }), '/vol1/1000/work');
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
        return opts.directory ? { code: 0, data: ['/vol1/1000/project'] } : { code: 0, data: ['/vol1/1000/report.pdf'] };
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

    assert.deepEqual(await win.electronAPI.dialog.showOpenDirectory(), { success: true, path: '/vol1/1000/project' });
    assert.deepEqual(await win.electronAPI.dialog.showOpenFile(), { success: true, path: '/vol1/1000/report.pdf' });
    assert.deepEqual(await win.electronAPI.dialog.showOpenResource(), { success: true, path: '/vol1/1000/report.pdf', kind: 'file' });
    assert.deepEqual(await win.electronAPI.openPath('https://example.com/docs'), { success: true });
    assert.deepEqual(opened, ['https://example.com/docs']);
    assert.deepEqual(await win.electronAPI.openPath('/vol1/1000/report.pdf'), { success: true });
    assert.deepEqual(await win.electronAPI.showItemInFolder({ filePath: '/vol1/1000/project' }), { success: true });
    assert.deepEqual(fallback, []);
    assert.deepEqual(calls, [
      ['ready'],
      ['getPlatformConfig'],
      ['setTitle', 'Cindy'],
      ['pickSharedFile', { directory: true }],
      ['pickSharedFile', { directory: false }],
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
    assert.deepEqual(await win.electronAPI.dialog.showOpenDirectory(), { success: false, path: null });
    assert.deepEqual(await win.electronAPI.openPath('/vol1/1000/a.txt'), { fallback: true });
    assert.deepEqual(await win.electronAPI.showItemInFolder({ filePath: '/vol1/1000' }), { fallback: true });
    assert.deepEqual(fallback, ['showOpenDirectory', ['openPath', '/vol1/1000/a.txt'], ['showItemInFolder', { filePath: '/vol1/1000' }]]);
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
