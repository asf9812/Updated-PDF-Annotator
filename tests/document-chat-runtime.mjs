import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const chatSource = fs.readFileSync(path.join(root, 'www/assets/document-chat.js'), 'utf8');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

class FakeClassList {
  constructor() { this.values = new Set(); }
  add(...names) { names.forEach(name => this.values.add(name)); }
  remove(...names) { names.forEach(name => this.values.delete(name)); }
  contains(name) { return this.values.has(name); }
  toggle(name, force) {
    const next = force === undefined ? !this.values.has(name) : Boolean(force);
    if (next) this.values.add(name); else this.values.delete(name);
    return next;
  }
}

class FakeElement {
  constructor(id, document) {
    this.id = id;
    this.ownerDocument = document;
    this.listeners = new Map();
    this.classList = new FakeClassList();
    this.dataset = {};
    this.style = { setProperty() {} };
    this.innerHTML = '';
    this.textContent = '';
    this.value = '';
    this.disabled = false;
  }
  addEventListener(type, listener) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(listener);
  }
  dispatch(type, event = {}) {
    const payload = { preventDefault() {}, stopImmediatePropagation() {}, target: this, ...event };
    for (const listener of this.listeners.get(type) || []) listener(payload);
  }
  setAttribute(name, value) { this[name] = String(value); }
  querySelector(selector) {
    if (this.id === 'docChatScope' && selector === 'option[value="selection"]') return this.ownerDocument.elements.get('docChatSelectionOption');
    return null;
  }
  closest(selector) {
    if (selector === '#docChatPanel' && (this.id === 'docChatPanel' || this.id === 'docChatInput')) return this.ownerDocument.elements.get('docChatPanel');
    return null;
  }
  focus() { this.ownerDocument.activeElement = this; }
  requestSubmit() { this.dispatch('submit'); }
  setPointerCapture() {}
  releasePointerCapture() {}
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100 }; }
  get scrollHeight() { return this.innerHTML.length; }
}

