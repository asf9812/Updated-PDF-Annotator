import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const authSource = fs.readFileSync(new URL('../www/assets/firebase-drive-auth.js', import.meta.url), 'utf8');
const storageSource = fs.readFileSync(new URL('../www/assets/document-intelligence-storage.js', import.meta.url), 'utf8');
const serverSource = fs.readFileSync(new URL('../server.mjs', import.meta.url), 'utf8');
const indexHtml = fs.readFileSync(new URL('../www/index.html', import.meta.url), 'utf8');
const serviceWorker = fs.readFileSync(new URL('../www/service-worker.js', import.meta.url), 'utf8');

function loadAuthApi() {
  const context = vm.createContext({ console, URL, URLSearchParams, Response, Blob, TextEncoder, TextDecoder, fetch: async () => new Response('{}', { status: 404 }) });
  context.globalThis = context;
  vm.runInContext(authSource, context, { filename: 'firebase-drive-auth.js' });
  return context.PDFStudioFirebaseDriveAuth;
}

function createSdk(overrides = {}) {
  const calls = { scopes: [], custom: [], popup: 0, reauthPopup: 0, redirect: 0, reauthRedirect: 0, redirectResult: 0 };
  const auth = { currentUser: overrides.currentUser || null };
  class GoogleAuthProvider {
    addScope(scope) { calls.scopes.push(scope); }
    setCustomParameters(value) { calls.custom.push(value); }
    static credentialFromResult(result) { return result?._token ? { accessToken: result._token } : null; }
  }
  const app = { name: '[DEFAULT]' };
  const appSdk = {
    getApps: () => [],
    initializeApp(config) { calls.config = config; return app; }
  };
  const authSdk = {
    GoogleAuthProvider,
    getAuth() { return auth; },
    async getRedirectResult() { calls.redirectResult++; return overrides.redirectResult || null; },
    async signInWithPopup() {
      calls.popup++;
      if (overrides.popupError) throw overrides.popupError;
      const user = overrides.user || { email: 'alex@example.com', displayName: 'Alex' };
      auth.currentUser = user;
      return { user, _token: overrides.token || 'firebase-drive-token' };
    },
    async reauthenticateWithPopup(user) {
      calls.reauthPopup++;
      if (overrides.popupError) throw overrides.popupError;
      return { user, _token: overrides.token || 'firebase-drive-token' };
    },
    async signInWithRedirect() { calls.redirect++; },
    async reauthenticateWithRedirect() { calls.reauthRedirect++; }
  };
  return { sdk: { appSdk, authSdk }, calls, auth };
}

const firebaseConfig = {
  apiKey: 'public-api-key',
  authDomain: 'pdf-studio.firebaseapp.com',
  projectId: 'pdf-studio',
  appId: '1:123:web:abc'
};

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('Firebase Google sign-in requests only the existing drive.file scope and returns an in-memory access token', async () => {
  const api = loadAuthApi();
  const mock = createSdk();
  const auth = api.createFirebaseDriveAuth({ firebaseConfig, sdk: mock.sdk });
  const result = await auth.connect();
  assert.equal(result.connected, true);
  assert.deepEqual(mock.calls.scopes, ['https://www.googleapis.com/auth/drive.file']);
  assert.equal(auth._tokenForTest(), 'firebase-drive-token');
  assert.equal(result.account.email, 'alex@example.com');
  assert.doesNotMatch(authSource, /localStorage|indexedDB|cacheSet/);
});

await test('Firebase configuration can come from /api/config with no Google OAuth client ID', async () => {
  const api = loadAuthApi();
  const mock = createSdk();
  const fetched = [];
  const auth = api.createFirebaseDriveAuth({
    sdk: mock.sdk,
    fetchImpl: async url => { fetched.push(String(url)); return Response.json({ firebase: firebaseConfig }); }
  });
  assert.equal(await auth.refreshConfiguration(), true);
  assert.equal(JSON.stringify(auth.config), JSON.stringify(firebaseConfig));
  await auth.connect();
  assert.deepEqual(fetched, ['/api/config']);
});

await test('existing Firebase user reauthenticates with Google to obtain a fresh Drive token', async () => {
  const api = loadAuthApi();
  const currentUser = { email: 'existing@example.com' };
  const mock = createSdk({ currentUser, token: 'fresh-token' });
  const auth = api.createFirebaseDriveAuth({ firebaseConfig, sdk: mock.sdk });
  await auth.connect();
  assert.equal(mock.calls.reauthPopup, 1);
  assert.equal(mock.calls.popup, 0);
  assert.equal(auth._tokenForTest(), 'fresh-token');
});

