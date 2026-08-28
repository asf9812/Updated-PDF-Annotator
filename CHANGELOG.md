# v3.0 AI Studio M3.21 — Firebase Google Drive Hosted Auth Reliability Corrective

## Hosted popup reliability
- Keeps Firebase Google `signInWithPopup()` as the normal hosted sign-in path and removes the automatic popup-blocked/unsupported `signInWithRedirect()` fallback for Google AI Studio / Cloud Run hosting.
- Popup-blocked and unsupported browser contexts now return concise actionable guidance to allow popups and retry Connect Google Drive; no redirect loop or repeated popup attempt is started.
- Existing-user Firebase reauthentication continues to use `reauthenticateWithPopup()` and requests only `drive.file`.

## Truthful Drive disconnect and expiry handling
- Removes the production browser fetch to `https://oauth2.googleapis.com/revoke`. Disconnect now clears the temporary Drive token from PDF Studio memory and the Drive client's cached token/folder authorization state while preserving Firebase authentication state.
- HTTP 401 clears stale in-memory Drive authorization, surfaces a reconnect-required error, leaves local indexes untouched, and does not automatically open Firebase or retry the Drive request.
- No client secret, persisted Drive token, or normal `GOOGLE_DRIVE_CLIENT_ID` requirement was added.

## Version and QA
- Shared identity is M3.21 / `3.0.0-m3.21` / `pdf-studio-v3.0-aistudio-m3.21`.
- Document Intelligence remains `m1.2`; Document Chat remains `m1.0`; portable index format remains `1`.
- Accepted M3.20-and-earlier checks remain 132/132 after updating only obsolete redirect/revoke expectations; the M3.21 hosted-auth reliability suite adds 5/5, for **137/137 total automated checks**.

# v3.0 AI Studio M3.20 — Firebase Google Drive Authentication Simplification

## Firebase Google sign-in for Drive
- Replaces the normal Google Identity Services Client-ID configuration path with a Firebase Authentication Google provider bridge, matching the easier Receipt Splitter sign-in pattern.
- Requests only `https://www.googleapis.com/auth/drive.file`; the resulting Google Drive OAuth access token remains memory-only and is never stored in IndexedDB, localStorage, `.pdfstudio`, portable indexes, or server configuration.
- M3.20 introduced Firebase popup sign-in and existing-user reauthentication. Its automatic redirect fallback was removed by the M3.21 hosted-auth reliability corrective for Google AI Studio / Cloud Run deployments.
- Drive disconnect clears the temporary Drive token while keeping Firebase authentication state separate; M3.21 removes the unsupported production revoke fetch.
- The established Drive API implementation remains unchanged: fingerprint/app-property lookup, folder reuse, update-in-place backups, restore/download, portable validation, and lifecycle-safe replacement continue to use the same code.

## Deployment configuration
- `/api/config` now returns the public Firebase Web App configuration instead of `googleDriveClientId`.
- `FIREBASE_CONFIG_JSON` is the recommended single-value setup; individual `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`, and `FIREBASE_APP_ID` are also supported. Optional public Firebase fields may be supplied separately.
- `GOOGLE_DRIVE_CLIENT_ID` is removed from the normal deployment contract and `.env.example`. No OAuth client secret is used.

## Version and QA
- Shared identity is M3.20 / `3.0.0-m3.20` / `pdf-studio-v3.0-aistudio-m3.20`.
- Document Intelligence remains `m1.2`; Document Chat remains `m1.0`; portable index format remains `1`.
- All inherited M3.19 checks remain 123/123 and the new M3.20 Firebase Drive authentication suite passes 9/9, for **132/132 total automated checks**.
- Protected prompt boundaries remain unchanged apart from authorized authentication/version wiring.

# v3.0 AI Studio M3.19 — Path Measurement Accuracy & Takeoff Compatibility Corrective

## Double-click measurement accuracy
- Path Measurement double-click finish now uses transient event-aware click tracking rather than broader geometry normalization.
- When a real finishing double-click produces a second pointerdown that adds a jitter vertex, only that second-click vertex is discarded before `finishMulti()` commits the annotation.
- Screen-space gesture tracking is independent of PDF zoom and is never serialized into the annotation or `.pdfstudio` project.
- Exact-position double-click, 1 px jitter, and several-pixel jitter are covered at 25%, 100%, and 400% zoom. Normal single-click + Finish preserves legitimate short final segments.

