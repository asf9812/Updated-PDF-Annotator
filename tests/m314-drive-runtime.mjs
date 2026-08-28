import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const context = vm.createContext({ console, crypto: webcrypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, Blob, Response, CompressionStream, DecompressionStream, URLSearchParams, setTimeout, clearTimeout });
context.globalThis = context;
vm.runInContext(fs.readFileSync(path.join(root, 'www/assets/build-info.js'), 'utf8'), context);
vm.runInContext(fs.readFileSync(path.join(root, 'www/assets/document-intelligence-storage.js'), 'utf8'), context);
const api = context.PDFStudioDocumentIntelligenceStorage;

const fpA = 'a'.repeat(64);
const fpB = 'b'.repeat(64);
const makeRecord = fingerprint => ({
  schemaVersion: 'm1.2', fingerprint, documentTitle: `${fingerprint[0].toUpperCase()} Plan.pdf`, pageCount: 1,
  sourceMetadata: { sources: [{ id: 's', name: 'Plan.pdf', byteLength: 100, pageCount: 1 }] },
  status: 'ready', progressPct: 100, createdAt: 1, updatedAt: 2,
  pages: [{ pageIndex: 0, stages: { text: 'complete', chunks: 'complete', ocr: 'skipped' } }],
  sections: [], chunks: [{ id: `c-${fingerprint[0]}`, pageIndex: 0, pageNumber: 1, text: 'bounded source text' }],
  index: { totalChunks: 1, avgChunkWords: 3, termDocFreq: {} }, enrichment: { enabled: false },
  stats: { totalWords: 3, totalChars: 19, totalChunks: 1, totalSections: 0, totalSheetsWithLabels: 0, ocrPageCount: 0, processingTimeMs: 1 }
});

function createMockDrive() {
  const files = new Map();
  const bodies = new Map();
  const calls = [];
  let sequence = 0;
  let requestedScope = null;
  const oauthFactory = config => {
    requestedScope = config.scope;
    return {
      callback: config.callback,
      requestAccessToken() { this.callback({ access_token: 'memory-token' }); }
    };
  };
  const parseMetadata = async blob => {
    const text = await blob.text();
    const match = text.match(/Content-Type: application\/json; charset=UTF-8\r\n\r\n(\{.*?\})\r\n--/s);
    if (!match) throw new Error('Could not parse multipart metadata');
    return JSON.parse(match[1]);
  };
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), method: init.method || 'GET', authorization: init.headers?.Authorization || null });
    const target = new URL(String(url));
    if (target.hostname !== 'www.googleapis.com') return new Response('not found', { status: 404 });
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
      const file = { id, ...metadata, modifiedTime: new Date(0).toISOString() };
      files.set(id, file);
      return Response.json(file);
    }
    if (target.pathname.startsWith('/upload/drive/v3/files')) {
      const existingId = target.pathname.split('/').filter(Boolean)[4] || null;
      const metadata = await parseMetadata(init.body);
      const id = existingId || `index-${++sequence}`;
      const file = { id, ...metadata, modifiedTime: new Date(sequence * 1000).toISOString(), size: String(init.body.size) };
      files.set(id, file);
      bodies.set(id, new Uint8Array(await init.body.arrayBuffer()));
      return Response.json(file);
    }
    const mediaMatch = target.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/);
    if (mediaMatch && target.searchParams.get('alt') === 'media') {
      const id = decodeURIComponent(mediaMatch[1]);
      const raw = bodies.get(id);
      if (!raw) return new Response('missing', { status: 404 });
      const find = (haystack, needle, start = 0, reverse = false) => {
        const limit = haystack.length - needle.length;
        if (reverse) {
          for (let i = limit; i >= start; i--) if (needle.every((byte, offset) => haystack[i + offset] === byte)) return i;
        } else {
          for (let i = start; i <= limit; i++) if (needle.every((byte, offset) => haystack[i + offset] === byte)) return i;
        }
        return -1;
      };
      const typeBytes = new TextEncoder().encode('Content-Type: application/vnd.pdfstudio.pdfindex');
      const headerBreak = new TextEncoder().encode('\r\n\r\n');
      const typeAt = find(raw, typeBytes);
      const headerEnd = find(raw, headerBreak, typeAt) + headerBreak.length;
      const trailer = find(raw, new TextEncoder().encode('\r\n--pdfstudio_'), headerEnd, true);
      return new Response(raw.slice(headerEnd, trailer));
    }
    return new Response(JSON.stringify({ error: { message: 'Unhandled mock request' } }), { status: 500, headers: { 'Content-Type': 'application/json' } });
  };
  return { files, bodies, calls, oauthFactory, fetchImpl, requestedScope: () => requestedScope };
}

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('Drive not configured leaves portable local export and import usable', async () => {
  const unavailable = api.createDriveClient({ clientId: '', oauthFactory: () => { throw new Error('should not run'); }, fetchImpl: async () => { throw new Error('should not run'); } });
  await assert.rejects(() => unavailable.connect(), /unavailable until GOOGLE_DRIVE_CLIENT_ID/);
  const portable = await api.createPortablePackage(makeRecord(fpA), { CompressionStreamImpl: null });
  assert.equal((await api.decodePortablePackage(portable.bytes)).record.fingerprint, fpA);
});

