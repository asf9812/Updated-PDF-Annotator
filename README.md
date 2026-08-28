# PDF Studio v3.0 — Google AI Studio M3.21

This branch takes the accepted **v3.0 PWA M1 / v2.68 feature baseline** and prepares it as a Google AI Studio full-stack web app without rewriting the PDF editor.



## M3.21 Firebase Google Drive hosted-auth reliability corrective

- Firebase **popup sign-in remains the only default hosted authorization path** for Google AI Studio / Cloud Run deployments. PDF Studio no longer falls back to `signInWithRedirect()` when a popup is blocked or unsupported.
- If the browser blocks Google sign-in, PDF Studio shows: **“Google sign-in was blocked by this browser. Allow popups for PDF Studio and try Connect Google Drive again.”** No redirect loop or background popup retry is attempted.
- **Disconnect Google Drive** clears the temporary Google Drive access token from PDF Studio memory and clears the Drive client's cached token/folder authorization state while preserving the Firebase Authentication account session. It does not claim remote OAuth token revocation.
- The production browser path no longer calls `https://oauth2.googleapis.com/revoke`; an optional dependency-injected revoke hook exists only for isolated tests.
- A Google Drive HTTP 401 clears stale in-memory Drive authorization and returns **“Your Google Drive session expired. Reconnect Google Drive and try again.”** It does not auto-open Firebase sign-in or retry the failed Drive request, and local Document Intelligence data is untouched.
- Firebase configuration remains `FIREBASE_CONFIG_JSON` or the equivalent public `FIREBASE_*` values. `GOOGLE_DRIVE_CLIENT_ID` and client secrets are not restored. The only added Drive scope remains `https://www.googleapis.com/auth/drive.file`.
- All 132 accepted M3.20 checks remain passing after the now-unsafe redirect/revoke expectations were corrected, and M3.21 adds 5/5 hosted-auth reliability checks, for **137/137 automated checks**.

## M3.20 Firebase Google Drive authentication simplification

- Google Drive backup now uses **Firebase Authentication → Google sign-in**, matching the easier Receipt Splitter pattern. PDF Studio no longer asks the user to supply or paste a Google OAuth Client ID.
- The Firebase Google provider requests only the existing `https://www.googleapis.com/auth/drive.file` scope. The resulting Google access token remains memory-only and is passed into the unchanged Drive backup/restore client.
- The original M3.20 popup-to-redirect fallback has been superseded by the M3.21 hosted-auth corrective; current hosted deployments use popup sign-in only unless a future explicitly supported same-origin redirect architecture is added.
- Drive Disconnect clears the temporary Drive token from PDF Studio memory without deleting the Firebase account session, keeping Drive authorization separate from Firebase sign-in state.
- Hosted configuration comes from the public Firebase Web App config returned by `/api/config`. `FIREBASE_CONFIG_JSON` is the simplest deployment setting; individual `FIREBASE_*` public fields are also supported. No OAuth client secret is used.
- The Google Drive file/folder discovery, `drive.file` least-privilege scope, fingerprint matching, update-in-place backup, portable `.pdfindex` validation, lifecycle safety, and memory-only token rule are otherwise unchanged.
- M3.20 adds 9/9 focused Firebase Drive authentication checks while retaining all 123/123 inherited M3.19 checks, for **132/132 automated checks**.

## M3.19 Path Measurement accuracy & takeoff compatibility corrective

- Double-click finishing is now event-aware: the second pointerdown that belongs to the browser double-click gesture is tracked only in transient screen/event coordinates and removed before commit when it actually added a vertex. This prevents mouse jitter from adding a false calibrated segment at 25%, 100%, or 400% zoom.
- The existing Path Measurement geometry tolerance remains `0.75` drawing units. Legitimate short final segments created with a normal click and explicit Finish/Enter are not removed by the double-click corrective.
- Takeoff detail export restores the established M3.17 first seven columns exactly: `Category`, `Subject`, `Page`, `Value`, `Unit`, `Formatted`, `Scale`. `Page Label` and `Segments` are appended additively.
- Existing Length, Dimension, Area, Perimeter, and Count takeoff rows retain their first-seven meanings/order. Path Measurement exports `Category = Path Measurement` and its segment count in the appended `Segments` field.
- M3.19 adds 16/16 focused executable checks while the updated inherited M3.18 suite remains 107/107, for **123/123 automated checks**.


## M3.18 Continuous Path Measurement

