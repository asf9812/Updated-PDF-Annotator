import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const buildSource = fs.readFileSync(path.join(ROOT, 'www/assets/build-info.js'), 'utf8');
const adapterSource = fs.readFileSync(path.join(ROOT, 'www/assets/firebase-config-adapter.js'), 'utf8');
const authSource = fs.readFileSync(path.join(ROOT, 'www/assets/firebase-drive-auth.js'), 'utf8');
const storageSource = fs.readFileSync(path.join(ROOT, 'www/assets/document-intelligence-storage.js'), 'utf8');
const indexSource = fs.readFileSync(path.join(ROOT, 'www/index.html'), 'utf8');
const serviceWorkerSource = fs.readFileSync(path.join(ROOT, 'www/service-worker.js'), 'utf8');
const serverSource = fs.readFileSync(path.join(ROOT, 'server.mjs'), 'utf8');

const fp = 'c'.repeat(64);
const manualConfig = { apiKey: 'manual-key', authDomain: 'manual.firebaseapp.com', projectId: 'manual-project', appId: '1:manual:web:app' };

function makeRecord() {
  return {
    schemaVersion: 'm1.2', fingerprint: fp, documentTitle: 'Native Firebase Test', pageCount: 1,
    status: 'ready', statusText: 'Ready', pages: [{ pageNumber: 1, status: 'ready', text: 'hello' }],
    chunks: [{ id: 'c1', pageNumber: 1, text: 'hello' }], sections: [], sourceMetadata: { fileName: 'test.pdf' }
  };
}

function createNativeIntegration(overrides = {}) {
  const calls = { scopes: [], popup: 0, reauthPopup: 0 };
  const auth = { currentUser: overrides.currentUser || null };
  class GoogleAuthProvider {
    addScope(scope) { calls.scopes.push(scope); }
    setCustomParameters() {}
    static credentialFromResult(result) { return { accessToken: result?._token || null }; }
  }
  async function signInWithPopup() {
    calls.popup++;
    if (overrides.popupError) throw overrides.popupError;
    const user = overrides.user || { email: 'alex@example.com', displayName: 'Alex' };
    auth.currentUser = user;
    return { user, _token: overrides.token || 'native-drive-token' };
  }
  async function reauthenticateWithPopup(user) {
    calls.reauthPopup++;
    if (overrides.popupError) throw overrides.popupError;
    return { user, _token: overrides.token || 'native-drive-token' };
  }
  return { integration: { auth, GoogleAuthProvider, signInWithPopup, reauthenticateWithPopup }, calls, auth };
}

function createContext({ native = null, fetchImpl = null } = {}) {
  const context = vm.createContext({
    console, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, Blob, Response,
    CompressionStream, DecompressionStream, URL, URLSearchParams, setTimeout, clearTimeout,
    fetch: fetchImpl || (async () => Response.json({ firebase: null }))
  });
  context.globalThis = context;
  vm.runInContext(buildSource, context, { filename: 'build-info.js' });
  vm.runInContext(adapterSource, context, { filename: 'firebase-config-adapter.js' });
  if (native) assert.equal(context.PDFStudioFirebaseConfigAdapter.registerNativeIntegration(native), true);
  vm.runInContext(authSource, context, { filename: 'firebase-drive-auth.js' });
  vm.runInContext(storageSource, context, { filename: 'document-intelligence-storage.js' });
  return context;
}

function createManualSdk() {
  const calls = { scopes: [], popup: 0 };
  const auth = { currentUser: null };
  class GoogleAuthProvider {
    addScope(scope) { calls.scopes.push(scope); }
    setCustomParameters() {}
    static credentialFromResult(result) { return { accessToken: result?._token || null }; }
  }
  const app = { name: '[DEFAULT]' };
  return {
    calls,
    sdk: {
      appSdk: { getApps: () => [], initializeApp: config => ({ ...app, config }) },
      authSdk: {
        GoogleAuthProvider,
        getAuth: () => auth,
        async signInWithPopup() { calls.popup++; const user = { email: 'manual@example.com' }; auth.currentUser = user; return { user, _token: 'manual-drive-token' }; }
      }
    }
  };
}