## Takeoff export compatibility
- Restores M3.17-compatible detail export ordering: `Category, Subject, Page, Value, Unit, Formatted, Scale, Page Label, Segments`.
- The first seven columns retain their established semantics for Length, Dimension, Area, Perimeter, and Count.
- Path Measurement uses `Category = Path Measurement`, native page labels remain appended, and segment count is appended without renaming `Category` to `Type`.
- Excel width definitions and the export dialog description now match the nine-column additive matrix.

## Version and QA
- Shared identity is M3.19 / `3.0.0-m3.19` / `pdf-studio-v3.0-aistudio-m3.19`.
- Document Intelligence remains `m1.2`; Document Chat remains `m1.0`; portable index format remains `1`.
- Updated inherited M3.18 checks: 107/107. New M3.19 corrective checks: 16/16. Total: **123/123**.
- Protected prompt boundaries retain the reviewed M3.14 fingerprints after canonicalizing only the authorized M3.19 Path Measurement/takeoff/version edits.

# v3.0 AI Studio M3.18 — Continuous Path Measurement

## Path Measurement
- Adds the additive `measure_path` / **Path Measurement** tool beside the existing straight Distance measurement and leaves Polyline as a markup tool.
- Active drawing reuses the accepted multi-point overlay, base-page coordinates, continuous-scroll activation, snapping/angle constraints, and explicit Finish/Undo Point/Cancel HUD.
- The live HUD reports the current preview segment and cumulative calibrated total. The cumulative algorithm sums every page-space segment and applies the existing page calibration ratio/unit; it never substitutes first-to-last endpoint distance.
- Finish is available by the mobile-friendly Finish button, Enter/Return, or double-click. Escape cancels; Backspace/Delete removes the last committed active vertex. A capture-phase double-click finish avoids duplicate endpoints without deleting legitimate short final segments.
- A single active path is page-owned; cross-page continuation is blocked until the current path is finished or canceled.

## Editing, reporting, persistence, and export
- Finished Path Measurements reuse existing point handles so dragging a vertex recalculates the affected geometry and total immediately.
- Existing measurement color, width, opacity, line style, calibration/unit display, takeoff reporting, history, `.pdfstudio` serialization, and PDF flatten/export paths are reused.
- Takeoff detail reports Path Measurement separately with page/page label, segment count, total, unit, and scale.
- No advanced post-placement insert/delete-vertex system was added; existing vertices are movable as required.

## Version and QA
- Shared identity is M3.18 / `3.0.0-m3.18` / `pdf-studio-v3.0-aistudio-m3.18`.
- Document Intelligence remains `m1.2`; Document Chat remains `m1.0`; portable index format remains `1`.
- Adds 27 executable Path Measurement checks covering cumulative geometry, calibration/units, preview, finishing/cancel/backspace, double-click deduplication, vertex editing, page ownership, persistence, export, Undo/Redo, constraints, mobile, continuous scrolling, long paths, and straight-Distance parity.
- All inherited M3.17 checks remain 80/80 and the M3.18 suite passes 27/27, for **107/107 total automated checks**.
- Protected prompt boundaries continue to match the reviewed baseline after canonicalizing only authorized M3.18 feature/version edits.

# v3.0 AI Studio M3.17 — Document Intelligence Delete Path Unification Corrective

## Authoritative delete path
- Diagnostics → Clear Cache no longer calls the generic `cacheDelete()` helper. It calls the same strict Document Intelligence storage delete operation used by Storage Manager → Delete Local Index.
- The shared operation remains lifecycle-aware: `prepareDelete` → strict IndexedDB delete → `finishDelete`; failures run `cancelDelete` and preserve/recover the prior authoritative index.
- Generic `cacheDelete()` semantics are intentionally unchanged for Recovery, AI history, and unrelated cache users.
- Failed Diagnostics deletion surfaces a storage error and does not show the success toast. Successful deletion clears persistent and in-memory Document Intelligence only after IndexedDB confirms deletion.

## Clear All partial failure
- Added per-fingerprint result collection so Clear All continues safely when one deletion fails.
- The Storage Manager refreshes after the operation and reports `cleared / total` plus failed count instead of claiming full success.
- Failed indexes remain available and coherent; successful deletes remain deleted; unrelated IndexedDB keys are not touched.

## Version and QA
- Shared identity is M3.17 / `3.0.0-m3.17` / `pdf-studio-v3.0-aistudio-m3.17`.
- Document Intelligence remains `m1.2`; Document Chat remains `m1.0`; portable index format remains `1`.
- All inherited 77/77 M3.16 checks plus Tests J/K/L 3/3 pass, for 80/80 total automated checks.
- Protected prompt boundaries continue to match the reviewed M3.14 fingerprints after canonicalizing only authorized M3.17 delete-path/version edits.

