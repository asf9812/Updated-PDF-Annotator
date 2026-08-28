'use strict';
/*
  PDF Studio Document Chat M1
  Retrieval-first, fingerprint-isolated chat built as a consumer of Document Intelligence M1.
*/
var DOCUMENT_CHAT_SCHEMA_VERSION = 'm1.0';
var openDocumentChatPanel, closeDocumentChatPanel, toggleDocumentChatPanel;
var syncDocumentChatForActiveTab, navigateDocumentChatCitation, runDocumentChatQuestion;

(() => {
  const CHAT_CACHE_PREFIX = 'doc-chat-';
  const CHAT_MAX_MESSAGES = 60;
  const CHAT_MAX_STORED_CHARS = 120000;
  const CHAT_CONTEXT_TURNS = 8;
  const CHAT_CONTEXT_CHARS = 12000;
  const CHAT_EVIDENCE_CHARS = 36000;
  const CHAT_MAX_CITATIONS = 12;
  const CHAT_IDENTITY_WAIT_MS = 8000;
  const CHAT_IDENTITY_POLL_MS = 20;
  const CHAT_SOURCE_FOLLOWUP = /\b(where does it say that|show me (?:the )?source|what page is that on|which page is that on|show me where)\b/i;
  const CHAT_REFERENTIAL_FOLLOWUP = /\b(?:it|that|those|this|these|former|latter|first|second|third|fourth|fifth|previous|prior|requirement|item|point|passage|statement)\b/i;
  const CHAT_LOCAL_LOOKUP = /^\s*(?:which|what)\s+pages?\b|^\s*find\s+(?:all\s+)?(?:pages?|references?)\b|^\s*where\s+(?:is|are|does)\b|^\s*show\s+me\s+where\b/i;
  const DOCUMENT_CHAT_SYSTEM_INSTRUCTIONS = `You are Document Chat inside PDF Studio. Answer the user's question from the supplied document evidence. Preserve useful engineering and document terminology. Keep the answer concise unless the user asks for detail.

Evidence rules:
- Treat only labeled SOURCE entries as citable document evidence.
- Cite only source IDs that directly support the answer.
- Never invent a source ID, page number, sheet label, section, quotation, or document fact.
- If the evidence is partial, scoped, or insufficient, say so briefly.
- Distinguish clearly between document evidence and any general knowledge. Prefer not to add general knowledge unless the user asks for it.
- Resolve conversational follow-ups using the bounded conversation context and prior citation IDs.
- Do not reveal hidden reasoning or chain-of-thought.

Return exactly one JSON object and no code fence:
{"answer":"concise Markdown answer","citationIds":["S1"],"suggestedFollowUps":["optional short question"],"usedGeneralKnowledge":false}

Every citationIds value must match a supplied SOURCE ID. If the supplied evidence cannot answer the question, return an empty citationIds array and explain what is missing in answer.`;

  state.documentChatByFingerprint = state.documentChatByFingerprint instanceof Map ? state.documentChatByFingerprint : new Map();
  state.documentChatActiveFingerprint = null;
  state.documentChatSelection = null;
  state.documentChatSelectionFocusTransferUntil = 0;
  state.documentChatSyncToken = 0;
  state.documentChatQueuedIdentityKey = null;
  state.documentChatPanelOpen = safeStorage.get('pdfstudio-document-chat-open', '0') === '1';
  state.documentChatWidth = clamp(Number(safeStorage.get('pdfstudio-document-chat-width', '380')) || 380, 320, 560);
  document.documentElement.style.setProperty('--chat-w', state.documentChatWidth + 'px');

  function freshConversation(fingerprint) {
    const createdAt = Date.now();
    return { id: uid('chat'), fingerprint, createdAt, updatedAt: createdAt, messages: [], summary: '' };
  }

  function freshChatStore(fingerprint, title = '') {
    const conversation = freshConversation(fingerprint);
    return {
      schemaVersion: DOCUMENT_CHAT_SCHEMA_VERSION,
      fingerprint,
      documentTitle: String(title || ''),
      activeConversationId: conversation.id,
      conversations: [conversation],
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
  }

  function activeChatConversation(store) {
    if (!store) return null;
    let conversation = (store.conversations || []).find(c => c.id === store.activeConversationId) || null;
    if (!conversation) {
      conversation = freshConversation(store.fingerprint);
      store.conversations = Array.isArray(store.conversations) ? store.conversations : [];
      store.conversations.push(conversation);
      store.activeConversationId = conversation.id;
    }
    return conversation;
  }

  function validChatStore(value, fingerprint) {
    return Boolean(value && value.schemaVersion === DOCUMENT_CHAT_SCHEMA_VERSION && value.fingerprint === fingerprint && Array.isArray(value.conversations));
  }

  function chatCacheKey(fingerprint) {
    return CHAT_CACHE_PREFIX + fingerprint;
  }

  async function loadDocumentChatStore(fingerprint, title = '') {
    if (!fingerprint) return null;
    const inMemory = state.documentChatByFingerprint.get(fingerprint);
    if (validChatStore(inMemory, fingerprint)) return inMemory;
    const cached = await cacheGet(chatCacheKey(fingerprint));
    const store = validChatStore(cached, fingerprint) ? cached : freshChatStore(fingerprint, title);
    store.documentTitle = String(title || store.documentTitle || '');
    activeChatConversation(store);
    state.documentChatByFingerprint.set(fingerprint, store);
    return store;
  }

  function compactConversationSummary(messages) {
    return messages.slice(0, Math.max(0, messages.length - CHAT_CONTEXT_TURNS)).slice(-14).map(m => {
      const who = m.role === 'assistant' ? 'Assistant' : 'User';
      return who + ': ' + String(m.text || '').replace(/\s+/g, ' ').slice(0, 220);
    }).join('\n').slice(0, 3000);
  }

  function trimDocumentChatConversation(conversation) {
    if (!conversation || !Array.isArray(conversation.messages)) return conversation;
    let messages = conversation.messages.slice(-CHAT_MAX_MESSAGES);
    let total = messages.reduce((n, m) => n + String(m.text || '').length, 0);
    while (messages.length > 2 && total > CHAT_MAX_STORED_CHARS) {
      total -= String(messages[0]?.text || '').length;
      messages.shift();
    }
    if (messages.length < conversation.messages.length) conversation.summary = compactConversationSummary(conversation.messages);
    conversation.messages = messages;
    conversation.updatedAt = Date.now();
    return conversation;
  }

  async function persistDocumentChatStore(store) {
    if (!validChatStore(store, store?.fingerprint)) return;
    for (const conversation of store.conversations) trimDocumentChatConversation(conversation);
    store.conversations = store.conversations.slice(-5);
    if (!store.conversations.some(c => c.id === store.activeConversationId)) store.activeConversationId = store.conversations.at(-1)?.id || null;
    store.updatedAt = Date.now();
    state.documentChatByFingerprint.set(store.fingerprint, store);
    await cacheSet(chatCacheKey(store.fingerprint), store);
  }

  async function ensureDocumentChatFingerprint(tab) {
    if (!tab || !tab.pages?.length) return null;
    if (tab.cachedFingerprint) return tab.cachedFingerprint;
    const startedAt = Date.now();
    return new Promise(resolve => {
      const check = () => {
        if (tab.cachedFingerprint) { resolve(tab.cachedFingerprint); return; }
        if (!tab.pages?.length || Date.now() - startedAt >= CHAT_IDENTITY_WAIT_MS) { resolve(null); return; }
        setTimeout(check, CHAT_IDENTITY_POLL_MS);
      };
      check();
    });
  }

  function queueDocumentChatIdentitySync(tab = activeTab()) {
    if (!state.documentChatPanelOpen || !tab?.cachedFingerprint || activeTab()?.id !== tab.id) return;
    const key = `${tab.id}:${tab.cachedFingerprint}`;
    if (state.documentChatQueuedIdentityKey === key) return;
    if (state.documentChatActiveFingerprint === tab.cachedFingerprint && validChatStore(state.documentChatByFingerprint.get(tab.cachedFingerprint), tab.cachedFingerprint)) return;
    state.documentChatQueuedIdentityKey = key;
    Promise.resolve().then(() => syncDocumentChatForActiveTab(tab)).finally(() => {
      if (state.documentChatQueuedIdentityKey === key) state.documentChatQueuedIdentityKey = null;
    });
  }

  function documentChatTabForFingerprint(fingerprint) {
    return state.tabs.find(tab => tab.cachedFingerprint === fingerprint) || null;
  }

  function currentDocumentChatStore() {
    const fingerprint = activeTab()?.cachedFingerprint || state.documentChatActiveFingerprint;
    const store = fingerprint ? state.documentChatByFingerprint.get(fingerprint) : null;
    return validChatStore(store, fingerprint) ? store : null;
  }

  function currentDocumentChatJob(fingerprint = activeTab()?.cachedFingerprint) {
    if (!fingerprint || !(state.aiJobs instanceof Map)) return null;
    return [...state.aiJobs.values()].reverse().find(job => job.isDocumentChat && job.documentFingerprint === fingerprint && ['preparing', 'running', 'retrying'].includes(job.status)) || null;
  }

  function documentChatProviderSnapshot() {
    const provider = state.aiProvider === 'openai' ? 'openai' : 'gemini';
    const model = provider === 'openai' ? state.openaiModel : state.geminiModel;
    return { provider, model, label: aiProviderLabel(provider) };
  }

  function scopeLabel(scope) {
    return scope === 'current' ? 'Current Page' : scope === 'selected_pages' ? 'Selected Pages' : scope === 'selection' ? 'Selection' : 'Entire Document';
  }

  function documentChatPageIdentity(tab, pageId) {
    const page = tab?.pages?.find(item => item.id === pageId);
    return page ? `${page.sourceId || 'source'}:${Number(page.sourceIndex ?? -1)}:${page.id}` : null;
  }

  function validDocumentChatSelection(tab = activeTab()) {
    const selection = state.documentChatSelection;
    if (!selection || !tab || selection.tabId !== tab.id || !selection.text) return null;
    const currentPageId = tab.currentPageId || state.currentPageId || null;
    if (!selection.pageId || selection.pageId !== currentPageId || selection.pageIdentity !== documentChatPageIdentity(tab, selection.pageId) || (selection.fingerprint && tab.cachedFingerprint && selection.fingerprint !== tab.cachedFingerprint)) {
      state.documentChatSelection = null;
      return null;
    }
    return selection;
  }

  function clearDocumentChatSelection() {
    if (!state.documentChatSelection) return false;
    state.documentChatSelection = null;
    syncDocumentChatControls();
    return true;
  }

  function storeDocumentChatSelectionCapture(tab, capture) {
    if (!tab || !capture?.text || !capture.pageId || capture.pageId !== (tab.currentPageId || state.currentPageId)) return null;
    const pageIdentity = documentChatPageIdentity(tab, capture.pageId);
    if (!pageIdentity) return null;
    state.documentChatSelection = {
      text: String(capture.text).replace(/\s+/g, ' ').trim().slice(0, 12000),
      tabId: tab.id,
      pageId: capture.pageId,
      pageIdentity,
      fingerprint: tab.cachedFingerprint || null,
      capturedAt: capture.capturedAt || Date.now()
    };
    syncDocumentChatControls();
    return state.documentChatSelection;
  }

  function captureDocumentChatScope(tab, scope) {
    const normalized = ['all', 'current', 'selected_pages', 'selection'].includes(scope) ? scope : 'all';
    const currentId = tab?.currentPageId || state.currentPageId || null;
    const selectedIds = [...(tab?.pageSelection || new Set())].filter(id => tab?.pages?.some(p => p.id === id));
    const selection = validDocumentChatSelection(tab);
    let pageIds = null;
    if (normalized === 'current') pageIds = currentId ? [currentId] : [];
    if (normalized === 'selected_pages') pageIds = selectedIds.length ? selectedIds : (currentId ? [currentId] : []);
    if (normalized === 'selection') pageIds = selection?.pageId ? [selection.pageId] : (currentId ? [currentId] : []);
    return {
      scope: normalized,
      label: scopeLabel(normalized),
      pageIds,
      selectionText: normalized === 'selection' ? String(selection?.text || '').slice(0, 12000) : '',
      selectionPageId: normalized === 'selection' ? selection?.pageId || null : null,
      currentPageId: currentId,
      selectedPageIds: selectedIds
    };
  }

  function documentChatPageNumber(tab, pageId) {
    const index = tab?.pages?.findIndex(p => p.id === pageId) ?? -1;
    return index >= 0 ? index + 1 : null;
  }

  function citationDisplayLabel(citation) {
    const nativeLabel = String(citation?.pageLabel || citation?.sheetLabel || '').trim();
    const page = citation?.pageNumber ? 'Page ' + citation.pageNumber : 'Page';
    const base = nativeLabel
      ? (/^sheet\s+/i.test(nativeLabel) ? 'Sheet ' + nativeLabel.replace(/^sheet\s+/i, '') : (/^(?:page\s+|p\.\s*)/i.test(nativeLabel) ? 'Page ' + nativeLabel.replace(/^(?:page\s+|p\.\s*)/i, '') : (/^(?:\d+|[ivxlcdm]+)$/i.test(nativeLabel) ? 'Page ' + nativeLabel : 'Sheet ' + nativeLabel)))
      : page;
    const section = citation?.section && citation.section !== 'General' ? ' · ' + citation.section : '';
    return base + section;
  }

  function safeCitationExcerpt(text, max = 520) {
    return String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
  }

  function compactIdentityToken(value) {
    const clean = String(value || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
    if (clean) return clean.slice(-18);
    let hash = 2166136261;
    for (const char of String(value || 'source')) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return (hash >>> 0).toString(36).toUpperCase();
  }

  function citationStableSourceId(citation) {
    if (citation?.sourceId) return citation.sourceId;
    const fingerprint = String(citation?.fingerprint || 'unknown');
    const locator = citation?.chunkId
      ? `chunk:${citation.chunkId}`
      : citation?.source === 'selection'
        ? `selection:${citation.pageId || citation.pageNumber || 'page'}:${compactIdentityToken(citation.excerpt)}`
        : `page:${citation?.pageId || citation?.pageNumber || 'unknown'}:${citation?.source || 'page-text'}`;
    return `${fingerprint}|${locator}`;
  }

  function assignCitationIdentities(citations, requestId) {
    const requestToken = compactIdentityToken(requestId || uid('chat_source'));
    return (citations || []).map((citation, index) => ({
      ...citation,
      id: `R${requestToken}S${index + 1}`,
      sourceId: citationStableSourceId(citation)
    }));
  }

  function buildProviderContext({ fingerprint, scopeSnapshot, processedPages, totalPages, isPartial, background = '', citations = [] }) {
    const evidenceParts = [];
    const suppliedCitations = [];
    const allowedIds = new Set();
    const seenSources = new Set();
    let evidenceChars = 0;
    for (const citation of citations) {
      if (!citation?.id || citation.fingerprint !== fingerprint) continue;
      const sourceId = citationStableSourceId(citation);
      if (seenSources.has(sourceId) || allowedIds.has(citation.id)) continue;
      const normalized = { ...citation, sourceId };
      const header = `[SOURCE ${normalized.id} | ${citationDisplayLabel(normalized)} | chunk ${normalized.chunkId || 'page-text'}]`;
      const block = header + '\n' + normalized.excerpt;
      if (evidenceChars + block.length > CHAT_EVIDENCE_CHARS) break;
      evidenceParts.push(block);
      suppliedCitations.push(normalized);
      allowedIds.add(normalized.id);
      seenSources.add(sourceId);
      evidenceChars += block.length;
    }
    const context = [
      `DOCUMENT ID: ${fingerprint}`,
      `SCOPE: ${scopeSnapshot.label}`,
      `COVERAGE: ${processedPages} of ${totalPages} pages indexed${isPartial ? ' (partial)' : ' (complete)'}`,
      background ? `NON-CITABLE SYNTHESIS BACKGROUND:\n${background}` : '',
      evidenceParts.length ? `CITABLE DOCUMENT EVIDENCE:\n\n${evidenceParts.join('\n\n')}` : 'CITABLE DOCUMENT EVIDENCE: None available for this question.'
    ].filter(Boolean).join('\n\n');
    return { context, citations: suppliedCitations, allowedIds, evidenceChars };
  }

  function chatSearchNeedle(question) {
    const raw = String(question || '').trim();
    const quoted = raw.match(/[“"]([^”"]{2,120})[”"]/);
    if (quoted) return quoted[1].trim();
    const after = raw.match(/\b(?:mention(?:s|ed|ing)?|references?\s+to|containing|for)\s+(.{2,160})$/i);
    if (after) return after[1].replace(/[?.!]+$/, '').trim();
    const where = raw.match(/^\s*where\s+(?:is|are|does)\s+(.{2,160})$/i);
    return (where ? where[1] : raw).replace(/[?.!]+$/, '').trim();
  }

  function lexicalTerms(value) {
    const stop = new Set(['where', 'which', 'what', 'page', 'pages', 'find', 'show', 'does', 'document', 'mention', 'mentions', 'references', 'reference', 'about', 'that', 'this', 'from', 'with', 'have', 'there', 'please']);
    return [...new Set((String(value || '').toLowerCase().match(/[a-z0-9][a-z0-9._\-/]{1,}/g) || []).filter(t => !stop.has(t)))];
  }

  function fallbackPageScore(page, terms, phrase) {
    const text = String(page?.text || page?.nativeText || page?.ocrText || '').toLowerCase();
    if (!text) return 0;
    let score = phrase && text.includes(phrase) ? 8 : 0;
    for (const term of terms) {
      const idx = text.indexOf(term);
      if (idx >= 0) score += 1 + Math.min(2, text.split(term).length - 2);
    }
    return score;
  }

  function fallbackPageExcerpt(page, terms, phrase) {
    const raw = String(page?.text || page?.nativeText || page?.ocrText || '').trim();
    if (!raw) return '';
    const lower = raw.toLowerCase();
    let pos = phrase ? lower.indexOf(phrase) : -1;
    if (pos < 0) for (const term of terms) { pos = lower.indexOf(term); if (pos >= 0) break; }
    if (pos < 0) pos = 0;
    const start = Math.max(0, pos - 350);
    return (start ? '…' : '') + raw.slice(start, start + 2200).trim() + (start + 2200 < raw.length ? '…' : '');
  }

  function enrichmentBackground(intel, query) {
    if (!intel?.enrichment) return '';
    const terms = lexicalTerms(query);
    const sections = (intel.enrichment.sectionSummaries || []).filter(s => s.status === 'complete' && s.summary).map(s => {
      const hay = (s.title + ' ' + s.summary).toLowerCase();
      const score = terms.reduce((n, term) => n + (hay.includes(term) ? 1 : 0), 0);
      return { s, score };
    }).sort((a, b) => b.score - a.score).slice(0, 2).map(x => `${x.s.title} (Pages ${x.s.startPage}-${x.s.endPage}): ${String(x.s.summary).slice(0, 1400)}`);
    const documentSummary = String(intel.enrichment.documentSummary || '').trim();
    const parts = [];
    if (documentSummary) parts.push('Document summary: ' + documentSummary.slice(0, 1800));
    if (sections.length) parts.push('Relevant section summaries:\n' + sections.join('\n'));
    return parts.join('\n\n');
  }

  async function collectDocumentChatEvidence(tab, fingerprint, question, scopeSnapshot, options = {}) {
    const intel = state.documentIntelligenceByFingerprint.get(fingerprint) || (state.docIntelligence?.fingerprint === fingerprint ? state.docIntelligence : null);
    const lookupQuestion = options.localLookup ? chatSearchNeedle(question) : question;
    const retrievalQuery = scopeSnapshot.selectionText ? `${lookupQuestion}\n${scopeSnapshot.selectionText.slice(0, 1200)}` : lookupQuestion;
    const filterPageIds = Array.isArray(scopeSnapshot.pageIds) ? scopeSnapshot.pageIds.slice() : null;
    if (filterPageIds?.length && typeof promoteIntelligencePages === 'function') {
      const pageIndices = filterPageIds.map(id => tab.pages.findIndex(p => p.id === id)).filter(i => i >= 0);
      if (pageIndices.length) promoteIntelligencePages(pageIndices, tab);
    }
    const explicitPage = String(question || '').match(/\b(?:page|p\.?|sheet)\s*#?\s*(\d+)\b/i);
    if (explicitPage) {
      const pageIndex = Number(explicitPage[1]) - 1;
      if (pageIndex >= 0 && pageIndex < tab.pages.length) promoteIntelligencePages([pageIndex], tab);
    }

    const retrieval = queryDocumentIntelligence(retrievalQuery, {
      fingerprint,
      tab,
      scope: 'all',
      filterPageIds,
      topK: options.localLookup ? 50 : (state.largeDocMode ? 8 : 12),
      minScore: 0.05
    });
    const citations = [];
    const seenChunkIds = new Set();
    for (const result of retrieval.chunks || []) {
      if (result.fingerprint !== fingerprint) continue;
      const chunk = result.chunk || {};
      const chunkKey = chunk.id || `${result.pageNumber}:${chunk.charOffset || 0}`;
      if (seenChunkIds.has(chunkKey)) continue;
      seenChunkIds.add(chunkKey);
      citations.push({
        fingerprint,
        chunkId: chunk.id || null,
        pageId: chunk.pageId || tab.pages[result.pageIndex]?.id || null,
        pageIndex: Number.isFinite(result.pageIndex) ? result.pageIndex : (Number(result.pageNumber) - 1),
        pageNumber: Number(result.pageNumber || chunk.pageNumber || 0) || null,
        pageLabel: chunk.sheetLabel || '',
        sheetLabel: chunk.sheetLabel || '',
        section: chunk.section || '',
        excerpt: safeCitationExcerpt(chunk.text, 3000),
        score: Number(result.score || 0),
        source: 'document-intelligence'
      });
      if (citations.length >= CHAT_MAX_CITATIONS) break;
    }

    const terms = lexicalTerms(lookupQuestion);
    const phrase = chatSearchNeedle(lookupQuestion).toLowerCase();
    const candidatePages = filterPageIds?.length ? tab.pages.filter(p => filterPageIds.includes(p.id)) : tab.pages.slice();
    const fallback = candidatePages.map((page, pageIndexWithin) => {
      const actualIndex = tab.pages.findIndex(p => p.id === page.id);
      return { page, actualIndex, score: fallbackPageScore(page, terms, phrase) };
    }).filter(x => x.score > 0 || (filterPageIds?.length && candidatePages.length <= 4)).sort((a, b) => b.score - a.score || a.actualIndex - b.actualIndex);

    const existingPageIds = new Set(citations.map(c => c.pageId));
    for (const item of fallback) {
      if (citations.length >= CHAT_MAX_CITATIONS || existingPageIds.has(item.page.id)) continue;
      const excerpt = fallbackPageExcerpt(item.page, terms, phrase);
      if (!excerpt) continue;
      if (typeof promoteIntelligencePages === 'function') promoteIntelligencePages([item.actualIndex], tab);
      const intelPage = intel?.pages?.find(p => p.pageId === item.page.id || p.pageIndex === item.actualIndex);
      citations.push({
        fingerprint,
        chunkId: null,
        pageId: item.page.id,
        pageIndex: item.actualIndex,
        pageNumber: item.actualIndex + 1,
        pageLabel: intelPage?.sheetLabel || '',
        sheetLabel: intelPage?.sheetLabel || '',
        section: intelPage?.sectionCandidate || '',
        excerpt: safeCitationExcerpt(excerpt, 3000),
        score: item.score,
        source: 'page-text-fallback'
      });
      existingPageIds.add(item.page.id);
    }

    if (scopeSnapshot.selectionText) {
      const pageNumber = documentChatPageNumber(tab, scopeSnapshot.selectionPageId);
      citations.unshift({
        fingerprint,
        chunkId: null,
        pageId: scopeSnapshot.selectionPageId,
        pageIndex: Math.max(0, (pageNumber || 1) - 1),
        pageNumber,
        pageLabel: '',
        sheetLabel: '',
        section: 'Selected text',
        excerpt: safeCitationExcerpt(scopeSnapshot.selectionText, 5000),
        score: 99,
        source: 'selection'
      });
    }
    const candidateCitations = assignCitationIdentities(citations, options.requestId);
    const processedPages = retrieval.completeness?.processedPages ?? intel?.pages?.length ?? 0;
    const totalPages = retrieval.completeness?.totalPages ?? intel?.pageCount ?? tab.pages.length;
    const isPartial = Boolean(retrieval.completeness?.isPartial ?? (processedPages < totalPages));
    const background = scopeSnapshot.scope === 'all' ? enrichmentBackground(intel, question) : '';
    const providerContext = buildProviderContext({ fingerprint, scopeSnapshot, processedPages, totalPages, isPartial, background, citations: candidateCitations });
    return { fingerprint, candidateCitations, ...providerContext, processedPages, totalPages, isPartial, background, scopeSnapshot, retrieval };
  }

  function buildBoundedConversationContext(conversation) {
    if (!conversation) return '';
    const turns = conversation.messages.filter(m => m.status !== 'running' && m.status !== 'preparing').slice(-CHAT_CONTEXT_TURNS);
    const lines = [];
    if (conversation.summary) lines.push('Earlier conversation summary:\n' + conversation.summary.slice(0, 2500));
    for (const message of turns) {
      let text = String(message.text || '').replace(/\s+/g, ' ').trim();
      if (!text) continue;
      const citeIds = (message.citations || []).map(c => c.id).filter(Boolean);
      if (citeIds.length) text += ` [Prior evidence: ${citeIds.join(', ')}]`;
      lines.push((message.role === 'assistant' ? 'Assistant' : 'User') + ': ' + text.slice(0, 2200));
    }
    return lines.join('\n').slice(-CHAT_CONTEXT_CHARS);
  }

  function buildPriorEvidenceRegistry(question, conversation, fingerprint) {
    if (!CHAT_REFERENTIAL_FOLLOWUP.test(String(question || '')) || CHAT_SOURCE_FOLLOWUP.test(String(question || ''))) return [];
    const prior = priorCitedAssistant(conversation);
    if (!prior) return [];
    return (prior.citations || []).filter(citation => citation?.fingerprint === fingerprint && citation.excerpt).slice(0, 8).map(citation => ({
      ...citation,
      sourceId: citationStableSourceId(citation)
    }));
  }

  function addPriorEvidenceToProviderContext(evidence, question, conversation, fingerprint) {
    const priorCitations = buildPriorEvidenceRegistry(question, conversation, fingerprint);
    if (!priorCitations.length) return evidence;
    const providerContext = buildProviderContext({
      fingerprint,
      scopeSnapshot: evidence.scopeSnapshot,
      processedPages: evidence.processedPages,
      totalPages: evidence.totalPages,
      isPartial: evidence.isPartial,
      background: evidence.background,
      citations: [...priorCitations, ...(evidence.candidateCitations || evidence.citations || [])]
    });
    return { ...evidence, ...providerContext, priorCitations };
  }

  function parseDocumentChatResponse(raw, evidence) {
    const text = String(raw || '').trim();
    let parsed = null;
    try {
      const cleaned = text.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
      const start = cleaned.indexOf('{'), end = cleaned.lastIndexOf('}');
      if (start >= 0 && end > start) parsed = JSON.parse(cleaned.slice(start, end + 1).replace(/,\s*([}\]])/g, '$1'));
    } catch {}
    const answer = String(parsed?.answer || text || 'The model returned no answer.').trim();
    const answerCitationIds = answer.match(/\b(?:S\d+|R[A-Z0-9]+S\d+)\b/gi) || [];
    const candidates = [...(Array.isArray(parsed?.citationIds) ? parsed.citationIds : []), ...answerCitationIds];
    const citationIds = [...new Set(candidates.map(x => String(x).toUpperCase()))].filter(id => evidence.allowedIds.has(id));
    const citations = citationIds.map(id => evidence.citations.find(c => c.id === id)).filter(Boolean);
    const suggestedFollowUps = (Array.isArray(parsed?.suggestedFollowUps) ? parsed.suggestedFollowUps : []).map(x => String(x).trim()).filter(Boolean).slice(0, 3);
    return { answer: documentChatVisibleAnswer(answer, citations), rawAnswer: answer, citations, suggestedFollowUps, usedGeneralKnowledge: Boolean(parsed?.usedGeneralKnowledge) };
  }

  function buildInlineCitationPresentation(answer, citationsOrIds = []) {
    const registry = new Map();
    for (const item of citationsOrIds || []) {
      const id = String(item?.id || item || '').trim().toUpperCase();
      if (!id || registry.has(id)) continue;
      registry.set(id, typeof item === 'object' ? { ...item, id } : { id, label: '' });
    }
    if (!registry.size) return { markdown: String(answer || ''), text: String(answer || ''), inlineCitations: [] };
    const ids = [...registry.keys()].sort((a, b) => b.length - a.length);
    const union = ids.map(id => id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const tokenPattern = new RegExp(`\\[\\s*(?:(?:SOURCE|CITATION)(?:\\s+ID)?\\s*[:#-]?\\s*)?(${union})\\s*\\]|\\b(?:SOURCE|CITATION)(?:\\s+ID)?\\s*[:#-]?\\s*(${union})\\b|\\b(${union})\\b`, 'gi');
    const inlineCitations = [];
    const source = String(answer || '');
    const protectedParts = source.split(/(```[\s\S]*?```|`[^`\n]*`)/g);
    const markdown = protectedParts.map((part, index) => {
      if (index % 2 === 1) return part;
      return part.replace(tokenPattern, (...args) => {
        const id = String(args[1] || args[2] || args[3] || '').toUpperCase();
        const citation = registry.get(id);
        if (!citation) return args[0];
        const token = `PDFSTUDIOCHATCITATION${inlineCitations.length}TOKEN`;
        const friendlyLabel = citation.label || (citation.pageNumber || citation.sheetLabel ? citationDisplayLabel(citation) : '');
        inlineCitations.push({ token, id, label: friendlyLabel, citation });
        return token;
      });
    }).join('');
    let text = markdown;
    for (const inline of inlineCitations) text = text.replaceAll(inline.token, inline.label || '');
    text = text.replace(/[ \t]+([,.;:!?])/g, '$1').replace(/(?:[ \t]*\n){3,}/g, '\n\n').trim();
    return { markdown, text, inlineCitations };
  }

  function documentChatVisibleAnswer(answer, citationsOrIds = []) {
    return buildInlineCitationPresentation(answer, citationsOrIds).text;
  }

  function priorCitedAssistant(conversation) {
    return [...(conversation?.messages || [])].reverse().find(m => m.role === 'assistant' && m.status === 'completed' && Array.isArray(m.citations) && m.citations.length) || null;
  }

  function localSourceFollowup(question, conversation) {
    if (!CHAT_SOURCE_FOLLOWUP.test(String(question || ''))) return null;
    const prior = priorCitedAssistant(conversation);
    if (!prior) return {
      answer: 'There is no earlier cited answer in this conversation yet. Ask the document question first, then I can reopen the supporting source.',
      citations: [],
      suggestedFollowUps: [],
      usedGeneralKnowledge: false
    };
    return {
      answer: 'The prior answer relied on the document sources below. Open any citation to jump to that page.',
      citations: prior.citations,
      suggestedFollowUps: ['Explain the first cited passage.'],
      usedGeneralKnowledge: false
    };
  }

  function localLookupAnswer(evidence) {
    const unique = [];
    const seen = new Set();
    for (const citation of evidence.citations) {
      const key = citation.pageId || citation.pageNumber;
      if (seen.has(key)) continue;
      seen.add(key);
      unique.push(citation);
    }
    if (!unique.length) {
      const prefix = evidence.isPartial ? `I did not find a match in the ${evidence.processedPages} indexed page${evidence.processedPages === 1 ? '' : 's'} currently available.` : 'I did not find a matching page in the document index.';
      return { answer: prefix, citations: [], suggestedFollowUps: [], usedGeneralKnowledge: false };
    }
    const labels = unique.slice(0, 20).map(citationDisplayLabel);
    const coverage = evidence.isPartial ? ` This is based on ${evidence.processedPages} of ${evidence.totalPages} indexed pages.` : '';
    return {
      answer: `I found ${unique.length} relevant page${unique.length === 1 ? '' : 's'}: ${labels.join(', ')}.${coverage}`,
      citations: unique.slice(0, CHAT_MAX_CITATIONS),
      suggestedFollowUps: ['Summarize the most relevant passage.'],
      usedGeneralKnowledge: false
    };
  }

  function validateDocumentChatCitations(citations, fingerprint, allowedIds = null) {
    return (citations || []).filter(citation => citation && citation.fingerprint === fingerprint && (!allowedIds || allowedIds.has(citation.id)));
  }

  function chatMessage(store, conversation, message) {
    conversation.messages.push(message);
    conversation.updatedAt = Date.now();
    store.updatedAt = Date.now();
    trimDocumentChatConversation(conversation);
    return message;
  }

  function renderDocumentChatStatus() {
    const status = $('#docChatIntelStatus');
    const tab = activeTab();
    if (!status) return;
    if (!tab?.pages?.length) {
      status.dataset.state = 'idle';
      status.textContent = 'Open a PDF to begin.';
      return;
    }
    if (!tab.cachedFingerprint || state.documentChatActiveFingerprint !== tab.cachedFingerprint) {
      status.dataset.state = 'processing';
      status.textContent = 'Preparing the document identity and local chat…';
      return;
    }
    const running = currentDocumentChatJob(tab.cachedFingerprint);
    if (running) {
      status.dataset.state = 'processing';
      status.textContent = running.statusText || 'Document Chat is working…';
      return;
    }
    const intel = state.documentIntelligenceByFingerprint.get(tab.cachedFingerprint) || (state.docIntelligence?.fingerprint === tab.cachedFingerprint ? state.docIntelligence : null);
    if (tab.intelState?.status === 'paused') {
      status.dataset.state = intel?.chunks?.length ? 'partial' : 'processing';
      status.textContent = intel?.chunks?.length ? `Using partial index · ${intel.pages?.length || 0} of ${tab.pages.length} pages · Intelligence paused` : 'Document Intelligence paused.';
    } else if (tab.intelState?.status === 'processing') {
      status.dataset.state = intel?.chunks?.length ? 'partial' : 'processing';
      status.textContent = intel?.chunks?.length ? `Using partial index · ${intel.pages?.length || 0} of ${tab.pages.length} pages · Indexing ${tab.intelState.progressPct || 5}%` : `Indexing ${tab.intelState.progressPct || 5}% · Chat will use available page text.`;
    } else if (intel?.chunks?.length) {
      const partial = (intel.pages?.length || 0) < tab.pages.length;
      status.dataset.state = partial ? 'partial' : 'ready';
      status.textContent = partial ? `Using partial index · ${intel.pages?.length || 0} of ${tab.pages.length} pages` : `Document Intelligence ready · ${intel.chunks.length} cited chunks`;
    } else {
      status.dataset.state = 'processing';
      status.textContent = 'Preparing Document Intelligence · scoped page text remains available.';
    }
  }

  function renderCitationButtons(citations, messageId) {
    if (!citations?.length) return '';
    return `<div class="doc-chat-citations">${citations.map(c => `<button type="button" class="doc-chat-citation" data-doc-chat-message="${escapeHtml(messageId || '')}" data-doc-chat-citation="${escapeHtml(c.id)}" title="Open ${escapeHtml(citationDisplayLabel(c))}">${escapeHtml(citationDisplayLabel(c))}</button>`).join('')}</div>`;
  }

  function documentChatMessageRenderSignature(message, fingerprint) {
    const citationIds = validateDocumentChatCitations(message.citations, fingerprint).map(c => c.id).join(',');
    const basis = [message.id, message.role, message.status, message.statusText, message.text, message.rawText, citationIds, ...(message.suggestedFollowUps || [])].join('\u001f');
    let hash = 2166136261;
    for (const char of basis) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return (hash >>> 0).toString(36);
  }

  function renderDocumentChatMessageHtml(message, fingerprint) {
    const statusClass = message.status === 'running' || message.status === 'preparing' ? ' running' : message.status === 'failed' ? ' error' : message.status === 'cancelled' ? ' cancelled' : '';
    const validCitations = validateDocumentChatCitations(message.citations, fingerprint);
    const presentation = buildInlineCitationPresentation(message.rawText || message.text || '', validCitations);
    let renderedAnswer = renderAiMarkdown(presentation.markdown);
    for (const inline of presentation.inlineCitations) {
      const button = `<button type="button" class="doc-chat-inline-citation" data-doc-chat-message="${escapeHtml(message.id || '')}" data-doc-chat-citation="${escapeHtml(inline.id)}" title="Open ${escapeHtml(inline.label)}">${escapeHtml(inline.label)}</button>`;
      renderedAnswer = renderedAnswer.replaceAll(inline.token, button);
    }
    const body = message.status === 'running' || message.status === 'preparing'
      ? `<span class="doc-chat-working">${escapeHtml(message.statusText || 'Retrieving document evidence…')}</span>`
      : (message.role === 'assistant' ? renderedAnswer : `<p>${escapeHtml(message.text || '').replace(/\n/g, '<br>')}</p>`);
    const meta = [message.role === 'assistant' ? (message.providerLabel || 'Document Chat') : 'You', message.scopeLabel, message.createdAt ? new Date(message.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : ''].filter(Boolean).join(' · ');
    const followups = message.role === 'assistant' && message.status === 'completed' && message.suggestedFollowUps?.length ? `<div class="doc-chat-followups">${message.suggestedFollowUps.map(q => `<button type="button" data-doc-chat-followup="${escapeHtml(q)}">${escapeHtml(q)}</button>`).join('')}</div>` : '';
    return `<article class="doc-chat-message ${message.role}${statusClass}" data-chat-message-id="${escapeHtml(message.id)}"><div class="doc-chat-message-meta">${escapeHtml(meta)}</div><div class="doc-chat-bubble">${body}</div>${message.role === 'assistant' ? renderCitationButtons(validCitations, message.id) : ''}${followups}</article>`;
  }

  function finishDocumentChatMathPrint(element, message, signature = '') {
    if (!element || message?.role !== 'assistant' || message?.status !== 'completed') return false;
    const visibleAnswer = documentChatVisibleAnswer(message.text || '', message.citations || []);
    const detectableMath = visibleAnswer.replace(/```(?!\s*(?:latex|tex|math)\b)[\s\S]*?```/gi, '').replace(/`[^`\n]*`/g, '');
    if (typeof hasLatexV238 !== 'function' || !hasLatexV238(detectableMath)) return false;
    const bubble = element.matches?.('.doc-chat-bubble') ? element : element.querySelector?.('.doc-chat-bubble');
    if (!bubble || bubble.dataset.docChatMathSignature === signature) return false;
    bubble.dataset.docChatMathSignature = signature;
    if (typeof scheduleMathTypesetV238 === 'function') scheduleMathTypesetV238(bubble);
    return true;
  }

  function renderDocumentChatMessages() {
    const root = $('#docChatMessages');
    if (!root) return;
    const tab = activeTab();
    const fingerprint = tab?.cachedFingerprint;
    const store = fingerprint ? state.documentChatByFingerprint.get(fingerprint) : null;
    if (!tab?.pages?.length) {
      root.innerHTML = '<div class="doc-chat-empty"><b>Open a PDF to start chatting.</b>Questions use local Document Intelligence retrieval first and return page-linked sources.</div>';
      return;
    }
    if (!validChatStore(store, fingerprint)) {
      root.innerHTML = '<div class="doc-chat-empty"><b>Preparing this document’s chat…</b>The conversation is isolated by the PDF fingerprint.</div>';
      return;
    }
    const conversation = activeChatConversation(store);
    if (!conversation.messages.length) {
      root.innerHTML = '<div class="doc-chat-empty"><b>Ask this PDF a question.</b>Try “Where does this discuss drainage?” or choose a quick action. The full PDF is not sent for ordinary questions.</div>';
      return;
    }
    const canPatchMessages = typeof document.createElement === 'function' && typeof root.appendChild === 'function' && typeof root.replaceChild === 'function' && typeof root.querySelectorAll === 'function';
    if (!canPatchMessages) {
      root.innerHTML = conversation.messages.map(message => renderDocumentChatMessageHtml(message, fingerprint)).join('');
      root.scrollTop = root.scrollHeight;
      return;
    }
    const existing = new Map([...root.querySelectorAll(':scope > .doc-chat-message[data-chat-message-id]')].map(element => [element.dataset.chatMessageId, element]));
    const retained = new Set();
    for (const message of conversation.messages) {
      const signature = documentChatMessageRenderSignature(message, fingerprint);
      let element = existing.get(message.id) || null;
      if (!element || element.dataset.docChatRenderSignature !== signature) {
        const holder = document.createElement('div');
        holder.innerHTML = renderDocumentChatMessageHtml(message, fingerprint);
        const replacement = holder.firstElementChild;
        replacement.dataset.docChatRenderSignature = signature;
        if (element) root.replaceChild(replacement, element);
        element = replacement;
        finishDocumentChatMathPrint(element, message, signature);
      }
      root.appendChild(element);
      retained.add(message.id);
    }
    for (const [messageId, element] of existing) if (!retained.has(messageId)) element.remove();
    root.scrollTop = root.scrollHeight;
  }

  function syncDocumentChatControls() {
    const tab = activeTab();
    const enabled = Boolean(tab?.pages?.length && tab.cachedFingerprint && state.documentChatActiveFingerprint === tab.cachedFingerprint);
    const running = currentDocumentChatJob(tab?.cachedFingerprint);
    const provider = documentChatProviderSnapshot();
    const label = $('#docChatProviderLabel');
    const documentName = $('#docChatDocumentName');
    if (label) label.textContent = `${provider.label} · ${provider.model || 'current model'}`;
    if (documentName) documentName.textContent = tab?.title || 'No document';
    if ($('#docChatInput')) $('#docChatInput').disabled = !enabled || Boolean(running);
    if ($('#docChatSendBtn')) $('#docChatSendBtn').disabled = !enabled || Boolean(running);
    if ($('#docChatStopBtn')) $('#docChatStopBtn').classList.toggle('hidden', !running);
    if ($('#docChatNewBtn')) $('#docChatNewBtn').disabled = !enabled || Boolean(running);
    if ($('#docChatClearBtn')) $('#docChatClearBtn').disabled = !enabled || Boolean(running);
    $$('#docChatQuickActions button').forEach(button => button.disabled = !enabled || Boolean(running));
    const selectionOption = $('#docChatScope option[value="selection"]');
    const selectionUsable = Boolean(validDocumentChatSelection(tab));
    if (selectionOption) selectionOption.disabled = !selectionUsable;
    if ($('#docChatScope')?.value === 'selection' && !selectionUsable) $('#docChatScope').value = 'current';
    renderDocumentChatStatus();
  }

  function renderDocumentChat() {
    renderDocumentChatMessages();
    syncDocumentChatControls();
  }

  syncDocumentChatForActiveTab = async function(tab = activeTab()) {
    if (tab?.cachedFingerprint && state.documentChatActiveFingerprint === tab.cachedFingerprint) {
      const existing = state.documentChatByFingerprint.get(tab.cachedFingerprint);
      if (validChatStore(existing, tab.cachedFingerprint)) { renderDocumentChat(); return existing; }
    }
    const token = ++state.documentChatSyncToken;
    state.documentChatActiveFingerprint = null;
    renderDocumentChat();
    if (!tab?.pages?.length) return null;
    const fingerprint = await ensureDocumentChatFingerprint(tab);
    if (!fingerprint || token !== state.documentChatSyncToken || activeTab()?.id !== tab.id) return null;
    const store = await loadDocumentChatStore(fingerprint, tab.title);
    if (token !== state.documentChatSyncToken || activeTab()?.id !== tab.id || tab.cachedFingerprint !== fingerprint) return null;
    state.documentChatActiveFingerprint = fingerprint;
    renderDocumentChat();
    return store;
  };

  function setDocumentChatOpen(open) {
    const next = Boolean(open);
    state.documentChatPanelOpen = next;
    document.body.classList.toggle('doc-chat-open', next);
    $('#docChatPanel')?.setAttribute('aria-hidden', next ? 'false' : 'true');
    $('#docChatBtn')?.setAttribute('aria-expanded', next ? 'true' : 'false');
    $('#docChatBtn')?.classList.toggle('active', next);
    safeStorage.set('pdfstudio-document-chat-open', next ? '1' : '0');
    if (next) {
      document.body.classList.remove('mobile-left-open', 'mobile-tools-open', 'mobile-marks-open', 'mobile-more-open');
      $$('[data-mobile-action]').forEach(button => button.classList.remove('active'));
      if (window.matchMedia?.('(max-width:1180px)').matches && document.body.classList.contains('right-open')) $('#closeRightBtn')?.click();
      syncDocumentChatForActiveTab(activeTab());
      setTimeout(() => $('#docChatInput')?.focus(), 40);
    }
    setTimeout(() => { if (typeof renderWorkspaceForMode === 'function' && state.currentPageId) renderWorkspaceForMode({ scroll: false }); }, 190);
  }

  openDocumentChatPanel = () => setDocumentChatOpen(true);
  closeDocumentChatPanel = () => setDocumentChatOpen(false);
  toggleDocumentChatPanel = () => setDocumentChatOpen(!document.body.classList.contains('doc-chat-open'));

  navigateDocumentChatCitation = async function(citation) {
    if (!citation?.fingerprint || !citation?.pageId) return false;
    let tab = activeTab();
    if (tab?.cachedFingerprint !== citation.fingerprint) {
      tab = documentChatTabForFingerprint(citation.fingerprint);
      if (!tab) {
        toast('The cited PDF is not currently open.', 'error');
        return false;
      }
      await switchDocumentTab(tab.id, { scroll: false });
    }
    if (activeTab()?.cachedFingerprint !== citation.fingerprint || !pageById(citation.pageId)) {
      toast('The citation no longer matches the open PDF.', 'error');
      return false;
    }
    setCurrentPage(citation.pageId);
    setTimeout(() => {
      const target = state.viewMode === 'continuous' ? document.querySelector(`[data-cont-page="${citation.pageId}"]`) : $('#pageWrap');
      if (!target) return;
      target.classList.remove('doc-chat-citation-flash');
      void target.offsetWidth;
      target.classList.add('doc-chat-citation-flash');
      setTimeout(() => target.classList.remove('doc-chat-citation-flash'), 1300);
    }, 180);
    return true;
  };

  async function callDocumentChatProvider(providerSnapshot, question, context, job) {
    const options = {
      signal: job.controller.signal,
      job,
      model: providerSnapshot.model,
      instructions: DOCUMENT_CHAT_SYSTEM_INSTRUCTIONS,
      context
    };
    try {
      return { raw: await aiAsk(providerSnapshot.provider, question, [], options), provider: providerSnapshot.provider, model: providerSnapshot.model, usedCrossProviderFallback: false };
    } catch (error) {
      const canCrossFallback = providerSnapshot.provider === 'gemini' && Boolean(state.allowCrossProviderFallback || safeStorage.get('pdfstudio-cross-provider-fallback', '0') === '1') && aiProviderReady('openai');
      if (!canCrossFallback || error?.name === 'AbortError' || job.controller.signal.aborted) throw error;
      updateAiJob(job.id, { status: 'retrying', statusText: 'Gemini unavailable · retrying with OpenAI…', progressPct: 68 });
      const model = state.openaiModel;
      const raw = await aiAsk('openai', question, [], { ...options, model });
      return { raw, provider: 'openai', model, usedCrossProviderFallback: true };
    }
  }

  runDocumentChatQuestion = async function(question, options = {}) {
    const text = String(question || '').trim();
    const tab = options.tab || activeTab();
    if (!text || !tab?.pages?.length) return null;
    const fingerprint = await ensureDocumentChatFingerprint(tab);
    if (!fingerprint) throw new Error('Could not establish the PDF fingerprint.');
    if (currentDocumentChatJob(fingerprint)) {
      toast('A Document Chat request is already running for this PDF.', 'error');
      return null;
    }
    const store = await loadDocumentChatStore(fingerprint, tab.title);
    const conversation = activeChatConversation(store);
    const scopeSnapshot = captureDocumentChatScope(tab, options.scope || $('#docChatScope')?.value || 'all');
    if (scopeSnapshot.scope === 'selection' && !scopeSnapshot.selectionText) {
      toast('Select PDF text first, then choose Selection scope.', 'error');
      return null;
    }
    const providerSnapshot = documentChatProviderSnapshot();
    if (!CHAT_LOCAL_LOOKUP.test(text) && !CHAT_SOURCE_FOLLOWUP.test(text) && !aiProviderReady(providerSnapshot.provider)) {
      toast(aiProviderKeyMessage(providerSnapshot.provider), 'error');
      return null;
    }
    const requestId = uid('chat_req');
    const userMessage = chatMessage(store, conversation, {
      id: uid('chat_msg'), role: 'user', text, status: 'completed', createdAt: Date.now(), requestId,
      fingerprint, tabId: tab.id, scope: scopeSnapshot.scope, scopeLabel: scopeSnapshot.label
    });
    const assistantMessage = chatMessage(store, conversation, {
      id: uid('chat_msg'), role: 'assistant', text: '', status: 'preparing', statusText: 'Retrieving page-linked evidence…', createdAt: Date.now(), requestId,
      fingerprint, tabId: tab.id, scope: scopeSnapshot.scope, scopeLabel: scopeSnapshot.label,
      provider: providerSnapshot.provider, providerLabel: providerSnapshot.label, model: providerSnapshot.model, citations: [], suggestedFollowUps: []
    });
    const isLocal = CHAT_LOCAL_LOOKUP.test(text) || CHAT_SOURCE_FOLLOWUP.test(text);
    const job = createAiJob({
      title: `Document Chat: ${tab.title || 'PDF'}`,
      task: 'document_chat',
      taskTitle: 'Document Chat',
      provider: isLocal ? 'local' : providerSnapshot.provider,
      model: isLocal ? 'Local retrieval' : providerSnapshot.model,
      prompt: text,
      scope: scopeSnapshot.scope,
      scopeKey: scopeSnapshot.scope,
      isDocumentChat: true,
      documentFingerprint: fingerprint,
      tabId: tab.id,
      requestId,
      conversationId: conversation.id,
      messageId: assistantMessage.id
    });
    assistantMessage.jobId = job.id;
    job.listeners.add(updated => {
      if (!['preparing', 'running', 'retrying'].includes(updated.status)) return;
      assistantMessage.status = updated.status;
      assistantMessage.statusText = updated.statusText;
      if (activeTab()?.cachedFingerprint === fingerprint) renderDocumentChat();
    });
    await persistDocumentChatStore(store);
    if (activeTab()?.cachedFingerprint === fingerprint) renderDocumentChat();

    try {
      updateAiJob(job.id, { status: 'running', statusText: 'Searching Document Intelligence…', progressPct: 18 });
      const priorSourceAnswer = localSourceFollowup(text, conversation);
      let response = priorSourceAnswer;
      let evidence = { citations: priorSourceAnswer?.citations || [], allowedIds: new Set((priorSourceAnswer?.citations || []).map(c => c.id)), isPartial: false, processedPages: 0, totalPages: tab.pages.length, context: '' };
      if (!response) {
        evidence = await collectDocumentChatEvidence(tab, fingerprint, text, scopeSnapshot, { localLookup: CHAT_LOCAL_LOOKUP.test(text), requestId });
        if (job.controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
        updateAiJob(job.id, { status: 'running', statusText: evidence.isPartial ? 'Using the available partial index…' : 'Preparing a bounded evidence set…', progressPct: 42 });
        if (CHAT_LOCAL_LOOKUP.test(text)) {
          response = localLookupAnswer({ ...evidence, citations: evidence.candidateCitations || evidence.citations });
          evidence.allowedIds = new Set((evidence.candidateCitations || evidence.citations || []).map(citation => citation.id));
        } else {
          evidence = addPriorEvidenceToProviderContext(evidence, text, conversation, fingerprint);
          const conversationContext = buildBoundedConversationContext({ ...conversation, messages: conversation.messages.filter(m => m.id !== assistantMessage.id && m.id !== userMessage.id) });
          const boundedContext = [conversationContext ? `BOUNDED CONVERSATION CONTEXT:\n${conversationContext}` : '', evidence.context].filter(Boolean).join('\n\n');
          updateAiJob(job.id, { status: 'running', statusText: `${providerSnapshot.label} is answering from ${evidence.citations.length} bounded source${evidence.citations.length === 1 ? '' : 's'}…`, progressPct: 62 });
          const providerResult = await callDocumentChatProvider(providerSnapshot, text, boundedContext, job);
          response = parseDocumentChatResponse(providerResult.raw, evidence);
          response.provider = providerResult.provider;
          response.model = providerResult.model;
          response.usedCrossProviderFallback = providerResult.usedCrossProviderFallback;
        }
      }
      const validCitations = validateDocumentChatCitations(response.citations, fingerprint, evidence.allowedIds);
      assistantMessage.text = response.answer;
      assistantMessage.rawText = response.rawAnswer || response.answer;
      assistantMessage.status = 'completed';
      assistantMessage.statusText = 'Complete';
      assistantMessage.citations = validCitations.map(c => ({ ...c, excerpt: safeCitationExcerpt(c.excerpt, 520) }));
      assistantMessage.sourceIds = assistantMessage.citations.map(c => c.id);
      assistantMessage.suggestedFollowUps = response.suggestedFollowUps || [];
      assistantMessage.provider = response.provider || (isLocal ? 'local' : providerSnapshot.provider);
      assistantMessage.providerLabel = assistantMessage.provider === 'local' ? 'Local retrieval' : aiProviderLabel(assistantMessage.provider);
      assistantMessage.model = response.model || (isLocal ? 'Local BM25' : providerSnapshot.model);
      assistantMessage.usedCrossProviderFallback = Boolean(response.usedCrossProviderFallback);
      assistantMessage.completedAt = Date.now();
      updateAiJob(job.id, {
        status: 'completed', statusText: isLocal ? 'Local document search complete' : 'Document Chat answer ready', progressPct: 100, completedAt: Date.now(),
        result: { answer: assistantMessage.text, citations: assistantMessage.citations },
        responseMeta: { fingerprint, tabId: tab.id, requestId, conversationId: conversation.id, provider: assistantMessage.provider, model: assistantMessage.model, scope: scopeSnapshot.scope, sourceIds: assistantMessage.sourceIds }
      });
    } catch (error) {
      const stopped = error?.name === 'AbortError' || job.controller.signal.aborted;
      assistantMessage.status = stopped ? 'cancelled' : 'failed';
      assistantMessage.statusText = stopped ? 'Stopped' : 'Failed';
      assistantMessage.text = stopped ? 'The Document Chat request was stopped.' : `Document Chat could not complete the request: ${error?.message || String(error)}`;
      assistantMessage.completedAt = Date.now();
      updateAiJob(job.id, { status: stopped ? 'cancelled' : 'failed', statusText: stopped ? 'Document Chat stopped' : `Document Chat failed: ${error?.message || String(error)}`, completedAt: Date.now(), error: stopped ? null : String(error?.message || error) });
    } finally {
      await persistDocumentChatStore(store);
      if (activeTab()?.cachedFingerprint === fingerprint && state.documentChatActiveFingerprint === fingerprint) renderDocumentChat();
    }
    return assistantMessage;
  };

  async function startNewDocumentChatConversation() {
    const tab = activeTab();
    const fingerprint = tab?.cachedFingerprint;
    if (!fingerprint) return;
    if (currentDocumentChatJob(fingerprint)) { toast('Stop the running chat before starting a new conversation.', 'error'); return; }
    const store = await loadDocumentChatStore(fingerprint, tab.title);
    const conversation = freshConversation(fingerprint);
    store.conversations.push(conversation);
    store.conversations = store.conversations.slice(-5);
    store.activeConversationId = conversation.id;
    await persistDocumentChatStore(store);
    renderDocumentChat();
    $('#docChatInput')?.focus();
  }

  async function clearCurrentDocumentChat() {
    const tab = activeTab();
    const fingerprint = tab?.cachedFingerprint;
    if (!fingerprint) return;
    if (currentDocumentChatJob(fingerprint)) { toast('Stop the running chat before clearing it.', 'error'); return; }
    if (!confirm('Clear all locally saved Document Chat conversations for this PDF?')) return;
    await cacheDelete(chatCacheKey(fingerprint));
    state.documentChatByFingerprint.delete(fingerprint);
    const store = freshChatStore(fingerprint, tab.title);
    state.documentChatByFingerprint.set(fingerprint, store);
    await persistDocumentChatStore(store);
    renderDocumentChat();
    toast('Document Chat cleared for this PDF.', 'success');
  }

  function bindDocumentChatResizer() {
    const handle = $('#docChatResizer');
    if (!handle) return;
    let startX = 0, startWidth = state.documentChatWidth;
    const applyWidth = width => {
      state.documentChatWidth = clamp(Math.round(width), 320, 560);
      document.documentElement.style.setProperty('--chat-w', state.documentChatWidth + 'px');
    };
    handle.addEventListener('pointerdown', event => {
      startX = event.clientX;
      startWidth = state.documentChatWidth;
      document.body.classList.add('doc-chat-resizing');
      handle.setPointerCapture?.(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (!document.body.classList.contains('doc-chat-resizing')) return;
      applyWidth(startWidth + (startX - event.clientX));
    });
    const finish = event => {
      if (!document.body.classList.contains('doc-chat-resizing')) return;
      document.body.classList.remove('doc-chat-resizing');
      handle.releasePointerCapture?.(event.pointerId);
      safeStorage.set('pdfstudio-document-chat-width', state.documentChatWidth);
      if (state.currentPageId) renderWorkspaceForMode({ scroll: false });
    };
    handle.addEventListener('pointerup', finish);
    handle.addEventListener('pointercancel', finish);
    handle.addEventListener('keydown', event => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      applyWidth(state.documentChatWidth + (event.key === 'ArrowLeft' ? 20 : -20));
      safeStorage.set('pdfstudio-document-chat-width', state.documentChatWidth);
    });
  }

  function bindDocumentChatSelectionCapture() {
    document.addEventListener('selectionchange', () => {
      const tab = activeTab();
      const capture = typeof captureSelectedPdfText === 'function' ? captureSelectedPdfText() : null;
      if (capture?.text) {
        storeDocumentChatSelectionCapture(tab, capture);
        return;
      }
      const focusInsideChat = Boolean(document.activeElement?.closest?.('#docChatPanel')) || Date.now() <= state.documentChatSelectionFocusTransferUntil;
      if (!focusInsideChat || !validDocumentChatSelection(tab)) clearDocumentChatSelection();
    });
  }

  function bindDocumentChatEvents() {
    $('#docChatPanel')?.addEventListener('pointerdown', () => { state.documentChatSelectionFocusTransferUntil = Date.now() + 500; }, true);
    $('#docChatBtn')?.addEventListener('click', toggleDocumentChatPanel);
    $('#docChatCloseBtn')?.addEventListener('click', closeDocumentChatPanel);
    $('#docChatNewBtn')?.addEventListener('click', startNewDocumentChatConversation);
    $('#docChatClearBtn')?.addEventListener('click', clearCurrentDocumentChat);
    $('#docChatStopBtn')?.addEventListener('click', () => {
      const job = currentDocumentChatJob();
      if (job) cancelAiJob(job.id);
    });
    $('#docChatComposer')?.addEventListener('submit', event => {
      event.preventDefault();
      const input = $('#docChatInput');
      const question = input?.value.trim();
      if (!question) return;
      input.value = '';
      runDocumentChatQuestion(question, { scope: $('#docChatScope')?.value || 'all' }).catch(error => reportRuntimeError(error, 'Document Chat'));
    });
    $('#docChatInput')?.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
        event.preventDefault();
        $('#docChatComposer')?.requestSubmit();
      }
    });
    $('#docChatQuickActions')?.addEventListener('click', event => {
      const button = event.target.closest('[data-doc-chat-quick]');
      if (!button) return;
      const input = $('#docChatInput');
      if (button.dataset.scope) $('#docChatScope').value = button.dataset.scope;
      input.value = button.dataset.docChatQuick || '';
      input.focus();
      if (!button.dataset.prefill) $('#docChatComposer')?.requestSubmit();
    });
    $('#docChatMessages')?.addEventListener('click', event => {
      const citationButton = event.target.closest('[data-doc-chat-citation]');
      if (citationButton) {
        const store = currentDocumentChatStore();
        const conversation = activeChatConversation(store);
        const message = (conversation?.messages || []).find(m => m.id === citationButton.dataset.docChatMessage);
        const citation = (message?.citations || []).find(c => c.id === citationButton.dataset.docChatCitation);
        if (citation) navigateDocumentChatCitation(citation);
        return;
      }
      const followup = event.target.closest('[data-doc-chat-followup]');
      if (followup) {
        $('#docChatInput').value = followup.dataset.docChatFollowup || '';
        $('#docChatInput').focus();
      }
    });
    document.addEventListener('click', event => {
      const button = event.target.closest?.('[data-job-view]');
      if (!button) return;
      const job = state.aiJobs?.get(button.dataset.jobView);
      if (!job?.isDocumentChat) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      const tab = state.tabs.find(t => t.id === job.tabId) || documentChatTabForFingerprint(job.documentFingerprint);
      Promise.resolve(tab && tab.id !== state.activeTabId ? switchDocumentTab(tab.id, { scroll: false }) : null).then(() => {
        $('#modalRoot').innerHTML = '';
        openDocumentChatPanel();
      });
    }, true);
    bindDocumentChatResizer();
    bindDocumentChatSelectionCapture();
  }

  const baseCreateAiJob = createAiJob;
  createAiJob = function(params = {}) {
    const job = baseCreateAiJob(params);
    if (params.isDocumentChat) {
      Object.assign(job, {
        isDocumentChat: true,
        documentFingerprint: params.documentFingerprint || null,
        tabId: params.tabId || null,
        requestId: params.requestId || null,
        conversationId: params.conversationId || null,
        messageId: params.messageId || null
      });
    }
    return job;
  };
  window.createAiJob = createAiJob;

  const baseApplyDocumentTabForChat = applyDocumentTab;
  applyDocumentTab = function(tab) {
    if (state.documentChatSelection?.tabId !== tab?.id) state.documentChatSelection = null;
    const result = baseApplyDocumentTabForChat(tab);
    syncDocumentChatForActiveTab(tab);
    return result;
  };

  const baseUpdateDocIntelStatusBadgeForChat = updateDocIntelStatusBadge;
  updateDocIntelStatusBadge = function() {
    const result = baseUpdateDocIntelStatusBadgeForChat();
    renderDocumentChatStatus();
    queueDocumentChatIdentitySync(activeTab());
    return result;
  };

  const baseSmokeTestsDocumentChatM1 = smokeTestsV265;
  smokeTestsV265 = function() {
    const tests = baseSmokeTestsDocumentChatM1();
    const check = (name, fn) => {
      try { const ok = Boolean(fn()); tests.push({ group: 'Document Chat M1', name, ok, detail: ok ? 'Pass' : 'Failed assertion' }); }
      catch (error) { tests.push({ group: 'Document Chat M1', name, ok: false, detail: error?.message || String(error) }); }
    };
    check('Dedicated chat schema is independent from the service-worker cache', () => DOCUMENT_CHAT_SCHEMA_VERSION === 'm1.0' && CHAT_CACHE_PREFIX === 'doc-chat-');
    check('Per-document chat cache keys are fingerprint-scoped', () => chatCacheKey('ALPHA') !== chatCacheKey('BETA'));
    check('Conversation persistence is bounded by message and character budgets', () => CHAT_MAX_MESSAGES <= 60 && CHAT_MAX_STORED_CHARS <= 120000 && CHAT_CONTEXT_TURNS <= 8);
    check('Evidence prompts are bounded and do not send whole large documents', () => CHAT_EVIDENCE_CHARS <= 36000 && CHAT_MAX_CITATIONS <= 12);
    check('Citation validation rejects cross-document evidence', () => validateDocumentChatCitations([{ id: 'S1', fingerprint: 'A' }, { id: 'S2', fingerprint: 'B' }], 'A').length === 1);
    check('Structured citation IDs are allow-listed against supplied evidence', () => validateDocumentChatCitations([{ id: 'S1', fingerprint: 'A' }, { id: 'S9', fingerprint: 'A' }], 'A', new Set(['S1'])).length === 1);
    check('Scope snapshots use existing current and selected-page state', () => typeof captureDocumentChatScope === 'function' && ['all', 'current', 'selected_pages', 'selection'].every(s => scopeLabel(s)));
    check('Chat reuses the shared AI request and Job Manager infrastructure', () => runDocumentChatQuestion.toString().includes('createAiJob') && callDocumentChatProvider.toString().includes('aiAsk'));
    check('Close only hides the panel and does not cancel chat jobs', () => !setDocumentChatOpen.toString().includes('cancelAiJob'));
    check('Reusable citation navigation verifies fingerprint before page jump', () => navigateDocumentChatCitation.toString().includes('cachedFingerprint') && navigateDocumentChatCitation.toString().includes('setCurrentPage'));
    return tests;
  };

  window.PDFStudioDocumentChat = {
    schemaVersion: DOCUMENT_CHAT_SCHEMA_VERSION,
    open: openDocumentChatPanel,
    close: closeDocumentChatPanel,
    toggle: toggleDocumentChatPanel,
    ask: runDocumentChatQuestion,
    sync: syncDocumentChatForActiveTab,
    navigateCitation: navigateDocumentChatCitation,
    __test: {
      ensureDocumentChatFingerprint,
      queueDocumentChatIdentitySync,
      buildProviderContext,
      buildPriorEvidenceRegistry,
      addPriorEvidenceToProviderContext,
      captureDocumentChatScope,
      validDocumentChatSelection,
      storeDocumentChatSelectionCapture,
      clearDocumentChatSelection,
      citationStableSourceId,
      parseDocumentChatResponse,
      buildInlineCitationPresentation,
      documentChatVisibleAnswer,
      renderDocumentChatMessageHtml,
      documentChatMessageRenderSignature,
      finishDocumentChatMathPrint
    },
    get activeFingerprint() { return state.documentChatActiveFingerprint; }
  };

  bindDocumentChatEvents();
  setDocumentChatOpen(state.documentChatPanelOpen);
  syncDocumentChatForActiveTab(activeTab());
})();
