import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import { webcrypto } from "node:crypto";

const appPath = new URL("../www/assets/app.js", import.meta.url);
const chatPath = new URL("../www/assets/document-chat.js", import.meta.url);
const swPath = new URL("../www/service-worker.js", import.meta.url);
const buildPath = new URL("../www/assets/build-info.js", import.meta.url);
const storagePath = new URL("../www/assets/document-intelligence-storage.js", import.meta.url);
const app = fs.readFileSync(appPath, "utf8");
const chat = fs.readFileSync(chatPath, "utf8");
const sw = fs.readFileSync(swPath, "utf8");
const buildInfo = fs.readFileSync(buildPath, "utf8");
const storageModule = fs.readFileSync(storagePath, "utf8");

const oldSettingsBinding = "bind('settingsBtn','click',openSettings);";
const newSettingsBinding = "bind('settingsBtn','click',()=>openSettings());";

function sourceBetween(start, end) {
  const from = app.indexOf(start);
  assert.notEqual(from, -1, `Missing source marker: ${start}`);
  const to = app.indexOf(end, from);
  assert.notEqual(to, -1, `Missing source marker: ${end}`);
  return app.slice(from, to);
}

function optionValue(html) {
  return html.match(/<option\s+value="([^"]+)"[^>]*\sselected(?:="[^"]*")?[^>]*>/i)?.[1]
    || html.match(/<option\s+value="([^"]+)"/i)?.[1]
    || "";
}

class FakeElement {
  constructor(tagName, ownerDocument) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.dataset = {};
    this.style = {};
    this.className = "";
    this.textContent = "";
    this.value = "";
    this.checked = false;
    this.onclick = null;
    this.listeners = new Map();
    this._id = "";
    this._innerHTML = "";
  }

  set id(value) {
    this._id = String(value || "");
    if (this._id) this.ownerDocument.register(this);
  }

  get id() {
    return this._id;
  }

  set innerHTML(value) {
    this._innerHTML = String(value || "");
    if (this.tagName === "SELECT") this.value = optionValue(this._innerHTML);
    this.ownerDocument.registerMarkup(this, this._innerHTML);
  }

  get innerHTML() {
    return this._innerHTML;
  }

  appendChild(child) {
    if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(item => item !== child);
    this.children.push(child);
    child.parentNode = this;
    if (child.id) this.ownerDocument.register(child);
    return child;
  }

  insertBefore(child, anchor) {
    if (child.parentNode) child.parentNode.children = child.parentNode.children.filter(item => item !== child);
    const index = anchor ? this.children.indexOf(anchor) : -1;
    if (index >= 0) this.children.splice(index, 0, child); else this.children.push(child);
    child.parentNode = this;
    if (child.id) this.ownerDocument.register(child);
    return child;
  }

  get nextSibling() {
    if (!this.parentNode) return null;
    const index = this.parentNode.children.indexOf(this);
    return index >= 0 ? this.parentNode.children[index + 1] || null : null;
  }

  get firstChild() {
    return this.children[0] || null;
  }

  querySelector(selector) {
    return this.ownerDocument.querySelector(selector);
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }

  dispatch(type) {
    for (const handler of this.listeners.get(type) || []) handler({ currentTarget: this, target: this });
  }

  click() {
    for (const handler of this.listeners.get("click") || []) handler({ currentTarget: this, target: this });
    if (typeof this.onclick === "function") this.onclick({ currentTarget: this, target: this });
  }
}

class FakeDocument {
  constructor() {
    this.elements = new Map();
    this.selectors = new Map();
    this.settingsButton = new FakeElement("button", this);
    this.settingsButton.id = "settingsBtn";
  }

  register(element) {
    if (element.id) this.elements.set(element.id, element);
  }

  createElement(tagName) {
    return new FakeElement(tagName, this);
  }

  getElementById(id) {
    return this.elements.get(id) || null;
  }

  querySelector(selector) {
    if (selector.startsWith("#")) return this.getElementById(selector.slice(1));
    return this.selectors.get(selector) || null;
  }

  querySelectorAll(selector) {
    if (selector === "#modalRoot [data-modal-val]") return this.saveButton ? [this.saveButton] : [];
    return [];
  }

  registerMarkup(parent, html) {
    const buttonPattern = /<button\b([^>]*)>([\s\S]*?)<\/button>/gi;
    for (const match of html.matchAll(buttonPattern)) {
      const attrs = match[1];
      const id = attrs.match(/\bid="([^"]+)"/i)?.[1];
      if (!id) continue;
      const button = new FakeElement("button", this);
      button.id = id;
      button.textContent = match[2].replace(/<[^>]*>/g, "");
      parent.appendChild(button);
    }

