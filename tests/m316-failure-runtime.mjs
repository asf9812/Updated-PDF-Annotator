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

function makeRecord(overrides = {}) {
  return {
    schemaVersion: 'm1.2',
    fingerprint: fpA,
    documentTitle: 'Failure Recovery.pdf',
    pageCount: 4,
    sourceMetadata: { sources: [{ id: 'src-1', name: 'Failure Recovery.pdf', byteLength: 1000, pageCount: 4 }] },
    status: 'processing',
    statusText: 'Running OCR on Page 3…',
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
    enrichment: { enabled: true, status: 'partial', documentSummary: '', groupSummaries: [], sectionSummaries: [] },
    stats: { totalWords: 4, totalChars: 30, totalChunks: 2, totalSections: 1, totalSheetsWithLabels: 0, ocrPageCount: 1, processingTimeMs: 10 },
    ...overrides
  };
}

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function lifecycleSourceBlock() {
  const start = appSource.indexOf('  function documentIntelligenceTabsForFingerprint(fingerprint) {');
  const end = appSource.indexOf('  clearDocumentIntelligence = async function(fingerprint) {', start);
  assert.ok(start >= 0 && end > start, 'M3.16 lifecycle block must remain directly executable by the regression harness');
  return appSource.slice(start, end);
}

function createLifecycleHarness({ tab, record, aiJobs = new Map(), cancelAiJob = () => {}, DateImpl = Date, timer = setTimeout } = {}) {
  const cache = new Map([[`doc-intel-${fpA}`, clone(record)]]);
  const state = {
    tabs: [tab],
    aiJobs,
    documentIntelligenceByFingerprint: new Map([[fpA, record]]),
    docIntelligence: record
  };
  const context = vm.createContext({
    console,
    Date: DateImpl,
    setTimeout: timer,
    clearTimeout,
    state,
    activeTab: () => tab,
    updateDocIntelStatusBadge: () => {},
    cancelAiJob,
    cacheSet: async (key, value) => { cache.set(key, clone(value)); }
  });
  context.globalThis = context;
  vm.runInContext(lifecycleSourceBlock(), context, { filename: 'm316-lifecycle-block.js' });
  return { context, lifecycle: context.PDFStudioDocumentIntelligenceLifecycle, state, cache };
}

function memoryStore(initialRecord, options = {}) {
  const values = new Map([[`doc-intel-${fpA}`, clone(initialRecord)]]);
  const calls = [];
  return {
    calls,
    async entries() { return [...values.entries()].map(([key, value]) => [key, clone(value)]); },
    async get(key) { return clone(values.get(key)); },
    async put(key, value) {
      calls.push({ op: 'put', title: value?.documentTitle, status: value?.status });
      if (options.failImportedPut && value?.documentTitle === 'Imported Replacement.pdf') {
        const error = new Error('Quota exceeded');
        error.name = 'QuotaExceededError';
        throw error;
      }
      values.set(key, clone(value));
    },
    async delete(key) {
      calls.push({ op: 'delete' });
      if (options.failDelete) throw new Error('Injected delete failure');
      values.delete(key);
    }
  };
}

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('TEST F — long quiescence has no 15-second failure cliff and aborted mutation recovers as resumable', async () => {
  const record = makeRecord();
  const longTab = {
    cachedFingerprint: fpA,
    intelGeneration: 4,
    intelRunning: true,
    intelRunningGeneration: 4,
    enrichmentRunning: false,
    enrichmentRunningGeneration: null,
    intelState: { status: 'processing', progressPct: 50, statusText: 'Running OCR on Page 3…' }
  };
  let nowCalls = 0;
  const FakeDate = class extends Date { static now() { nowCalls += 1; return nowCalls === 1 ? 0 : 20001; } };
  let timerCalls = 0;
  const longHarness = createLifecycleHarness({
    tab: longTab,
    record,
    DateImpl: FakeDate,
    timer: resolve => {
      timerCalls += 1;
      longTab.intelRunning = false;
      Promise.resolve().then(resolve);
    }
  });
  const token = await longHarness.lifecycle.prepareReplace(fpA, { existing: record });
  assert.ok(token);
  assert.ok(timerCalls >= 1, 'quiescence must actually wait for the invalidated OCR processor');
  assert.equal(longTab.intelRunning, false);
  assert.notEqual(longTab.intelState.status, 'processing');
  await longHarness.lifecycle.cancelReplace(fpA, { token, existing: record, error: new Error('User aborted replacement') });
  assert.equal(longTab.intelState.status, 'paused');
  assert.match(longTab.intelState.statusText, /resumable/i);
  assert.equal(longHarness.state.documentIntelligenceByFingerprint.get(fpA).chunks.length, 2);
  assert.equal(longHarness.state.documentIntelligenceByFingerprint.get(fpA).pages.length, 2);

  const failTab = {
    cachedFingerprint: fpA,
    intelGeneration: 8,
    intelRunning: false,
    intelRunningGeneration: null,
    enrichmentRunning: false,
    enrichmentRunningGeneration: null,
    intelState: { status: 'processing', progressPct: 50, statusText: 'AI enrichment in progress…' }
  };
  const aiJobs = new Map([['job-1', { id: 'job-1', task: 'enrichment', documentFingerprint: fpA, status: 'running' }]]);
  const failHarness = createLifecycleHarness({ tab: failTab, record: makeRecord(), aiJobs, cancelAiJob: () => { throw new Error('Injected cancellation failure'); } });
  await assert.rejects(() => failHarness.lifecycle.prepareDelete(fpA, { existing: record }), /Injected cancellation failure/);
  assert.equal(failTab.intelState.status, 'paused');
  assert.doesNotMatch(failTab.intelState.statusText, /Clearing|Replacing/i);
  assert.equal(failHarness.state.documentIntelligenceByFingerprint.get(fpA).chunks.length, 2);
});