await test('popup-blocked and unsupported hosted contexts return popup guidance without Firebase redirect', async () => {
  const api = loadAuthApi();
  for (const code of ['auth/popup-blocked', 'auth/operation-not-supported-in-this-environment']) {
    const mock = createSdk({ popupError: Object.assign(new Error(code), { code }) });
    const auth = api.createFirebaseDriveAuth({ firebaseConfig, sdk: mock.sdk });
    await assert.rejects(() => auth.connect(), error => error.code === 'PDF_STUDIO_GOOGLE_SIGN_IN_POPUP_REQUIRED' && /Allow popups for PDF Studio/.test(error.message));
    assert.equal(mock.calls.redirect, 0);
    assert.equal(mock.calls.reauthRedirect, 0);
    assert.equal(auth.isConnected(), false);
  }

  const closed = createSdk({ popupError: Object.assign(new Error('closed'), { code: 'auth/popup-closed-by-user' }) });
  const closedAuth = api.createFirebaseDriveAuth({ firebaseConfig, sdk: closed.sdk });
  await assert.rejects(() => closedAuth.connect(), /closed/);
  assert.equal(closed.calls.redirect, 0);
});

await test('hosted default auth does not consume redirect results or include redirect calls', async () => {
  const api = loadAuthApi();
  const mock = createSdk({ redirectResult: { user: { email: 'redirect@example.com' }, _token: 'redirect-token' } });
  const auth = api.createFirebaseDriveAuth({ firebaseConfig, sdk: mock.sdk });
  const result = await auth.connect();
  assert.equal(result.connected, true);
  assert.equal(mock.calls.redirectResult, 0);
  assert.equal(mock.calls.redirect, 0);
  assert.equal(mock.calls.reauthRedirect, 0);
  assert.equal(auth._tokenForTest(), 'firebase-drive-token');
  assert.doesNotMatch(authSource, /signInWithRedirect|reauthenticateWithRedirect|getRedirectResult/);
});

await test('disconnect clears the temporary Drive token while keeping Firebase authentication separate', async () => {
  const api = loadAuthApi();
  const mock = createSdk();
  const fetched = [];
  const auth = api.createFirebaseDriveAuth({ firebaseConfig, sdk: mock.sdk, fetchImpl: async url => { fetched.push(String(url)); return new Response('{}'); } });
  await auth.connect();
  const firebaseUser = mock.auth.currentUser;
  await auth.disconnect();
  assert.equal(auth.isConnected(), false);
  assert.equal(auth._tokenForTest(), null);
  assert.equal(mock.auth.currentUser, firebaseUser, 'Drive disconnect must preserve the Firebase account session');
  assert.deepEqual(fetched, []);
  assert.doesNotMatch(authSource, /oauth2\.googleapis\.com\/revoke/);
});

await test('default Document Intelligence Drive client consumes the Firebase auth provider rather than a client-id setting', async () => {
  const authApi = loadAuthApi();
  const mock = createSdk({ token: 'bridge-token' });
  const firebaseAuth = authApi.createFirebaseDriveAuth({ firebaseConfig, sdk: mock.sdk });
  const context = vm.createContext({ console, URL, URLSearchParams, Response, Blob, TextEncoder, TextDecoder, crypto: globalThis.crypto, PDF_STUDIO_BUILD: { portableIndexFormatVersion: 1, documentIntelligenceSchema: 'm1.2' }, PDFStudioFirebaseDriveAuth: firebaseAuth });
  context.globalThis = context;
  vm.runInContext(storageSource, context, { filename: 'document-intelligence-storage.js' });
  const drive = context.PDFStudioDocumentIntelligenceStorage.createDriveClient({ authProvider: firebaseAuth, fetchImpl: async () => new Response('{}', { status: 500 }) });
  assert.equal(drive.authMode, 'firebase');
  assert.equal(await drive.refreshConfiguration(), true);
  await drive.connect();
  assert.equal(drive._tokenForTest(), 'bridge-token');
});

await test('hosted configuration exposes Firebase public config and removes GOOGLE_DRIVE_CLIENT_ID from the default deployment contract', () => {
  assert.match(serverSource, /FIREBASE_CONFIG_JSON/);
  assert.match(serverSource, /firebase: publicFirebaseConfig\(\)/);
  assert.doesNotMatch(serverSource, /process\.env\.GOOGLE_DRIVE_CLIENT_ID/);
  assert.doesNotMatch(fs.readFileSync(new URL('../.env.example', import.meta.url), 'utf8'), /GOOGLE_DRIVE_CLIENT_ID/);
  assert.doesNotMatch(storageSource, /Google Drive backup unavailable until GOOGLE_DRIVE_CLIENT_ID is configured\./);
});

await test('Firebase auth bridge loads before Document Intelligence storage and is included in the PWA shell', () => {
  const authAt = indexHtml.indexOf('assets/firebase-drive-auth.js');
  const storageAt = indexHtml.indexOf('assets/document-intelligence-storage.js');
  assert.ok(authAt > 0 && authAt < storageAt);
  assert.match(serviceWorker, /\.\/assets\/firebase-drive-auth\.js/);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.20 Firebase Drive authentication checks passed.`);
if (failed.length) process.exitCode = 1;