    const inputPattern = /<input\b([^>]*)>/gi;
    for (const match of html.matchAll(inputPattern)) {
      const attrs = match[1];
      const id = attrs.match(/\bid="([^"]+)"/i)?.[1];
      if (!id) continue;
      const input = new FakeElement("input", this);
      input.id = id;
      input.checked = /\bchecked\b/i.test(attrs);
      parent.appendChild(input);
    }

    const selectPattern = /<select\b([^>]*)>([\s\S]*?)<\/select>/gi;
    for (const match of html.matchAll(selectPattern)) {
      const attrs = match[1];
      const select = new FakeElement("select", this);
      const id = attrs.match(/\bid="([^"]+)"/i)?.[1];
      if (id) select.id = id;
      select.className = attrs.match(/\bclass="([^"]+)"/i)?.[1] || "";
      const model = attrs.match(/\bdata-model="([^"]+)"/i)?.[1];
      if (model) select.dataset.model = model;
      select._innerHTML = match[2];
      select.value = optionValue(match[2]);
      parent.appendChild(select);
    }
  }

  preparePreferences(state) {
    this.elements = new Map([["settingsBtn", this.settingsButton]]);
    this.selectors = new Map();
    const viewGrid = this.createElement("div");
    const aiGrid = this.createElement("div");
    const aiBody = this.createElement("div");
    const advancedBody = this.createElement("div");
    const generalPane = this.createElement("div");
    const storagePane = this.createElement("div");
    this.selectors.set('[data-pref-pane="view"] .pref-grid', viewGrid);
    this.selectors.set('[data-pref-pane="ai"] .pref-section:nth-child(2) .pref-grid', aiGrid);
    this.selectors.set('[data-pref-pane="ai"] .pref-section:nth-child(2) .pref-section-body', aiBody);
    this.selectors.set('[data-pref-pane="advanced"] .pref-section .pref-section-body', advancedBody);
    this.selectors.set('[data-pref-pane="general"]', generalPane);
    this.selectors.set('[data-pref-pane="storage"]', storagePane);

    for (const [id, label] of [
      ["setAiProvider", "Default AI provider"],
      ["setGeminiAccess", "Gemini access"],
      ["setGeminiModel", "Gemini model"],
      ["setGeminiKey", "Personal Gemini fallback key"],
      ["setOpenAiAccess", "OpenAI access"],
      ["setOpenAiModel", "OpenAI model"],
      ["setOpenAiKey", "Personal OpenAI fallback key"]
    ]) {
      const control = this.createElement("select");
      control.id = id;
      control.textContent = label;
      if (id === "setGeminiModel") control.value = state.geminiModel;
      if (id === "setOpenAiModel") control.value = state.openaiModel;
      aiGrid.appendChild(control);
    }

    this.saveButton = this.createElement("button");
    this.saveButton.textContent = "Save Preferences";
    this.saveButton.dataset.modalVal = "save";
    this.saveButton.onclick = () => {};
    return { viewGrid, aiGrid, aiBody, advancedBody, generalPane, storagePane };
  }
}

function makeStorage(seed = {}) {
  const data = new Map(Object.entries(seed));
  return {
    data,
    get(key, fallback = "") { return data.has(key) ? data.get(key) : fallback; },
    set(key, value) { data.set(key, String(value)); return true; },
    remove(key) { data.delete(key); return true; }
  };
}

const thinkingSource = sourceBetween(
  "  // ----- 2. Per-Model Gemini Thinking Level Settings & Capabilities -----",
  "  // ----- 3. Gemini Retry, Fallback Reliability & Error Categorization -----"
);
const reliabilitySource = sourceBetween(
  "  function sanitizeModelId(val)",
  "  // ----- 5. Unified Background AI Job Manager -----"
);
const modelsSource = sourceBetween("const GEMINI_MODELS=[", "function modelOptions(list,current)");
const settingsUpgradeSource = sourceBetween(
  "  const _openSettingsBase = openSettings;",
  "  // ----- 10. Smoke Tests & Regression Invariant Checks -----"
);