- Adds **Path Measurement** beside the existing straight Distance measurement. It creates one calibrated, connected multi-segment measurement without changing the normal Polyline markup tool.
- Click/tap to add vertices; the active HUD reports the preview segment and cumulative total. Finish with the explicit Finish control, Enter/Return, or double-click; Escape cancels and Backspace/Delete removes the latest active vertex.
- Geometry is stored in existing base PDF/page coordinates and tied to one page. Cumulative length is the sum of every Euclidean segment in page space multiplied by the page's existing calibration ratio/unit.
- Finished paths reuse normal vertex handles, measurement styling, calibration updates, takeoff/reporting, PDF export, `.pdfstudio` persistence, continuous scrolling, drawing constraints, and lightweight Undo/Redo.
- Touch/mobile receives the same explicit Finish control; a path cannot silently continue into another page coordinate system.
- The focused M3.18 executable suite passes 27/27 and all inherited M3.17 checks remain 80/80, for **107/107 automated checks**.

## M3.17 delete-path unification corrective

- Document Intelligence Diagnostics → Clear Cache now uses the same strict lifecycle-safe Storage Manager delete operation instead of the generic error-swallowing `cacheDelete()` helper.
- The authoritative local-index delete path is prepareDelete → strict IndexedDB delete → finishDelete on confirmed success, with cancelDelete/recovery on failure.
- A failed Diagnostics clear keeps the persistent index authoritative, restores/reloads coherent in-memory state, surfaces an error, and never shows a false cache-cleared success.
- Storage Manager → Clear All now attempts each Document Intelligence fingerprint independently, refreshes the actual remaining index list, and accurately reports successful and failed deletions without touching Document Chat, project/markup data, Recovery, signatures, or unrelated cache keys.
- M3.17 retains the accepted M3.16 generation tracking, extraction/enrichment quiescence, failure recovery, Document Intelligence `m1.2`, Document Chat `m1.0`, and portable index format `1`.
- All inherited 77/77 M3.16 checks plus Tests J/K/L 3/3 pass, for 80/80 total automated checks.

## M3.16 storage failure recovery corrective

- Removes the short M3.15 quiescence deadline so long local OCR can finish invalidated work safely before a storage mutation proceeds.
- Failed replace/delete preparation and IndexedDB failures recover runtime state truthfully: stale prior Processing becomes Paused/resumable unless a real current-generation processor exists.
- Failed replace/delete paths preserve the prior index and its completed pages, chunks, sections, OCR, checkpoints, and enrichment progress.
- The lifecycle barrier now waits for both extraction and standalone Document Intelligence enrichment; matching enrichment cancellation continues through the existing AI Job Manager/AbortController.
- M3.16 retains Document Intelligence `m1.2`, Document Chat `m1.0`, portable index format `1`, `Cache-Control: no-cache` build identity, and `updateViaCache: 'none'` service-worker registration.
- All inherited 72/72 M3.15 checks plus 5/5 M3.16 failure-recovery checks pass, for 77/77 total.

## Document Intelligence storage and portable indexes (M3.21)

- Preferences → Storage & Recovery includes a Document Intelligence Storage Manager that lists only `doc-intel-` records from `pdf-studio-engine-cache-v1`.
- Per-document and total sizes are deterministic UTF-8 `JSON.stringify(record)` byte counts labeled as logical index size, while `navigator.storage.estimate()` is labeled separately as whole-site storage.
- Complete and partial M1.2 indexes export and import as checksum-validated `.pdfindex` packages. GZIP is used through `CompressionStream` when available, with an uncompressed JSON fallback.
- Imports validate the portable format, SHA-256 checksum, M1.2 schema, internal metadata, and exact PDF fingerprint before writing to IndexedDB. Existing indexes require an explicit conflict choice.
- Optional manual Google Drive backup uses Firebase Google Authentication with `drive.file`, stores the same `.pdfindex` bytes, updates an existing backup by fingerprint/app properties, and never persists Google OAuth access tokens.
- Preferences → General includes About and Copy Version Info. UI, server status, package, and service-worker identity now share M3.21 build metadata.
- Recognized request-scoped Document Chat source tokens are converted at the final presentation boundary into friendly clickable page, section, or sheet references. Unknown bracketed text is preserved.

## MathPrint, citations, and current-model reasoning (M3.13 retained)

- Completed Document Chat responses use the existing MathPrint/MathJax scheduler for inline and display LaTeX while preserving Markdown and code blocks.
- Request-scoped source IDs remain internal; visible answers use the existing friendly page/sheet citation buttons.
- Preferences → AI shows one Thinking Level control for the currently selected Gemini model and one Reasoning Level control for the currently selected OpenAI model.
- Model changes refresh the valid options immediately, and choices persist separately per model.
- Hosted Gemini places `thinkingConfig` inside the request forwarded by the server; OpenAI uses Responses API `reasoning.effort` for hosted and personal routes.
- Unsupported models and Model Default omit provider reasoning overrides.

## Preferences wiring retained from M3.12

- The Settings gear resolves the final Preferences renderer when clicked instead of retaining an older `openSettings` function reference from startup.
- Gemini fallback model, cross-provider fallback, access modes, models, and personal-key controls remain available.

## Document Chat M1 (accepted M3.11 behavior)

