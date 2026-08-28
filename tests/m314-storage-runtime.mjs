import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildSource = fs.readFileSync(path.join(root, 'www/assets/build-info.js'), 'utf8');
const storageSource = fs.readFileSync(path.join(root, 'www/assets/document-intelligence-storage.js'), 'utf8');
const context = vm.createContext({
  console,
  crypto: webcrypto,
  TextEncoder,
  TextDecoder,
  Uint8Array,
  ArrayBuffer,
  Blob,
  Response,
  CompressionStream,
  DecompressionStream,
  URLSearchParams,
  setTimeout,
  clearTimeout
});
context.globalThis = context;
vm.runInContext(buildSource, context, { filename: 'build-info.js' });
vm.runInContext(storageSource, context, { filename: 'document-intelligence-storage.js' });
const api = context.PDFStudioDocumentIntelligenceStorage;

const fpA = 'a'.repeat(64);
const fpB = 'b'.repeat(64);
const record = (fingerprint = fpA, overrides = {}) => ({
  schemaVersion: 'm1.2',
  fingerprint,
  documentTitle: fingerprint === fpA ? 'Wet Weather Plan.pdf' : 'Other Revision.pdf',
  pageCount: 3,
  sourceMetadata: { sources: [{ id: 'src-1', name: 'Wet Weather Plan.pdf', byteLength: 12000, pageCount: 3 }] },
  status: 'paused',
  statusText: 'Paused after page 2',
  progressPct: 67,
  createdAt: 100,
  updatedAt: 200,
  pages: [
    { pageIndex: 0, stages: { text: 'complete', chunks: 'complete', ocr: 'complete' } },
    { pageIndex: 1, stages: { text: 'complete', chunks: 'complete', ocr: 'skipped' } }
  ],
  sections: [{ id: 'sec-1', title: 'Requirements', pageStart: 1 }],
  chunks: [
    { id: 'chunk-1', pageIndex: 0, pageNumber: 1, text: 'α concrete requirement' },
    { id: 'chunk-2', pageIndex: 1, pageNumber: 2, text: 'β drainage requirement' }
  ],
  index: { totalChunks: 2, avgChunkWords: 3, termDocFreq: { requirement: 2 } },
  enrichment: { enabled: false, documentSummary: '' },
  stats: { totalWords: 6, totalChars: 42, totalChunks: 2, totalSections: 1, totalSheetsWithLabels: 0, ocrPageCount: 1, processingTimeMs: 12 },
  ...overrides
});

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('enumeration includes only valid doc-intel-prefixed records', async () => {
  const store = api.createMemoryStore({
    [`doc-intel-${fpA}`]: record(),
    'doc-chat-a': { schemaVersion: 'm1.0', messages: [] },
    'recovery-tab-1': { bytes: 'pdf' },
    [`wrong-prefix-${fpB}`]: record(fpB)
  });
  const service = api.createStorageService({ store });
  const result = await service.enumerate();
  assert.equal(result.indexes.length, 1);
  assert.equal(result.indexes[0].fingerprint, fpA);
});

await test('logical size is deterministic UTF-8 JSON size and totals exactly', async () => {
  const a = record(fpA);
  const b = record(fpB, { documentTitle: 'Plan – Español.pdf' });
  assert.equal(api.logicalSize(b), Buffer.byteLength(JSON.stringify(b), 'utf8'));
  const service = api.createStorageService({ store: api.createMemoryStore({ [`doc-intel-${fpA}`]: a, [`doc-intel-${fpB}`]: b }) });
  const result = await service.enumerate();
  assert.equal(result.totalLogicalBytes, api.logicalSize(a) + api.logicalSize(b));
  assert.doesNotMatch(storageSource, /disk allocation/i);
});

await test('portable export rejects PDF bytes, chat, markups, and credentials', async () => {
  for (const unsafe of [
    { pdfBytes: [1, 2, 3] },
    { chatHistory: [{ text: 'private chat' }] },
    { annotations: [{ id: 'markup' }] },
    { apiKey: 'secret' },
    { nested: { accessToken: 'token' } }
  ]) {
    await assert.rejects(() => api.createPortablePackage(record(fpA, unsafe)), error => error.code === 'UNSAFE_PAYLOAD');
  }
});

await test('compressed export and import round trip preserves the record and fingerprint', async () => {
  const original = record();
  const portable = await api.createPortablePackage(original);
  assert.equal(portable.compressed, true);
  assert.equal(portable.bytes[0], 0x1f);
  assert.equal(portable.bytes[1], 0x8b);
  const decoded = await api.decodePortablePackage(portable.bytes);
  assert.deepEqual(JSON.parse(JSON.stringify(decoded.record)), original);
  assert.equal(decoded.record.fingerprint, fpA);
});

await test('uncompressed fallback imports correctly', async () => {
  const portable = await api.createPortablePackage(record(), { CompressionStreamImpl: null });
  assert.equal(portable.compressed, false);
  const decoded = await api.decodePortablePackage(portable.bytes);
  assert.equal(decoded.record.fingerprint, fpA);
  assert.equal(decoded.envelope.encoding, 'identity');
});

