import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import vm from "node:vm";

const bundleArgIndex = process.argv.indexOf("--bundle");
const bundlePath =
  bundleArgIndex > 0 && process.argv[bundleArgIndex + 1]
    ? resolve(process.argv[bundleArgIndex + 1])
    : resolve("../src/main/assets/pi/host.js");

const pkg = JSON.parse(readFileSync(resolve("node_modules/@earendil-works/pi-agent-core/package.json"), "utf8"));
const code = readFileSync(bundlePath, "utf8");

assert.ok(code.length > 10_000, `Expected non-trivial host.js bundle, got ${code.length} bytes`);
assert.ok(code.includes("ZaiHost"), "Bundle must contain ZaiHost global marker");

const messages = [];
const waiters = [];

function waitForMessage(predicate, timeoutMs = 4000) {
  const existingIdx = messages.findIndex(predicate);
  if (existingIdx >= 0) {
    const [hit] = messages.splice(existingIdx, 1);
    return Promise.resolve(hit);
  }
  return new Promise((resolvePromise, rejectPromise) => {
    const timer = setTimeout(() => {
      rejectPromise(new Error(`Timed out waiting for bridge message after ${timeoutMs}ms`));
    }, timeoutMs);
    waiters.push({
      predicate,
      resolve(msg) {
        clearTimeout(timer);
        resolvePromise(msg);
      },
    });
  });
}

const sandbox = {
  console,
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  queueMicrotask,
  URL,
  URLSearchParams,
  TextEncoder,
  TextDecoder,
  AbortController,
  AbortSignal,
  DOMException,
  Headers,
  Request,
  Response,
  fetch: globalThis.fetch,
  ReadableStream,
  TransformStream,
  WritableStream,
  Blob,
  atob: globalThis.atob,
  btoa: globalThis.btoa,
  structuredClone: globalThis.structuredClone,
  performance: globalThis.performance,
  crypto: webcrypto,
  ZaiBridge: {
    postMessage(raw) {
      const msg = JSON.parse(raw);
      const idx = waiters.findIndex((w) => w.predicate(msg));
      if (idx >= 0) {
        const [waiter] = waiters.splice(idx, 1);
        waiter.resolve(msg);
      } else {
        messages.push(msg);
      }
    },
  },
};
sandbox.globalThis = sandbox;
sandbox.window = sandbox;
sandbox.self = sandbox;

const context = vm.createContext(sandbox);
const script = new vm.Script(code, { filename: "host.js" });
script.runInContext(context);

// 1. Verify ready event & bridgeVersion lock
const readyMsg = await waitForMessage((m) => m.type === "ready");
assert.equal(readyMsg.pi, pkg.version, `ready.pi should match installed pi version (${pkg.version})`);
assert.equal(readyMsg.bridgeVersion, 1, "ready.bridgeVersion must equal 1");

// 2. Verify ZaiHost surface
const zaiHost = sandbox.ZaiHost;
assert.ok(zaiHost && typeof zaiHost === "object", "window.ZaiHost must be registered");
for (const fn of [
  "init",
  "status",
  "syncCustomProviders",
  "syncSubscriptionModels",
  "lookupModels",
  "configure",
  "prompt",
  "abort",
  "dispose",
  "login",
  "cancelLogin",
  "logout",
  "refreshQuota",
  "consumeResetCredit",
  "compact",
]) {
  assert.equal(typeof zaiHost[fn], "function", `ZaiHost.${fn} must be a function`);
}

// 3. Init without custom subscription models and inspect baseline built-in codex models
zaiHost.init(
  JSON.stringify({
    deviceId: "11111111-2222-4333-8444-555555555555",
    customProviders: [],
    customKeys: {},
    customSubscriptionModels: {},
  }),
);
const baseStatus = await waitForMessage((m) => m.type === "status");
const baseCodex = baseStatus.providers.find((p) => p.id === "openai-codex");
assert.ok(baseCodex, "openai-codex provider must be present");
assert.ok(baseCodex.models.length > 0, "openai-codex models list must be non-empty");

const astra63 = baseCodex.models.find((m) => m.id === "gpt-6.3-astra");
if (pkg.version === "1.10.0" || process.argv.includes("--require-gpt-6.3-astra")) {
  assert.ok(astra63, "openai-codex catalog must include gpt-6.3-astra");
  assert.ok(astra63.input.includes("image"), "gpt-6.3-astra must support image input");
  assert.ok(astra63.thinkingLevels.includes("xhigh"), "gpt-6.3-astra must support xhigh thinking");
  assert.ok(astra63.thinkingLevels.includes("max"), "gpt-6.3-astra must support max thinking");
}

