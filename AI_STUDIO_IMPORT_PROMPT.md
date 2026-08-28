# PDF Studio Google AI Studio Import Prompt

Preserve this project as the authoritative PDF Studio v3.0 AI Studio M3.21 implementation. Do not redesign or rewrite the PDF editor. Do not change the frozen Image AI prompt builders, Review Note behavior, measurements/takeoff, review-log/status workflow, document compare/revision detection, continuous scrolling, Index navigation, drawing constraints, project format, PDF export, or mobile/PWA shell unless required to make this exact project run in Google AI Studio.

Document Chat M1 is implemented in `www/assets/document-chat.js` as a consumer of the accepted Document Intelligence Engine. Preserve its fingerprint-isolated local persistence, bounded retrieval-first evidence strategy, scope controls, structured clickable citations, and shared AI Job Manager/provider integration. Do not replace it with whole-PDF uploads, embeddings, a vector database, or a second provider client.

Document Intelligence Storage and portable `.pdfindex` support are implemented in `www/assets/document-intelligence-storage.js`. Preserve IndexedDB as the active local cache, exact fingerprint attachment, pre-write checksum/schema validation, partial-index resume state, manual Export/Import when Drive is unavailable, and opt-in Google Drive `drive.file` backup using the same portable bytes. OAuth access tokens must remain memory only.

M3.16 storage failure recovery is part of the accepted lifecycle. Preserve generation-aware extraction/enrichment quiescence, failure recovery to truthful Paused/resumable state after an invalidated processor, and rollback preservation of the prior authoritative index when replacement or deletion fails. Do not reintroduce the former 15-second OCR quiescence deadline or restore phantom Processing when no current-generation processor exists.

M3.17 delete-path unification is also authoritative. Diagnostics Clear Cache and Storage Manager Delete Local Index must use the same strict Document Intelligence deletion operation; do not route Diagnostics back through generic `cacheDelete()`. Preserve partial-failure reporting for Clear All and do not change generic cache deletion semantics used by unrelated Recovery/history callers.

M3.18 Path Measurement is now part of the accepted measurement/takeoff system. Preserve `measure_path` as an additive calibrated multi-segment measurement beside straight Distance, preserve page-space vertices and single-page ownership, cumulative sum-of-segments calibration math, explicit mobile Finish/Enter/double-click finish, Escape/Backspace active drawing behavior, normal vertex editing, takeoff/export/`.pdfstudio`/history integration, and reuse of the existing drawing-constraint resolver. Do not turn normal Polyline into a measurement tool or replace the existing straight Distance measurement.

M3.19 Path Measurement accuracy and takeoff compatibility are authoritative. Preserve the event-aware transient double-click tracker so the second click of a finishing mouse double-click cannot become a false measurement segment, including under zoom. Do not solve this by broadening the normal geometry tolerance; short intentional segments finished explicitly must remain valid. Preserve the takeoff detail export's first seven M3.17 columns exactly as `Category, Subject, Page, Value, Unit, Formatted, Scale`, with only `Page Label` and `Segments` appended. Do not rename `Category` to `Type`.


M3.21 Firebase Drive hosted-auth reliability is authoritative. Preserve `www/assets/firebase-drive-auth.js` as the default Drive authorization bridge. Google Drive connection must use Firebase Authentication popup sign-in with the existing `drive.file` scope. On Google AI Studio / Cloud Run hosting, popup-blocked or unsupported contexts must return actionable popup guidance and must not call Firebase redirect unless a future explicitly supported same-origin redirect architecture is configured. Keep the Google Drive access token memory-only. Disconnect clears the temporary Drive token and Drive client authorization cache while preserving the Firebase account session; do not claim remote revocation and do not add a browser fetch to Google's revoke endpoint. HTTP 401 must clear stale in-memory Drive authorization and require an explicit reconnect without background popup/retry. Do not restore a user-facing or deployment-required `GOOGLE_DRIVE_CLIENT_ID` path. `/api/config` may expose only the public Firebase Web App configuration required by Firebase Auth. Never add an OAuth client secret.

Treat `www/` as the existing client/PWA and `server.mjs` as the full-stack Node entry point. Use `npm start` to run the app. Preserve the same-origin server routes:

- `GET /api/ai/status`
- `GET /api/config`
- `POST /api/ai/gemini`
- `POST /api/ai/openai`

Use Google AI Studio server-side Secrets. `GEMINI_API_KEY` must remain server-side and must never be inserted into browser code. If `OPENAI_API_KEY` is configured in Secrets, keep it server-side and use it only through `/api/ai/openai`. Do not print, return, serialize, or expose secret values.

`FIREBASE_CONFIG_JSON` (or equivalent individual `FIREBASE_*` public Web App values) configures Firebase Google Authentication for Drive. `/api/config` may return that public Firebase configuration. Do not expose or require a Google OAuth Client ID in the normal PDF Studio UI/deployment path, and never add a Google OAuth client secret.

PDF Studio supports three access modes for Gemini and OpenAI: Automatic, Hosted, and Personal. Preserve that behavior. Automatic uses the hosted secret first and only falls back to the optional personal-device key if the hosted route is unavailable or fails. Personal keys are compatibility fallbacks stored only in browser local storage; do not include them in project files, PDF exports, recovery payloads, or source code.

Do not replace the app with a new React UI merely because React is AI Studio's default. The existing vanilla HTML/CSS/JavaScript client is intentional and already contains the full PDF Studio feature set. Make only compatibility changes needed for the AI Studio preview/runtime. After the project runs, verify the built-in diagnostics, mobile layout, service worker/PWA registration, PDF opening, and both hosted-AI routes. Report any limitation rather than silently deleting a feature.


Desktop file handling is now part of the frozen M3 feature set. Preserve the manifest `file_handlers` entry for `application/pdf` / `.pdf` and preserve the `launchQueue` consumer that routes incoming desktop PDF files through the existing `openFileAsDocument()` workflow. Do not replace this with a second PDF import implementation.