await test('TEST G — QuotaExceededError during replace rolls back existing index and never restores phantom Processing', async () => {
  const existing = makeRecord({ documentTitle: 'Existing Local.pdf' });
  const imported = makeRecord({ documentTitle: 'Imported Replacement.pdf', status: 'ready', statusText: 'Ready', progressPct: 100, updatedAt: 999 });
  const tab = {
    cachedFingerprint: fpA,
    intelGeneration: 11,
    intelRunning: true,
    intelRunningGeneration: 11,
    enrichmentRunning: false,
    enrichmentRunningGeneration: null,
    intelState: { status: 'processing', progressPct: 50, statusText: 'Running OCR on Page 3…' }
  };
  const harness = createLifecycleHarness({
    tab,
    record: existing,
    timer: resolve => { tab.intelRunning = false; Promise.resolve().then(resolve); }
  });
  const store = memoryStore(existing, { failImportedPut: true });
  const service = api.createStorageService({ store, getActiveFingerprint: () => fpA, lifecycle: harness.lifecycle });
  const portable = await api.createPortablePackage(imported, { CompressionStreamImpl: null });

  await assert.rejects(() => service.importPackage(portable.bytes, { conflict: 'replace' }), error => error?.name === 'QuotaExceededError');
  const after = await service.get(fpA);
  assert.equal(after.documentTitle, 'Existing Local.pdf');
  assert.equal(after.status, 'paused');
  assert.equal(after.pages.length, 2);
  assert.equal(after.chunks.length, 2);
  assert.equal(after.sections.length, 1);
  assert.equal(tab.intelRunning, false);
  assert.equal(tab.intelState.status, 'paused');
  assert.doesNotMatch(tab.intelState.statusText, /^Processing/i);
  assert.equal(harness.state.documentIntelligenceByFingerprint.get(fpA).documentTitle, 'Existing Local.pdf');
  assert.equal(harness.state.documentIntelligenceByFingerprint.get(fpA).chunks.length, 2);
});

await test('TEST H — failed delete preserves existing index and recovers runtime/cache to a truthful resumable state', async () => {
  const existing = makeRecord({ documentTitle: 'Delete Failure Existing.pdf' });
  const tab = {
    cachedFingerprint: fpA,
    intelGeneration: 21,
    intelRunning: true,
    intelRunningGeneration: 21,
    enrichmentRunning: false,
    enrichmentRunningGeneration: null,
    intelState: { status: 'processing', progressPct: 50, statusText: 'Indexing Page 3 of 4…' }
  };
  const harness = createLifecycleHarness({
    tab,
    record: existing,
    timer: resolve => { tab.intelRunning = false; Promise.resolve().then(resolve); }
  });
  const store = memoryStore(existing, { failDelete: true });
  const service = api.createStorageService({ store, lifecycle: harness.lifecycle });

  await assert.rejects(() => service.remove(fpA), /Injected delete failure/);
  const after = await service.get(fpA);
  assert.equal(after.documentTitle, 'Delete Failure Existing.pdf');
  assert.equal(after.status, 'paused');
  assert.equal(after.pages.length, 2);
  assert.equal(after.chunks.length, 2);
  assert.equal(tab.intelRunning, false);
  assert.equal(tab.intelState.status, 'paused');
  assert.match(tab.intelState.statusText, /resumable/i);
  assert.equal(harness.state.documentIntelligenceByFingerprint.get(fpA).status, 'paused');
});

