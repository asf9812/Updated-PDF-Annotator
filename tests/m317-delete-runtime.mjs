import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const appSource = read('www/assets/app.js');
const storageSource = read('www/assets/document-intelligence-storage.js');
const fpA = 'a'.repeat(64);
const fpB = 'b'.repeat(64);
const fpC = 'c'.repeat(64);

const storageContext = vm.createContext({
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
storageContext.globalThis = storageContext;
vm.runInContext(read('www/assets/build-info.js'), storageContext, { filename: 'build-info.js' });
vm.runInContext(storageSource, storageContext, { filename: 'document-intelligence-storage.js' });
const api = storageContext.PDFStudioDocumentIntelligenceStorage;

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function makeRecord(fingerprint = fpA, overrides = {}) {
  return {
    schemaVersion: 'm1.2',
    fingerprint,
    documentTitle: `Delete Path ${fingerprint[0]}.pdf`,
    pageCount: 4,
    sourceMetadata: { sources: [{ id: `src-${fingerprint[0]}`, name: `Delete Path ${fingerprint[0]}.pdf`, byteLength: 1000, pageCount: 4 }] },
    status: 'processing',
    statusText: 'Indexing Page 3 of 4…',
    progressPct: 50,
    createdAt: 100,
    updatedAt: 200,
    pages: [
      { pageIndex: 0, stages: { text: 'complete', chunks: 'complete', ocr: 'complete' } },
      { pageIndex: 1, stages: { text: 'complete', chunks: 'complete', ocr: 'skipped' } }
    ],
    sections: [{ id: 'sec-1', title: 'Requirements', startPage: 1, endPage: 2 }],
    chunks: [
      { id: 'chunk-1', pageIndex: 0, pageNumber: 1, text: 'checkpoint one' },
      { id: 'chunk-2', pageIndex: 1, pageNumber: 2, text: 'checkpoint two' }
    ],
    index: { totalChunks: 2, avgChunkWords: 2, termDocFreq: { checkpoint: 2 } },
    enrichment: { enabled: false, status: 'partial', documentSummary: '', groupSummaries: [], sectionSummaries: [] },
    stats: { totalWords: 4, totalChars: 30, totalChunks: 2, totalSections: 1, totalSheetsWithLabels: 0, ocrPageCount: 1, processingTimeMs: 10 },
    ...overrides
  };
}

function lifecycleSourceBlock() {
  const start = appSource.indexOf('  function documentIntelligenceTabsForFingerprint(fingerprint) {');
  const end = appSource.indexOf('  clearDocumentIntelligence = async function(fingerprint) {', start);
  assert.ok(start >= 0 && end > start, 'M3.17 must retain the accepted M3.16 lifecycle block');
  return appSource.slice(start, end);
}

function clearFunctionSource() {
  const start = appSource.indexOf('  clearDocumentIntelligence = async function(fingerprint) {');
  const end = appSource.indexOf('  function generateHighlightSnippet', start);
  assert.ok(start >= 0 && end > start, 'Diagnostics clear wrapper must remain locatable');
  return appSource.slice(start, end);
}

function createLifecycleHarness({ tab, record }) {
  const cache = new Map([[`doc-intel-${record.fingerprint}`, clone(record)]]);
  const state = {
    tabs: [tab],
    aiJobs: new Map(),
    documentIntelligenceByFingerprint: new Map([[record.fingerprint, record]]),
    docIntelligence: record
  };
  const context = vm.createContext({
    console,
    Date,
    setTimeout: resolve => {
      tab.intelRunning = false;
      tab.intelRunningGeneration = null;
      Promise.resolve().then(resolve);
    },
    clearTimeout,
    state,
    activeTab: () => tab,
    updateDocIntelStatusBadge: () => {},
    cancelAiJob: () => {},
    cacheSet: async (key, value) => { cache.set(key, clone(value)); }
  });
  context.globalThis = context;
  vm.runInContext(lifecycleSourceBlock(), context, { filename: 'm317-lifecycle-block.js' });
  return { lifecycle: context.PDFStudioDocumentIntelligenceLifecycle, state, cache };
}

function createStrictStore(initialEntries, { failDeleteKeys = new Set(), onDeleteSuccess = () => {} } = {}) {
  const values = new Map(Object.entries(initialEntries).map(([key, value]) => [key, clone(value)]));
  const calls = [];
  return {
    calls,
    async entries() { return [...values.entries()].map(([key, value]) => [key, clone(value)]); },
    async get(key) { return clone(values.get(key)); },
    async put(key, value) { calls.push({ op: 'put', key, status: value?.status }); values.set(key, clone(value)); },
    async delete(key) {
      calls.push({ op: 'delete', key });
      if (failDeleteKeys.has(key)) {
        const error = new Error('Injected strict IndexedDB delete failure');
        error.name = 'UnknownError';
        throw error;
      }
      values.delete(key);
      onDeleteSuccess(key);
    }
  };
}

function createDiagnosticsHarness({ service, tab, deletionConfirmedRef }) {
  const toasts = [];
  const context = vm.createContext({
    console,
    activeTab: () => tab,
    computeDocumentFingerprint: async () => { throw new Error('fingerprint should already be cached'); },
    toast: (message, kind = '') => {
      if (kind === 'success') assert.equal(deletionConfirmedRef.value, true, 'success toast must occur only after strict deletion confirms');
      toasts.push({ message, kind });
    },
    PDFStudioDocumentIntelligenceStorage: {
      deleteLocalIndex: fingerprint => service.remove(fingerprint)
    }
  });
  context.globalThis = context;
  vm.runInContext(clearFunctionSource(), context, { filename: 'm317-diagnostics-clear.js' });
  return { context, toasts };
}

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('TEST J — Diagnostics Clear Cache strict IndexedDB failure preserves authoritative index and surfaces error without false success', async () => {
  const existing = makeRecord(fpA);
  const tab = {
    cachedFingerprint: fpA,
    intelGeneration: 41,
    intelRunning: true,
    intelRunningGeneration: 41,
    enrichmentRunning: false,
    enrichmentRunningGeneration: null,
    intelState: { status: 'processing', progressPct: 50, statusText: 'Indexing Page 3 of 4…' }
  };
  const lifecycleHarness = createLifecycleHarness({ tab, record: existing });
  const store = createStrictStore({ [`doc-intel-${fpA}`]: existing }, { failDeleteKeys: new Set([`doc-intel-${fpA}`]) });
  const service = api.createStorageService({ store, lifecycle: lifecycleHarness.lifecycle });
  const deletionConfirmedRef = { value: false };
  const diagnostics = createDiagnosticsHarness({ service, tab, deletionConfirmedRef });

  const result = await diagnostics.context.clearDocumentIntelligence(fpA);
  assert.equal(result, false);
  const after = await service.get(fpA);
  assert.ok(after, 'persistent index must remain authoritative');
  assert.equal(after.status, 'paused');
  assert.equal(after.pages.length, 2);
  assert.equal(after.chunks.length, 2);
  assert.equal(tab.intelRunning, false);
  assert.equal(tab.intelState.status, 'paused');
  assert.match(tab.intelState.statusText, /resumable/i);
  assert.equal(lifecycleHarness.state.documentIntelligenceByFingerprint.get(fpA).status, 'paused');
  assert.equal(diagnostics.toasts.some(item => item.kind === 'success'), false, 'failure must never show cache-cleared success');
  const errorToast = diagnostics.toasts.find(item => item.kind === 'error');
  assert.ok(errorToast);
  assert.match(errorToast.message, /Could not clear Document Intelligence cache/i);
  assert.match(errorToast.message, /delete failure/i);
});

await test('TEST K — Diagnostics Clear Cache success deletes persistent and in-memory index before showing success', async () => {
  const existing = makeRecord(fpA, { status: 'paused', statusText: 'Paused', progressPct: 50 });
  const tab = {
    cachedFingerprint: fpA,
    intelGeneration: 51,
    intelRunning: false,
    intelRunningGeneration: null,
    enrichmentRunning: false,
    enrichmentRunningGeneration: null,
    intelState: { status: 'paused', progressPct: 50, statusText: 'Paused' }
  };
  const lifecycleHarness = createLifecycleHarness({ tab, record: existing });
  const deletionConfirmedRef = { value: false };
  const store = createStrictStore({ [`doc-intel-${fpA}`]: existing }, { onDeleteSuccess: () => { deletionConfirmedRef.value = true; } });
  const service = api.createStorageService({ store, lifecycle: lifecycleHarness.lifecycle });
  const diagnostics = createDiagnosticsHarness({ service, tab, deletionConfirmedRef });

  const result = await diagnostics.context.clearDocumentIntelligence(fpA);
  assert.equal(result, true);
  assert.equal(await service.get(fpA), undefined);
  assert.equal(lifecycleHarness.state.documentIntelligenceByFingerprint.has(fpA), false);
  assert.equal(lifecycleHarness.state.docIntelligence, null);
  assert.equal(tab.intelState, null);
  assert.equal(diagnostics.toasts.filter(item => item.kind === 'success').length, 1);
  assert.match(diagnostics.toasts[0].message, /cache cleared/i);
  assert.equal(diagnostics.toasts.some(item => item.kind === 'error'), false);
  assert.match(storageSource, /async function deleteLocalIndex\(fingerprint\)[\s\S]*?return browserService\.remove\(fingerprint\);/);
  assert.match(storageSource, /button\.dataset\.storageAction === 'delete'[\s\S]*?await deleteLocalIndex\(fingerprint\)/);
  assert.match(appSource, /PDFStudioDocumentIntelligenceStorage[\s\S]*?deleteLocalIndex\(targetFp\)/);
  assert.doesNotMatch(clearFunctionSource(), /cacheDelete\(/);
  assert.match(appSource, /async function cacheDelete\(k\)\{try\{[\s\S]*?\}catch\{\}\}/);
});

await test('TEST L — Clear All partial failure deletes successful indexes, preserves failed index, and leaves unrelated keys untouched', async () => {
  const recordA = makeRecord(fpA, { status: 'paused', statusText: 'Paused A' });
  const recordB = makeRecord(fpB, { status: 'paused', statusText: 'Paused B' });
  const recordC = makeRecord(fpC, { status: 'ready', statusText: 'Ready', progressPct: 100 });
  const unrelatedChat = { schemaVersion: 'm1.0', messages: [{ role: 'user', text: 'keep' }] };
  const recovery = { snapshot: true };
  const project = { annotations: ['keep'] };
  const store = createStrictStore({
    [`doc-intel-${fpA}`]: recordA,
    [`doc-intel-${fpB}`]: recordB,
    [`doc-intel-${fpC}`]: recordC,
    'doc-chat-unrelated': unrelatedChat,
    'recovery-unrelated': recovery,
    'project-unrelated': project
  }, { failDeleteKeys: new Set([`doc-intel-${fpB}`]) });
  const lifecycle = {
    async prepareDelete(fingerprint, details) { return { fingerprint, existing: details.existing }; },
    async finishDelete() {},
    async cancelDelete() {}
  };
  const service = api.createStorageService({ store, lifecycle });

  const result = await service.clearAllDetailed();
  assert.equal(result.total, 3);
  assert.equal(result.cleared, 2);
  assert.equal(result.failed, 1);
  assert.equal(result.failures[0].fingerprint, fpB);
  assert.equal(await service.get(fpA), undefined);
  assert.equal(await service.get(fpC), undefined);
  const failedRecord = await service.get(fpB);
  assert.ok(failedRecord);
  assert.equal(failedRecord.documentTitle, recordB.documentTitle);
  assert.deepEqual(await store.get('doc-chat-unrelated'), unrelatedChat);
  assert.deepEqual(await store.get('recovery-unrelated'), recovery);
  assert.deepEqual(await store.get('project-unrelated'), project);
  const deletedKeys = store.calls.filter(call => call.op === 'delete').map(call => call.key);
  assert.deepEqual(new Set(deletedKeys), new Set([`doc-intel-${fpA}`, `doc-intel-${fpB}`, `doc-intel-${fpC}`]));
  assert.match(storageSource, /Cleared \$\{result\.cleared\} of \$\{result\.total\} Document Intelligence indexes\. \$\{result\.failed\} failed and remain available\./);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.17 delete-path checks passed.`);
if (failed.length) process.exitCode = 1;