await test('checksum mismatch and truncation are rejected before a valid cache is overwritten', async () => {
  const existing = record(fpA, { updatedAt: 999, documentTitle: 'Valid Existing.pdf' });
  const store = api.createMemoryStore({ [`doc-intel-${fpA}`]: existing });
  const service = api.createStorageService({ store, getActiveFingerprint: () => fpA });
  const portable = await api.createPortablePackage(record(), { CompressionStreamImpl: null });
  const envelope = JSON.parse(new TextDecoder().decode(portable.bytes));
  const mismatchedMetadata = { ...envelope, documentTitle: 'Wrong Envelope Title.pdf' };
  await assert.rejects(() => service.importPackage(JSON.stringify(mismatchedMetadata), { conflict: 'replace' }), error => error.code === 'METADATA_MISMATCH');
  assert.equal((await service.get(fpA)).documentTitle, 'Valid Existing.pdf');
  envelope.documentTitle = 'Tampered.pdf';
  envelope.payload.documentTitle = 'Tampered.pdf';
  await assert.rejects(() => service.importPackage(JSON.stringify(envelope), { conflict: 'replace' }), error => error.code === 'CHECKSUM_MISMATCH');
  assert.equal((await service.get(fpA)).documentTitle, 'Valid Existing.pdf');
  await assert.rejects(() => service.importPackage(portable.bytes.slice(0, 35), { conflict: 'replace' }), error => error.code === 'CORRUPT_PACKAGE');
  assert.equal((await service.get(fpA)).updatedAt, 999);
});

await test('active PDF fingerprint mismatch rejects attachment and preserves cross-document state', async () => {
  let activated = null;
  const store = api.createMemoryStore({ [`doc-intel-${fpB}`]: record(fpB) });
  const service = api.createStorageService({ store, getActiveFingerprint: () => fpB, activateRecord: value => { activated = value; } });
  const portableA = await api.createPortablePackage(record(fpA), { CompressionStreamImpl: null });
  await assert.rejects(() => service.importPackage(portableA.bytes, { conflict: 'replace' }), error => error.code === 'FINGERPRINT_MISMATCH');
  assert.equal(activated, null);
  assert.equal((await service.get(fpB)).fingerprint, fpB);
  assert.equal(await service.get(fpA), undefined);
});

await test('valid package can stage without an open PDF and activates only on exact fingerprint', async () => {
  let active = fpA;
  let activated = null;
  const store = api.createMemoryStore();
  const service = api.createStorageService({ store, getActiveFingerprint: () => active, activateRecord: value => { activated = value.fingerprint; } });
  const portable = await api.createPortablePackage(record(), { CompressionStreamImpl: null });
  active = null;
  const staged = await service.importPackage(portable.bytes);
  assert.equal(staged.imported, true);
  assert.equal(activated, null);
  active = fpA;
  const restored = await service.importPackage(portable.bytes, { conflict: 'replace' });
  assert.equal(restored.imported, true);
  assert.equal(activated, fpA);
});

await test('unsupported Document Intelligence schema fails safely', async () => {
  const bad = record(fpA, { schemaVersion: 'm9.9' });
  await assert.rejects(() => api.createPortablePackage(bad), error => error.code === 'SCHEMA_MISMATCH');
});

await test('partial index checkpoints survive and next resume page remains page 3', async () => {
  const partial = record();
  const portable = await api.createPortablePackage(partial, { CompressionStreamImpl: null });
  const decoded = await api.decodePortablePackage(portable.bytes);
  assert.equal(JSON.stringify(decoded.record.pages), JSON.stringify(partial.pages));
  assert.equal(JSON.stringify(decoded.record.chunks), JSON.stringify(partial.chunks));
  const completed = new Set(decoded.record.pages.filter(page => page.stages.chunks === 'complete').map(page => page.pageIndex));
  const nextPending = [...Array(decoded.record.pageCount).keys()].find(index => !completed.has(index));
  assert.equal(nextPending, 2);
  assert.equal(decoded.record.status, 'paused');
});

await test('delete and clear affect only Document Intelligence keys', async () => {
  const unrelated = { chat: ['keep me'] };
  const recovery = { snapshot: true };
  const store = api.createMemoryStore({ [`doc-intel-${fpA}`]: record(), 'doc-chat-a': unrelated, 'recovery-a': recovery, 'project-a': { state: true } });
  const service = api.createStorageService({ store });
  assert.equal(await service.clearAll(), 1);
  assert.deepEqual(await store.get('doc-chat-a'), unrelated);
  assert.deepEqual(await store.get('recovery-a'), recovery);
  assert.deepEqual(await store.get('project-a'), { state: true });
});

await test('conflict decisions never silently replace an existing index', async () => {
  const existing = record(fpA, { updatedAt: 999 });
  const store = api.createMemoryStore({ [`doc-intel-${fpA}`]: existing });
  const service = api.createStorageService({ store });
  const portable = await api.createPortablePackage(record(fpA, { updatedAt: 1000 }), { CompressionStreamImpl: null });
  await assert.rejects(() => service.importPackage(portable.bytes), error => error.code === 'CONFLICT');
  const kept = await service.importPackage(portable.bytes, { conflict: 'keep' });
  assert.equal(kept.imported, false);
  assert.equal((await service.get(fpA)).updatedAt, 999);
  const replaced = await service.importPackage(portable.bytes, { conflict: 'replace' });
  assert.equal(replaced.imported, true);
  assert.equal((await service.get(fpA)).updatedAt, 1000);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.14 storage runtime checks passed.`);
if (failed.length) process.exitCode = 1;