# v3.0 AI Studio M3.16 — Document Intelligence Storage Failure Recovery Corrective

## Failure-safe lifecycle recovery
- Removes the M3.15 15-second quiescence deadline so normal long-running local OCR can reach a safe quiescent point without forcing a storage-operation failure.
- Storage-mutation preparation now cleans up coherently if preparation itself throws after generation invalidation; it never leaves a permanent Replacing/Clearing status.
- `cancelReplace` and `cancelDelete` no longer restore an invalidated prior `processing` UI state when no current-generation processor exists. Such records recover as Paused/resumable while Ready remains Ready and Paused remains Paused.
- Failed replacement/delete paths preserve or rewrite the prior authoritative local index where possible and normalize only stale Processing status; completed pages, chunks, sections, OCR work, checkpoints, index data, and enrichment progress are preserved.

## Extraction and enrichment quiescence
- The storage barrier now waits for both `intelRunning` and standalone `enrichmentRunning` activity for the affected fingerprint.
- Extraction and standalone enrichment carry generation tags so the UI only reports Processing for real current-generation activity.
- Matching enrichment AI jobs continue to be cancelled through the existing AI Job Manager and AbortController path; unrelated Document Chat/PDF jobs are untouched.

## Versioning and regression
- Shared identity is M3.16 / `3.0.0-m3.16` / `pdf-studio-v3.0-aistudio-m3.16`.
- Document Intelligence remains `m1.2`, Document Chat remains `m1.0`, and portable `.pdfindex` remains format `1`.
- Adds executable TEST F through TEST I plus a browser-source invariant check.
- All inherited 72/72 M3.15 checks remain passing; M3.16 passes 77/77 total automated checks.
- Protected prompt boundaries remain unchanged after canonicalizing only authorized M3.16 lifecycle/version edits.

# v3.0 AI Studio M3.15 — Document Intelligence Storage Lifecycle Corrective

## Lifecycle safety
- Storage Manager import/replace and Google Drive restore now coordinate with the accepted Document Intelligence `intelGeneration` and `intelRunning` lifecycle before replacing an active fingerprint.
- A storage mutation first invalidates the active generation, cancels matching Document Intelligence enrichment jobs, and waits for the old processor to quiesce; only then may the imported record become authoritative.
- Per-index deletion and Clear All use the same lifecycle barrier, so an already-in-flight stale checkpoint can finish only before deletion and cannot recreate a cleared cache afterward.
- Deleting Document Intelligence preserves the already-computed PDF fingerprint and leaves PDFs, markups, `.pdfstudio` state, Document Chat, Recovery, signatures, and unrelated cache records unchanged.

## Portable snapshot semantics
- Portable export snapshots clone the live Document Intelligence record instead of mutating it.
- A live `processing` record is normalized only in the portable copy to `paused`, preserving pages, chunks, sections, OCR progress, checkpoints, and resumability.
- Legacy valid format-v1 packages containing `processing` are checksum-validated first and normalized to `paused` on restore unless a real resume is explicitly started.
- Ready remains Ready and Paused remains Paused; portable format stays `1` and Document Intelligence schema stays `m1.2`.

## PWA update safety and versioning
- `/assets/build-info.js` is now served with `Cache-Control: no-cache` revalidation semantics.
- Service-worker registration uses `updateViaCache: 'none'` while preserving the existing scope, offline shell, stale-cache cleanup, `/api/*` bypass, external AI exclusions, PDF handling, and `/open-pdf` behavior.
- Shared build identity is M3.15 / `3.0.0-m3.15` / `pdf-studio-v3.0-aistudio-m3.15`.
- Document Chat remains schema `m1.0`; portable `.pdfindex` remains format `1`.

## Regression coverage
- Adds controlled delayed runtime tests for stale processor versus manual import, stale processor versus Drive restore, delete while processing, Clear All while processing, and portable Processing → Paused normalization.
- Retains the accepted Document Chat, Preferences/Thinking, MathPrint/provider, M3.14 storage, M3.14 Drive, and version-consistency suites.
- Protected prompt boundaries are canonicalized only for the explicitly authorized M3.15 lifecycle/version edits and still hash to the reviewed M3.14 fingerprints; the Document Chat system prompt hash is unchanged.

# v3.0 AI Studio M3.14 — Document Intelligence Storage & Portable Index

