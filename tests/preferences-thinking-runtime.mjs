import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import vm from "node:vm";

const appPath = new URL("../www/assets/app.js", import.meta.url);
const chatPath = new URL("../www/assets/document-chat.js", import.meta.url);
const swPath = new URL("../www/service-worker.js", import.meta.url);
const app = fs.readFileSync(appPath, "utf8");
const chat = fs.readFileSync(chatPath, "utf8");
const sw = fs.readFileSync(swPath, "utf8");

const acceptedAppHash = "b404a440d9eca552663299acf976afc3dcec8f8a65e0012f1670c63592775aa4";
const acceptedChatHash = "8c9e3cb9c711928ce305b51a85b331e2d6269ac007b3cabf274082282f2f694d";
const oldSettingsBinding = "bind('settingsBtn','click',openSettings);";
const newSettingsBinding = "bind('settingsBtn','click',()=>openSettings());";

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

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
    this.children.push(child);
    child.parentNode = this;
    if (child.id) this.ownerDocument.register(child);
    return child;
  }

  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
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
    this.thinkingSelects = [];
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
    if (selector === ".set-model-thinking") {
      return [...this.thinkingSelects];
    }
    if (selector === "#modalRoot [data-modal-val]") return this.saveButton ? [this.saveButton] : [];
    return [];
  }

  registerMarkup(parent, html) {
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
      if (select.className.split(/\s+/).includes("set-model-thinking")) this.thinkingSelects.push(select);
      parent.appendChild(select);
    }
  }

  preparePreferences() {
    this.elements = new Map([["settingsBtn", this.settingsButton]]);
    this.selectors = new Map();
    this.thinkingSelects = [];
    const viewGrid = this.createElement("div");
    const aiGrid = this.createElement("div");
    const aiBody = this.createElement("div");
    const advancedBody = this.createElement("div");
    this.selectors.set('[data-pref-pane="view"] .pref-grid', viewGrid);
    this.selectors.set('[data-pref-pane="ai"] .pref-section:nth-child(2) .pref-grid', aiGrid);
    this.selectors.set('[data-pref-pane="ai"] .pref-section:nth-child(2) .pref-section-body', aiBody);
    this.selectors.set('[data-pref-pane="advanced"] .pref-section .pref-section-body', advancedBody);

    for (const [id, label] of [
      ["setAiProvider", "Default AI provider"],
      ["setGeminiAccess", "Gemini access"],
      ["setGeminiModel", "Gemini model"],
      ["setGeminiPersonalKey", "Personal Gemini fallback key"],
      ["setOpenAiAccess", "OpenAI access"],
      ["setOpenAiModel", "OpenAI model"],
      ["setOpenAiPersonalKey", "Personal OpenAI fallback key"]
    ]) {
      const control = this.createElement("select");
      control.id = id;
      control.textContent = label;
      aiGrid.appendChild(control);
    }

    this.saveButton = this.createElement("button");
    this.saveButton.textContent = "Save Preferences";
    this.saveButton.dataset.modalVal = "save";
    this.saveButton.onclick = () => {};
    return { viewGrid, aiGrid, aiBody, advancedBody };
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
const modelsSource = sourceBetween("const GEMINI_MODELS=[", "const OPENAI_MODELS=[");
const settingsUpgradeSource = sourceBetween(
  "  const _openSettingsBase = openSettings;",
  "  // ----- 10. Smoke Tests & Regression Invariant Checks -----"
);

function createContext(storage, document = new FakeDocument(), bases = {}) {
  const state = {
    geminiModel: "gemini-3.7-flash",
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
    hostedAiJson: bases.hostedAiJson || (async () => ({ ok: true })),
    personalGeminiJson: bases.personalGeminiJson || (async () => ({ ok: true })),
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
    document.preparePreferences();
    return document;
  };

  // Match application order: wireUi captures/creates its handler before the final M3 wrapper is installed.
  vm.runInContext(`globalThis.__settingsHandler = (${handlerExpression});`, context);
  document.settingsButton.addEventListener("click", context.__settingsHandler);
  vm.runInContext(settingsUpgradeSource, context);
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
  assert.ok(document.getElementById("prefThinkingLevelsCard"));
});

await test("Regression harness detects the obsolete captured-renderer failure mode", async () => {
  const { document } = await openViaRealGear(makeStorage(), "openSettings");
  assert.equal(document.getElementById("setGeminiFallbackModel"), null);
  assert.equal(document.getElementById("setCrossProviderFallback"), null);
  assert.equal(document.getElementById("prefThinkingLevelsCard"), null);
});

