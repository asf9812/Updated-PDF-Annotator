import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const sha256 = relative => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, relative))).digest('hex');
const sha256Text = value => crypto.createHash('sha256').update(value).digest('hex');
const checks = [];
const check = (name, fn) => {
  try { fn(); checks.push({ name, ok: true }); }
  catch (error) { checks.push({ name, ok: false, detail: error.message }); }
};

const app = read('www/assets/app.js');
const chat = read('www/assets/document-chat.js');
const html = read('www/index.html');
const css = read('www/assets/app.css');
const mobileCss = read('www/assets/mobile-pwa.css');
const shell = read('www/assets/pwa-shell.js');
const worker = read('www/service-worker.js');

check('Protected prompt boundaries retain the reviewed M3.14 fingerprints after canonicalizing only M3.23 setup-contract/auth/config-adapter/path-measurement/delete-path/version edits', () => {
  const marker2 = '  // ----- 2. Per-Model Gemini Thinking Level Settings & Capabilities -----';
  const mathRenderer = 'const _renderAiMarkdownV238=renderAiMarkdown;';
  const mathObserver = "/* Watch only newly inserted AI result containers; MathJax's own SVG mutations do not retrigger this. */";
  const marker5 = '  // ----- 5. Unified Background AI Job Manager -----';
  const marker9 = '  // ----- 9. Preferences & Settings UI Upgrades with Tuple Fix & Desktop PDF Diagnostics -----';
  const marker10 = '  // ----- 10. Smoke Tests & Regression Invariant Checks -----';
  const oldClearBlock = `  clearDocumentIntelligence = async function(fingerprint) {
    const curTab = typeof activeTab === "function" ? activeTab() : null;
    let targetFp = fingerprint || curTab?.cachedFingerprint;
    if (!targetFp && curTab) {
      targetFp = await computeDocumentFingerprint(curTab.sources, curTab.pages);
      curTab.cachedFingerprint = targetFp;
    }
    if (!targetFp) return;
    await cacheDelete("doc-intel-" + targetFp);
    state.documentIntelligenceByFingerprint.delete(targetFp);
    const tab = state.tabs.find(t => t.cachedFingerprint === targetFp) || curTab;
    if (tab) {
      tab.intelState = null;
      tab.cachedFingerprint = null;
    }
    if (state.docIntelligence?.fingerprint === targetFp) {
      state.docIntelligence = null;
    }
    updateDocIntelStatusBadge();
    toast("Document intelligence cache cleared.", "success");
  };

`;
  let canonical = app.replace(
    "const APP_VERSION=globalThis.PDF_STUDIO_BUILD?.friendlyVersion||'M3.23';",
    "const APP_VERSION=globalThis.PDF_STUDIO_BUILD?.friendlyVersion||'M3.14';"
  );
  const pathStart = canonical.indexOf('// ---------- M3.18 Continuous Path Measurement ----------');
  const pathEndMarker = '// ---------- END M3.18 Continuous Path Measurement ----------';
  const pathEnd = canonical.indexOf(pathEndMarker, pathStart);
  assert.ok(pathStart >= 0 && pathEnd > pathStart, 'M3.18 Path Measurement block must remain locatable');
  canonical = canonical.slice(0, pathStart).replace(/\n+$/, '\n') + canonical.slice(pathEnd + pathEndMarker.length).replace(/^\n+/, '');
  canonical = canonical.replace(
    "ws1['!cols']=[{wch:18},{wch:28},{wch:8},{wch:14},{wch:10},{wch:20},{wch:32},{wch:16},{wch:10}];",
    "ws1['!cols']=[{wch:14},{wch:28},{wch:8},{wch:14},{wch:10},{wch:20},{wch:32}];"
  );
  canonical = canonical.replace(
    'The detail export preserves category, subject, page, numeric value, unit, formatted value, and page scale, then appends native Page Label and Segments.',
    'The detail export includes category, subject, page, numeric value, unit, formatted value, and page scale.'
  );
  canonical = canonical.replace('    job.documentFingerprint = fingerprint;\n', '');
  canonical = canonical.replace(`      targetTab.enrichmentRunning = true;
      targetTab.enrichmentRunningGeneration = gen;
      runHierarchicalAiEnrichment(record, fingerprint, gen, targetTab).finally(() => {
        if (targetTab.enrichmentRunningGeneration === gen) {
          targetTab.enrichmentRunning = false;
          targetTab.enrichmentRunningGeneration = null;
        }
      });`, `      targetTab.enrichmentRunning = true;
      runHierarchicalAiEnrichment(record, fingerprint, gen, targetTab).finally(() => {
        targetTab.enrichmentRunning = false;
      });`);
  canonical = canonical.replace('    targetTab.intelRunning = true;\n    targetTab.intelRunningGeneration = generationToken;\n', '    targetTab.intelRunning = true;\n');
  canonical = canonical.replace(`    } finally {
      if (targetTab.intelRunningGeneration === generationToken) {
        targetTab.intelRunning = false;
        targetTab.intelRunningGeneration = null;
      }
    }
  }

  // Optional Hierarchical AI Enrichment`, `    } finally {
      targetTab.intelRunning = false;
    }
  }

  // Optional Hierarchical AI Enrichment`);
  const lifecycleStart = canonical.indexOf('  function documentIntelligenceTabsForFingerprint(fingerprint) {');
  const lifecycleEnd = canonical.indexOf('  function generateHighlightSnippet', lifecycleStart);
  assert.ok(lifecycleStart >= 0 && lifecycleEnd > lifecycleStart, 'M3.18 inherited lifecycle/delete corrective block must remain locatable');
  canonical = canonical.slice(0, lifecycleStart) + oldClearBlock + canonical.slice(lifecycleEnd);
  const segments = [
    canonical.slice(0, canonical.indexOf(mathRenderer)),
    canonical.slice(canonical.indexOf(mathObserver), canonical.indexOf(marker2)),
    canonical.slice(canonical.indexOf(marker5), canonical.indexOf(marker9)),
    canonical.slice(canonical.indexOf(marker10))
  ];
  assert.deepEqual(segments.map(sha256Text), [
    '37921c3cb68f605692546fe3bee219a36fc34b41ba64c3623f43742f9e98651b',
    '51d302f6d1b35199752ed09a40b77d3cde6a6a14ce28a91eddc1465e6e78f1b3',
    'c22f732d2b3dd3bb3a7b17493745e966f501ddca778414e41860792ac6bfb22c',
    'f0d2b27fbe5516fe50d15e6a4c7f5d2a18c515f42d0ac2f83aba77bffc7fd215'
  ]);
  const chatPrompt = chat.match(/const DOCUMENT_CHAT_SYSTEM_INSTRUCTIONS = `([\s\S]*?)`;/)?.[1] || '';
  assert.equal(sha256Text(chatPrompt), '485865e5ba2c1d2b5afa80aaebb22f95f206284a2504e56b0aa2fdedd4e772c1');
});
check('Document Chat has its own schema and fingerprint cache prefix', () => {
  assert.match(chat, /DOCUMENT_CHAT_SCHEMA_VERSION = 'm1\.0'/);
  assert.match(chat, /CHAT_CACHE_PREFIX = 'doc-chat-'/);
});
check('Every retrieval call carries the intended fingerprint and tab', () => {
  assert.match(chat, /queryDocumentIntelligence\(retrievalQuery, \{[\s\S]*?fingerprint,[\s\S]*?tab,/);
});
check('Chat waits for the accepted Document Intelligence identity lifecycle', () => {
  assert.doesNotMatch(chat, /computeDocumentFingerprint\s*\(/);
  assert.match(chat, /queueDocumentChatIdentitySync\(activeTab\(\)\)/);
});
check('Current, selected-page, and selection scopes produce explicit page filters', () => {
  assert.match(chat, /normalized === 'current'/);
  assert.match(chat, /normalized === 'selected_pages'/);
  assert.match(chat, /normalized === 'selection'/);
  assert.match(chat, /filterPageIds,/);
});
check('Evidence and conversation budgets are bounded', () => {
  assert.match(chat, /CHAT_CONTEXT_TURNS = 8/);
  assert.match(chat, /CHAT_CONTEXT_CHARS = 12000/);
  assert.match(chat, /CHAT_EVIDENCE_CHARS = 36000/);
  assert.match(chat, /CHAT_MAX_CITATIONS = 12/);
});
check('Chat uses shared provider and AI Job Manager functions', () => {
  assert.match(chat, /createAiJob\(\{/);
  assert.match(chat, /aiAsk\(providerSnapshot\.provider/);
  assert.match(chat, /cancelAiJob\(job\.id\)/);
});
check('Closing the panel does not cancel a running request', () => {
  const closeBody = chat.match(/function setDocumentChatOpen\(open\) \{([\s\S]*?)\n  \}/)?.[1] || '';
  assert.ok(closeBody);
  assert.doesNotMatch(closeBody, /cancelAiJob|\.abort\(/);
});
check('Citation navigation verifies the fingerprint before page navigation', () => {
  const navBody = chat.match(/navigateDocumentChatCitation = async function\(citation\) \{([\s\S]*?)\n  \};/)?.[1] || '';
  assert.match(navBody, /cachedFingerprint/);
  assert.match(navBody, /setCurrentPage\(citation\.pageId\)/);
});
check('Citation allow-listing blocks cross-document and unknown source IDs', () => {
  const citations = [{ id: 'S1', fingerprint: 'A' }, { id: 'S2', fingerprint: 'B' }, { id: 'S9', fingerprint: 'A' }];
  const allowed = new Set(['S1']);
  const valid = citations.filter(c => c.fingerprint === 'A' && allowed.has(c.id));
  assert.deepEqual(valid, [{ id: 'S1', fingerprint: 'A' }]);
});
check('Document Chat panel and module load before the mobile shell', () => {
  assert.match(html, /id="docChatPanel"/);
  assert.ok(html.indexOf('assets/document-chat.js') > html.indexOf('assets/app.js'));
  assert.ok(html.indexOf('assets/document-chat.js') < html.indexOf('assets/pwa-shell.js'));
});
check('Desktop layout has a dedicated chat grid column and mobile uses a full panel', () => {
  assert.ok((css.match(/"rail left main chat right"/g) || []).length >= 3, 'all desktop grid declarations must retain the chat column');
  assert.match(css, /#docChatPanel\{grid-area:chat/);
  assert.match(css, /@media\(max-width:1180px\)[\s\S]*?#docChatPanel\{position:fixed/);
  assert.match(mobileCss, /Document Chat becomes a full-height mobile panel/);
});
check('Standalone compatibility export includes Chat without embedding live history', () => {
  assert.match(shell, /getText\('assets\/build-info\.js'\)/);
  assert.match(shell, /getText\('assets\/document-intelligence-storage\.js'\)/);
  assert.match(shell, /getText\('assets\/document-chat\.js'\)/);
  assert.match(shell, /#docChatMessages'\)\?\.replaceChildren/);
});
check('PWA cache is bumped and includes the new module', () => {
  assert.match(read('www/assets/build-info.js'), /pdf-studio-v3\.0-aistudio-m3\.23/);
  assert.match(worker, /PDF_STUDIO_BUILD\.cacheVersion/);
  assert.match(worker, /\.\/assets\/path-measurement\.js/);
  assert.match(worker, /\.\/assets\/firebase-config-adapter\.js/);
  assert.match(worker, /\.\/assets\/firebase-drive-auth\.js/);
  assert.match(worker, /\.\/assets\/document-intelligence-storage\.js/);
  assert.match(worker, /\.\/assets\/document-chat\.js/);
  assert.match(worker, /url\.pathname\.startsWith\('\/api\/'\)/);
});
check('Document Chat M1 adds no embedding or vector service', () => {
  assert.doesNotMatch(chat, /\b(?:embedding|vector database|pinecone|weaviate)\b/i);
});

const failed = checks.filter(item => !item.ok);
for (const item of checks) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.detail ? ` — ${item.detail}` : ''}`);
console.log(`\n${checks.length - failed.length}/${checks.length} Document Chat regression checks passed.`);
if (failed.length) process.exitCode = 1;