function makeEnvironment({ tab, panelOpen = true, cached = [], query, ask, capture } = {}) {
  const events = new Map();
  const document = {
    elements: new Map(),
    activeElement: null,
    documentElement: { style: { setProperty() {} } },
    addEventListener(type, listener) {
      if (!events.has(type)) events.set(type, []);
      events.get(type).push(listener);
    },
    dispatch(type, event = {}) { for (const listener of events.get(type) || []) listener(event); },
    querySelector(selector) {
      if (selector.startsWith('#')) return this.elements.get(selector.slice(1)) || null;
      return null;
    },
    querySelectorAll() { return []; }
  };
  document.body = new FakeElement('body', document);
  document.activeElement = document.body;
  const ids = ['docChatPanel', 'docChatResizer', 'docChatDocumentName', 'docChatNewBtn', 'docChatClearBtn', 'docChatCloseBtn', 'docChatScope', 'docChatProviderLabel', 'docChatIntelStatus', 'docChatQuickActions', 'docChatMessages', 'docChatComposer', 'docChatInput', 'docChatStopBtn', 'docChatSendBtn', 'docChatBtn', 'closeRightBtn', 'pageWrap', 'modalRoot', 'docChatSelectionOption'];
  for (const id of ids) document.elements.set(id, new FakeElement(id, document));
  document.elements.get('docChatScope').value = 'all';

  const cache = new Map(cached);
  const storage = new Map([['pdfstudio-document-chat-open', panelOpen ? '1' : '0']]);
  const state = {
    tabs: [tab], activeTabId: tab.id, pages: tab.pages, currentPageId: tab.currentPageId,
    documentIntelligenceByFingerprint: new Map(), docIntelligence: null, aiJobs: new Map(),
    aiProvider: 'gemini', geminiModel: 'gemini-test', openaiModel: 'openai-test',
    largeDocMode: false, viewMode: 'single', currentDocFingerprint: tab.cachedFingerprint || null
  };
  let uidCounter = 0;
  let captureValue = capture || null;
  const mathRoots = [];
  const context = {
    console, setTimeout, clearTimeout, Promise, Map, Set, Date, Math, JSON, String, Number, Boolean, Array, Object,
    RegExp, Error, DOMException, AbortController, TextEncoder, state, document,
    safeStorage: { get: (key, fallback = '') => storage.has(key) ? storage.get(key) : fallback, set: (key, value) => storage.set(key, String(value)) },
    clamp: (value, min, max) => Math.min(max, Math.max(min, value)),
    uid: prefix => `${prefix}_${++uidCounter}`,
    $: selector => document.querySelector(selector),
    $$: selector => [...document.querySelectorAll(selector)],
    activeTab: () => state.tabs.find(item => item.id === state.activeTabId) || null,
    cacheGet: async key => cache.get(key) ?? null,
    cacheSet: async (key, value) => { cache.set(key, structuredClone(value)); },
    cacheDelete: async key => { cache.delete(key); },
    computeDocumentFingerprint: async () => tab.cachedFingerprint,
    syncDocIntelForActiveTab: async () => null,
    triggerDocumentIntelligencePreparation: async () => null,
    updateDocIntelStatusBadge: () => null,
    applyDocumentTab: active => { state.pages = active.pages; state.currentPageId = active.currentPageId; context.syncDocIntelForActiveTab(active); },
    switchDocumentTab: async id => { state.activeTabId = id; context.applyDocumentTab(context.activeTab()); },
    createAiJob: params => {
      const job = { id: `job_${++uidCounter}`, status: 'preparing', statusText: 'Preparing', progressPct: 0, controller: new AbortController(), listeners: new Set(), ...params };
      state.aiJobs.set(job.id, job);
      return job;
    },
    updateAiJob: (id, patch) => {
      const job = state.aiJobs.get(id);
      if (!job) return null;
      Object.assign(job, patch);
      for (const listener of job.listeners) listener(job);
      return job;
    },
    cancelAiJob: id => {
      const job = state.aiJobs.get(id);
      if (!job) return;
      job.controller.abort();
      context.updateAiJob(id, { status: 'cancelled', statusText: 'Stopped' });
    },
    queryDocumentIntelligence: query || (() => ({ chunks: [], completeness: { processedPages: 0, totalPages: tab.pages.length, isPartial: true } })),
    promoteIntelligencePages() {},
    aiAsk: ask || (async () => JSON.stringify({ answer: 'ok', citationIds: [], suggestedFollowUps: [], usedGeneralKnowledge: false })),
    aiProviderReady: () => true,
    aiProviderLabel: provider => provider === 'openai' ? 'ChatGPT' : 'Gemini',
    aiProviderKeyMessage: () => 'Provider unavailable',
    renderAiMarkdown: value => String(value),
    hasLatexV238: value => /\\\([\s\S]*?\\\)|\\\[[\s\S]*?\\\]|\$\$[\s\S]*?\$\$|(^|[^\\$])\$(?!\$)[^\n$]+\$(?!\$)/m.test(String(value || '')),
    scheduleMathTypesetV238: root => { mathRoots.push(root); },
    escapeHtml: value => String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    renderWorkspaceForMode: async () => null,
    pageById: id => state.pages.find(page => page.id === id) || null,
    setCurrentPage: id => { state.currentPageId = id; const active = context.activeTab(); if (active) active.currentPageId = id; },
    smokeTestsV265: () => [],
    toast() {}, reportRuntimeError(error) { throw error; }, confirm: () => true,
    captureSelectedPdfText: () => captureValue,
    structuredClone,
    window: null
  };
  context.window = context;
  context.window.matchMedia = () => ({ matches: false });
  context.window.getSelection = () => ({ isCollapsed: true, rangeCount: 0, toString: () => '' });
  vm.createContext(context);
  vm.runInContext(chatSource, context, { filename: 'document-chat.js' });
  return {
    context, state, cache, document, mathRoots, api: context.PDFStudioDocumentChat,
    setCapture(value) { captureValue = value; }
  };
}

const results = [];
async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }); }
  catch (error) { results.push({ name, ok: false, detail: error.stack || error.message }); }
}

await check('One uncached activation performs one fingerprint calculation and one preparation trigger', async () => {
  const tab = { id: 'uncached', title: 'Uncached.pdf', cachedFingerprint: null, pages: [{ id: 'p1', sourceId: 'src', sourceIndex: 0, text: 'alpha' }], currentPageId: 'p1', pageSelection: new Set(), sources: new Map([['src', { id: 'src', bytes: new Uint8Array([1, 2, 3]) }]]) };
  const env = makeEnvironment({ tab });
  let fingerprints = 0, preparations = 0;
  env.context.computeDocumentFingerprint = async () => { fingerprints++; await delay(35); return 'UNCACHED-FP'; };
  env.context.triggerDocumentIntelligencePreparation = async () => { preparations++; return null; };
  env.context.syncDocIntelForActiveTab = async active => {
    if (!active.cachedFingerprint) active.cachedFingerprint = await env.context.computeDocumentFingerprint(active.sources, active.pages);
    await env.context.triggerDocumentIntelligencePreparation(false);
    env.context.updateDocIntelStatusBadge();
  };
  env.context.applyDocumentTab(tab);
  await delay(100);
  assert.equal(fingerprints, 1);
  assert.equal(preparations, 1);
  assert.equal(env.api.activeFingerprint, 'UNCACHED-FP');
});

