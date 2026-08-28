# PDF Studio v3.0 — Google AI Studio M3.23 Setup

PDF Studio M3.23 is prepared for Google AI Studio **Build** as a full-stack Node/PWA app. This corrective simplifies the imported environment contract only; the accepted M3.22 native Firebase adapter and M3.21 Google Drive auth reliability behavior remain unchanged.

## Normal Google AI Studio setup

For the normal AI Studio path, **do not manually enter Firebase Web App variables or a Gemini API key**. The root `.env.example` intentionally advertises only the optional hosted OpenAI secret:

```text
OPENAI_API_KEY=
```

`OPENAI_API_KEY` is optional and is needed only if hosted OpenAI is desired. Hosted Gemini is managed by Google AI Studio.

1. Import the M3.23 project into **Google AI Studio → Build**.
2. Open **Settings → Integrations → Firebase Firestore & Auth** and enable/connect Firebase.
3. Let AI Studio provision/configure Firebase Authentication. If Google Sign-In is not enabled, enable **Google** under Firebase Console → Authentication → Sign-in method.
4. Have the AI Studio agent connect its generated Firebase Authentication instance to PDF Studio's accepted adapter using the generated imports/variable names and the equivalent of:

```js
PDFStudioFirebaseConfigAdapter.registerNativeIntegration({
  app,
  auth,
  GoogleAuthProvider,
  signInWithPopup,
  reauthenticateWithPopup
});
```

Do not paste project-specific Firebase config values into PDF Studio source and do not create a second Firebase app merely for this bridge.

5. Do not add Firestore reads/writes for Document Intelligence. AI Studio may provision Firestore as part of the integration, but PDF Studio intentionally does not use it for indexes.
6. If Firebase Authentication reports an unauthorized domain, add the actual published PDF Studio hostname under **Authentication → Settings → Authorized domains**.
7. Add `OPENAI_API_KEY` in AI Studio Secrets only if hosted OpenAI is desired. Do not manually add `GEMINI_API_KEY` for the normal AI Studio path.
8. Run/publish PDF Studio.
9. Open **Preferences → Storage & Recovery → Document Intelligence Storage** and click **Connect Google Drive**.
10. Allow the Google popup and approve the existing `https://www.googleapis.com/auth/drive.file` permission.

Once the AI Studio-generated Auth instance is registered, PDF Studio reports **Firebase native integration detected**. The Google Drive OAuth token remains memory-only.

## Why the native bridge remains

Google AI Studio's Firebase integration provisions/connects Firebase and generates Firebase initialization/Auth source for the application. PDF Studio's `www/assets/firebase-config-adapter.js` gives that generated Auth code one isolated registration point without rewriting `app.js`, duplicating Firebase configuration, or changing Document Intelligence storage.

The adapter priority remains:

**AI Studio native Auth bridge → manual/self-hosted `/api/config` fallback → Firebase unavailable**

## Hosted AI configuration

- **Gemini:** managed by Google AI Studio for the normal hosted path. No `GEMINI_API_KEY` declaration is present in the root `.env.example`.
- **OpenAI:** `OPENAI_API_KEY` is optional and may be added only when hosted OpenAI is desired.
- Never hard-code AI secrets into browser source or Git.

## Advanced / self-hosted environment setup

Self-hosted/local compatibility is still supported. The complete fallback environment example now lives in:

`SELF_HOSTED_ENVIRONMENT_EXAMPLE.txt`

That file documents:

- `GEMINI_API_KEY`
- `OPENAI_API_KEY`
- `FIREBASE_CONFIG_JSON`
- the legacy individual public `FIREBASE_*` Web App fields

The file is intentionally not named `.env.example` so these fallback declarations are not presented as the normal Google AI Studio secret contract.

`server.mjs` still supports all of those inputs. Prefer `FIREBASE_CONFIG_JSON` over the individual Firebase fields when manually configuring a self-hosted deployment.

Do not add `GOOGLE_DRIVE_CLIENT_ID` as the normal deployment setting and do not add a Google OAuth client secret.

## Google Drive behavior retained

PDF Studio uses:

Firebase Google Authentication
→ Google provider adds `https://www.googleapis.com/auth/drive.file`
→ temporary Google OAuth access token
→ existing Google Drive `.pdfindex` backup client

The token is not persisted in localStorage, IndexedDB, `.pdfstudio`, `.pdfindex`, server configuration, or PDF Studio cookies.

**Disconnect Google Drive** clears the temporary Drive token and Drive client authorization cache while preserving the Firebase signed-in user. A Drive HTTP 401 clears stale Drive authorization and asks for an explicit reconnect; it does not launch a background popup or retry loop.

## Document Intelligence storage boundary

Firestore is not used for Document Intelligence. The accepted storage architecture remains:

**IndexedDB locally → portable `.pdfindex` → optional Google Drive backup**

## Local test

With Node 20+:

```bash
npm start
```

Open `http://localhost:8080`.

Without Firebase configuration, the application still starts and all local PDF/markup/Document Intelligence features remain available. Google Drive reports **Firebase not configured**. For self-hosted Drive testing, copy the values you need from `SELF_HOSTED_ENVIRONMENT_EXAMPLE.txt` into your own local environment.