await test('TEST I — standalone enrichment is cancelled and physically quiesced before replacement becomes authoritative', async () => {
  const existing = makeRecord({ documentTitle: 'Standalone Enrichment.pdf', status: 'ready', statusText: 'Ready', progressPct: 100 });
  const imported = makeRecord({ documentTitle: 'Imported Replacement.pdf', status: 'ready', statusText: 'Ready', progressPct: 100, updatedAt: 1200 });
  const tab = {
    cachedFingerprint: fpA,
    intelGeneration: 31,
    intelRunning: false,
    intelRunningGeneration: null,
    enrichmentRunning: true,
    enrichmentRunningGeneration: 31,
    intelState: { status: 'processing', progressPct: 92, statusText: 'AI enrichment in progress…' }
  };
  const store = memoryStore(existing);
  const aiJob = { id: 'enrich-job', task: 'enrichment', documentFingerprint: fpA, status: 'running' };
  const aiJobs = new Map([[aiJob.id, aiJob]]);
  let cancelled = false;
  let staleFinished = false;
  const staleRecord = makeRecord({ documentTitle: 'STALE ENRICHMENT WRITE.pdf', status: 'ready', statusText: 'Ready', progressPct: 100, updatedAt: 1100 });
  const harness = createLifecycleHarness({
    tab,
    record: existing,
    aiJobs,
    cancelAiJob: () => {
      cancelled = true;
      aiJob.status = 'cancelled';
      setTimeout(async () => {
        await store.put(`doc-intel-${fpA}`, staleRecord);
        staleFinished = true;
        tab.enrichmentRunning = false;
        tab.enrichmentRunningGeneration = null;
      }, 15);
    }
  });
  const service = api.createStorageService({
    store,
    getActiveFingerprint: () => fpA,
    lifecycle: harness.lifecycle,
    activateRecord: record => harness.lifecycle.activateImportedRecord(record)
  });
  const portable = await api.createPortablePackage(imported, { CompressionStreamImpl: null });

  const result = await service.importPackage(portable.bytes, { conflict: 'replace' });
  assert.equal(result.imported, true);
  assert.equal(cancelled, true);
  assert.equal(staleFinished, true, 'replacement must wait for standalone enrichment to settle');
  const finalRecord = await service.get(fpA);
  assert.equal(finalRecord.documentTitle, 'Imported Replacement.pdf');
  const stalePutAt = store.calls.findIndex(call => call.op === 'put' && call.title === 'STALE ENRICHMENT WRITE.pdf');
  const importedPutAt = store.calls.findIndex(call => call.op === 'put' && call.title === 'Imported Replacement.pdf');
  assert.ok(stalePutAt >= 0 && importedPutAt > stalePutAt, 'authoritative replacement must be written only after stale enrichment has quiesced');
  assert.equal(tab.enrichmentRunning, false);
  assert.equal(harness.state.documentIntelligenceByFingerprint.get(fpA).documentTitle, 'Imported Replacement.pdf');
});

await test('M3.16 browser lifecycle source has no 15-second deadline and tracks extraction plus enrichment generations', () => {
  const block = lifecycleSourceBlock();
  assert.doesNotMatch(block, /15000|deadline\s*=\s*Date\.now/);
  assert.match(block, /tab\?\.intelRunning \|\| tab\?\.enrichmentRunning/);
  assert.match(block, /hasCurrentDocumentIntelligenceActivity/);
  assert.match(appSource, /intelRunningGeneration = generationToken/);
  assert.match(appSource, /enrichmentRunningGeneration = gen/);
  assert.match(storageSource, /normalizeFailedMutationRecord/);
  assert.match(storageSource, /QuotaExceededError|replacement failure|delete failure/);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.16 failure recovery checks passed.`);
if (failed.length) process.exitCode = 1;
