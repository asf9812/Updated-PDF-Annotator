import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const authSource = fs.readFileSync(new URL('../www/assets/firebase-drive-auth.js', import.meta.url), 'utf8');
const storageSource = fs.readFileSync(new URL('../www/assets/document-intelligence-storage.js', import.meta.url), 'utf8');
const buildSource = fs.readFileSync(new URL('../www/assets/build-info.js', import.meta.url), 'utf8');

const firebaseConfig = {
  apiKey: 'public-api-key',
  authDomain: 'pdf-studio.firebaseapp.com',
  projectId: 'pdf-studio',
  appId: '1:123:web:abc'
};

const fp = 'a'.repeat(64);
const makeRecord = () => ({
  schemaVersion: 'm1.2', fingerprint: fp, documentTitle: 'Hosted Auth Plan.pdf', pageCount: 1,
  sourceMetadata: { sources: [{ id: 's', name: 'Hosted Auth Plan.pdf', byteLength: 100, pageCount: 1 }] },
  status: 'ready', progressPct: 100, createdAt: 1, updatedAt: 2,
  pages: [{ pageIndex: 0, stages: { text: 'complete', chunks: 'complete', ocr: 'skipped' } }],
  sections: [], chunks: [{ id: 'c-a', pageIndex: 0, pageNumber: 1, text: 'bounded source text' }],
  index: { totalChunks: 1, avgChunkWords: 3, termDocFreq: {} }, enrichment: { enabled: false },
  stats: { totalWords: 3, totalChars: 19, totalChunks: 1, totalSections: 0, totalSheetsWithLabels: 0, ocrPageCount: 0, processingTimeMs: 1 }
});

function createSdk(overrides = {}) {
  const calls = { scopes: [], popup: 0, reauthPopup: 0, redirect: 0, reauthRedirect: 0, signOut: 0 };
  const auth = { currentUser: overrides.currentUser || null };
  class GoogleAuthProvider {
    addScope(scope) { calls.scopes.push(scope); }
    setCustomParameters() {}
    static credentialFromResult(result) { return result?._token ? { accessToken: result._token } : null; }
  }
  const app = { name: '[DEFAULT]' };
  const appSdk = { getApps: () => [], initializeApp: () => app };
  const authSdk = {
    GoogleAuthProvider,
    getAuth: () => auth,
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
    async reauthenticateWithRedirect() { calls.reauthRedirect++; },
    async signOut() { calls.signOut++; auth.currentUser = null; }
  };
  return { sdk: { appSdk, authSdk }, calls, auth };
}

function loadApis(mockSdk) {
  const context = vm.createContext({
    console, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, Blob, Response,
    CompressionStream, DecompressionStream, URL, URLSearchParams, setTimeout, clearTimeout
  });
  context.globalThis = context;
  vm.runInContext(buildSource, context, { filename: 'build-info.js' });
  vm.runInContext(authSource, context, { filename: 'firebase-drive-auth.js' });
  const auth = context.PDFStudioFirebaseDriveAuth.createFirebaseDriveAuth({ firebaseConfig, sdk: mockSdk.sdk });
  context.PDFStudioFirebaseDriveAuth = auth;
  vm.runInContext(storageSource, context, { filename: 'document-intelligence-storage.js' });
  return { context, auth, storage: context.PDFStudioDocumentIntelligenceStorage };
}