await test("Rendered AI Preferences include existing and newly augmented controls", async () => {
  for (const text of [
    "Default AI provider", "Gemini access", "Gemini model", "Personal Gemini fallback key",
    "OpenAI access", "OpenAI model", "Personal OpenAI fallback key"
  ]) assert.ok(app.includes(text), `Current Preferences source lost ${text}`);
  const { document } = await openViaRealGear(makeStorage());
  for (const id of [
    "setAiProvider", "setGeminiAccess", "setGeminiModel", "setGeminiPersonalKey",
    "setGeminiFallbackModel", "setCrossProviderFallback", "prefThinkingLevelsCard",
    "setOpenAiAccess", "setOpenAiModel", "setOpenAiPersonalKey"
  ]) assert.ok(document.getElementById(id), `Missing rendered control #${id}`);
  assert.equal(document.querySelectorAll(".set-model-thinking").length, 4);
});

await test("Per-model Thinking Levels persist through Save, reopen, and reload", async () => {
  const storage = makeStorage();
  let runtime = await openViaRealGear(storage);
  const selected = new Map([
    ["gemini-3.7-flash", "high"],
    ["gemini-3.5-flash-lite", "minimal"],
    ["gemini-2.5-pro", "medium"],
    ["gemini-2.5-flash", "low"]
  ]);
  for (const control of runtime.document.querySelectorAll(".set-model-thinking")) {
    control.value = selected.get(control.dataset.model);
  }
  runtime.document.saveButton.click();
  assert.deepEqual(JSON.parse(storage.get("pdfstudio-gemini-thinking-levels")), Object.fromEntries(selected));

  runtime.document.settingsButton.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.deepEqual(
    Object.fromEntries(runtime.document.querySelectorAll(".set-model-thinking").map(el => [el.dataset.model, el.value])),
    Object.fromEntries(selected)
  );

  runtime = await openViaRealGear(storage);
  assert.deepEqual(
    Object.fromEntries(runtime.document.querySelectorAll(".set-model-thinking").map(el => [el.dataset.model, el.value])),
    Object.fromEntries(selected)
  );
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
    await dedicated.__askHosted("/api/gemini", { model, prompt: "test" }, new AbortController().signal);
  }
  assert.equal(captures[0].payload.generationConfig?.thinkingConfig, undefined);
  assert.equal(captures[1].payload.generationConfig.thinkingConfig.thinkingLevel, "MINIMAL");
  assert.equal(captures[2].payload.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
  assert.equal(captures[3].payload.generationConfig.thinkingConfig.thinkingLevel, "HIGH");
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
  await dedicated.__askPersonal("gemini-3.7-flash", { prompt: "first" }, "key", new AbortController().signal);
  await dedicated.__askPersonal("gemini-2.5-pro", { prompt: "second" }, "key", new AbortController().signal);
  assert.equal(captures[0].payload.generationConfig.thinkingConfig.thinkingLevel, "LOW");
  assert.equal(captures[1].payload.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
});

await test("Model capability rules reject unsupported Thinking Levels", async () => {
  const { context } = createContext(makeStorage());
  vm.runInContext("globalThis.__formatThinking = formatGeminiThinkingPayload;", context);
  assert.equal(context.__formatThinking("gemini-3.7-flash", "minimal"), null);
  assert.equal(context.__formatThinking("gemini-2.5-pro", "minimal"), null);
  assert.equal(context.__formatThinking("gemini-3.5-flash-lite", "minimal").thinkingConfig.thinkingLevel, "MINIMAL");
});

await test("Only the intended app.js listener line differs from accepted M3.11 and (13)", async () => {
  assert.ok(app.includes(newSettingsBinding));
  assert.ok(!app.includes(oldSettingsBinding));
  assert.equal(sha256(app.replace(newSettingsBinding, oldSettingsBinding)), acceptedAppHash);
  assert.equal(sha256(chat), acceptedChatHash);
});

await test("M3.12 cache and M1.0 chat schema invariants are preserved", async () => {
  assert.match(sw, /pdf-studio-v3\.0-aistudio-m3\.12/);
  assert.match(sw, /pathname\.startsWith\('\/api\/'\)/);
  assert.match(sw, /caches\.keys\(\)/);
  assert.match(sw, /caches\.match\('\.\/index\.html'\)/);
  assert.match(chat, /m1\.0/);
});

const failed = tests.filter(item => !item.ok);
console.log(`\n${tests.length - failed.length}/${tests.length} executable Preferences / Thinking Level checks passed.`);
if (failed.length) process.exitCode = 1;
