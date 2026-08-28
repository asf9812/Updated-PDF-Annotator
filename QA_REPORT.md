# PDF Studio v3.0 AI Studio M3.13 — Corrective QA Report

M3.13 expands the delivered M3.12 Preferences corrective only for the confirmed Document Chat presentation and current-model reasoning defects. Earlier checkpoint ZIPs were not modified.

## Files changed

- `www/assets/app.js`
- `www/assets/document-chat.js`
- `www/service-worker.js`
- `tests/document-chat-regression.mjs`
- `tests/document-chat-runtime.mjs`
- `tests/preferences-thinking-runtime.mjs`
- `tests/m313-math-citation-provider-runtime.mjs` (new)
- `package.json`
- `README.md`
- `CHANGELOG.md`
- `QA_REPORT.md`

## Root causes and corrections

- MathPrint: Document Chat rendered Markdown into `.doc-chat-bubble`, but that container was outside the shared MathPrint observer/scheduler path. Chat now schedules the existing MathPrint function only for a newly inserted or changed completed assistant bubble. Keyed message updates retain unchanged MathJax output and avoid repeatedly typesetting the full history.
- Display delimiters: the shared renderer reinserted `$$...$$` as a string replacement, causing JavaScript replacement semantics to collapse `$$` to `$`. Function replacements now preserve the exact delimiters.
- Citation prose: structured citation IDs were validated and converted to buttons but were not removed from `answer`. Parsing now combines structured and prose IDs, allow-lists them, keeps the valid IDs internally, and removes only those known tokens from visible prose. Unknown bracketed text remains untouched.
- Hosted Gemini: the late reliability wrapper attached `generationConfig` to the outer `{model, request}` proxy envelope, while `server.mjs` forwards only `body.request`. Thinking configuration is now merged into `payload.request.generationConfig`.
- Preferences: the prior final renderer created a permanent card containing every declared Gemini capability. It now creates one current-model Gemini control and one current-model OpenAI control beside their model selectors, refreshing immediately on model changes.

## Provider behavior

- Gemini: declared capability levels are offered for the selected model. Models without declared configurable capability use disabled Model Default. Hosted requests forward uppercase `thinkingLevel` at `request.generationConfig.thinkingConfig`; personal requests receive the same configuration directly. Model Default sends no field.
- OpenAI: current GPT-5 model entries offer conservative Responses API efforts Model Default, Low, Medium, and High. The selected non-default value is sent as `reasoning: {effort}` for hosted and personal requests. Unknown models use Model Default and send no reasoning field. No chain-of-thought is exposed or requested.
- Document Chat continues using bounded retrieval evidence through the shared provider path; reasoning selection does not expand the document context.

## Version and preservation

- Service-worker cache: `pdf-studio-v3.0-aistudio-m3.13`
- Document Chat storage schema: `m1.0`
- Protected Image AI, Solve, table, selected-text AI, Document Intelligence, and Document Chat prompt contracts remain unchanged.
- Byte-level segment checks confirm unrelated `app.js` regions remain identical to M3.12.
- Retrieval, evidence budgets, indexing, page promotion, isolation, persistence, scopes, Close ≠ Stop, cancellation, AI Job Manager, Large Document Mode, shell behavior, `/api/*` exclusion, and PDF file handling remain intact.

## Automated results

- `npm run lint`: passed
- `npm test`: passed
  - 15/15 packaged Document Chat regression checks
  - 9/9 executable Document Chat runtime checks
  - 9/9 executable Preferences / Thinking Level checks
  - 6/6 executable MathPrint / provider-envelope checks
- Hosted Gemini interception: passed; the final body forwarded upstream contained `generationConfig.thinkingConfig.thinkingLevel` at the correct request nesting.
- OpenAI interception: passed; the final `/v1/responses` body contained `reasoning.effort` and no Gemini thinking field.
- Personal Gemini and OpenAI request interception: passed.
- Model Default and unsupported-model omission: passed.

## Environment limitations

The installed Playwright package has no Chromium, Firefox, or WebKit executable, and provider secrets are not configured. No real graphical-browser rendering, browser service-worker lifecycle, built-in graphical Diagnostics dialog, or live-provider response is claimed. The executable tests run the actual renderer, Settings wrapper, provider wrappers, and server proxy functions with controlled DOM and upstream boundaries. The real Node/PWA application is also started and checked over HTTP during release validation.
