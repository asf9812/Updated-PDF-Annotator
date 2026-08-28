# PDF Studio Google AI Studio Import Prompt

Preserve this project as the authoritative PDF Studio v3.0 AI Studio M3 implementation. Do not redesign or rewrite the PDF editor. Do not change the frozen Image AI prompt builders, Review Note behavior, measurements/takeoff, review-log/status workflow, document compare/revision detection, continuous scrolling, Index navigation, drawing constraints, project format, PDF export, or mobile/PWA shell unless required to make this exact project run in Google AI Studio.

Document Chat M1 is implemented in `www/assets/document-chat.js` as a consumer of the accepted Document Intelligence Engine. Preserve its fingerprint-isolated local persistence, bounded retrieval-first evidence strategy, scope controls, structured clickable citations, and shared AI Job Manager/provider integration. Do not replace it with whole-PDF uploads, embeddings, a vector database, or a second provider client.

Treat `www/` as the existing client/PWA and `server.mjs` as the full-stack Node entry point. Use `npm start` to run the app. Preserve the same-origin server routes:

- `GET /api/ai/status`
- `POST /api/ai/gemini`
- `POST /api/ai/openai`

Use Google AI Studio server-side Secrets. `GEMINI_API_KEY` must remain server-side and must never be inserted into browser code. If `OPENAI_API_KEY` is configured in Secrets, keep it server-side and use it only through `/api/ai/openai`. Do not print, return, serialize, or expose secret values.

PDF Studio supports three access modes for Gemini and OpenAI: Automatic, Hosted, and Personal. Preserve that behavior. Automatic uses the hosted secret first and only falls back to the optional personal-device key if the hosted route is unavailable or fails. Personal keys are compatibility fallbacks stored only in browser local storage; do not include them in project files, PDF exports, recovery payloads, or source code.

Do not replace the app with a new React UI merely because React is AI Studio's default. The existing vanilla HTML/CSS/JavaScript client is intentional and already contains the full PDF Studio feature set. Make only compatibility changes needed for the AI Studio preview/runtime. After the project runs, verify the built-in diagnostics, mobile layout, service worker/PWA registration, PDF opening, and both hosted-AI routes. Report any limitation rather than silently deleting a feature.


Desktop file handling is now part of the frozen M3 feature set. Preserve the manifest `file_handlers` entry for `application/pdf` / `.pdf` and preserve the `launchQueue` consumer that routes incoming desktop PDF files through the existing `openFileAsDocument()` workflow. Do not replace this with a second PDF import implementation.