## Storage Manager and diagnostics
- Adds a focused Document Intelligence Storage Manager under Preferences → Storage & Recovery.
- Enumerates only `doc-intel-` IndexedDB entries and reports deterministic UTF-8 serialized logical sizes separately from whole-site browser storage estimates.
- Shows document title, fingerprint, schema, page progress, status, chunks, sections, OCR pages, update time, portable export state, and available Drive backup state.
- Adds confirmed per-index deletion and clear-all operations that leave PDFs, markups, projects, Document Chat, and recovery records untouched.
- Extends Document Intelligence Diagnostics with local logical size, indexed pages, portable backup state, and Drive backup state.

## Portable index and Google Drive
- Adds portable `.pdfindex` format `1` for complete or partial Document Intelligence `m1.2` records without PDF bytes, page images, chat, markups, keys, or unrelated state.
- Uses GZIP through `CompressionStream` when supported and a detectable uncompressed fallback.
- Validates SHA-256 payload checksum, format, format version, schema, metadata, and exact document fingerprint before any IndexedDB write.
- Requires an explicit Keep, Replace, or Cancel choice for local conflicts and preserves partial checkpoints for normal resume.
- Adds optional manual Google Drive backup and restore using Google Identity Services `drive.file`; repeated backup updates the same app-marked file by fingerprint and OAuth access tokens remain memory only.

## Version and Document Chat presentation
- Establishes one shared build identity for Preferences/About, runtime status, server status, and service worker: M3.14 / `3.0.0-m3.14` / `pdf-studio-v3.0-aistudio-m3.14`.
- Converts only recognized request-scoped citation tokens into friendly inline clickable page, section, or sheet references at the final Document Chat render boundary while retaining internal IDs and bottom citation chips.
- Keeps Document Chat schema `m1.0`, Document Intelligence schema `m1.2`, and all M3.13 provider, MathPrint, retrieval, scope, persistence, and cancellation behavior.

# v3.0 AI Studio M3.13 — MathPrint, Citations, and Current-Model Reasoning Corrective

## Document Chat presentation
- Routes completed assistant bubbles through the existing MathPrint/MathJax scheduler using keyed message updates so unchanged history is not repeatedly typeset.
- Preserves inline and display LaTeX delimiters correctly, including `$$...$$`, while MathJax continues skipping ordinary code blocks.
- Removes only known, allow-listed request-scoped citation tokens from visible prose and retains friendly clickable page, sheet, and section citation buttons.

## Current-model reasoning controls
- Replaces the permanent per-model Gemini catalog with one dynamic control for the currently selected Gemini model.
- Adds one dynamic OpenAI Reasoning Level control for the currently selected OpenAI model.
- Retains unsaved choices while switching models and persists Gemini/OpenAI preferences separately per model after Save.
- Unknown or non-configurable models use Model Default and send no unsupported override.

## Provider payloads and QA
- Corrects hosted Gemini nesting so `generationConfig.thinkingConfig` is inside the actual `request` object forwarded to Gemini.
- Adds OpenAI Responses API `reasoning.effort` support to the shared hosted and personal provider paths.
- Adds executable MathPrint, citation, dynamic Preferences, server-forwarding, personal-provider, default, and unsupported-model regressions.
- Keeps Document Chat storage at `m1.0` and bumps the service-worker cache to `pdf-studio-v3.0-aistudio-m3.13`.

# v3.0 AI Studio M3.12 — Preferences / Gemini Thinking Level Corrective

## Preferences wiring
- Changed the Settings gear binding from an early captured `openSettings` function object to invocation-time resolution of the final renderer.
- Restored the already-implemented Gemini fallback model, cross-provider fallback, and per-model Gemini Thinking Level controls in the actual Preferences → AI path.
- Kept the existing Preferences renderers and provider architecture intact; no duplicate settings implementation was added.

## Persistence, request behavior, and preservation
- Added executable coverage for the real gear binding, the original stale-capture failure mode, Save/reopen/reload persistence, model-specific values, and hosted/personal Gemini payload configuration.
- Preserved Document Chat M1 at schema `m1.0`; `document-chat.js` remains byte-identical to accepted M3.11.
- Preserved every other byte of `app.js`, including protected prompts, apart from the one Settings listener expression.
- Bumped the service-worker cache to `pdf-studio-v3.0-aistudio-m3.12` while preserving stale-cache cleanup, offline shell behavior, `/api/*` exclusion, and PDF file handling.

# v3.0 AI Studio M3.11 — Document Chat M1 Corrective

