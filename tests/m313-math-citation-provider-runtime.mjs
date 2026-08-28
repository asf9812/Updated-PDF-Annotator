import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const app = fs.readFileSync(new URL("../www/assets/app.js", import.meta.url), "utf8");
const server = fs.readFileSync(new URL("../server.mjs", import.meta.url), "utf8");

function between(source, start, end) {
  const from = source.indexOf(start);
  assert.notEqual(from, -1, `Missing source marker: ${start}`);
  const to = source.indexOf(end, from);
  assert.notEqual(to, -1, `Missing source marker: ${end}`);
  return source.slice(from, to);
}

function storageWith(seed = {}) {
  const values = new Map(Object.entries(seed));
  return {
    get(key, fallback = "") { return values.has(key) ? values.get(key) : fallback; },
    set(key, value) { values.set(key, String(value)); return true; }
  };
}

function providerRuntime(seed = {}) {
  const storage = storageWith(seed);
  const hosted = [], personalGemini = [], personalOpenAi = [];
  const state = {
    geminiModel: "gemini-3.7-flash",
    geminiFallbackModel: "",
    openaiModel: "gpt-5.6"
  };
  const context = vm.createContext({
    console,
    state,
    safeStorage: storage,
    safeJsonGet(key, fallback) {
      try { const raw = storage.get(key, ""); return raw ? JSON.parse(raw) : fallback; }
      catch { return fallback; }
    },
    hostedAiJson: async (provider, payload) => { hosted.push({ provider, payload }); return { ok: true }; },
    personalGeminiJson: async (model, payload) => { personalGemini.push({ model, payload }); return { ok: true }; },
    personalOpenAiJson: async payload => { personalOpenAi.push(payload); return { ok: true }; },
    updateAiJob() {},
    setTimeout,
    clearTimeout,
    Math,
    Date
  });
  const modelSource = between(app, "const GEMINI_MODELS=[", "function modelOptions(list,current)");
  const thinkingSource = between(app,
    "  // ----- 2. Per-Model Gemini Thinking Level Settings & Capabilities -----",
    "  // ----- 3. Gemini Retry, Fallback Reliability & Error Categorization -----"
  );
  const reliabilitySource = between(app, "  function sanitizeModelId(val)", "  // ----- 5. Unified Background AI Job Manager -----");
  vm.runInContext(modelSource + thinkingSource + reliabilitySource, context);
  vm.runInContext("globalThis.askHosted = hostedAiJson; globalThis.askPersonalGemini = personalGeminiJson; globalThis.askPersonalOpenAi = personalOpenAiJson;", context);
  return { context, hosted, personalGemini, personalOpenAi };
}

function fakeRequest(body) {
  return { async *[Symbol.asyncIterator]() { yield Buffer.from(JSON.stringify(body)); } };
}

function fakeResponse() {
  return { status: 0, headers: null, body: "", writeHead(status, headers) { this.status = status; this.headers = headers; }, end(body = "") { this.body = String(body); } };
}

function serverProxyRuntime() {
  const forwarded = [];
  const context = vm.createContext({
    Buffer,
    MAX_BODY: 24 * 1024 * 1024,
    console,
    process: { env: { GEMINI_API_KEY: "test-gemini", OPENAI_API_KEY: "test-openai" } },
    fetch: async (url, options) => {
      forwarded.push({ url: String(url), options, body: JSON.parse(options.body) });
      return {
        status: 200,
        headers: { get: name => name.toLowerCase() === "content-type" ? "application/json" : null },
        text: async () => JSON.stringify({ ok: true })
      };
    }
  });
  const source = between(server, "function sendJson(res, status, value)", "function apiStatus(res)");
  vm.runInContext(source + "\nglobalThis.forwardGemini = proxyGemini; globalThis.forwardOpenAi = proxyOpenAI;", context);
  return { context, forwarded };
}

const results = [];
async function check(name, fn) {
  try { await fn(); results.push({ name, ok: true }); console.log(`PASS ${name}`); }
  catch (error) { results.push({ name, ok: false, error }); console.error(`FAIL ${name}: ${error.stack || error.message}`); }
}

await check("Existing MathPrint Markdown path preserves inline/display math and code boundaries", async () => {
  const context = vm.createContext({
    escapeHtml: value => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\"/g, "&quot;")
  });
  const baseRenderer = between(app, "function aiInlineMarkdown(text='')", "function setAiProgress(");
  const mathRenderer = between(app, "const _renderAiMarkdownV238=renderAiMarkdown;", "/* Watch only newly inserted AI result containers");
  vm.runInContext(baseRenderer + mathRenderer + "\nglobalThis.renderMathMarkdown = renderAiMarkdown;", context);
  const markdown = [
    "Inline $C_n H_{2n}$, \\(x^2\\), $\\text{RO}$, $\\frac{a}{b}$, and $\\alpha$.",
    "",
    "$$E=mc^2$$",
    "",
    "\\[y=x^3\\]",
    "",
    "```text",
    "$literal_code$ and $$literal_display_code$$",
    "```"
  ].join("\n");
  const html = context.renderMathMarkdown(markdown);
  assert.match(html, /\$C_n H_\{2n\}\$/);
  assert.match(html, /\\\(x\^2\\\)/);
  assert.match(html, /\\text\{RO\}/);
  assert.match(html, /\\frac\{a\}\{b\}/);
  assert.match(html, /\\alpha/);
  assert.match(html, /class="ai-math-display"[^>]*>\$\$E=mc\^2\$\$/);
  assert.match(html, /class="ai-math-display"[^>]*>\\\[y=x\^3\\\]/);
  assert.match(html, /<pre><code data-lang="text">[\s\S]*\$literal_code\$[\s\S]*\$\$literal_display_code\$\$[\s\S]*<\/code><\/pre>/);
  assert.match(app, /skipHtmlTags:\['script','noscript','style','textarea','pre','code'\]/);
});

