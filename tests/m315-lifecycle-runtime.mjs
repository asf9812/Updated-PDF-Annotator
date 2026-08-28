import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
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
vm.runInContext(read('www/assets/build-info.js'), context, { filename: 'build-info.js' });
vm.runInContext(read('www/assets/document-intelligence-storage.js'), context, { filename: 'document-intelligence-storage.js' });
const api = context.PDFStudioDocumentIntelligenceStorage;

const fpA = 'a'.repeat(64);
const fpB = 'b'.repeat(64);
const makeRecord = (fingerprint = fpA, overrides = {}) => ({
  schemaVersion: 'm1.2',
  fingerprint,
  documentTitle: fingerprint === fpA ? 'Lifecycle A.pdf' : 'Lifecycle B.pdf',
  pageCount: 4,
  sourceMetadata: { sources: [{ id: 'src-1', name: 'Lifecycle.pdf', byteLength: 1000, pageCount: 4 }] },
  status: 'paused',
  statusText: 'Paused after page 2',
  progressPct: 50,
  createdAt: 100,
  updatedAt: 200,
  pages: [
    { pageIndex: 0, stages: { text: 'complete', chunks: 'complete', ocr: 'complete' } },
    { pageIndex: 1, stages: { text: 'complete', chunks: 'complete', ocr: 'skipped' } }
  ],
  sections: [{ id: 'sec-1', title: 'Requirements', startPage: 1, endPage: 2 }],
  chunks: [
    { id: 'chunk-1', pageIndex: 0, pageNumber: 1, text: 'first checkpoint' },
    { id: 'chunk-2', pageIndex: 1, pageNumber: 2, text: 'second checkpoint' }
  ],
  index: { totalChunks: 2, avgChunkWords: 2, termDocFreq: { checkpoint: 2 } },
  enrichment: { enabled: false, documentSummary: '' },
  stats: { totalWords: 4, totalChars: 32, totalChunks: 2, totalSections: 1, totalSheetsWithLabels: 0, ocrPageCount: 1, processingTimeMs: 10 },
  ...overrides
});

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function delayedStore(initial = {}) {
  const values = new Map(Object.entries(initial));
  const gates = new Map();
  const starts = new Map();
  return {
    async entries() { return [...values.entries()]; },
    async get(key) { return values.get(key); },
    async put(key, value) {
      if (value?.testDelayId && gates.has(value.testDelayId)) {
        starts.get(value.testDelayId)?.resolve();
        await gates.get(value.testDelayId).promise;
      }
      values.set(key, value);
    },
    async delete(key) { values.delete(key); },
    arm(id) {
      const gate = deferred();
      const start = deferred();
      gates.set(id, gate);
      starts.set(id, start);
      return { started: start.promise, release: () => gate.resolve() };
    }
  };
}

function runtimeLifecycle(runtime) {
  async function prepare(fingerprint) {
    const item = runtime.get(fingerprint);
    if (!item) return null;
    item.generation++;
    item.invalidated = true;
    while (item.running) await new Promise(resolve => setTimeout(resolve, 0));
    return { generation: item.generation };
  }
  return { prepareReplace: prepare, prepareDelete: prepare };
}

async function startAlreadyCommittedCheckpoint(store, runtime, fingerprint, staleRecord) {
  const item = runtime.get(fingerprint);
  item.running = true;
  const capturedGeneration = item.generation;
  try {
    // Models the worst-case checkpoint that already passed its generation check
    // before the storage operation began and is now awaiting the physical write.
    await store.put(`doc-intel-${fingerprint}`, staleRecord);
    return capturedGeneration;
  } finally {
    item.running = false;
  }
}