await check('Open panel activates cached conversation when identity resolves asynchronously', async () => {
  const tab = { id: 'open', title: 'Open.pdf', cachedFingerprint: null, pages: [{ id: 'p1', sourceId: 'src', sourceIndex: 0, text: 'open' }], currentPageId: 'p1', pageSelection: new Set(), sources: new Map() };
  const store = { schemaVersion: 'm1.0', fingerprint: 'OPEN-FP', documentTitle: 'Open.pdf', activeConversationId: 'conv', conversations: [{ id: 'conv', fingerprint: 'OPEN-FP', messages: [{ id: 'm1', role: 'assistant', text: 'RESOLVED-CONVERSATION', status: 'completed', citations: [] }] }] };
  const env = makeEnvironment({ tab, cached: [['doc-chat-OPEN-FP', store]] });
  await delay(20);
  tab.cachedFingerprint = 'OPEN-FP';
  env.context.updateDocIntelStatusBadge();
  await delay(50);
  assert.equal(env.api.activeFingerprint, 'OPEN-FP');
  assert.match(env.document.elements.get('docChatMessages').innerHTML, /RESOLVED-CONVERSATION/);
});

await check('Provider citation allowlist exactly matches evidence inserted under the character budget', async () => {
  const tab = { id: 'budget', title: 'Budget.pdf', cachedFingerprint: 'BUDGET', pages: [{ id: 'p1', sourceId: 'src', sourceIndex: 0 }], currentPageId: 'p1', pageSelection: new Set(), sources: new Map() };
  const env = makeEnvironment({ tab });
  const citations = Array.from({ length: 12 }, (_, index) => ({ id: `RBUDGETS${index + 1}`, fingerprint: 'BUDGET', sourceId: `BUDGET|chunk:c${index + 1}`, chunkId: `c${index + 1}`, pageId: 'p1', pageNumber: 1, excerpt: String(index).repeat(5000) }));
  const built = env.api.__test.buildProviderContext({ fingerprint: 'BUDGET', scopeSnapshot: { label: 'Entire Document' }, processedPages: 1, totalPages: 1, isPartial: false, citations });
  const inserted = [...built.context.matchAll(/\[SOURCE\s+([^\s|]+)/g)].map(match => match[1]);
  assert.ok(inserted.length > 0 && inserted.length < citations.length);
  assert.equal(JSON.stringify([...built.allowedIds]), JSON.stringify(inserted));
  assert.equal(JSON.stringify(Array.from(built.citations, citation => citation.id)), JSON.stringify(inserted));
});

await check('Completed Document Chat math schedules the shared MathPrint path once per changed response', async () => {
  const tab = { id: 'math', title: 'Math.pdf', cachedFingerprint: 'MATH', pages: [{ id: 'p1', sourceId: 'src', sourceIndex: 0, text: 'chemistry' }], currentPageId: 'p1', pageSelection: new Set(), sources: new Map() };
  const env = makeEnvironment({ tab });
  const bubble = { dataset: {} };
  const article = { matches: () => false, querySelector: selector => selector === '.doc-chat-bubble' ? bubble : null };
  const message = {
    id: 'math-message', role: 'assistant', status: 'completed', citations: [],
    text: 'Inline $C_nH_{2n}$ and \\(x^2\\), text $\\text{RO}$, fraction $\\frac{a}{b}$, Greek $\\alpha$, display $$E=mc^2$$ and \\[y=x^3\\].'
  };
  assert.equal(env.api.__test.finishDocumentChatMathPrint(article, message, 'sig-a'), true);
  assert.equal(env.mathRoots.length, 1);
  assert.equal(env.mathRoots[0], bubble);
  assert.equal(env.api.__test.finishDocumentChatMathPrint(article, message, 'sig-a'), false);
  assert.equal(env.mathRoots.length, 1);
  const codeOnly = { ...message, id: 'code-only', text: '```text\n$C_nH_{2n}$\n```' };
  assert.equal(env.api.__test.finishDocumentChatMathPrint(article, codeOnly, 'sig-code'), false);
});

await check('Known request-scoped citation tokens are hidden while friendly navigation remains functional', async () => {
  const tab = { id: 'cite', title: 'Citations.pdf', cachedFingerprint: 'CITE', pages: [{ id: 'p12', sourceId: 'src', sourceIndex: 11, text: 'Section 4.2 requires monthly inspection.' }], currentPageId: 'p12', pageSelection: new Set(), sources: new Map() };
  const env = makeEnvironment({
    tab,
    query: () => ({
      chunks: [{ fingerprint: 'CITE', pageIndex: 11, pageNumber: 12, score: 9, chunk: { id: 'chunk-12', pageId: 'p12', pageNumber: 12, section: 'Section 4.2', text: 'Monthly inspection is required.' } }],
      completeness: { processedPages: 12, totalPages: 12, isPartial: false }
    }),
    ask: async (_provider, _question, _parts, options) => {
      const id = options.context.match(/\[SOURCE\s+([^\s|]+)/)?.[1];
      assert.match(id, /^R[A-Z0-9]+S1$/);
      return JSON.stringify({ answer: `Inspect monthly [${id}]. Keep [PUBLIC NOTE].`, citationIds: [id], suggestedFollowUps: [], usedGeneralKnowledge: false });
    }
  });
  await delay(10);
  const result = await env.api.ask('What is required?', { scope: 'all' });
  assert.equal(result.citations.length, 1);
  assert.doesNotMatch(result.text, /R[A-Z0-9]+S1/);
  assert.match(result.text, /\[PUBLIC NOTE\]/);
  const cleanedVariants = env.api.__test.documentChatVisibleAnswer('Use [SOURCE ID: RTREQMTCK3M6NRSZI5LS1] and Citation RTREQMTCK3M6NRSZI5LS1. Preserve [FIELD NOTE].', ['RTREQMTCK3M6NRSZI5LS1']);
  assert.doesNotMatch(cleanedVariants, /RTREQMTCK3M6NRSZI5LS1/);
  assert.match(cleanedVariants, /\[FIELD NOTE\]/);
  const hostedIds = ['RTREQMTD552MF18CQO2S1', 'RTREQMTD552MF18CQO2S6'];
  const hostedCitations = [
    { id: hostedIds[0], fingerprint: 'CITE', pageId: 'p12', pageNumber: 199, section: 'Section 4.2' },
    { id: hostedIds[1], fingerprint: 'CITE', pageId: 'p12', pageNumber: 204, sheetLabel: 'C-101', section: 'General' }
  ];
  const hostedMessage = { id: 'hosted-citations', role: 'assistant', status: 'completed', text: 'Fallback visible text', rawText: `Use [${hostedIds[0]}] and [SOURCE ID: ${hostedIds[1]}]. Keep [PUBLIC NOTE].`, citations: hostedCitations };
  const hostedHtml = env.api.__test.renderDocumentChatMessageHtml(hostedMessage, 'CITE');
  const hostedVisibleText = hostedHtml.replace(/<[^>]*>/g, ' ');
  assert.doesNotMatch(hostedVisibleText, /RTREQMTD552MF18CQO2S[16]/);
  assert.match(hostedHtml, /data-doc-chat-citation="RTREQMTD552MF18CQO2S1"/);
  assert.match(hostedHtml, /doc-chat-inline-citation/);
  assert.match(hostedHtml, /Page 199 · Section 4\.2/);
  assert.match(hostedHtml, /Sheet C-101/);
  assert.match(hostedHtml, /\[PUBLIC NOTE\]/);
  const rendered = env.document.elements.get('docChatMessages').innerHTML;
  assert.doesNotMatch(rendered, />\s*\[?R[A-Z0-9]+S1\]?/);
  assert.match(rendered, /Page 12 · Section 4\.2/);
  assert.equal(await env.api.navigateCitation(result.citations[0]), true);
  assert.equal(env.state.currentPageId, 'p12');
});

await check('Referential follow-up reuses the prior second requirement source without ID collision', async () => {
  const pages = [
    { id: 'p1', sourceId: 'src', sourceIndex: 0, text: 'First requirement: inspect drainage weekly.' },
    { id: 'p2', sourceId: 'src', sourceIndex: 1, text: 'Second requirement: document corrective action monthly.' }
  ];
  const tab = { id: 'follow', title: 'Requirements.pdf', cachedFingerprint: 'FOLLOW', pages, currentPageId: 'p1', pageSelection: new Set(), sources: new Map() };
  let providerCalls = 0;
  let priorSecondId = null;
  const env = makeEnvironment({
    tab,
    query: () => ({
      chunks: pages.map((page, index) => ({ fingerprint: 'FOLLOW', pageIndex: index, pageNumber: index + 1, score: 9 - index, chunk: { id: `chunk-${index + 1}`, pageId: page.id, pageNumber: index + 1, section: `Requirement ${index + 1}`, text: page.text } })),
      completeness: { processedPages: 2, totalPages: 2, isPartial: false }
    }),
    ask: async (_provider, question, _parts, options) => {
      providerCalls++;
      const ids = [...options.context.matchAll(/\[SOURCE\s+([^\s|]+)/g)].map(match => match[1]);
      if (providerCalls === 1) {
        priorSecondId = ids[1];
        return JSON.stringify({ answer: '1. Inspect weekly. 2. Document monthly.', citationIds: ids.slice(0, 2), suggestedFollowUps: [], usedGeneralKnowledge: false });
      }
      assert.match(question, /second requirement/i);
      assert.ok(options.context.includes(`[SOURCE ${priorSecondId} `));
      return JSON.stringify({ answer: 'The second requirement is documented monthly.', citationIds: [priorSecondId], suggestedFollowUps: [], usedGeneralKnowledge: false });
    }
  });
  await delay(15);
  const first = await env.api.ask('List the two requirements.', { scope: 'all' });
  const second = await env.api.ask('Explain the second requirement.', { scope: 'all' });
  assert.equal(first.citations.length, 2);
  assert.notEqual(first.citations[0].id, first.citations[1].id);
  assert.equal(second.citations.length, 1);
  assert.equal(second.citations[0].id, priorSecondId);
  assert.equal(second.citations[0].chunkId, 'chunk-2');
  assert.equal(second.citations[0].pageId, 'p2');
});

await check('Selection snapshot survives focus transfer but clears on deselection and cross-document change', async () => {
  const tabA = { id: 'A', title: 'A.pdf', cachedFingerprint: 'A-FP', pages: [{ id: 'a1', sourceId: 'a-src', sourceIndex: 0, text: 'selected words' }, { id: 'a2', sourceId: 'a-src', sourceIndex: 1, text: 'next page' }], currentPageId: 'a1', pageSelection: new Set(), sources: new Map() };
  const env = makeEnvironment({ tab: tabA });
  env.setCapture({ pageId: 'a1', pageNumber: 1, text: 'selected words', rects: [{}], capturedAt: 1 });
  env.document.dispatch('selectionchange');
  assert.equal(env.api.__test.captureDocumentChatScope(tabA, 'selection').selectionText, 'selected words');

  env.setCapture(null);
  env.document.activeElement = env.document.elements.get('docChatInput');
  env.document.dispatch('selectionchange');
  assert.equal(env.api.__test.captureDocumentChatScope(tabA, 'selection').selectionText, 'selected words');

  env.document.activeElement = env.document.body;
  env.document.dispatch('selectionchange');
  assert.equal(env.api.__test.captureDocumentChatScope(tabA, 'selection').selectionText, '');

  env.setCapture({ pageId: 'a1', pageNumber: 1, text: 'selected again', rects: [{}], capturedAt: 2 });
  env.document.dispatch('selectionchange');
  tabA.currentPageId = 'a2';
  env.state.currentPageId = 'a2';
  assert.equal(env.api.__test.captureDocumentChatScope(tabA, 'selection').selectionText, '');

  tabA.currentPageId = 'a1';
  env.state.currentPageId = 'a1';
  env.setCapture({ pageId: 'a1', pageNumber: 1, text: 'selected for switch', rects: [{}], capturedAt: 3 });
  env.document.dispatch('selectionchange');
  const tabB = { id: 'B', title: 'B.pdf', cachedFingerprint: 'B-FP', pages: [{ id: 'b1', sourceId: 'b-src', sourceIndex: 0, text: 'beta' }], currentPageId: 'b1', pageSelection: new Set(), sources: new Map() };
  env.state.tabs.push(tabB);
  env.state.activeTabId = 'B';
  env.context.applyDocumentTab(tabB);
  assert.equal(env.state.documentChatSelection, null);
  assert.equal(env.api.__test.captureDocumentChatScope(tabB, 'selection').selectionText, '');
});

await check('Close does not abort; Stop follows the actual AbortController path', async () => {
  const tab = { id: 'jobs', title: 'Jobs.pdf', cachedFingerprint: 'JOBS', pages: [{ id: 'p1', sourceId: 'src', sourceIndex: 0, text: 'requirement text' }], currentPageId: 'p1', pageSelection: new Set(), sources: new Map() };
  let call = 0;
  const env = makeEnvironment({
    tab,
    query: () => ({ chunks: [{ fingerprint: 'JOBS', pageIndex: 0, pageNumber: 1, score: 9, chunk: { id: 'job-chunk', pageId: 'p1', pageNumber: 1, text: 'requirement text' } }], completeness: { processedPages: 1, totalPages: 1, isPartial: false } }),
    ask: async (_provider, _question, _parts, options) => {
      call++;
      await new Promise((resolve, reject) => {
        const timer = setTimeout(resolve, 55);
        options.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')); }, { once: true });
      });
      const id = options.context.match(/\[SOURCE\s+([^\s|]+)/)?.[1];
      return JSON.stringify({ answer: 'completed', citationIds: id ? [id] : [], suggestedFollowUps: [], usedGeneralKnowledge: false });
    }
  });
  await delay(10);
  const closeRun = env.api.ask('Explain the requirement.', { scope: 'all' });
  await delay(10);
  env.api.close();
  const closedResult = await closeRun;
  assert.equal(closedResult.status, 'completed');

  env.api.open();
  const stopRun = env.api.ask('Explain the requirement again.', { scope: 'all' });
  await delay(10);
  env.document.elements.get('docChatStopBtn').dispatch('click');
  const stoppedResult = await stopRun;
  assert.equal(stoppedResult.status, 'cancelled');
  assert.equal(call, 2);
});

await check('A/B persistence and citation navigation remain fingerprint-isolated', async () => {
  const tabA = { id: 'A', title: 'Alpha.pdf', cachedFingerprint: 'ALPHA', pages: [{ id: 'a1', sourceId: 'a', sourceIndex: 0, text: 'ALPHA-ONLY drainage' }], currentPageId: 'a1', pageSelection: new Set(), sources: new Map() };
  const tabB = { id: 'B', title: 'Beta.pdf', cachedFingerprint: 'BETA', pages: [{ id: 'b1', sourceId: 'b', sourceIndex: 0, text: 'BETA-ONLY inspection' }], currentPageId: 'b1', pageSelection: new Set(), sources: new Map() };
  const env = makeEnvironment({
    tab: tabA,
    query: (_question, options) => {
      const active = options.tab;
      const page = active.pages[0];
      return { chunks: [{ fingerprint: active.cachedFingerprint, pageIndex: 0, pageNumber: 1, score: 9, chunk: { id: `${active.cachedFingerprint}-chunk`, pageId: page.id, pageNumber: 1, text: page.text } }], completeness: { processedPages: 1, totalPages: 1, isPartial: false } };
    },
    ask: async (_provider, _question, _parts, options) => {
      const id = options.context.match(/\[SOURCE\s+([^\s|]+)/)?.[1];
      const alpha = options.context.includes('DOCUMENT ID: ALPHA');
      return JSON.stringify({ answer: alpha ? 'ALPHA-ONLY answer' : 'BETA-ONLY answer', citationIds: [id], suggestedFollowUps: [], usedGeneralKnowledge: false });
    }
  });
  env.state.tabs.push(tabB);
  await delay(10);
  const alpha = await env.api.ask('Summarize drainage.', { scope: 'all' });
  await env.context.switchDocumentTab('B');
  await delay(10);
  const beta = await env.api.ask('Summarize inspection.', { scope: 'all' });
  assert.match(alpha.text, /ALPHA-ONLY/);
  assert.match(beta.text, /BETA-ONLY/);
  assert.ok(env.cache.has('doc-chat-ALPHA'));
  assert.ok(env.cache.has('doc-chat-BETA'));
  assert.ok(env.state.documentChatByFingerprint.get('ALPHA').conversations[0].messages.every(message => message.fingerprint === 'ALPHA'));
  assert.ok(env.state.documentChatByFingerprint.get('BETA').conversations[0].messages.every(message => message.fingerprint === 'BETA'));
  await env.api.navigateCitation(beta.citations[0]);
  assert.equal(env.state.currentPageId, 'b1');
});

for (const result of results) console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.name}${result.detail ? `\n${result.detail}` : ''}`);
const failed = results.filter(result => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} executable Document Chat runtime checks passed.`);
if (failed.length) process.exitCode = 1;