await test('Drive connection requests only drive.file and keeps token in memory', async () => {
  const mock = createMockDrive();
  const drive = api.createDriveClient({ clientId: 'public-client-id', oauthFactory: mock.oauthFactory, fetchImpl: mock.fetchImpl });
  await drive.connect();
  assert.equal(mock.requestedScope(), 'https://www.googleapis.com/auth/drive.file');
  assert.equal(drive._tokenForTest(), 'memory-token');
  assert.equal(mock.calls.length, 0);
  await drive.disconnect();
  assert.equal(drive._tokenForTest(), null);
  assert.doesNotMatch(api.createDriveClient.toString(), /localStorage|indexedDB|cacheSet/);
});

await test('hosted public configuration supplies the non-secret Google OAuth client ID', async () => {
  let configuredClientId = null;
  const oauthFactory = config => {
    configuredClientId = config.client_id;
    return { callback: config.callback, requestAccessToken() { this.callback({ access_token: 'session-token' }); } };
  };
  const fetchImpl = async url => String(url) === '/api/config'
    ? Response.json({ googleDriveClientId: 'hosted-public-client-id' })
    : new Response('{}', { status: 500 });
  const drive = api.createDriveClient({ oauthFactory, fetchImpl });
  assert.equal(await drive.refreshConfiguration(), true);
  await drive.connect();
  assert.equal(configuredClientId, 'hosted-public-client-id');
});

await test('first backup creates one file and repeat backup updates the same Drive file ID', async () => {
  const mock = createMockDrive();
  const drive = api.createDriveClient({ clientId: 'public-client-id', oauthFactory: mock.oauthFactory, fetchImpl: mock.fetchImpl });
  const first = await drive.backup(makeRecord(fpA));
  const second = await drive.backup(makeRecord(fpA));
  assert.equal(first.id, second.id);
  assert.equal(second.updatedExisting, true);
  const indexFiles = [...mock.files.values()].filter(file => file.appProperties?.pdfStudioDocumentIntelligenceIndex === '1');
  assert.equal(indexFiles.length, 1);
  assert.equal(indexFiles[0].appProperties.fingerprint, fpA);
  assert.ok(mock.calls.some(call => call.method === 'PATCH'));
});

await test('different fingerprints create separate Drive files and Back Up All is deterministic', async () => {
  const mock = createMockDrive();
  const drive = api.createDriveClient({ clientId: 'public-client-id', oauthFactory: mock.oauthFactory, fetchImpl: mock.fetchImpl });
  const output = await drive.backupAll([makeRecord(fpB), makeRecord(fpA)]);
  assert.equal(output.length, 2);
  const indexFiles = [...mock.files.values()].filter(file => file.appProperties?.pdfStudioDocumentIntelligenceIndex === '1');
  assert.equal(indexFiles.length, 2);
  assert.deepEqual(indexFiles.map(file => file.appProperties.fingerprint).sort(), [fpA, fpB]);
  assert.equal(output[0].appProperties.fingerprint, fpA);
  assert.equal(output[1].appProperties.fingerprint, fpB);
});

await test('Drive restore downloads the same package and passes normal validation', async () => {
  const mock = createMockDrive();
  const drive = api.createDriveClient({ clientId: 'public-client-id', oauthFactory: mock.oauthFactory, fetchImpl: mock.fetchImpl });
  const uploaded = await drive.backup(makeRecord(fpA));
  const downloaded = await drive.download(uploaded.id);
  const decoded = await api.decodePortablePackage(downloaded);
  assert.equal(decoded.record.fingerprint, fpA);
  const store = api.createMemoryStore();
  const service = api.createStorageService({ store, getActiveFingerprint: () => fpA });
  const restored = await service.importPackage(downloaded, { conflict: 'replace' });
  assert.equal(restored.imported, true);
  assert.equal((await service.get(fpA)).documentTitle, 'A Plan.pdf');
});

await test('corrupt Drive data and fingerprint mismatch are rejected without local damage', async () => {
  const validB = makeRecord(fpB);
  const store = api.createMemoryStore({ [`doc-intel-${fpB}`]: validB });
  const service = api.createStorageService({ store, getActiveFingerprint: () => fpB });
  const portableA = await api.createPortablePackage(makeRecord(fpA), { CompressionStreamImpl: null });
  await assert.rejects(() => service.importPackage(portableA.bytes, { conflict: 'replace' }), error => error.code === 'FINGERPRINT_MISMATCH');
  await assert.rejects(() => service.importPackage(portableA.bytes.slice(0, 20), { conflict: 'replace' }), error => error.code === 'CORRUPT_PACKAGE');
  assert.deepEqual(await service.get(fpB), validB);
});

await test('Drive request failure cannot modify a local Document Intelligence record', async () => {
  const local = makeRecord(fpA);
  const store = api.createMemoryStore({ [`doc-intel-${fpA}`]: local });
  const broken = api.createDriveClient({
    clientId: 'public-client-id',
    oauthFactory: config => ({ callback: config.callback, requestAccessToken() { this.callback({ access_token: 'memory-only' }); } }),
    fetchImpl: async () => new Response(JSON.stringify({ error: { message: 'Drive unavailable' } }), { status: 503, headers: { 'Content-Type': 'application/json' } })
  });
  await assert.rejects(() => broken.backup(local), /Drive unavailable/);
  assert.deepEqual(await store.get(`doc-intel-${fpA}`), local);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.14 Google Drive boundary checks passed.`);
if (failed.length) process.exitCode = 1;
