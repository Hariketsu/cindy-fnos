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

  function isSafeLocalPath(value) {
    return isAbsPosixPath(value) && !/\/\.{1,2}(?:\/|$)/.test(value);
  }

  function isDisplayText(value) {
    return typeof value === 'string' && value.trim() !== '' && !/[\x00-\x1F\x7F]/.test(value);
  }

  async function resolveDisplayPath(win, prefix, absPath, language) {
    if (!isSafeLocalPath(absPath)) return absPath;
    try {
      let url = `${prefix}/_fnos/path-label?path=${encodeURIComponent(absPath)}`;
      if (isDisplayText(language)) url += `&language=${encodeURIComponent(language)}`;
      const response = await win.fetch(url, { mode: 'same-origin', redirect: 'error', cache: 'no-store' });
      if (!response.ok) return absPath;
      const { label } = await response.json();
      return isDisplayText(label) ? label : absPath;
    } catch {
      return absPath;
    }
  }

  function consumeHandoffPath(win) {
    const key = 'cindy_fnos_handoff_path';
    try {
      const storage = win.sessionStorage;
      const path = storage.getItem(key);
      if (path !== null) storage.removeItem(key);
      return isSafeLocalPath(path) ? path : null;
    } catch {
      return null;
    }
  }

  function extractPickedPath(result) {
    if (!result || result.code !== 0) return null;
    const list = Array.isArray(result.data) ? result.data : (typeof result.data === 'string' ? [result.data] : []);
    return list.find(isAbsPosixPath) ?? null;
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
          const picked = extractPickedPath(await sdk.pickSharedFile({}));
          return picked ? { success: true, path: picked } : { success: false, path: null };
        } catch {
          return { success: false, path: null };
        }
      },
      async showOpenFile(params) {
        const sdk = await getSdk();
        // pickSharedFile only grants whole directories. A file request must never
        // ask the admin for that broader permission, even on older SDKs.
        if (!sdk || typeof sdk.pickUserFile !== 'function') {
          return baseApi.dialog?.showOpenFile?.(params) ?? { success: false, path: null };
        }
        try {
          const picked = extractPickedPath(await sdk.pickUserFile({ directory: false }));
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
          return { success: true, path: picked, kind: 'directory' };
        } catch {
          return { success: false, path: null, kind: null };
        }
      },
    };

    function wrapNamespace(target, overrides) {
      return new Proxy(target ?? {}, {
        get(t, prop, receiver) {
          if (Object.prototype.hasOwnProperty.call(overrides, prop)) return overrides[prop];
          return Reflect.get(t, prop, receiver);
        },
      });
    }

    const wrappedDialog = wrapNamespace(baseApi.dialog, dialogOverrides);
    // Avoid catch-all Proxy coercion or unhandled rejections on desktop-only
    // sync preload APIs absent from upstream apps/web/shim.js.
    const wrappedTheme = wrapNamespace(baseApi.theme, { attachedMode: undefined });
    const wrappedLocalAgent = wrapNamespace(baseApi.localAgent, {
      notifyConfirmationReady() {},
    });
    const wrappedComposerClipboard = wrapNamespace(baseApi.composerClipboard, {
      prepare() {},
      register() { return null; },
      resolve() { return null; },
    });

    const topOverrides = {
      dialog: wrappedDialog,
      theme: wrappedTheme,
      localAgent: wrappedLocalAgent,
      composerClipboard: wrappedComposerClipboard,
      // Suppress desktop-only unattended service flags that would otherwise be
      // truthy functions through upstream apps/web/shim.js's catch-all Proxy.
      unattendedService: undefined,
      firstServiceConnection: false,
      async openPath(filePathOrUrl, ...rest) {
        const sdk = await getSdk();
        if (sdk && isHttpUrl(filePathOrUrl)) {
          openUrl?.(filePathOrUrl);
          return { success: true };
        }
        if (sdk && isAbsPosixPath(filePathOrUrl)) {
          if (typeof sdk.openFile === 'function') {
            try { await sdk.openFile(filePathOrUrl); return { success: true }; } catch {}
          }
          if (typeof sdk.openFileManager === 'function') {
            try { await sdk.openFileManager(filePathOrUrl); return { success: true }; } catch {}
          }
        }
        return baseApi.openPath?.(filePathOrUrl, ...rest);
      },
      async canRevealChatFile(filePath) {
        const sdk = await getSdk();
        if (sdk && typeof sdk.openFileManager === 'function') {
          return isAbsPosixPath(filePath);
        }
        try {
          return (await baseApi.canRevealChatFile?.(filePath)) === true;
        } catch {
          return false;
        }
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

  function subscribePlatform(sdk, update) {
    if (typeof sdk.$on !== 'function' || sdk.isWeb === false || sdk.isStandaloneWeb === true) return [];
    // A missing or slow event bus must not delay the existing native methods.
    return ['theme', 'language'].map(async key => {
      const event = `os/${key}`;
      const listener = value => {
        if (!isDisplayText(value)) return;
        if (key === 'theme' && value !== 'dark' && value !== 'light') return;
        update(key, value);
      };
      try {
        const off = await sdk.$on(event, listener);
        // @trimjs/web-app 0.6 returns Promise<void> and requires the original listener.
        return typeof off === 'function' ? off : () => sdk.$off?.(event, listener);
      } catch {}
    });
  }

  function installFnosBridge(win, options = {}) {
    if (!win || !win.electronAPI) return { active: false, ready: Promise.resolve(null) };
    const prefix = normalizePrefix(options.prefix ?? win.__CINDY_BASE__);
    const listeners = new Set();
    const state = {
      active: false, config: null, sdk: null,
      get platformConfig() { return state.config; },
      onPlatformChange(callback) {
        listeners.add(callback);
        return () => listeners.delete(callback);
      },
      resolveDisplayPath: path => resolveDisplayPath(win, prefix, path, state.config?.language),
      consumeHandoffPath: () => consumeHandoffPath(win),
    };
    const inIframe = options.inIframe ?? (win.top !== win);
    const loadSdk = options.loadSdk ?? (() => import(`${prefix}/_fnos/sdk.js`));
    const openUrl = options.openUrl ?? (url => win.open?.(url, '_blank', 'noopener,noreferrer'));

    let closed = false;
    let subscriptions = [];
    if (inIframe) {
      win.addEventListener?.('pagehide', event => {
        if (event.persisted || closed) return;
        closed = true;
        listeners.clear();
        for (const subscription of subscriptions) subscription.then(off => off?.()).catch(() => {});
      });
    }

    function publishPlatform(config) {
      const detail = Object.freeze({ ...config });
      state.config = detail;
      // Leave Cindy's own theme, locale and saved preferences untouched.
      const dataset = win.document?.documentElement?.dataset;
      if (dataset && (detail.theme === 'light' || detail.theme === 'dark')) dataset.fnosTheme = detail.theme;
      if (dataset && isDisplayText(detail.language)) dataset.fnosLanguage = detail.language;
      for (const callback of [...listeners]) {
        try { Promise.resolve(callback(detail)).catch(() => {}); } catch {}
      }
      if (typeof win.CustomEvent === 'function') {
        win.dispatchEvent?.(new win.CustomEvent('fnos:platform-change', { detail }));
      }
    }

    let sdkPromise = null;
    function getSdk() {
      if (!inIframe) return Promise.resolve(null);
      if (sdkPromise) return sdkPromise;
      sdkPromise = (async () => {
        try {
          const mod = await loadSdk();
          const TrimApp = mod?.TrimApp ?? mod?.default?.TrimApp ?? mod?.default;
          if (closed || typeof TrimApp !== 'function') return null;
          const sdk = new TrimApp();
          if (typeof sdk.ready === 'function') await sdk.ready();
          if (closed || typeof sdk.getPlatformConfig !== 'function') return null;
          const config = await sdk.getPlatformConfig();
          if (closed) return null;
          state.sdk = sdk;
          state.active = true;
          syncTitle(win, sdk);
          publishPlatform(config);
          subscriptions = subscribePlatform(sdk, (key, value) => {
            if (!closed && state.config[key] !== value) publishPlatform({ ...state.config, [key]: value });
          });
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