await check("Hosted Gemini client and server forward Thinking Level at request.generationConfig", async () => {
  const runtime = providerRuntime({
    "pdfstudio-gemini-thinking-levels": JSON.stringify({ "gemini-3.7-flash": "high", "gemini-3.5-flash-lite": "minimal" })
  });
  await runtime.context.askHosted("gemini", { model: "gemini-3.7-flash", request: { contents: [{ parts: [{ text: "test" }] }] } }, new AbortController().signal);
  const envelope = runtime.hosted[0].payload;
  assert.equal(envelope.generationConfig, undefined);
  assert.equal(envelope.request.generationConfig.thinkingConfig.thinkingLevel, "HIGH");

  const proxy = serverProxyRuntime();
  await proxy.context.forwardGemini(fakeRequest(envelope), fakeResponse());
  assert.equal(proxy.forwarded.length, 1);
  assert.equal(proxy.forwarded[0].body.generationConfig.thinkingConfig.thinkingLevel, "HIGH");
  assert.equal(JSON.stringify(proxy.forwarded[0].body.contents), JSON.stringify(envelope.request.contents));
});

await check("Gemini Model Default and unsupported models send no thinking field", async () => {
  const runtime = providerRuntime({
    "pdfstudio-gemini-thinking-levels": JSON.stringify({ "gemini-2.5-flash": "default", "gemini-3.6-flash": "high" })
  });
  await runtime.context.askHosted("gemini", { model: "gemini-2.5-flash", request: { contents: [] } }, new AbortController().signal);
  await runtime.context.askHosted("gemini", { model: "gemini-3.6-flash", request: { contents: [] } }, new AbortController().signal);
  assert.equal(runtime.hosted[0].payload.request.generationConfig, undefined);
  assert.equal(runtime.hosted[1].payload.request.generationConfig, undefined);
});

await check("Personal Gemini request receives the selected Thinking Level directly", async () => {
  const runtime = providerRuntime({ "pdfstudio-gemini-thinking-levels": JSON.stringify({ "gemini-3.5-flash-lite": "minimal" }) });
  await runtime.context.askPersonalGemini("gemini-3.5-flash-lite", { contents: [] }, new AbortController().signal);
  assert.equal(runtime.personalGemini[0].payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
});

await check("OpenAI hosted and personal Responses requests use provider-appropriate reasoning.effort", async () => {
  const runtime = providerRuntime({ "pdfstudio-openai-reasoning-levels": JSON.stringify({ "gpt-5.6": "high", "gpt-5.4": "low" }) });
  await runtime.context.askHosted("openai", { model: "gpt-5.6", request: { model: "gpt-5.6", input: [] } }, new AbortController().signal);
  await runtime.context.askPersonalOpenAi({ model: "gpt-5.4", input: [] }, new AbortController().signal);
  assert.equal(runtime.hosted[0].payload.request.reasoning.effort, "high");
  assert.equal(runtime.hosted[0].payload.thinkingConfig, undefined);
  assert.equal(runtime.personalOpenAi[0].reasoning.effort, "low");

  const proxy = serverProxyRuntime();
  await proxy.context.forwardOpenAi(fakeRequest(runtime.hosted[0].payload), fakeResponse());
  assert.equal(proxy.forwarded[0].body.reasoning.effort, "high");
  assert.match(proxy.forwarded[0].url, /api\.openai\.com\/v1\/responses$/);
});

await check("OpenAI Model Default and unsupported models omit reasoning", async () => {
  const runtime = providerRuntime({ "pdfstudio-openai-reasoning-levels": JSON.stringify({ "gpt-5.6": "default", "unknown-model": "high" }) });
  await runtime.context.askHosted("openai", { model: "gpt-5.6", request: { model: "gpt-5.6", input: [] } }, new AbortController().signal);
  await runtime.context.askHosted("openai", { model: "unknown-model", request: { model: "unknown-model", input: [] } }, new AbortController().signal);
  assert.equal(runtime.hosted[0].payload.request.reasoning, undefined);
  assert.equal(runtime.hosted[1].payload.request.reasoning, undefined);
});

const failed = results.filter(result => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} executable M3.13 MathPrint / provider-envelope checks passed.`);
if (failed.length) process.exitCode = 1;
