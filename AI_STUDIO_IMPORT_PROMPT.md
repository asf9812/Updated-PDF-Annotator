# PDF Studio M3.23 — Google AI Studio import / environment setup prompt

Preserve this project as the authoritative PDF Studio v3.0 AI Studio **M3.23** implementation. Do not redesign or rewrite the PDF editor. Preserve Document Intelligence m1.2, Document Chat m1.0, portable `.pdfindex` format 1, Path Measurement, takeoff compatibility, Drive backup/restore semantics, Recovery, Large Document Mode, protected AI prompts, PWA/file handling, and all accepted markup/measurement behavior.

## Normal environment contract

Treat the root `.env.example` as the normal Google AI Studio import contract. It intentionally declares only:

```text
OPENAI_API_KEY=
```

`OPENAI_API_KEY` is optional and is needed only if hosted OpenAI is desired.

Do **not** add Firebase Web App variables or `GEMINI_API_KEY` back to the root `.env.example`. Google AI Studio manages hosted Gemini, and Firebase should be connected through **Settings → Integrations → Firebase Firestore & Auth**.

The advanced/local/self-hosted fallback declarations are documented separately in `SELF_HOSTED_ENVIRONMENT_EXAMPLE.txt`. Preserve `server.mjs` support for those values without advertising them as normal AI Studio secrets.

## Native Firebase integration

Use Google AI Studio's **Settings → Integrations → Firebase Firestore & Auth** as the preferred Firebase setup.

After the integration provisions/connects Firebase and generates Firebase initialization/Auth code, connect the **same generated Firebase Authentication instance and functions** to PDF Studio's existing adapter. Do not create a second Firebase app and do not paste project-specific Firebase config values into PDF Studio source.

Use the generated variable/import names and execute the equivalent of:

```js
PDFStudioFirebaseConfigAdapter.registerNativeIntegration({
  app,
  auth,
  GoogleAuthProvider,
  signInWithPopup,
  reauthenticateWithPopup
});
```

If the generated integration uses different names, adapt them while preserving this contract. The registration may occur after initial page load; PDF Studio re-checks the adapter when Drive setup/connect is requested.

Do **not** replace `www/assets/firebase-config-adapter.js`, `www/assets/firebase-drive-auth.js`, or the existing Drive client with a parallel auth system.

## Firestore boundary

AI Studio may provision Cloud Firestore as part of its Firebase integration. PDF Studio must **not use Firestore for Document Intelligence** and must not write index records/pages/chunks there. Keep:

IndexedDB locally → portable `.pdfindex` → optional Google Drive backup.

## Google Drive auth requirements

Preserve the accepted M3.21/M3.22 behavior exactly:

- Firebase Google popup sign-in is the normal path.
- Add only `https://www.googleapis.com/auth/drive.file` to the Google provider.
- Keep the Google Drive OAuth access token memory-only.
- Do not persist the Drive token in localStorage, IndexedDB, `.pdfstudio`, `.pdfindex`, server config, or PDF Studio cookies.
- Do not add `signInWithRedirect()` as an unsafe hosted fallback.
- Popup blocked/unsupported must show actionable popup guidance.
- Disconnect clears only the temporary Drive token/Drive client authorization cache and preserves Firebase sign-in.
- Drive HTTP 401 clears stale authorization and requires an explicit reconnect; no background popup or retry loop.
- Do not add a Google OAuth client secret.
- Do not restore `GOOGLE_DRIVE_CLIENT_ID` as a normal deployment requirement.

## Manual fallback

Keep the existing `/api/config` + `FIREBASE_CONFIG_JSON` / individual public Firebase fields as an **Advanced / Self-hosted runtime fallback**. Their example declarations belong only in `SELF_HOSTED_ENVIRONMENT_EXAMPLE.txt`, not the root `.env.example`.

## Hosted AI

Keep Google AI Studio's hosted Gemini behavior. Do not require manual `GEMINI_API_KEY` entry for the normal AI Studio import. `OPENAI_API_KEY` remains optional only if hosted OpenAI is desired.

Do not modify protected Image AI, Solve, table, or unrelated AI prompts.