async function legacyProcessingPackage(record) {
  const payload = JSON.parse(JSON.stringify(record));
  const payloadBytes = api.utf8Bytes(JSON.stringify(payload));
  const checksum = await api.sha256Hex(payloadBytes);
  return JSON.stringify({
    format: api.FORMAT,
    formatVersion: api.FORMAT_VERSION,
    encoding: 'identity',
    exportedByVersion: '3.0.0-m3.14',
    exportedAt: new Date(0).toISOString(),
    schemaVersion: payload.schemaVersion,
    fingerprint: payload.fingerprint,
    documentTitle: payload.documentTitle,
    pageCount: payload.pageCount,
    sourceMetadata: payload.sourceMetadata,
    payloadChecksum: { algorithm: 'SHA-256', value: checksum },
    payload
  });
}

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('TEST A — stale processor cannot overwrite a manual import replacement', async () => {
  const store = delayedStore({ [`doc-intel-${fpA}`]: makeRecord(fpA, { documentTitle: 'Old Local.pdf' }) });
  const staleGate = store.arm('manual-stale');
  const runtime = new Map([[fpA, { generation: 7, running: false, invalidated: false }]]);
  const lifecycle = runtimeLifecycle(runtime);
  const service = api.createStorageService({ store, getActiveFingerprint: () => fpA, lifecycle });
  const staleRecord = makeRecord(fpA, { documentTitle: 'STALE PROCESSOR.pdf', status: 'processing', testDelayId: 'manual-stale' });
  const importedRecord = makeRecord(fpA, { documentTitle: 'IMPORTED AUTHORITATIVE.pdf', updatedAt: 999 });
  const portable = await api.createPortablePackage(importedRecord, { CompressionStreamImpl: null });

  const stale = startAlreadyCommittedCheckpoint(store, runtime, fpA, staleRecord);
  await staleGate.started;
  const importing = service.importPackage(portable.bytes, { conflict: 'replace' });
  while (!runtime.get(fpA).invalidated) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(runtime.get(fpA).invalidated, true);
  assert.equal((await service.get(fpA)).documentTitle, 'Old Local.pdf');
  staleGate.release();
  await stale;
  await importing;
  assert.equal((await service.get(fpA)).documentTitle, 'IMPORTED AUTHORITATIVE.pdf');
});

await test('TEST B — stale processor cannot overwrite a Google Drive restore', async () => {
  const store = delayedStore({ [`doc-intel-${fpA}`]: makeRecord(fpA, { documentTitle: 'Old Local.pdf' }) });
  const staleGate = store.arm('drive-stale');
  const runtime = new Map([[fpA, { generation: 3, running: false, invalidated: false }]]);
  const service = api.createStorageService({ store, getActiveFingerprint: () => fpA, lifecycle: runtimeLifecycle(runtime) });
  const staleRecord = makeRecord(fpA, { documentTitle: 'STALE DRIVE PROCESSOR.pdf', status: 'processing', testDelayId: 'drive-stale' });
  const restoredRecord = makeRecord(fpA, { documentTitle: 'DRIVE RESTORED AUTHORITATIVE.pdf', updatedAt: 1200 });
  const driveBytes = (await api.createPortablePackage(restoredRecord, { CompressionStreamImpl: null })).bytes;
  const mockDrive = { async download() { return driveBytes; } };

  const stale = startAlreadyCommittedCheckpoint(store, runtime, fpA, staleRecord);
  await staleGate.started;
  const restoring = (async () => service.importPackage(await mockDrive.download('file-id'), { conflict: 'replace' }))();
  while (!runtime.get(fpA).invalidated) await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(runtime.get(fpA).invalidated, true);
  staleGate.release();
  await stale;
  await restoring;
  assert.equal((await service.get(fpA)).documentTitle, 'DRIVE RESTORED AUTHORITATIVE.pdf');
});

await test('TEST C — delete while processing remains deleted after stale checkpoint releases', async () => {
  const store = delayedStore({ [`doc-intel-${fpA}`]: makeRecord(fpA) });
  const staleGate = store.arm('delete-stale');
  const runtime = new Map([[fpA, { generation: 9, running: false, invalidated: false }]]);
  const service = api.createStorageService({ store, lifecycle: runtimeLifecycle(runtime) });
  const stale = startAlreadyCommittedCheckpoint(store, runtime, fpA, makeRecord(fpA, { status: 'processing', testDelayId: 'delete-stale' }));
  await staleGate.started;
  const deleting = service.remove(fpA);
  await new Promise(resolve => setTimeout(resolve, 0));
  assert.equal(runtime.get(fpA).invalidated, true);
  staleGate.release();
  await stale;
  assert.equal(await deleting, true);
  assert.equal(await service.get(fpA), undefined);
});