function createContext(storage, document = new FakeDocument(), bases = {}) {
  const state = {
    geminiModel: storage.get("pdfstudio-gemini-model", "gemini-3.7-flash"),
    openaiModel: storage.get("pdfstudio-openai-model", "gpt-5.6"),
    geminiFallbackModel: "gemini-2.5-flash",
    allowCrossProviderFallback: true,
    largeDocSetting: "auto"
  };
  const context = vm.createContext({
    console,
    document,
    state,
    safeStorage: storage,
    safeJsonGet(key, fallback) {
      try {
        const raw = storage.get(key, "");
        return raw ? (JSON.parse(raw) ?? fallback) : fallback;
      } catch {
        return fallback;
      }
    },
    setTimeout,
    clearTimeout,
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    ArrayBuffer,
    Blob,
    Response,
    CompressionStream,
    DecompressionStream,
    URLSearchParams,
    navigator: { clipboard: { async writeText() {} }, storage: { async estimate() { return { usage: 100, quota: 1000 }; } } },
    confirm: () => true,
    hostedAiJson: bases.hostedAiJson || (async () => ({ ok: true })),
    personalGeminiJson: bases.personalGeminiJson || (async () => ({ ok: true })),
    personalOpenAiJson: bases.personalOpenAiJson || (async () => ({ ok: true })),
    updateAiJob() {},
    updateLargeDocModeStatus() {},
    openDocIntelligenceDiagnosticsModal() {},
    showDesktopFileHandlingDiagnosticDialogV300() {},
    escapeHtml(value) {
      return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
    },
    $: selector => document.querySelector(selector),
    $$: selector => document.querySelectorAll(selector)
  });
  vm.runInContext(modelsSource + thinkingSource + reliabilitySource, context);
  return { context, state, document };
}

