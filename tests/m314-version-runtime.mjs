import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const packageJson = JSON.parse(read('package.json'));
const buildSource = read('www/assets/build-info.js');
const appSource = read('www/assets/app.js');
const storageSource = read('www/assets/document-intelligence-storage.js');
const workerSource = read('www/service-worker.js');
const serverSource = read('server.mjs');
const html = read('www/index.html');

let copied = '';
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
  navigator: { clipboard: { async writeText(value) { copied = value; } } },
  setTimeout,
  clearTimeout
});
context.globalThis = context;
vm.runInContext(buildSource, context, { filename: 'build-info.js' });
vm.runInContext(storageSource, context, { filename: 'document-intelligence-storage.js' });
const build = context.PDF_STUDIO_BUILD;
const api = context.PDFStudioDocumentIntelligenceStorage;

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('authoritative build identity is M3.23 across required values', () => {
  assert.equal(build.friendlyVersion, 'M3.23');
  assert.equal(build.packageVersion, '3.0.0-m3.23');
  assert.equal(build.cacheVersion, 'pdf-studio-v3.0-aistudio-m3.23');
  assert.equal(build.documentIntelligenceSchema, 'm1.2');
  assert.equal(build.documentChatSchema, 'm1.0');
  assert.equal(build.portableIndexFormatVersion, 1);
});

await test('package, app runtime, service worker, and server consume the shared build identity', () => {
  assert.equal(packageJson.version, build.packageVersion);
  assert.match(appSource, /const APP_VERSION=globalThis\.PDF_STUDIO_BUILD\?\.friendlyVersion\|\|'M3\.23'/);
  assert.doesNotMatch(appSource, /APP_VERSION='3\.0-AIStudio-M2'/);
  assert.match(workerSource, /importScripts\('\.\/assets\/build-info\.js'\)/);
  assert.match(workerSource, /const CACHE_VERSION = globalThis\.PDF_STUDIO_BUILD\.cacheVersion/);
  assert.match(serverSource, /BUILD_INFO\.friendlyVersion/);
  assert.match(serverSource, /BUILD_INFO\.packageVersion/);
  assert.doesNotMatch(serverSource, /version:\s*'3\.0-AIStudio-M3'/);
});

await test('real page load order supplies build identity before app and storage modules', () => {
  const buildAt = html.indexOf('assets/build-info.js');
  const appAt = html.indexOf('assets/app.js');
  const storageAt = html.indexOf('assets/document-intelligence-storage.js');
  const chatAt = html.indexOf('assets/document-chat.js');
  assert.ok(buildAt >= 0 && buildAt < appAt && appAt < storageAt && storageAt < chatAt);
});

await test('Preferences About exposes current version and Copy Version Info', () => {
  assert.match(storageSource, /pref-section-title\">About/);
  assert.match(storageSource, /Version \$\{escapeHtml\(BUILD\.friendlyVersion/);
  assert.match(storageSource, /Copy Version Info/);
  assert.match(storageSource, /openSettingsWithStorageM315/);
});

await test('Copy Version Info returns the exact current build values', async () => {
  const result = await api.copyVersionInfo();
  assert.equal(result, copied);
  assert.match(result, /^PDF Studio M3\.23/m);
  assert.match(result, /^Build 3\.0\.0-m3\.23/m);
  assert.match(result, /^Document Intelligence m1\.2/m);
  assert.match(result, /^Document Chat m1\.0/m);
  assert.match(result, /^Portable Index 1/m);
  assert.match(result, /^PWA Cache pdf-studio-v3\.0-aistudio-m3\.23/m);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.23 version consistency checks passed.`);
if (failed.length) process.exitCode = 1;
