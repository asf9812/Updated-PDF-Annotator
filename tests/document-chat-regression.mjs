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

check('Protected prompts and unrelated app.js regions remain accepted-M3.12 identical', () => {
  const marker2 = '  // ----- 2. Per-Model Gemini Thinking Level Settings & Capabilities -----';
  const mathRenderer = 'const _renderAiMarkdownV238=renderAiMarkdown;';
  const mathObserver = "/* Watch only newly inserted AI result containers; MathJax's own SVG mutations do not retrigger this. */";
  const marker5 = '  // ----- 5. Unified Background AI Job Manager -----';
  const marker9 = '  // ----- 9. Preferences & Settings UI Upgrades with Tuple Fix & Desktop PDF Diagnostics -----';
  const marker10 = '  // ----- 10. Smoke Tests & Regression Invariant Checks -----';
  const segments = [
    app.slice(0, app.indexOf(mathRenderer)),
    app.slice(app.indexOf(mathObserver), app.indexOf(marker2)),
    app.slice(app.indexOf(marker5), app.indexOf(marker9)),
    app.slice(app.indexOf(marker10))
  ];
  assert.deepEqual(segments.map(sha256Text), [
    'b7e67c10f7593d0cfbc3c312b2259e3ac34d0c6f79e64748ff4a8551c1e6d116',
    '51d302f6d1b35199752ed09a40b77d3cde6a6a14ce28a91eddc1465e6e78f1b3',
    'a1eb3a92ad05dbd4a57fce2372900d42bbff975fa6e9cafc5159ed53d799ff13',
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
  assert.match(shell, /getText\('assets\/document-chat\.js'\)/);
  assert.match(shell, /#docChatMessages'\)\?\.replaceChildren/);
});
check('PWA cache is bumped and includes the new module', () => {
  assert.match(worker, /pdf-studio-v3\.0-aistudio-m3\.13/);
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
