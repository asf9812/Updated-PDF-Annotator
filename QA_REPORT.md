# PDF Studio v3.0 AI Studio M3.23 — Environment Setup Simplification QA Report

M3.23 uses the accepted M3.22 AI Studio Native Firebase Integration Simplification as its baseline. The real multi-file Node/PWA app was not rebuilt. Scope is limited to the imported environment-variable contract, advanced/self-hosted environment example, deployment documentation, version identity, and executable regression coverage.

## Normal Google AI Studio environment contract

Root `.env.example` contains exactly one declared variable:

```text
OPENAI_API_KEY=
```

It is optional and is needed only when hosted OpenAI is desired. The root contract does not declare `GEMINI_API_KEY`, `FIREBASE_CONFIG_JSON`, or any individual `FIREBASE_*` Firebase Web App fields.

Hosted Gemini remains managed by Google AI Studio for the normal hosted path. Firebase remains connected through **Settings → Integrations → Firebase Firestore & Auth**, followed by registration of the AI Studio-generated Firebase Auth instance with `PDFStudioFirebaseConfigAdapter.registerNativeIntegration(...)`.

## Advanced / self-hosted fallback

All advanced/local/self-hosted example declarations moved to:

`SELF_HOSTED_ENVIRONMENT_EXAMPLE.txt`

That file documents:

- `GEMINI_API_KEY`
- `OPENAI_API_KEY`
- `FIREBASE_CONFIG_JSON`
- `FIREBASE_API_KEY`
- `FIREBASE_AUTH_DOMAIN`
- `FIREBASE_PROJECT_ID`
- `FIREBASE_APP_ID`
- `FIREBASE_STORAGE_BUCKET`
- `FIREBASE_MESSAGING_SENDER_ID`
- `FIREBASE_MEASUREMENT_ID`

`server.mjs` was not modified and remains byte-identical to M3.22. Its `publicFirebaseConfig()` parsing remains intact. A real server run with non-secret test values confirmed `/api/config` returned the complete fallback Firebase public configuration and `/api/ai/status` reported Firebase, hosted Gemini, and hosted OpenAI configured.

## Native Firebase adapter / Firestore boundary

`www/assets/firebase-config-adapter.js` is byte-identical to M3.22. The accepted priority remains:

**AI Studio native Auth bridge → manual/self-hosted `/api/config` fallback → Firebase unavailable**

The inherited M3.22 native-integration suite remains 8/8 passing. No Firestore Document Intelligence storage was added. Document Intelligence remains:

**IndexedDB locally → portable `.pdfindex` format 1 → optional Google Drive backup**

## M3.23 executable environment-contract tests

New checks: **5/5 PASS**.

1. Root `.env.example` declares only optional `OPENAI_API_KEY` and contains no Firebase or Gemini declarations.
2. `SELF_HOSTED_ENVIRONMENT_EXAMPLE.txt` contains every supported advanced/self-hosted fallback variable.
3. `server.mjs` still parses Gemini, OpenAI, `FIREBASE_CONFIG_JSON`, and individual Firebase fallback fields.
4. AI Studio setup/import/README documentation describes native Firebase integration, AI Studio-managed Gemini, optional OpenAI, and the separate self-hosted example.
5. The accepted native adapter registration contract remains present and does not initialize Firestore.

## Regression results

All accepted M3.22-and-earlier tests remain passing: **145/145 PASS**.

New M3.23 environment-contract tests: **5/5 PASS**.

Total automated checks: **150/150 PASS**.

Protected prompt regression remains passing. `server.mjs`, `firebase-config-adapter.js`, `firebase-drive-auth.js`, `document-chat.js`, `path-measurement.js`, `pwa-shell.js`, and `service-worker.js` are byte-identical to the accepted M3.22 baseline.

## Project QA

- `npm run lint`: **PASS**
- `npm test`: **PASS — 150/150**
- `npm start`: **PASS**
- Real server identity: **PDF Studio M3.23 (3.0.0-m3.23)**
- Required routes returned HTTP 200: `/`, `/assets/firebase-config-adapter.js`, `/assets/firebase-drive-auth.js`, `/assets/document-intelligence-storage.js`, `/assets/path-measurement.js`, `/assets/document-chat.js`, `/service-worker.js`, `/api/ai/status`, `/api/config`, `/assets/build-info.js`.
- `/assets/build-info.js`: `Cache-Control: no-cache` preserved.
- No-config runtime: `/api/config` returns `{"firebase":null}` and local PDF Studio remains available.
- Manual fallback runtime: verified with non-secret test configuration through the unchanged server parser.

## Version identity

- Friendly: `M3.23`
- Package: `3.0.0-m3.23`
- PWA cache: `pdf-studio-v3.0-aistudio-m3.23`
- Document Intelligence: `m1.2`
- Document Chat: `m1.0`
- Portable Index format: `1`

## Exact normal Google AI Studio setup flow

1. Import the M3.23 project into Google AI Studio Build.
2. Do not manually enter Firebase Web App variables or `GEMINI_API_KEY` from the project environment contract.
3. Enable/connect **Settings → Integrations → Firebase Firestore & Auth**.
4. Ensure Google Sign-In is enabled if the integration did not enable it automatically.
5. Have the AI Studio agent register its generated Firebase Auth instance/functions with `PDFStudioFirebaseConfigAdapter.registerNativeIntegration(...)`.
6. Add `OPENAI_API_KEY` only if hosted OpenAI is desired.
7. Publish/run PDF Studio.
8. If Firebase reports an unauthorized domain, add the actual published hostname in Firebase Authentication Authorized domains.
9. In Storage & Recovery, click **Connect Google Drive** and approve the existing `drive.file` permission.

No live AI Studio Firebase provisioning was performed in this container; the native bridge is validated with executable mocks. Live Google login is not claimed.