- Opens as a persistent right-side panel on desktop and a full-height panel on mobile.
- Keeps separate locally persisted conversations for each unchanged PDF fingerprint.
- Retrieves page-linked Document Intelligence evidence before calling Gemini or OpenAI.
- Supports Entire Document, Current Page, Selected Pages, and existing PDF text Selection scopes.
- Returns verified clickable citations and reuses prior sources for conversational follow-ups.
- Continues a running request when the panel closes; Stop aborts through the shared AI Job Manager.
- Uses bounded evidence and recent conversation context rather than uploading the full PDF for ordinary questions.
- Provides local fast paths for page/reference searches while Document Intelligence continues indexing.
- Does not add embeddings, a vector database, or another provider client.

Document Chat history is stored in the local browser cache under its own `m1.0` schema and is not added to `.pdfstudio` projects by default. Document Intelligence remains `m1.2`, portable index format is `1`, and the PWA cache version is `m3.21`.

## What changed in M2

- Adds `server.mjs`, a Node server entry point suitable for Google AI Studio / Cloud Run.
- Keeps the existing PWA client in `www/` and preserves the iPhone/iPad mobile shell.
- Adds same-origin hosted AI routes:
  - `GET /api/ai/status`
  - `POST /api/ai/gemini`
  - `POST /api/ai/openai`
- Uses `GEMINI_API_KEY` only on the server for hosted Gemini.
- Supports optional `OPENAI_API_KEY` only on the server for hosted OpenAI.
- Adds three credential/access modes for each provider:
  - **Automatic** — hosted secret first, personal-device fallback second.
  - **Hosted** — server-side AI Studio secret only.
  - **Personal** — optional browser/device key only.
- Retains Microsoft Copilot as the existing manual copy/paste provider.
- Personal fallback keys remain local browser settings; they are not written into `.pdfstudio` projects or exported PDFs.
- The PWA service worker explicitly bypasses `/api/*` so hosted AI traffic and secret-status checks are never cached.
- The legacy standalone HTML compatibility path is still available; hosted AI is unavailable when that offline copy is used, but personal-device key mode can still work when online.

## Recommended Google AI Studio setup

1. Import this project into **Google AI Studio → Build** using a GitHub repository.
2. Keep `server.mjs` as the Node entry point and `npm start` as the start command.
3. Confirm the automatically supplied `GEMINI_API_KEY` exists in **Settings → Secrets**.
4. Optional: add `OPENAI_API_KEY` in **Settings → Secrets** if you want ChatGPT/OpenAI baked into the hosted app too.
5. Optional Google Drive backup: configure Firebase Authentication for Google sign-in, enable the Google Drive API in that same Firebase/Google Cloud project, and add the published PDF Studio hostname to Firebase Authentication → Settings → Authorized domains.
6. Add the Firebase Web App public config as `FIREBASE_CONFIG_JSON` (one JSON value) or the equivalent individual `FIREBASE_*` values. PDF Studio does **not** require a Google Drive Client ID or OAuth client secret.
7. Preview and test the app.
8. Publish from AI Studio when ready.

See `AI_STUDIO_SETUP.md` and `AI_STUDIO_IMPORT_PROMPT.md` for the exact migration workflow.

## Local test

Node 20+ is sufficient and there are no npm runtime dependencies.

```bash
npm start
```

Run syntax and regression validation with:

```bash
npm run lint
npm test
```

Then open:

```text
http://localhost:8080
```

Without environment secrets, the app still loads and all non-AI functions remain available. Hosted AI status reports unavailable and you can deliberately choose a personal fallback key in **Preferences → AI**.

## PWA / iPhone behavior

The Google AI Studio published URL is HTTPS, so the existing PWA remains installable on iPhone/iPad:

1. Open the published URL in Safari.
2. Tap **Share**.
3. Tap **Add to Home Screen**.
4. Enable **Open as Web App** if iOS shows it.

## Migration / privacy notes

- Browser recovery and personal-key settings belong to the hosted web origin/device where they were created.
- Your opened PDF is not automatically stored by the hosting server merely because the application is hosted. AI actions send the selected/requested context to the chosen AI provider when you run them.
- Server-side secret values are never returned by `/api/ai/status` and are never embedded in the PWA source.
- For a shared hosted app, prefer server-side Secrets rather than personal browser API keys.

## Native wrapper status

`capacitor.config.json` remains included. This M2 package focuses on Google AI Studio hosting and does not yet create the Xcode/Android Studio wrapper project.


## Desktop PDF default-app integration
When PDF Studio is deployed over HTTPS and installed from a supported Chromium desktop browser (such as Chrome or Edge), the PWA advertises itself as a handler for `.pdf` files. The app receives those files through the PWA File Handling API and opens them through PDF Studio's normal import path.

The operating system still requires the user to explicitly choose PDF Studio as the default PDF application. On Windows use Default apps / file-type association. On macOS use Finder → Get Info → Open with → PDF Studio → Change All.