await test('TEST D — Clear All remains authoritative across multiple stale processors', async () => {
  const store = delayedStore({ [`doc-intel-${fpA}`]: makeRecord(fpA), [`doc-intel-${fpB}`]: makeRecord(fpB) });
  const gateA = store.arm('clear-a');
  const gateB = store.arm('clear-b');
  const runtime = new Map([
    [fpA, { generation: 1, running: false, invalidated: false }],
    [fpB, { generation: 1, running: false, invalidated: false }]
  ]);
  const service = api.createStorageService({ store, lifecycle: runtimeLifecycle(runtime) });
  const staleA = startAlreadyCommittedCheckpoint(store, runtime, fpA, makeRecord(fpA, { status: 'processing', testDelayId: 'clear-a' }));
  const staleB = startAlreadyCommittedCheckpoint(store, runtime, fpB, makeRecord(fpB, { status: 'processing', testDelayId: 'clear-b' }));
  await Promise.all([gateA.started, gateB.started]);
  const clearing = service.clearAll();
  while (!runtime.get(fpA).invalidated) await new Promise(resolve => setTimeout(resolve, 0));
  gateA.release();
  await staleA;
  while (!runtime.get(fpB).invalidated) await new Promise(resolve => setTimeout(resolve, 0));
  gateB.release();
  await staleB;
  assert.equal(await clearing, 2);
  assert.equal(await service.get(fpA), undefined);
  assert.equal(await service.get(fpB), undefined);
});

await test('TEST E — portable Processing snapshots restore Paused and never mutate the live record', async () => {
  const live = makeRecord(fpA, { status: 'processing', statusText: 'Indexing Page 3 of 4…', progressPct: 70 });
  const originalPages = JSON.stringify(live.pages);
  const originalChunks = JSON.stringify(live.chunks);
  const originalSections = JSON.stringify(live.sections);
  const portable = await api.createPortablePackage(live, { CompressionStreamImpl: null });
  assert.equal(live.status, 'processing');
  assert.equal(live.statusText, 'Indexing Page 3 of 4…');
  const decoded = await api.decodePortablePackage(portable.bytes);
  assert.equal(decoded.record.status, 'paused');
  assert.match(decoded.record.statusText, /portable snapshot/i);
  assert.equal(JSON.stringify(decoded.record.pages), originalPages);
  assert.equal(JSON.stringify(decoded.record.chunks), originalChunks);
  assert.equal(JSON.stringify(decoded.record.sections), originalSections);

  const legacy = await api.decodePortablePackage(await legacyProcessingPackage(live));
  assert.equal(legacy.record.status, 'paused');
});

await test('portable Ready stays Ready, Paused stays Paused, and partial checkpoints are preserved', async () => {
  for (const status of ['ready', 'paused']) {
    const source = makeRecord(fpA, { status, statusText: status === 'ready' ? 'Ready' : 'Paused' });
    const decoded = await api.decodePortablePackage((await api.createPortablePackage(source, { CompressionStreamImpl: null })).bytes);
    assert.equal(decoded.record.status, status);
    assert.equal(JSON.stringify(decoded.record.pages), JSON.stringify(source.pages));
    assert.equal(JSON.stringify(decoded.record.chunks), JSON.stringify(source.chunks));
    assert.equal(JSON.stringify(decoded.record.sections), JSON.stringify(source.sections));
  }
});

await test('M3.15 browser lifecycle uses existing generation/running controls and preserves cached fingerprint on delete', () => {
  const app = read('www/assets/app.js');
  assert.match(app, /tab\.intelGeneration = \(tab\.intelGeneration \|\| 0\) \+ 1/);
  assert.match(app, /while \(tabs\.some\(hasAnyDocumentIntelligenceActivity\)\)/);
  assert.match(app, /cancelDocumentIntelligenceEnrichmentJobs\(fingerprint\)/);
  assert.match(app, /PDFStudioDocumentIntelligenceLifecycle/);
  const lifecycleBlock = app.slice(app.indexOf('function documentIntelligenceTabsForFingerprint'), app.indexOf('function generateHighlightSnippet'));
  assert.doesNotMatch(lifecycleBlock, /cachedFingerprint\s*=\s*null/);
  assert.match(read('www/assets/document-intelligence-storage.js'), /prepare\('prepareReplace'/);
  assert.match(read('www/assets/document-intelligence-storage.js'), /prepare\('prepareDelete'/);
});

await test('PWA build identity is revalidated and service-worker update imports bypass cache', () => {
  const server = read('server.mjs');
  const shell = read('www/assets/pwa-shell.js');
  assert.match(server, /isBuildInfo/);
  assert.match(server, /isSw \|\| isBuildInfo/);
  assert.match(shell, /updateViaCache:\s*'none'/);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.15 lifecycle corrective checks passed.`);
if (failed.length) process.exitCode = 1;
