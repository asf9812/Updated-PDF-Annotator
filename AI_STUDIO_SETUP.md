# PDF Studio v3.0 — Google AI Studio M3.21 Setup

This project is prepared for Google AI Studio **Build** as a full-stack web app. The browser/PWA remains the PDF Studio interface; `server.mjs` serves the app and proxies hosted AI requests so server-side secrets are not shipped in browser code.

## Recommended hosted-AI configuration

- `GEMINI_API_KEY`: Google AI Studio automatically configures this server-side for Gemini-enabled apps.
- `OPENAI_API_KEY`: optional. Add it in **Google AI Studio → Settings → Secrets** if you want the hosted app to offer OpenAI without entering a key on every device.
- Google Drive backup uses Firebase Google Authentication. No Google Drive OAuth Client ID is entered in PDF Studio. Configure the public Firebase Web App values with `FIREBASE_CONFIG_JSON` (recommended) or the individual `FIREBASE_*` variables below.
- Never hard-code either secret into `www/assets/app.js`, `index.html`, or a Git repository.


## Firebase Google Drive setup (M3.21)

This is intentionally the same style of sign-in used by Receipt Splitter: Firebase handles Google sign-in and PDF Studio asks that Google provider for the extra `drive.file` permission. The user clicks **Connect Google Drive**, chooses a Google account, approves access, and continues. There is no Client ID field in PDF Studio. For Google AI Studio / Cloud Run hosting, PDF Studio uses the popup flow only; merely adding the published hostname to Firebase Authorized Domains is not treated as proof that Firebase redirect sign-in is safe.

Required deployment configuration:

```text
FIREBASE_CONFIG_JSON={"apiKey":"...","authDomain":"...","projectId":"...","appId":"..."}
```

The equivalent individual variables are listed in `.env.example`. Do not add a Google OAuth client secret. The Google access token returned for Drive is kept only in memory and is cleared from PDF Studio by **Disconnect Google Drive** while the Firebase account session remains signed in.

## AI access choices inside PDF Studio

Open **Preferences → AI**.

For Gemini and OpenAI separately, choose:

1. **Automatic** — use the hosted AI Studio secret first; if unavailable/failing, use the personal fallback key stored on this device.
2. **Hosted** — only use the server-side AI Studio secret.
3. **Personal** — only use the optional key stored in this browser/device.

The personal fallback fields are retained for compatibility with the prior standalone/PWA workflow. They are stored in browser local storage and are not written into `.pdfstudio` projects or PDF exports. For a shared/hosted app, prefer server-side Secrets.

## Import into Google AI Studio

Google AI Studio officially supports importing an existing app from GitHub in Build mode.

1. Put this project in a GitHub repository (private is fine).
2. Open **Google AI Studio → Build**.
3. Click the **+ / Add files** control and choose **Import from GitHub**.
4. Select the repository.
5. Paste the contents of `AI_STUDIO_IMPORT_PROMPT.md` into the Build chat.
6. Let AI Studio install/preview the app.
7. Open **Settings → Secrets** and confirm `GEMINI_API_KEY` exists. Add `OPENAI_API_KEY` only if you want hosted OpenAI.
8. For optional Google Drive backup, use or create a Firebase project/Web App, enable **Authentication → Sign-in method → Google**, enable the **Google Drive API** in the same Google Cloud project, and add the deployed PDF Studio hostname under **Firebase Authentication → Settings → Authorized domains**.
9. Copy the Firebase Web App configuration object and store it as one `FIREBASE_CONFIG_JSON` value. Alternatively set `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, and `FIREBASE_APP_ID` individually. These are public web-app configuration values, not private API secrets.
10. Test PDF opening, AI Review, Image AI, OCR, Compare, project save/reopen, **Connect Google Drive**, backup, restore, and mobile layout. If Google sign-in is blocked, allow popups for the published PDF Studio site and retry Connect Google Drive; M3.21 intentionally does not fall back to Firebase redirect on this hosting architecture.
11. Choose **Publish** when ready. AI Studio deploys the full-stack app to Cloud Run and can provide an `ai.studio` subdomain.

## Local test

With Node 20+:

```bash
npm start
```

Open `http://localhost:8080`.

Without secrets, the app still loads and all non-AI functions work. Hosted AI status will report unavailable; personal-key fallback can still be selected in Preferences.


## Desktop PDF file association
After publishing the app over HTTPS, install PDF Studio from Chrome or Edge on the desktop. The M3 manifest declares `.pdf` as a supported file type and the app consumes file launches with `launchQueue`. Then explicitly choose PDF Studio as the operating system default for `.pdf` files. This is a user-controlled OS setting; the web app cannot silently take over the default association.
