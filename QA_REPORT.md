# PDF Studio v3.0 AI Studio M3.11 — Corrective QA Report

M3.11 is a narrow Document Chat M1 corrective based on `PDF_Studio_AI_Studio_M3.10_Document_Chat_M1(1).zip`. The frozen `pdf-annotator-(pwa) (13).zip` rollback baseline and original M3.10 ZIP were not modified.

## Files changed

- `www/assets/document-chat.js`
- `www/service-worker.js`
- `tests/document-chat-regression.mjs`
- `tests/document-chat-runtime.mjs` (new)
- `package.json`
- `README.md`
- `CHANGELOG.md`
- `QA_REPORT.md`

## Required corrective results

- Service-worker cache: `pdf-studio-v3.0-aistudio-m3.11`
- Document Chat storage schema: `m1.0` (persisted records remain backward-compatible)
- `www/assets/app.js`: byte-identical to both M3.10 and the accepted `(13)` baseline; SHA-256 `b404a440d9eca552663299acf976afc3dcec8f8a65e0012f1670c63592775aa4`
- Uncached fingerprint lifecycle: one delayed uncached activation produced exactly **1 underlying fingerprint calculation** and **1 preparation trigger**
- Open-panel identity resolution: the correct cached conversation activated automatically after the fingerprint became available
- Citation budget: the final allowed citation ID set exactly matched the source blocks actually inserted into the bounded provider context
- Follow-up grounding: “Explain the second requirement” reused the prior second requirement's collision-free ID and remained grounded to `chunk-2` on page 2
- Selection lifecycle: capture used the existing selected-PDF-text helper; the snapshot survived focus transfer into Chat, cleared on outside deselection, and cleared on cross-document switching

## Automated and runtime validation

- `npm run lint`: passed
- `npm test`: passed
  - 15/15 packaged structural/regression checks
  - 7/7 executable Document Chat runtime checks
- Executable runtime coverage includes A/B `ALPHA-ONLY` / `BETA-ONLY` isolation, fingerprint-scoped persistence, scope capture, citation navigation, Close ≠ Stop, and actual AbortController cancellation.
- The real Node/PWA server started successfully.
- App shell, `app.js`, `document-chat.js`, desktop/mobile CSS, PWA shell, service worker, manifest, and `/api/ai/status` each returned HTTP 200.
- JSON manifests parsed successfully and no duplicate HTML IDs were found.
- ZIP integrity is verified during release packaging.
- No embeddings, vector database, new provider client, or unrelated subsystem changes were added.

## Browser/provider limitation

The installed Playwright package has no Chromium, Firefox, or WebKit executable in this environment, and the cloud browser cannot open the local served application. Therefore no real graphical browser or live-provider call is claimed. The executable Node VM runtime suite loads the actual `document-chat.js` module and exercises the corrective lifecycle, evidence, persistence, isolation, navigation, and cancellation paths with controlled application mocks.
