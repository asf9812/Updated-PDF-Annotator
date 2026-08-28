'use strict';

(function installFirebaseDriveAuth(root) {
  const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const DEFAULT_FIREBASE_SDK_VERSION = '11.10.0';
  const REQUIRED_CONFIG_KEYS = ['apiKey', 'authDomain', 'projectId', 'appId'];
  const POPUP_REQUIRED_CODE = 'PDF_STUDIO_GOOGLE_SIGN_IN_POPUP_REQUIRED';
  const POPUP_REQUIRED_MESSAGE = 'Google sign-in was blocked by this browser. Allow popups for PDF Studio and try Connect Google Drive again.';
  const NOT_CONFIGURED_MESSAGE = 'Firebase integration is not configured. In Google AI Studio, enable Firebase Firestore & Auth, then connect its generated Firebase Authentication instance to PDF Studio.';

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
    try {
      if (typeof authSdk?.credentialFromResult === 'function') return authSdk.credentialFromResult(result)?.accessToken || null;
      return authSdk?.GoogleAuthProvider?.credentialFromResult?.(result)?.accessToken || null;
    } catch { return null; }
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
    const configAdapter = options.configAdapter || root.PDFStudioFirebaseConfigAdapter || null;
    let nativeIntegration = options.nativeIntegration || null;
    let config = normalizeConfig(options.firebaseConfig || root.PDF_STUDIO_CONFIG?.FIREBASE);
    let configurationChecked = Boolean(config || options.firebaseConfig !== undefined);
    let sdkPromise = null;
    let app = null;
    let auth = null;
    let accessToken = null;
    let account = null;
    let initializationError = null;

    function currentNativeIntegration() {
      const candidate = nativeIntegration || configAdapter?.getNativeIntegration?.() || null;
      if (!candidate) return null;
      if (configAdapter?.normalizeNativeIntegration) {
        const normalized = configAdapter.normalizeNativeIntegration(candidate);
        if (normalized) nativeIntegration = normalized;
      } else {
        nativeIntegration = candidate;
      }
      return nativeIntegration;
    }

    async function refreshManualConfiguration() {
      if (config || configurationChecked) return Boolean(config);
      configurationChecked = true;
      if (!fetchImpl) return false;
      try {
        const response = await fetchImpl('/api/config', { headers: { Accept: 'application/json' }, cache: 'no-store' });
        if (response.ok) config = normalizeConfig((await response.json())?.firebase);
      } catch {}
      return Boolean(config);
    }

    async function refreshConfiguration() {
      if (currentNativeIntegration()) return true;
      return refreshManualConfiguration();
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
      const native = currentNativeIntegration();
      try {
        if (native) {
          app = native.app || app;
          auth = native.auth;
          if (!auth) throw new Error('AI Studio Firebase Authentication is unavailable.');
          if (!account && auth.currentUser) account = auth.currentUser;
          initializationError = null;
          configAdapter?.markInitialized?.();
          configAdapter?.setFirebaseSignedIn?.(Boolean(auth.currentUser));
          return { authSdk: native.authSdk, auth };
        }
        if (!await refreshManualConfiguration()) throw new Error(NOT_CONFIGURED_MESSAGE);
        const { appSdk, authSdk } = await loadSdk();
        if (!app) {
          const existing = typeof appSdk.getApps === 'function' ? appSdk.getApps().find(candidate => candidate?.name === '[DEFAULT]') : null;
          app = existing || appSdk.initializeApp(config);
        }
        if (!auth) auth = authSdk.getAuth(app);
        if (!account && auth.currentUser) account = auth.currentUser;
        initializationError = null;
        configAdapter?.markInitialized?.();
        configAdapter?.setFirebaseSignedIn?.(Boolean(auth.currentUser));
        return { authSdk, auth };
      } catch (error) {
        initializationError = error;
        configAdapter?.markInitializationFailed?.(error);
        throw error;
      }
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
      configAdapter?.setFirebaseSignedIn?.(Boolean(account || auth.currentUser));
      configAdapter?.setDriveConnected?.(true);
      return { connected: true, scope: DRIVE_SCOPE, account: account ? { email: account.email || '', displayName: account.displayName || '' } : null };
    }

    function clearAccessToken() {
      accessToken = null;
      if (auth?.currentUser) account = auth.currentUser;
      configAdapter?.setFirebaseSignedIn?.(Boolean(auth?.currentUser));
      configAdapter?.setDriveConnected?.(false);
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

    function getConfigurationStatus() {
      const native = currentNativeIntegration();
      const manualConfigured = Boolean(config);
      const adapterStatus = configAdapter?.getStatus?.(manualConfigured) || null;
      const source = native ? 'ai-studio-native' : (manualConfigured ? 'manual-fallback' : 'none');
      return {
        source,
        nativeDetected: Boolean(native),
        manualFallbackDetected: !native && manualConfigured,
        configured: Boolean(native || manualConfigured),
        initialized: Boolean(auth) && !initializationError,
        initializationFailed: Boolean(initializationError || adapterStatus?.initializationFailed),
        initializationError: String(initializationError?.message || adapterStatus?.initializationError || '').trim() || null,
        firebaseSignedIn: Boolean(auth?.currentUser || account || adapterStatus?.firebaseSignedIn),
        driveConnected: Boolean(accessToken),
        label: source === 'ai-studio-native' ? 'Firebase native integration detected'
          : source === 'manual-fallback' ? 'Firebase manual fallback detected'
          : 'Firebase not configured'
      };
    }

    return {
      DRIVE_SCOPE,
      POPUP_REQUIRED_CODE,
      POPUP_REQUIRED_MESSAGE,
      NOT_CONFIGURED_MESSAGE,
      refreshConfiguration,
      connect,
      disconnect,
      clearAccessToken,
      isConfigured: () => Boolean(currentNativeIntegration() || config),
      isConnected: () => Boolean(accessToken),
      getAccessToken: () => accessToken,
      getAccount: () => account,
      getConfigurationStatus,
      get config() { return config ? { ...config } : null; },
      _tokenForTest: () => accessToken,
      _ensureAuthForTest: ensureAuth
    };
  }

  const api = createFirebaseDriveAuth();
  api.createFirebaseDriveAuth = createFirebaseDriveAuth;
  api.normalizeConfig = normalizeConfig;
  api.credentialAccessToken = credentialAccessToken;
  api.popupNeedsGuidance = popupNeedsGuidance;
  api.popupRequiredError = popupRequiredError;
  root.PDFStudioFirebaseDriveAuth = api;
})(globalThis);
