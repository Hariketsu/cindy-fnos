// fnOS native bridge loaded right after Cindy's web shim.
// Overrides Electron native-capability methods (directory/file picker, open
// file/folder, window title) using @trimjs/web-app when running inside a fnOS
// desktop iframe, and silently falls back to the upstream shim outside it.
(function initFnosBridge(globalObj) {
  const isBrowser = typeof globalObj !== 'undefined' && globalObj && typeof globalObj.document !== 'undefined';

  function normalizePrefix(value) {
    const raw = typeof value === 'string' ? value.replace(/\/+$/, '') : '';
    return /^\/(?!\/)[^\\\x00-\x1F\x7F]*$/.test(raw) ? raw : '';
  }

  function isHttpUrl(value) {
    return typeof value === 'string' && /^https?:\/\//i.test(value);
  }

  function isAbsPosixPath(value) {
    return typeof value === 'string' && value.startsWith('/') && !value.startsWith('//') && !/[\x00-\x1F\x7F]/.test(value);
  }

  function extractPickedPath(result) {
    if (!result || result.code !== 0) return null;
    const list = Array.isArray(result.data) ? result.data : (typeof result.data === 'string' ? [result.data] : []);
    const first = list.find(item => typeof item === 'string' && item.length > 0);
    return first ?? null;
  }

  function wrapElectronAPI(baseApi, getSdk, openUrl) {
    if (!baseApi || (typeof baseApi !== 'object' && typeof baseApi !== 'function')) return baseApi;

    const dialogOverrides = {
      async showOpenDirectory(params) {
        const sdk = await getSdk();
        if (!sdk || typeof sdk.pickSharedFile !== 'function') {
          return baseApi.dialog?.showOpenDirectory?.(params) ?? { success: false, path: null };
        }
        try {
          const picked = extractPickedPath(await sdk.pickSharedFile({ directory: true }));
          return picked ? { success: true, path: picked } : { success: false, path: null };
        } catch {
          return { success: false, path: null };
        }
      },
      async showOpenFile(params) {
        const sdk = await getSdk();
        if (!sdk || typeof sdk.pickSharedFile !== 'function') {
          return baseApi.dialog?.showOpenFile?.(params) ?? { success: false, path: null };
        }
        try {
          const picked = extractPickedPath(await sdk.pickSharedFile({ directory: false }));
          return picked ? { success: true, path: picked } : { success: false, path: null };
        } catch {
          return { success: false, path: null };
        }
      },
      async showOpenResource(params) {
        const sdk = await getSdk();
        if (!sdk || typeof sdk.pickSharedFile !== 'function') {
          return baseApi.dialog?.showOpenResource?.(params) ?? { success: false, path: null, kind: null };
        }
        try {
          const picked = extractPickedPath(await sdk.pickSharedFile({}));
          if (!picked) return { success: false, path: null, kind: null };
          const hasExt = /\/[^/]+\.[A-Za-z0-9]{1,12}$/.test(picked);
          return { success: true, path: picked, kind: hasExt ? 'file' : 'directory' };
        } catch {
          return { success: false, path: null, kind: null };
        }
      },
    };

    const wrappedDialog = new Proxy(baseApi.dialog ?? {}, {
      get(target, prop, receiver) {
        if (Object.prototype.hasOwnProperty.call(dialogOverrides, prop)) return dialogOverrides[prop];
        return Reflect.get(target, prop, receiver);
      },
    });

    const topOverrides = {
      dialog: wrappedDialog,
      async openPath(filePathOrUrl) {
        if (isHttpUrl(filePathOrUrl)) {
          openUrl?.(filePathOrUrl);
          return { success: true };
        }
        const sdk = await getSdk();
        if (sdk && isAbsPosixPath(filePathOrUrl)) {
          if (typeof sdk.openFile === 'function') {
            try { await sdk.openFile(filePathOrUrl); return { success: true }; } catch {}
          }
          if (typeof sdk.openFileManager === 'function') {
            try { await sdk.openFileManager(filePathOrUrl); return { success: true }; } catch {}
          }
        }
        return baseApi.openPath?.(filePathOrUrl);
      },
      async showItemInFolder(params) {
        const target = typeof params === 'string' ? params : (params?.filePath ?? params?.url ?? '');
        const sdk = await getSdk();
        if (sdk && isAbsPosixPath(target) && typeof sdk.openFileManager === 'function') {
          try { await sdk.openFileManager(target); return { success: true }; } catch {}
        }
        return baseApi.showItemInFolder?.(params);
      },
    };

    return new Proxy(baseApi, {
      get(target, prop, receiver) {
        if (Object.prototype.hasOwnProperty.call(topOverrides, prop)) return topOverrides[prop];
        return Reflect.get(target, prop, receiver);
      },
    });
  }

  function installFnosBridge(win, options = {}) {
    if (!win || !win.electronAPI) return { active: false, ready: Promise.resolve(null) };
    const state = { active: false, config: null, sdk: null };
    const prefix = normalizePrefix(options.prefix ?? win.__CINDY_BASE__);
    const inIframe = options.inIframe ?? (win.top !== win);
    const loadSdk = options.loadSdk ?? (() => import(`${prefix}/_fnos/sdk.js`));
    const openUrl = options.openUrl ?? (url => win.open?.(url, '_blank', 'noopener,noreferrer'));

    let sdkPromise = null;
    function getSdk() {
      if (!inIframe) return Promise.resolve(null);
      if (sdkPromise) return sdkPromise;
      sdkPromise = (async () => {
        try {
          const mod = await loadSdk();
          const TrimApp = mod?.TrimApp ?? mod?.default?.TrimApp ?? mod?.default;
          if (typeof TrimApp !== 'function') return null;
          const sdk = new TrimApp();
          if (typeof sdk.ready === 'function') await sdk.ready();
          if (typeof sdk.getPlatformConfig !== 'function') return null;
          const config = await sdk.getPlatformConfig();
          state.sdk = sdk;
          state.config = config;
          state.active = true;
          syncTitle(win, sdk);
          return sdk;
        } catch {
          return null;
        }
      })();
      return sdkPromise;
    }

    win.electronAPI = wrapElectronAPI(win.electronAPI, getSdk, openUrl);
    const ready = getSdk();
    win.__fnosBridge = state;
    return { state, ready };
  }

  function syncTitle(win, sdk) {
    if (typeof sdk?.setTitle !== 'function' || !win.document) return;
    let last = '';
    const push = () => {
      const title = String(win.document.title || '').trim();
      if (title && title !== last) {
        last = title;
        try { Promise.resolve(sdk.setTitle(title)).catch(() => {}); } catch {}
      }
    };
    push();
    const titleEl = win.document.querySelector?.('title');
    if (titleEl && typeof win.MutationObserver === 'function') {
      const observer = new win.MutationObserver(push);
      observer.observe(titleEl, { childList: true, characterData: true, subtree: true });
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { installFnosBridge, wrapElectronAPI, extractPickedPath, normalizePrefix };
  } else if (isBrowser && globalObj.electronAPI) {
    installFnosBridge(globalObj);
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
