# PDF Studio v3.0 AI Studio M3.12 — Preferences Corrective QA Report

M3.12 is a narrow Preferences / Gemini Thinking Level corrective based on `PDF_Studio_AI_Studio_M3.11_Document_Chat_M1_Corrective(1).zip`. The frozen `pdf-annotator-(pwa) (13).zip` rollback baseline and the original M3.11 ZIP were not modified.

## Files changed

- `www/assets/app.js` (one Settings listener expression only)
- `www/service-worker.js`
- `tests/document-chat-regression.mjs`
- `tests/preferences-thinking-runtime.mjs` (new)
- `package.json`
- `README.md`
- `CHANGELOG.md`
- `QA_REPORT.md`

## Root cause and correction

- `wireUi()` ran before the final M3 AI Preferences wrapper was installed and passed `openSettings` directly to `bind()`. The click closure therefore retained the older function object.
- The one-line correction changes `bind('settingsBtn','click',openSettings)` to `bind('settingsBtn','click',()=>openSettings())`, resolving the final function at click time.
- The existing Preferences renderer and Thinking Level/provider implementation were not rewritten.

## Corrective results

- Service-worker cache: `pdf-studio-v3.0-aistudio-m3.12`
- Document Chat storage schema: `m1.0`
- Preferences gear: the actual binding expression invokes the final renderer and produces Gemini fallback model, cross-provider fallback, and Per-Model Gemini Thinking Level controls.
- Stale-function detection: the executable counterfactual using the former direct function reference reproduces all three missing controls.
- Persistence: High, Minimal, Medium, and Low values saved for four different models survived Save, reopen, and a fresh runtime reload.
- Gemini payload: default omits `thinkingConfig`; Minimal, Medium, High, and Low reach the existing hosted/personal `generationConfig.thinkingConfig.thinkingLevel` path in uppercase.
- Model isolation: switching among models applies each model's own saved level.
- Protected prompts and unrelated `app.js` regions: unchanged. Replacing the one new listener expression with the accepted expression restores the exact M3.11/`(13)` SHA-256 `b404a440d9eca552663299acf976afc3dcec8f8a65e0012f1670c63592775aa4`.
- `www/assets/document-chat.js`: byte-identical to M3.11, SHA-256 `8c9e3cb9c711928ce305b51a85b331e2d6269ac007b3cabf274082282f2f694d`.

## Automated and runtime validation

- `npm run lint`: passed
- `npm test`: passed
  - 15/15 packaged structural/regression checks
  - 7/7 executable M3.11 Document Chat runtime checks
  - 9/9 executable Preferences / Thinking Level checks
- M3.11 runtime results remain: one fingerprint calculation / one preparation trigger; automatic open-panel identity resolution; exact citation-budget allowlist; correct referential follow-up grounding; correct Selection lifecycle; Close ≠ Stop; real AbortController Stop; A/B isolation and citation navigation.
- The real Node/PWA server started successfully.
- The application shell, `/open-pdf`, service worker, and `/api/ai/status` were exercised over HTTP; service-worker scope/cache headers and the m3.12 cache source were verified.
- ZIP integrity is verified during release packaging.
- No Document Chat code, prompt contract, embedding/vector service, provider client, or unrelated subsystem was changed.

## Browser/provider limitation

The installed Playwright package has no Chromium, Firefox, or WebKit executable in this environment. Hosted Gemini and OpenAI secrets are also not configured. Therefore no real graphical browser, service-worker lifecycle in a browser, built-in graphical Diagnostics dialog, or live-provider call is claimed. The executable Node VM suite runs the actual Settings binding/wrapper, persistence, capability, and Gemini request-wrapper source with controlled DOM/provider boundaries; the accepted Document Chat runtime harness remains unchanged.
