import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = relative => fs.readFileSync(path.join(root, relative), 'utf8');
const envExample = read('.env.example');
const selfHosted = read('SELF_HOSTED_ENVIRONMENT_EXAMPLE.txt');
const server = read('server.mjs');
const setup = read('AI_STUDIO_SETUP.md');
const importPrompt = read('AI_STUDIO_IMPORT_PROMPT.md');
const readme = read('README.md');
const adapter = read('www/assets/firebase-config-adapter.js');

const firebaseVars = [
  'FIREBASE_CONFIG_JSON',
  'FIREBASE_API_KEY',
  'FIREBASE_AUTH_DOMAIN',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_APP_ID',
  'FIREBASE_STORAGE_BUCKET',
  'FIREBASE_MESSAGING_SENDER_ID',
  'FIREBASE_MEASUREMENT_ID'
];
const fallbackVars = ['GEMINI_API_KEY', 'OPENAI_API_KEY', ...firebaseVars];

function declaredVariables(text) {
  return text.split(/\r?\n/)
    .map(line => line.trim())
    .filter(line => line && !line.startsWith('#') && /^[A-Z][A-Z0-9_]*=/.test(line))
    .map(line => line.slice(0, line.indexOf('=')));
}

const tests = [];
async function test(name, fn) {
  try { await fn(); tests.push({ name, ok: true }); }
  catch (error) { tests.push({ name, ok: false, error }); }
}

await test('root .env.example advertises only optional hosted OpenAI for normal AI Studio use', () => {
  assert.deepEqual(declaredVariables(envExample), ['OPENAI_API_KEY']);
  for (const name of firebaseVars) assert.doesNotMatch(envExample, new RegExp(`^${name}=`, 'm'));
  assert.doesNotMatch(envExample, /^GEMINI_API_KEY=/m);
  assert.match(envExample, /Google AI Studio manages hosted Gemini and Firebase integration/);
});

await test('advanced self-hosted example retains every supported fallback variable', () => {
  const declared = new Set(declaredVariables(selfHosted));
  for (const name of fallbackVars) assert.ok(declared.has(name), `${name} must remain documented for self-hosted use`);
  assert.match(selfHosted, /ADVANCED \/ SELF-HOSTED/i);
  assert.doesNotMatch(selfHosted, /^GOOGLE_DRIVE_CLIENT_ID=/m);
});

await test('server runtime still accepts Gemini, OpenAI, and manual Firebase fallback variables', () => {
  for (const name of ['GEMINI_API_KEY','OPENAI_API_KEY','FIREBASE_CONFIG_JSON','FIREBASE_API_KEY','FIREBASE_AUTH_DOMAIN','FIREBASE_PROJECT_ID','FIREBASE_APP_ID']) {
    assert.match(server, new RegExp(`process\\.env\\.${name}`), `${name} runtime support missing`);
  }
  for (const name of ['FIREBASE_STORAGE_BUCKET','FIREBASE_MESSAGING_SENDER_ID','FIREBASE_MEASUREMENT_ID']) {
    assert.match(server, new RegExp(`['\"]${name}['\"]`), `${name} fallback mapping missing`);
  }
  assert.match(server, /process\.env\[envName\]/);
  assert.match(server, /publicFirebaseConfig/);
  assert.doesNotMatch(server, /GOOGLE_DRIVE_CLIENT_ID|OAUTH_CLIENT_SECRET/);
});

await test('normal AI Studio documentation does not instruct manual Firebase or Gemini secret entry', () => {
  for (const text of [setup, importPrompt, readme]) {
    assert.match(text, /Firebase Firestore & Auth/);
    assert.match(text, /PDFStudioFirebaseConfigAdapter\.registerNativeIntegration/);
    assert.match(text, /OPENAI_API_KEY/);
    assert.match(text, /SELF_HOSTED_ENVIRONMENT_EXAMPLE\.txt/);
  }
  assert.match(setup, /do not manually enter Firebase/i);
  assert.match(setup, /Gemini.*managed by Google AI Studio/i);
  assert.match(readme, /Firestore.*(?:not used|unused).*Document Intelligence/is);
});

await test('accepted native adapter contract remains present and does not initialize Firestore', () => {
  assert.match(adapter, /registerNativeIntegration/);
  assert.match(adapter, /ai-studio-native/);
  assert.doesNotMatch(adapter, /getFirestore|initializeFirestore|collection\(|doc\(|setDoc|addDoc|updateDoc/);
});

const failed = tests.filter(item => !item.ok);
for (const item of tests) console.log(`${item.ok ? 'PASS' : 'FAIL'} ${item.name}${item.error ? `: ${item.error.stack || item.error}` : ''}`);
console.log(`\n${tests.length - failed.length}/${tests.length} M3.23 environment contract checks passed.`);
if (failed.length) process.exitCode = 1;