function createDriveFetch(token = 'native-drive-token') {
  const files = new Map();
  const calls = [];
  let sequence = 0;
  const parseMetadata = async blob => {
    const text = await blob.text();
    const match = text.match(/Content-Type: application\/json; charset=UTF-8\r\n\r\n(\{.*?\})\r\n--/s);
    return JSON.parse(match[1]);
  };
  const fetchImpl = async (url, init = {}) => {
    const text = typeof init.body?.text === 'function' ? await init.body.text() : (typeof init.body === 'string' ? init.body : '');
    calls.push({ url: String(url), method: init.method || 'GET', authorization: init.headers?.Authorization || null, body: text });
    const target = new URL(String(url));
    if (target.pathname === '/drive/v3/files' && (init.method || 'GET') === 'GET') {
      const q = target.searchParams.get('q') || '';
      let output = [...files.values()];
      if (q.includes('pdfStudioDocumentIntelligenceFolder')) output = output.filter(file => file.mimeType === 'application/vnd.google-apps.folder');
      if (q.includes('pdfStudioDocumentIntelligenceIndex')) output = output.filter(file => file.appProperties?.pdfStudioDocumentIntelligenceIndex === '1');
      const fingerprint = q.match(/key='fingerprint' and value='([a-f0-9]+)'/)?.[1];
      if (fingerprint) output = output.filter(file => file.appProperties?.fingerprint === fingerprint);
      return Response.json({ files: output });
    }
    if (target.pathname === '/drive/v3/files' && init.method === 'POST') {
      const id = `folder-${++sequence}`;
      const file = { id, ...JSON.parse(init.body), modifiedTime: new Date(sequence * 1000).toISOString() };
      files.set(id, file);
      return Response.json(file);
    }
    if (target.pathname.startsWith('/upload/drive/v3/files')) {
      const existingId = target.pathname.split('/').filter(Boolean)[4] || null;
      const metadata = await parseMetadata(init.body);
      const id = existingId || `index-${++sequence}`;
      const file = { id, ...metadata, modifiedTime: new Date(sequence * 1000).toISOString(), size: String(init.body.size) };
      files.set(id, file);
      return Response.json(file);
    }
    return Response.json({ error: { message: 'Unhandled request' } }, { status: 500 });
  };
  return { files, calls, fetchImpl, token };
}

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('TEST A — native AI Studio Firebase integration is preferred and manual config is not required', async () => {
  const native = createNativeIntegration();
  let configFetches = 0;
  const context = createContext({ native: native.integration, fetchImpl: async () => { configFetches++; return Response.json({ firebase: null }); } });
  const auth = context.PDFStudioFirebaseDriveAuth;
  assert.equal(await auth.refreshConfiguration(), true);
  const before = auth.getConfigurationStatus();
  assert.equal(before.source, 'ai-studio-native');
  assert.equal(before.nativeDetected, true);
  assert.equal(configFetches, 0, 'native integration should not require /api/config');
  await auth.connect();
  const after = auth.getConfigurationStatus();
  assert.equal(after.initialized, true);
  assert.equal(after.firebaseSignedIn, true);
  assert.equal(after.driveConnected, true);
  assert.deepEqual(native.calls.scopes, ['https://www.googleapis.com/auth/drive.file']);
});

await test('TEST B — native integration absent falls back to the existing manual Firebase config path', async () => {
  const context = createContext();
  const manual = createManualSdk();
  const auth = context.PDFStudioFirebaseDriveAuth.createFirebaseDriveAuth({ firebaseConfig: manualConfig, sdk: manual.sdk, configAdapter: context.PDFStudioFirebaseConfigAdapter });
  assert.equal(await auth.refreshConfiguration(), true);
  assert.equal(auth.getConfigurationStatus().source, 'manual-fallback');
  await auth.connect();
  assert.equal(auth.getAccessToken(), 'manual-drive-token');
  assert.deepEqual(manual.calls.scopes, ['https://www.googleapis.com/auth/drive.file']);
});

await test('TEST C — no Firebase configuration does not crash local PDF Studio functionality', async () => {
  const context = createContext({ fetchImpl: async () => Response.json({ firebase: null }) });
  const auth = context.PDFStudioFirebaseDriveAuth;
  assert.equal(await auth.refreshConfiguration(), false);
  assert.equal(auth.getConfigurationStatus().source, 'none');
  assert.equal(auth.getConfigurationStatus().label, 'Firebase not configured');
  await assert.rejects(() => auth.connect(), /Firebase integration is not configured/);
  const store = context.PDFStudioDocumentIntelligenceStorage.createMemoryStore();
  const record = makeRecord();
  await store.put(`doc-intel-${fp}`, record);
  assert.equal((await store.get(`doc-intel-${fp}`)).fingerprint, fp, 'local Document Intelligence must remain usable without Firebase');
  assert.match(storageSource, /Firebase not configured\. In Google AI Studio, enable Firebase Firestore & Auth/);
});