const newestAstra = baseCodex.models.find((m) => /(?:^|[-_./])astra(?:$|[-_./0-9])/i.test(m.id)) ?? baseCodex.models[0];
const newestSol = baseCodex.models.find((m) => /(?:^|[-_./])sol(?:$|[-_./0-9])/i.test(m.id)) ?? baseCodex.models[0];
const existingFirstId = baseCodex.models[0].id;

// 4. Sync custom subscription models (duplicate built-in + astra family + sol family + unknown family fallback)
zaiHost.syncSubscriptionModels(
  JSON.stringify({
    models: {
      "openai-codex": [
        existingFirstId,  // already built-in: must not duplicate
        "gpt-9.9-astra",  // should clone newest astra model
        "gpt-9.9-sol",    // should clone newest sol model
        "gpt-9.9-frontier", // unknown family: fallback to newest built-in model
      ],
    },
  }),
);
const customStatus = await waitForMessage((m) => m.type === "status");
const customCodex = customStatus.providers.find((p) => p.id === "openai-codex");
assert.equal(
  customCodex.models.filter((m) => m.id === existingFirstId).length,
  1,
  "Built-in model ID must not be duplicated",
);
assert.equal(
  customCodex.models.length,
  baseCodex.models.length + 3,
  "Exactly 3 new custom subscription models should be added",
);

const astraClone = customCodex.models.find((m) => m.id === "gpt-9.9-astra");
assert.ok(astraClone, "gpt-9.9-astra must be registered");
assert.equal(astraClone.contextWindow, newestAstra.contextWindow, "gpt-9.9-astra should inherit astra contextWindow");
assert.deepEqual(astraClone.thinkingLevels, newestAstra.thinkingLevels, "gpt-9.9-astra should inherit astra thinkingLevels");
assert.deepEqual(astraClone.input, newestAstra.input, "gpt-9.9-astra should inherit astra input modalities");

const solClone = customCodex.models.find((m) => m.id === "gpt-9.9-sol");
assert.ok(solClone, "gpt-9.9-sol must be registered");
assert.equal(solClone.contextWindow, newestSol.contextWindow, "gpt-9.9-sol should clone newest sol contextWindow");

const frontierClone = customCodex.models.find((m) => m.id === "gpt-9.9-frontier");
assert.ok(frontierClone, "gpt-9.9-frontier fallback model must be registered");
assert.equal(frontierClone.contextWindow, baseCodex.models[0].contextWindow, "Fallback should clone newest model");

// 5. Configure a session using the cloned custom subscription model
zaiHost.configure(
  JSON.stringify({
    session: "smoke_session",
    provider: "openai-codex",
    modelId: "gpt-9.9-astra",
    thinkingLevel: "max",
    systemPrompt: "Smoke test",
    toolSpecs: [],
  }),
);
const configured = await waitForMessage((m) => m.type === "configured" && m.session === "smoke_session");
assert.equal(configured.provider, "openai-codex");
assert.equal(configured.model, "gpt-9.9-astra");
assert.equal(configured.supportsImages, newestAstra.input.includes("image"));

// 6. Remove custom subscription models and verify clean restoration
zaiHost.syncSubscriptionModels(JSON.stringify({ models: {} }));
const restoredStatus = await waitForMessage((m) => m.type === "status");
const restoredCodex = restoredStatus.providers.find((p) => p.id === "openai-codex");
assert.equal(
  restoredCodex.models.length,
  baseCodex.models.length,
  "Clearing custom subscription models must restore exact built-in catalog",
);

console.log(
  JSON.stringify(
    {
      ok: true,
      bundlePath,
      bundleBytes: Buffer.byteLength(code, "utf8"),
      piVersion: readyMsg.pi,
      bridgeVersion: readyMsg.bridgeVersion,
      codexModels: baseCodex.models.map((m) => m.id),
      gpt63AstraThinkingLevels: astra63?.thinkingLevels ?? null,
      customClonedVerified: ["gpt-9.9-astra", "gpt-9.9-sol", "gpt-9.9-frontier"],
    },
    null,
    2,
  ),
);
