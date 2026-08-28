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