await test('TEST D — Document Intelligence runtime does not initialize or write Firestore', async () => {
  const runtimeSources = [adapterSource, authSource, storageSource, fs.readFileSync(path.join(ROOT, 'www/assets/app.js'), 'utf8')].join('\n');
  assert.doesNotMatch(runtimeSources, /firebase\/firestore|firebase-firestore|getFirestore\s*\(|addDoc\s*\(|setDoc\s*\(|writeBatch\s*\(/i);
  assert.doesNotMatch(storageSource, /firebase\/firestore|getFirestore\s*\(|addDoc\s*\(|setDoc\s*\(|writeBatch\s*\(/i);
  assert.match(storageSource, /const KEY_PREFIX = 'doc-intel-'/);
});

await test('TEST E — native-config Drive auth keeps drive.file, memory-only token, and update-in-place backup', async () => {
  const native = createNativeIntegration();
  const context = createContext({ native: native.integration });
  const auth = context.PDFStudioFirebaseDriveAuth;
  const driveMock = createDriveFetch();
  const drive = context.PDFStudioDocumentIntelligenceStorage.createDriveClient({ authProvider: auth, fetchImpl: driveMock.fetchImpl });
  const record = makeRecord();
  const first = await drive.backup(record);
  const second = await drive.backup(record);
  assert.equal(first.id, second.id);
  assert.equal(second.updatedExisting, true);
  assert.deepEqual(native.calls.scopes, ['https://www.googleapis.com/auth/drive.file']);
  assert.ok(driveMock.calls.every(call => call.authorization === 'Bearer native-drive-token'));
  assert.ok(driveMock.calls.every(call => !call.url.includes('native-drive-token') && !call.body.includes('native-drive-token')));
  assert.equal([...driveMock.files.values()].filter(file => file.appProperties?.pdfStudioDocumentIntelligenceIndex === '1').length, 1);
  assert.doesNotMatch(authSource, /localStorage|indexedDB|document\.cookie/);
});

await test('TEST F — popup blocked on native AI Studio path retains M3.21 actionable guidance', async () => {
  const popupError = Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' });
  const native = createNativeIntegration({ popupError });
  const context = createContext({ native: native.integration });
  const auth = context.PDFStudioFirebaseDriveAuth;
  await assert.rejects(() => auth.connect(), error => error.code === 'PDF_STUDIO_GOOGLE_SIGN_IN_POPUP_REQUIRED' && /Allow popups for PDF Studio/.test(error.message));
  assert.equal(native.calls.popup, 1);
  assert.equal(auth.isConnected(), false);
  assert.doesNotMatch(authSource, /signInWithRedirect|reauthenticateWithRedirect|getRedirectResult/);
});

await test('TEST G — native-path Drive 401 clears the stale token and requires explicit reconnect', async () => {
  const native = createNativeIntegration();
  const context = createContext({ native: native.integration });
  const auth = context.PDFStudioFirebaseDriveAuth;
  const drive = context.PDFStudioDocumentIntelligenceStorage.createDriveClient({
    authProvider: auth,
    fetchImpl: async () => Response.json({ error: { message: 'Invalid Credentials' } }, { status: 401 })
  });
  const record = makeRecord();
  await drive.connect();
  const popupBefore = native.calls.popup + native.calls.reauthPopup;
  await assert.rejects(() => drive.backup(record), error => error.code === 'DRIVE_AUTH_EXPIRED' && /Reconnect Google Drive/.test(error.message));
  assert.equal(drive._tokenForTest(), null);
  assert.equal(auth._tokenForTest(), null);
  assert.equal(native.calls.popup + native.calls.reauthPopup, popupBefore, '401 must not launch a background popup');
});

await test('Adapter load order, offline shell, and server fallback preserve the M3.22 integration contract', async () => {
  assert.ok(indexSource.indexOf('firebase-config-adapter.js') < indexSource.indexOf('firebase-drive-auth.js'));
  assert.match(serviceWorkerSource, /firebase-config-adapter\.js/);
  assert.match(serverSource, /FIREBASE_CONFIG_JSON/);
  assert.doesNotMatch(serverSource, /GOOGLE_DRIVE_CLIENT_ID|OAUTH_CLIENT_SECRET/);
  assert.match(adapterSource, /registerNativeIntegration/);
  assert.match(adapterSource, /SOURCE_NATIVE = 'ai-studio-native'/);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.22 AI Studio native Firebase integration checks passed.`);
if (failed.length) process.exitCode = 1;