function extractSettingsHandlerExpression() {
  const match = app.match(/bind\('settingsBtn','click',([\s\S]*?)\);bind\('exportBtn','click'/);
  assert.ok(match, "Could not find the real settings-button binding");
  return match[1];
}

async function openViaRealGear(storage, handlerExpression = extractSettingsHandlerExpression()) {
  const runtime = createContext(storage);
  const { context, document } = runtime;
  context.openSettings = function basePreferencesRenderer() {
    document.preparePreferences(runtime.state);
    document.saveButton.onclick = () => {
      runtime.state.geminiModel = document.getElementById("setGeminiModel").value;
      runtime.state.openaiModel = document.getElementById("setOpenAiModel").value;
      storage.set("pdfstudio-gemini-model", runtime.state.geminiModel);
      storage.set("pdfstudio-openai-model", runtime.state.openaiModel);
    };
    return document;
  };

  // Match application order: wireUi captures/creates its handler before the final M3 wrapper is installed.
  vm.runInContext(`globalThis.__settingsHandler = (${handlerExpression});`, context);
  document.settingsButton.addEventListener("click", context.__settingsHandler);
  vm.runInContext(settingsUpgradeSource, context);
  vm.runInContext(buildInfo, context);
  vm.runInContext(storageModule, context);
  document.settingsButton.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  return runtime;
}

const tests = [];
async function test(name, fn) {
  try {
    await fn();
    tests.push({ name, ok: true });
    console.log(`PASS ${name}`);
  } catch (error) {
    tests.push({ name, ok: false, error });
    console.error(`FAIL ${name}: ${error.message}`);
  }
}

await test("Settings gear resolves the final Preferences renderer at invocation time", async () => {
  assert.equal(extractSettingsHandlerExpression().replace(/\s+/g, ""), "()=>openSettings()");
  const { document } = await openViaRealGear(makeStorage());
  assert.ok(document.getElementById("setGeminiFallbackModel"));
  assert.ok(document.getElementById("setCrossProviderFallback"));
  assert.ok(document.getElementById("setGeminiThinkingLevel"));
  assert.ok(document.getElementById("setOpenAiReasoningLevel"));
  assert.ok(document.getElementById("pdfStudioAboutM315"));
  assert.ok(document.getElementById("openDocIntelStorageManager"));
});

await test("Regression harness detects the obsolete captured-renderer failure mode", async () => {
  const { document } = await openViaRealGear(makeStorage(), "openSettings");
  assert.equal(document.getElementById("setGeminiFallbackModel"), null);
  assert.equal(document.getElementById("setCrossProviderFallback"), null);
  assert.equal(document.getElementById("setGeminiThinkingLevel"), null);
  assert.equal(document.getElementById("setOpenAiReasoningLevel"), null);
});

await test("Rendered AI Preferences include existing and newly augmented controls", async () => {
  for (const text of [
    "Default AI provider", "Gemini access", "Gemini model", "Personal Gemini fallback key",
    "OpenAI access", "OpenAI model", "Personal OpenAI fallback key"
  ]) assert.ok(app.includes(text), `Current Preferences source lost ${text}`);
  const { document } = await openViaRealGear(makeStorage());
  for (const id of [
    "setAiProvider", "setGeminiAccess", "setGeminiModel", "setGeminiKey",
    "setGeminiFallbackModel", "setCrossProviderFallback", "setGeminiThinkingLevel",
    "setOpenAiAccess", "setOpenAiModel", "setOpenAiKey", "setOpenAiReasoningLevel"
  ]) assert.ok(document.getElementById(id), `Missing rendered control #${id}`);
  assert.equal(document.getElementById("prefThinkingLevelsCard"), null);
});

await test("Current Gemini/OpenAI controls refresh by model and persist through Save, reopen, and reload", async () => {
  const storage = makeStorage();
  let runtime = await openViaRealGear(storage);
  const geminiModel = runtime.document.getElementById("setGeminiModel");
  const geminiLevel = runtime.document.getElementById("setGeminiThinkingLevel");
  geminiModel.value = "gemini-3.7-flash"; geminiModel.dispatch("change");
  assert.match(geminiLevel.innerHTML, /value="high"/);
  assert.doesNotMatch(geminiLevel.innerHTML, /value="minimal"/);
  geminiLevel.value = "high"; geminiLevel.dispatch("change");
  geminiModel.value = "gemini-3.5-flash-lite"; geminiModel.dispatch("change");
  assert.match(geminiLevel.innerHTML, /value="minimal"/);
  geminiLevel.value = "minimal"; geminiLevel.dispatch("change");
  geminiModel.value = "gemini-3.7-flash"; geminiModel.dispatch("change");
  assert.equal(geminiLevel.value, "high");
  geminiModel.value = "gemini-3.6-flash"; geminiModel.dispatch("change");
  assert.equal(geminiLevel.value, "default");
  assert.equal(geminiLevel.disabled, true);
  geminiModel.value = "gemini-3.7-flash"; geminiModel.dispatch("change");
  assert.equal(geminiLevel.value, "high");
  geminiModel.value = "gemini-3.5-flash-lite"; geminiModel.dispatch("change");

  const openAiModel = runtime.document.getElementById("setOpenAiModel");
  const openAiLevel = runtime.document.getElementById("setOpenAiReasoningLevel");
  openAiModel.value = "gpt-5.6"; openAiModel.dispatch("change");
  openAiLevel.value = "high"; openAiLevel.dispatch("change");
  openAiModel.value = "gpt-5.4"; openAiModel.dispatch("change");
  openAiLevel.value = "low"; openAiLevel.dispatch("change");
  openAiModel.value = "gpt-5.6"; openAiModel.dispatch("change");
  assert.equal(openAiLevel.value, "high");
  openAiModel.value = "gpt-5.4"; openAiModel.dispatch("change");
  runtime.document.saveButton.click();
  assert.equal(JSON.parse(storage.get("pdfstudio-gemini-thinking-levels"))["gemini-3.7-flash"], "high");
  assert.equal(JSON.parse(storage.get("pdfstudio-gemini-thinking-levels"))["gemini-3.5-flash-lite"], "minimal");
  assert.equal(JSON.parse(storage.get("pdfstudio-openai-reasoning-levels"))["gpt-5.6"], "high");
  assert.equal(JSON.parse(storage.get("pdfstudio-openai-reasoning-levels"))["gpt-5.4"], "low");

  runtime.document.settingsButton.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(runtime.document.getElementById("setGeminiModel").value, "gemini-3.5-flash-lite");
  assert.equal(runtime.document.getElementById("setGeminiThinkingLevel").value, "minimal");
  assert.equal(runtime.document.getElementById("setOpenAiModel").value, "gpt-5.4");
  assert.equal(runtime.document.getElementById("setOpenAiReasoningLevel").value, "low");

  runtime = await openViaRealGear(storage);
  assert.equal(runtime.document.getElementById("setGeminiModel").value, "gemini-3.5-flash-lite");
  assert.equal(runtime.document.getElementById("setGeminiThinkingLevel").value, "minimal");
  assert.equal(runtime.document.getElementById("setOpenAiModel").value, "gpt-5.4");
  assert.equal(runtime.document.getElementById("setOpenAiReasoningLevel").value, "low");
});

await test("Hosted Gemini requests receive default, minimal, medium, high, and model-specific settings", async () => {
  const storage = makeStorage({
    "pdfstudio-gemini-thinking-levels": JSON.stringify({
      "gemini-3.7-flash": "high",
      "gemini-3.5-flash-lite": "minimal",
      "gemini-2.5-pro": "medium",
      "gemini-2.5-flash": "default"
    })
  });
  const captures = [];
  const dedicated = createContext(storage, new FakeDocument(), {
    hostedAiJson: async (endpoint, payload) => { captures.push({ endpoint, payload }); return { ok: true }; }
  }).context;
  vm.runInContext("globalThis.__askHosted = hostedAiJson;", dedicated);

  for (const model of ["gemini-2.5-flash", "gemini-3.5-flash-lite", "gemini-2.5-pro", "gemini-3.7-flash"]) {
    await dedicated.__askHosted("gemini", { model, request: { contents: [{ parts: [{ text: "test" }] }] } }, new AbortController().signal);
  }
  assert.equal(captures[0].payload.request.generationConfig?.thinkingConfig, undefined);
  assert.equal(captures[1].payload.request.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
  assert.equal(captures[2].payload.request.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
  assert.equal(captures[3].payload.request.generationConfig.thinkingConfig.thinkingLevel, "HIGH");
  assert.equal(captures[3].payload.generationConfig, undefined);
});

await test("Personal Gemini requests use the same saved Thinking Level configuration", async () => {
  const storage = makeStorage({
    "pdfstudio-gemini-thinking-levels": JSON.stringify({
      "gemini-3.7-flash": "low",
      "gemini-3.5-flash-lite": "minimal",
      "gemini-2.5-pro": "medium",
      "gemini-2.5-flash": "high"
    })
  });
  const captures = [];
  const dedicated = createContext(storage, new FakeDocument(), {
    personalGeminiJson: async (model, payload) => { captures.push({ model, payload }); return { ok: true }; }
  }).context;
  vm.runInContext("globalThis.__askPersonal = personalGeminiJson;", dedicated);
  await dedicated.__askPersonal("gemini-3.7-flash", { prompt: "first" }, new AbortController().signal);
  await dedicated.__askPersonal("gemini-2.5-pro", { prompt: "second" }, new AbortController().signal);
  assert.equal(captures[0].payload.generationConfig.thinkingConfig.thinkingLevel, "LOW");
  assert.equal(captures[1].payload.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
});

await test("Model capability rules reject unsupported Gemini and OpenAI levels", async () => {
  const { context } = createContext(makeStorage());
  vm.runInContext("globalThis.__formatThinking = formatGeminiThinkingPayload; globalThis.__formatReasoning = formatOpenAiReasoningPayload;", context);
  assert.equal(context.__formatThinking("gemini-3.7-flash", "minimal"), null);
  assert.equal(context.__formatThinking("gemini-2.5-pro", "minimal"), null);
  assert.equal(context.__formatThinking("gemini-3.5-flash-lite", "minimal").thinkingConfig.thinkingLevel, "MINIMAL");
  assert.equal(context.__formatThinking("gemini-3.6-flash", "high"), null);
  assert.equal(context.__formatReasoning("unknown-openai-model", "high"), null);
  assert.equal(context.__formatReasoning("gpt-5.6", "medium").reasoning.effort, "medium");
});

await test("Invocation-time binding remains and the obsolete permanent model catalog is removed", async () => {
  assert.ok(app.includes(newSettingsBinding));
  assert.ok(!app.includes(oldSettingsBinding));
  assert.ok(!app.includes('id = "prefThinkingLevelsCard"'));
  assert.ok(!app.includes('class="set-model-thinking"'));
});

await test("M3.21 shared cache identity and M1.0 chat schema invariants are preserved", async () => {
  assert.match(buildInfo, /pdf-studio-v3\.0-aistudio-m3\.21/);
  assert.match(sw, /PDF_STUDIO_BUILD\.cacheVersion/);
  assert.match(sw, /pathname\.startsWith\('\/api\/'\)/);
  assert.match(sw, /caches\.keys\(\)/);
  assert.match(sw, /caches\.match\('\.\/index\.html'\)/);
  assert.match(chat, /m1\.0/);
});

const failed = tests.filter(item => !item.ok);
console.log(`\n${tests.length - failed.length}/${tests.length} executable Preferences / Thinking Level checks passed.`);
if (failed.length) process.exitCode = 1;
