# v3.0 AI Studio M3.23 — AI Studio Environment Setup Simplification Corrective

- Root `.env.example` now represents only the normal Google AI Studio environment contract and declares optional `OPENAI_API_KEY` only.
- Removed `GEMINI_API_KEY`, `FIREBASE_CONFIG_JSON`, and all individual `FIREBASE_*` declarations from the root `.env.example` so fallback support is not advertised as normal imported secrets.
- Added `SELF_HOSTED_ENVIRONMENT_EXAMPLE.txt` for advanced/local/self-hosted `GEMINI_API_KEY`, `OPENAI_API_KEY`, `FIREBASE_CONFIG_JSON`, and legacy individual Firebase Web App fields.
- Preserved all `server.mjs` parsing for the advanced/manual fallback; no runtime Firebase compatibility was removed.
- Preserved the accepted M3.22 Firebase adapter priority: **AI Studio native Auth bridge → manual `/api/config` fallback → Firebase not configured**.
- Updated AI Studio import/setup documentation so hosted Gemini is AI Studio-managed, Firebase is connected through Integrations, and only optional hosted OpenAI requires a manually supplied secret in the normal path.
- Added executable environment-contract regression coverage.
- Document Intelligence remains local IndexedDB + portable `.pdfindex` + optional Google Drive. Firestore is not used for index storage.
- Shared identity is M3.23 / `3.0.0-m3.23` / `pdf-studio-v3.0-aistudio-m3.23`.
