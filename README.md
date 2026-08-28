# PDF Studio v3.0 — Google AI Studio M3.13

This branch takes the accepted **v3.0 PWA M1 / v2.68 feature baseline** and prepares it as a Google AI Studio full-stack web app without rewriting the PDF editor.

## MathPrint, citations, and current-model reasoning (M3.13 corrective)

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

Document Chat history is stored in the local browser cache under its own `m1.0` schema and is not added to `.pdfstudio` projects by default. The PWA cache version is `m3.13`.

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
5. Preview and test the app.
6. Publish from AI Studio when ready.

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
