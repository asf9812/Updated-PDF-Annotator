'use strict';

(function installFirebaseDriveAuth(root) {
  const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const DEFAULT_FIREBASE_SDK_VERSION = '11.10.0';
  const REQUIRED_CONFIG_KEYS = ['apiKey', 'authDomain', 'projectId', 'appId'];
  const POPUP_REQUIRED_CODE = 'PDF_STUDIO_GOOGLE_SIGN_IN_POPUP_REQUIRED';
  const POPUP_REQUIRED_MESSAGE = 'Google sign-in was blocked by this browser. Allow popups for PDF Studio and try Connect Google Drive again.';

  function normalizeConfig(value) {
    if (!value || typeof value !== 'object') return null;
    const config = {
      apiKey: String(value.apiKey || '').trim(),
      authDomain: String(value.authDomain || '').trim(),
      projectId: String(value.projectId || '').trim(),
      appId: String(value.appId || '').trim()
    };
    for (const optional of ['storageBucket', 'messagingSenderId', 'measurementId']) {
      const text = String(value[optional] || '').trim();
      if (text) config[optional] = text;
    }
    return REQUIRED_CONFIG_KEYS.every(key => config[key]) ? config : null;
  }

  function credentialAccessToken(authSdk, result) {
    try { return authSdk.GoogleAuthProvider.credentialFromResult(result)?.accessToken || null; }
    catch { return null; }
  }

  function popupNeedsGuidance(error) {
    return ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment'].includes(String(error?.code || ''));
  }

  function popupRequiredError(error) {
    const output = new Error(POPUP_REQUIRED_MESSAGE);
    output.code = POPUP_REQUIRED_CODE;
    output.cause = error;
    return output;
  }

  function createFirebaseDriveAuth(options = {}) {
    const fetchImpl = options.fetchImpl || root.fetch?.bind(root);
    const dynamicImport = options.dynamicImport || (url => import(url));
    const sdkVersion = String(options.sdkVersion || DEFAULT_FIREBASE_SDK_VERSION).trim() || DEFAULT_FIREBASE_SDK_VERSION;
    let config = normalizeConfig(options.firebaseConfig || root.PDF_STUDIO_CONFIG?.FIREBASE);
    let configurationChecked = Boolean(config || options.firebaseConfig !== undefined);
    let sdkPromise = null;
    let app = null;
    let auth = null;
    let accessToken = null;
    let account = null;

    async function refreshConfiguration() {
      if (config || configurationChecked) return Boolean(config);
      configurationChecked = true;
      if (!fetchImpl) return false;
      try {
        const response = await fetchImpl('/api/config', { headers: { Accept: 'application/json' }, cache: 'no-store' });
        if (response.ok) config = normalizeConfig((await response.json())?.firebase);
      } catch {}
      return Boolean(config);
    }

    async function loadSdk() {
      if (options.sdk) return options.sdk;
      if (!sdkPromise) {
        sdkPromise = Promise.all([
          dynamicImport(`https://www.gstatic.com/firebasejs/${encodeURIComponent(sdkVersion)}/firebase-app.js`),
          dynamicImport(`https://www.gstatic.com/firebasejs/${encodeURIComponent(sdkVersion)}/firebase-auth.js`)
        ]).then(([appSdk, authSdk]) => ({ appSdk, authSdk }));
      }
      return sdkPromise;
    }

    async function ensureAuth() {
      if (!await refreshConfiguration()) throw new Error('Google Drive sign-in is unavailable until Firebase Authentication is configured for this PDF Studio deployment.');
      const { appSdk, authSdk } = await loadSdk();
      if (!app) {
        const existing = typeof appSdk.getApps === 'function' ? appSdk.getApps().find(candidate => candidate?.name === '[DEFAULT]') : null;
        app = existing || appSdk.initializeApp(config);
      }
      if (!auth) auth = authSdk.getAuth(app);
      if (!account && auth.currentUser) account = auth.currentUser;
      return { authSdk, auth };
    }

    function makeProvider(authSdk) {
      const provider = new authSdk.GoogleAuthProvider();
      provider.addScope(DRIVE_SCOPE);
      provider.setCustomParameters?.({ prompt: 'select_account' });
      return provider;
    }

    async function connect() {
      const { authSdk } = await ensureAuth();
      if (accessToken) return { connected: true, scope: DRIVE_SCOPE, account: account ? { email: account.email || '', displayName: account.displayName || '' } : null };
      const provider = makeProvider(authSdk);
      let result;
      try {
        result = auth.currentUser && typeof authSdk.reauthenticateWithPopup === 'function'
          ? await authSdk.reauthenticateWithPopup(auth.currentUser, provider)
          : await authSdk.signInWithPopup(auth, provider);
      } catch (error) {
        if (popupNeedsGuidance(error)) throw popupRequiredError(error);
        throw error;
      }
      const token = credentialAccessToken(authSdk, result);
      if (!token) throw new Error('Google sign-in completed, but Google Drive did not return an access token. Please reconnect and approve Drive access.');
      accessToken = token;
      account = result.user || auth.currentUser || null;
      return { connected: true, scope: DRIVE_SCOPE, account: account ? { email: account.email || '', displayName: account.displayName || '' } : null };
    }

    function clearAccessToken() {
      accessToken = null;
      if (auth?.currentUser) account = auth.currentUser;
      return { connected: false };
    }

    async function disconnect() {
      const token = accessToken;
      clearAccessToken();
      if (token && typeof options.revokeFn === 'function') {
        try { await options.revokeFn(token); } catch {}
      }
      return { connected: false, firebaseSignedIn: Boolean(auth?.currentUser) };
    }

    return {
      DRIVE_SCOPE,
      POPUP_REQUIRED_CODE,
      POPUP_REQUIRED_MESSAGE,
      refreshConfiguration,
      connect,
      disconnect,
      clearAccessToken,
      isConfigured: () => Boolean(config),
      isConnected: () => Boolean(accessToken),
      getAccessToken: () => accessToken,
      getAccount: () => account,
      get config() { return config ? { ...config } : null; },
      _tokenForTest: () => accessToken,
      _ensureAuthForTest: ensureAuth
    };
  }

  const api = createFirebaseDriveAuth();
  api.createFirebaseDriveAuth = createFirebaseDriveAuth;
  api.normalizeConfig = normalizeConfig;
  api.popupNeedsGuidance = popupNeedsGuidance;
  api.popupRequiredError = popupRequiredError;
  root.PDFStudioFirebaseDriveAuth = api;
})(globalThis);