## Identity and Selection Lifecycle
- Removed Document Chat's independent fingerprint calculation; Chat now waits for the accepted Document Intelligence identity lifecycle.
- Added guarded automatic chat synchronization when an open panel receives an asynchronously resolved document fingerprint.
- Reused the application's selected-PDF-text capture helper and tied retained Selection snapshots to tab, page, page source identity, and fingerprint context.

## Citation Correctness and Continuity
- Builds the provider citation allowlist only from evidence blocks actually inserted under the character budget.
- Replaced ambiguous per-turn `S1` identifiers with request-scoped citation IDs plus stable underlying page/chunk source identity.
- Supplies a bounded prior-evidence registry for referential follow-ups such as “Explain the second requirement.”

## QA and PWA
- Added seven executable runtime regressions for fingerprint/preparation counts, asynchronous identity activation, citation budgeting, follow-up grounding, Selection lifecycle, cancellation, A/B isolation, persistence, and citation navigation.
- Bumped the service-worker cache to `pdf-studio-v3.0-aistudio-m3.11`; Document Chat persistence remains backward-compatible at schema `m1.0`.
- Preserved the accepted `app.js` byte for byte.

# v3.0 AI Studio M3.10 — Document Chat M1

## Persistent Document Chat
- Added a resizable desktop side panel and a full-height mobile panel that preserve conversation state when closed.
- Added locally persisted, fingerprint-isolated conversations with New and Clear controls.
- Added Entire Document, Current Page, Selected Pages, and existing PDF text Selection scopes.

## Retrieval, Citations, and Context
- Uses Document Intelligence BM25 retrieval before model calls and sends only bounded evidence instead of the full PDF.
- Added partial-index operation, requested-page promotion, bounded page-text fallback, enrichment background, and local fast paths for page/reference searches.
- Added structured source IDs, citation allow-listing, reusable page navigation, and page flash feedback.
- Added bounded recent conversation context and cited-source reuse for “show me where” follow-ups.

## AI Jobs, Isolation, and PWA
- Every chat request is represented in the shared AI Job Manager; closing the panel does not stop work, while Stop aborts the provider request.
- Async results are committed by fingerprint, tab, request, and conversation identity so stale completions cannot enter another PDF’s chat.
- Reuses existing Gemini/OpenAI access modes, models, Thinking Level behavior, retry/model fallback, and optional cross-provider fallback.
- Added the Document Chat module to the offline app shell and standalone compatibility export without embedding live chat history.
- Bumped the service-worker cache from `m3.9` to `m3.10`; chat storage uses its own `m1.0` schema.

# v3.0 AI Studio M3.4 Corrective

## Main AI Review UI & Options
- Restored missing AI option helper functions (`aiTaskButtons`, `aiProviderOptions`, `aiScopeOptions`, `aiFormatOptions`) in `openAiWorkspace`.
- Restored standard AI Review workspace modal layout and synchronized progress feedback with the background AI Job Manager.

## Recovery Architecture
- Normalized recovery payload source serialization to array representation, ensuring clean compatibility with `restoreRecoveryEntry()` and write-once IndexedDB binary persistence.

## Large Document File-Size Detection
- Fixed Large Document Mode byte heuristic to inspect `src.bytes` (with fallback to `src.data`), ensuring accurate large-file activation.

## PWA & Diagnostic QA
- Bumped PWA service-worker cache version to `pdf-studio-v3.0-aistudio-m3.4`.
- Updated Image AI smoke test to validate active Job Manager lifecycle and background job execution.

# v3.0 AI Studio M3

## Desktop PDF file association
- Added PWA `file_handlers` registration for `application/pdf` / `.pdf`.
- Added `launchQueue` handling so PDFs opened from Windows/macOS use the existing PDF Studio document loader.
- Multiple PDFs delivered in one launch open as PDF Studio document tabs through the existing tab workflow.
- Added desktop install guidance explaining that the user must choose PDF Studio as the OS default PDF app after installing the PWA in a supported Chromium browser.
- Bumped the service-worker cache version so deployed M3 clients receive the new manifest and scripts.

## Preserved from M2
- Google AI Studio server-side Gemini secret support.
- Optional server-side OpenAI secret support.
- Automatic / Hosted / Personal provider access modes.
- Default Gemini model remains `gemini-3.7-flash`.
- Existing PDF, markup, Image AI, Review Note, takeoff, review-log, comparison, OCR, project, export, and mobile/PWA behavior remains authoritative.