function createDriveFetch() {
  const files = new Map();
  const calls = [];
  let sequence = 0;
  const parseMetadata = async blob => {
    const text = await blob.text();
    const match = text.match(/Content-Type: application\/json; charset=UTF-8\r\n\r\n(\{.*?\})\r\n--/s);
    if (!match) throw new Error('Could not parse multipart metadata');
    return JSON.parse(match[1]);
  };
  const fetchImpl = async (url, init = {}) => {
    const bodyText = typeof init.body?.text === 'function' ? await init.body.text() : (typeof init.body === 'string' ? init.body : '');
    calls.push({ url: String(url), method: init.method || 'GET', authorization: init.headers?.Authorization || null, bodyText });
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
      const metadata = JSON.parse(init.body);
      const id = `folder-${++sequence}`;
      const file = { id, ...metadata, modifiedTime: new Date(sequence * 1000).toISOString() };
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
    return new Response(JSON.stringify({ error: { message: 'Unhandled mock request' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  };
  return { files, calls, fetchImpl };
}

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('TEST A — popup-blocked hosted deployment returns actionable guidance and never redirects', async () => {
  const error = Object.assign(new Error('blocked'), { code: 'auth/popup-blocked' });
  const mock = createSdk({ popupError: error });
  const { auth } = loadApis(mock);
  await assert.rejects(() => auth.connect(), value => value.code === 'PDF_STUDIO_GOOGLE_SIGN_IN_POPUP_REQUIRED' && /Allow popups for PDF Studio/.test(value.message));
  assert.equal(mock.calls.redirect, 0);
  assert.equal(mock.calls.reauthRedirect, 0);
  assert.equal(mock.calls.popup, 1);
  assert.equal(auth.isConnected(), false);
});

await test('TEST B — unsupported hosted environment also fails safely without redirect or loop', async () => {
  const error = Object.assign(new Error('unsupported'), { code: 'auth/operation-not-supported-in-this-environment' });
  const mock = createSdk({ popupError: error });
  const { auth } = loadApis(mock);
  await assert.rejects(() => auth.connect(), /Allow popups for PDF Studio/);
  assert.equal(mock.calls.redirect, 0);
  assert.equal(mock.calls.reauthRedirect, 0);
  assert.equal(mock.calls.popup, 1, 'one explicit connect gesture should make only one popup attempt');
  assert.equal(auth.isConnected(), false);
});

await test('TEST C — Drive disconnect clears only temporary Drive authorization and preserves Firebase account state', async () => {
  const mock = createSdk();
  const { auth, storage } = loadApis(mock);
  const forbiddenFetches = [];
  const drive = storage.createDriveClient({
    authProvider: auth,
    fetchImpl: async url => { forbiddenFetches.push(String(url)); return new Response('{}', { status: 500 }); }
  });
  await drive.connect();
  const firebaseUser = mock.auth.currentUser;
  assert.equal(drive._tokenForTest(), 'firebase-drive-token');
  assert.equal(auth._tokenForTest(), 'firebase-drive-token');
  await drive.disconnect();
  assert.equal(drive._tokenForTest(), null);
  assert.equal(auth._tokenForTest(), null);
  assert.equal(mock.auth.currentUser, firebaseUser);
  assert.equal(mock.calls.signOut, 0);
  assert.equal(drive.isConnected(), false);
  assert.equal(forbiddenFetches.some(url => url.includes('oauth2.googleapis.com/revoke')), false);
  assert.doesNotMatch(authSource, /oauth2\.googleapis\.com\/revoke/);
  assert.match(storageSource, /Drive: Not connected\. The temporary Drive access token was cleared from PDF Studio; Firebase sign-in remains active\./);
});

await test('TEST D — HTTP 401 clears stale Drive tokens without background popup/retry and leaves local index untouched', async () => {
  const mock = createSdk();
  const { auth, storage } = loadApis(mock);
  const local = makeRecord();
  const store = storage.createMemoryStore({ [`doc-intel-${fp}`]: structuredClone(local) });
  const driveCalls = [];
  const drive = storage.createDriveClient({
    authProvider: auth,
    fetchImpl: async (url, init = {}) => {
      driveCalls.push({ url: String(url), authorization: init.headers?.Authorization || null });
      return Response.json({ error: { message: 'Invalid Credentials' } }, { status: 401 });
    }
  });
  await drive.connect();
  const popupCountBeforeRequest = mock.calls.popup + mock.calls.reauthPopup;
  await assert.rejects(() => drive.backup(local), error => error.code === 'DRIVE_AUTH_EXPIRED' && error.status === 401 && /session expired.*Reconnect Google Drive/i.test(error.message));
  assert.equal(drive._tokenForTest(), null);
  assert.equal(auth._tokenForTest(), null);
  assert.equal(mock.calls.popup + mock.calls.reauthPopup, popupCountBeforeRequest, '401 handling must not trigger background Firebase authentication');
  assert.equal(driveCalls.length, 1, '401 must not create an automatic retry loop');
  assert.equal(JSON.stringify(await store.get(`doc-intel-${fp}`)), JSON.stringify(local));
  assert.match(storageSource, /DRIVE_AUTH_EXPIRED[\s\S]{0,500}toast\(error\.message, 'error'\)/);
});

await test('TEST E — normal Firebase popup path still backs up once, updates in place, sends token only in Authorization, and never persists it', async () => {
  const mock = createSdk();
  const { auth, storage } = loadApis(mock);
  const driveMock = createDriveFetch();
  const drive = storage.createDriveClient({ authProvider: auth, fetchImpl: driveMock.fetchImpl });
  const record = makeRecord();
  const first = await drive.backup(record);
  const second = await drive.backup(record);
  assert.deepEqual(mock.calls.scopes, ['https://www.googleapis.com/auth/drive.file']);
  assert.equal(mock.calls.popup, 1);
  assert.equal(first.id, second.id);
  assert.equal(second.updatedExisting, true);
  const indexFiles = [...driveMock.files.values()].filter(file => file.appProperties?.pdfStudioDocumentIntelligenceIndex === '1');
  assert.equal(indexFiles.length, 1);
  assert.ok(driveMock.calls.some(call => call.method === 'PATCH'));
  assert.ok(driveMock.calls.every(call => call.authorization === 'Bearer firebase-drive-token'));
  assert.ok(driveMock.calls.every(call => !call.url.includes('firebase-drive-token') && !call.bodyText.includes('firebase-drive-token')));
  assert.doesNotMatch(authSource, /localStorage|indexedDB|cacheSet|document\.cookie/);
  assert.doesNotMatch(storageSource, /localStorage[^\n]{0,80}accessToken|indexedDB[^\n]{0,80}accessToken/);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.21 hosted Firebase Drive auth reliability checks passed.`);
if (failed.length) process.exitCode = 1;
