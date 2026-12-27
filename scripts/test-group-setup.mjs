// node scripts/test-group-setup.mjs
// Run the real TypeScript with an in-memory IPC boundary. No native bridge,
// user profile, network client or browser storage is available to these modules.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";
import ts from "typescript";

const modules = new Map();
for (const id of [
  "../types", "./utils", "./tokenStatus", "./groupRestrictions", "./modelSelection", "./dshQuickPayload",
  "./workbuddyQuick", "./quickConfig", "./verifyQuickConfig", "./tokenKeyFingerprint", "./groupSetup",
]) {
  const file = new URL("../src/lib/" + id + ".ts", import.meta.url);
  const { outputText } = ts.transpileModule(readFileSync(file, "utf8"), {
    fileName: file.pathname,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  modules.set(id, new vm.Script("(function(exports, require) {" + outputText + "\n})", { filename: file.pathname }));
}

const targets = ["claude", "chatgpt", "cursor", "acciowork", "workbuddy", "dsh"];
const group = "团队 Pro";
const root = "https://api.bob-api.com/";
const key = "sk-offline-fixture";
const token = { id: 42, status: 1, name: "offline", group, key, user_id: 7, expired_time: 0, remain_quota: 1 };
const models = ["claude-sonnet-5-5", "deepseek-v4.1-flash", "glm-5.3", "gpt-5.6-sol"];
const routeKinds = {
  claude: ["aihelper-claude", "anthropic-messages"],
  codex: ["aihelper-codex", "openai-responses"],
  domestic: ["aihelper-cn", "openai-completions"],
};
const toolId = target => target === "dsh" ? "dsh-cn" : target;
const binding = target => "bound_token_" + toolId(target);

function classify(ids) {
  return ids.map(model => {
    const kind = model.startsWith("claude-") ? "claude" : model.startsWith("gpt-") ? "codex" : "domestic";
    return { model, kind, route: routeKinds[kind][0] };
  });
}

function fixture() {
  const state = {
    active: true, saved: {}, reads: {}, calls: [], events: [], storage: new Map(), timeline: [],
    onRead() {},
  };
  const save = (target, data) => {
    state.timeline.push("save:" + target);
    state.saved[target] = structuredClone({ config_exists: true, ...data });
  };
  const read = (target, initial) => {
    if (!state.saved[target]) return initial;
    const saved = structuredClone(state.saved[target]);
    const count = state.reads[target] = (state.reads[target] ?? 0) + 1;
    state.timeline.push("read:" + target);
    state.onRead(target, saved, count);
    return saved;
  };
  const start = (target, port) => {
    // Simulate a port conflict resolved by the bridge at startup.
    const actual = port + 1;
    Object.assign(state.saved[target], { bridge_port: actual, actual_port: actual, bridge_running: true });
    return actual;
  };
  const status = target => ({ is_running: true, port: state.saved[target].bridge_port });
  state.ipc = {
    getUserAvailableGroups: () => ["auto", group],
    getPricingData: () => ({ success: true, usable_group: { [group]: "共享" } }),
    ensureUserToken: () => token,
    fetchDshModels: () => [...models],
    setClaudeConfig: (base_url, api_key, model) => save("claude", { base_url, api_key, model }),
    getClaudeConfig: () => read("claude"),
    setCodexConfig: (base_url, api_key, model) => save("chatgpt", {
      base_url, api_key, model, requires_key_migration: false, requires_login_repair: false,
    }),
    getCodexConfig: () => read("chatgpt"),
    getAccioConfig: () => read("acciowork", { bridge_port: 8787, fallback_official: true }),
    setAccioConfig: data => save("acciowork", data),
    startAccioBridge: port => start("acciowork", port),
    getAccioBridgeStatus: () => status("acciowork"),
    getCursorConfig: () => read("cursor", { cursor_path: "/mock/Cursor.app", bridge_port: 8969 }),
    setCursorConfig: data => save("cursor", data),
    startCursorBridge: port => start("cursor", port),
    getCursorBridgeStatus: () => status("cursor"),
    patchCursorClient: (_path, port) => { state.patched = port; },
    getCursorPatchStatus: () => ({
      is_installed: true, is_patched: true, core_files_readable: true,
      current_bridge_target: "http://127.0.0.1:" + state.patched,
    }),
    syncWorkbuddyModels: ({ model, api_key, url }, extra) => {
      const written = [model, ...extra];
      save("workbuddy", {
        model, api_key, base_url: url.replace(/v1$/, ""), use_custom_protocol: false,
        configured_models: [
          ...written.map(id => ({ id, name: id, apiKey: api_key, vendor: "Custom", url, api: "openai-responses" })),
          { id: "native", vendor: "Builtin" },
        ],
      });
      return { written, removed: [], skipped: [] };
    },
    getWorkbuddyConfig: () => read("workbuddy"),
    classifyDshModels: classify,
    getDshConfig: () => read("dsh", { selected_profile: "desktop", routes: [] }),
    testClaudeStream: () => ({ success: true, message: "ok" }),
    testCodexStream: () => ({ success: true, message: "ok" }),
    testWorkbuddyStream: () => ({ success: true, message: "ok" }),
    setDshConfig: payload => {
      const { profile, api_key, base_url, default_model } = payload;
      const classified = classify(payload.models);
      const routes = Object.entries(routeKinds).map(([kind, [route, api]]) => ({
        kind, route, api, api_key, configured: true,
        key_ref: "AIHELPER_" + (kind === "domestic" ? "CN" : kind.toUpperCase()) + "_API_KEY",
        base_url: base_url + (kind === "claude" ? "" : "v1"),
        models: classified.filter(item => item.kind === kind).map(item => item.model),
      })).filter(route => route.models.length);
      const selected = classified.find(item => item.model === default_model);
      save("dsh", {
        selected_profile: profile, routes,
        default_model: { provider: selected?.route, model: default_model },
      });
      return { profile };
    },
  };

  const api = Object.fromEntries(Object.keys(state.ipc).map(name => [name, async (...args) => {
    state.calls.push({
      name,
      args: structuredClone(args.filter(arg => typeof arg !== "function")),
    });
    return state.ipc[name](...args);
  }]));
  state.args = name => state.calls.filter(call => call.name === name).map(call => call.args);
  const context = vm.createContext({
    URL,
    setTimeout: (callback, ms) => {
      assert.ok(ms > 0 && ms <= 500);
      queueMicrotask(callback);
    },
    localStorage: {
      getItem: name => state.storage.get(name) ?? null,
      setItem(name, value) {
        state.timeline.push("store:" + name);
        state.storage.set(name, value);
      },
    },
    CustomEvent: class { constructor(type, { detail }) { this.type = type; this.detail = detail; } },
    window: { dispatchEvent: event => state.events.push(structuredClone(event)) },
  });
  const cache = new Map(Object.entries({
    "./api": api, "./envConflicts": { warnEnvConflicts() {} },
    "./platform": { isMac: () => false }, clsx: {}, "tailwind-merge": {},
  }));
  function load(id) {
    if (cache.has(id)) return cache.get(id);
    assert.ok(modules.has(id), "Unexpected dependency: " + id);
    const exports = {};
    cache.set(id, exports);
    modules.get(id).runInContext(context)(exports, load);
    return exports;
  }
  const { applyGroup } = load("./groupSetup");
  state.resolveWorkbuddy = load("./workbuddyQuick").resolveWorkbuddyQuickModels;
  state.buildDsh = load("./dshQuickPayload").buildDshQuickPayload;
  state.runDshTests = load("./dshQuickPayload").runDshConnectivityTests;
  state.pickDefaultModel = load("./modelSelection").pickDefaultModel;
  state.run = async (products = targets, selected = group) => {
    const progress = [], results = [];
    const returned = await applyGroup(products, selected, token.user_id, () => state.active,
      (...args) => progress.push(args), result => results.push(result));
    assert.deepEqual(structuredClone(returned), structuredClone(results));
    assert.doesNotMatch(JSON.stringify([progress, results, state.events, [...state.storage]]), /sk-offline|raw-body/);
    return structuredClone(results);
  };
  return state;
}

test("all six products use the selected group and bind only after two matching local reads", async () => {
  const f = fixture();
  f.storage.set(binding("claude"), JSON.stringify({ id: 42, group }));
  f.storage.set(binding("chatgpt"), JSON.stringify({ id: 99, group: group.toLowerCase() }));
  const results = await f.run([...targets, "claude"]);
  assert.deepEqual(results.filter(result => result.ok).map(result => result.target), targets);
  assert.equal(f.args("getUserAvailableGroups").length, 1);
  assert.deepEqual(f.args("ensureUserToken").map(([, selected, id]) => [selected, id]),
    targets.map(target => [group, target === "claude" ? 42 : null]));
  assert.deepEqual(f.args("fetchDshModels"), targets.map(t => [t === "workbuddy" ? root + "v1" : root, key]));
  for (const t of targets) {
    const steps = ["save:" + t, "read:" + t, "store:" + binding(t)];
    assert.deepEqual(f.timeline.filter(step => steps.includes(step)), [steps[0], steps[1], steps[1], steps[2]]);
    assert.deepEqual(JSON.parse(f.storage.get(binding(t))), { id: 42, name: token.name, group });
    const data = t === "dsh" ? f.args("setDshConfig")[0][0] : f.saved[t];
    assert.equal(data.base_url, root);
    assert.equal(data.api_key, key);
  }
  assert.equal(f.args("syncWorkbuddyModels")[0][2], true);
  assert.equal(f.saved.workbuddy.configured_models.length, models.length + 1);
  assert.equal(f.saved.workbuddy.configured_models[0].id, "glm-5.3");
  assert.deepEqual(f.saved.dsh.default_model, { provider: "aihelper-cn", model: "deepseek-v4.1-flash" });
  assert.equal(f.saved.dsh.routes.length, 3);
  assert.deepEqual(f.args("patchCursorClient"), [["/mock/Cursor.app", 8970]]);
  for (const fn of ["getCursorBridgeStatus", "getCursorPatchStatus", "getAccioBridgeStatus", "classifyDshModels"]) {
    assert.equal(f.args(fn).length, 2, fn);
  }
  assert.deepEqual(f.events, [{ type: "ai_helper_sync_all_tokens", detail: { toolIds: targets.map(toolId) } }]);
});

async function expectNoWrites(f, products, selected = group) {
  const results = await f.run(products, selected);
  assert.deepEqual(results.map(r => r.ok), products.map(() => false));
  assert.deepEqual(f.timeline, []);
  assert.deepEqual(f.events, []);
}

test("pricing and stale bindings cannot substitute for exact group authorization", async () => {
  for (const groups of [[], ["auto"], [group.toLowerCase()], null, new Error("raw-body")]) {
    const f = fixture();
    f.storage.set(binding("claude"), JSON.stringify({ id: 42, group }));
    f.ipc.getUserAvailableGroups = () => { if (groups instanceof Error) throw groups; return groups; };
    await expectNoWrites(f, ["claude"]);
    assert.equal(f.args("ensureUserToken").length, 0);
  }
  const restricted = fixture();
  restricted.ipc.getPricingData = () => ({ success: true, usable_group: { [group]: "仅限 Claude Code" } });
  await expectNoWrites(restricted, ["chatgpt"]);
  assert.equal(restricted.args("ensureUserToken").length, 0);
});

test("a new run must recheck authorization even when the last binding is still saved", async () => {
  const f = fixture();
  assert.equal((await f.run(["claude"]))[0].ok, true);
  const previous = f.storage.get(binding("claude"));
  f.ipc.getUserAvailableGroups = () => ["auto"];
  assert.equal((await f.run(["claude"]))[0].ok, false);
  assert.equal(f.args("getUserAvailableGroups").length, 2);
  assert.equal(f.args("ensureUserToken").length, 1);
  assert.equal(f.args("setClaudeConfig").length, 1);
  assert.equal(f.storage.get(binding("claude")), previous);
  assert.equal(f.events.length, 1);
});

test("wrong account, group, status, quota, expiry or masked token stops before catalog access", async () => {
  for (const invalid of [
    { user_id: 8 }, { group: group.toLowerCase() }, { group: "auto" }, { key: "sk-***" },
    { status: 2 }, { remain_quota: 0 }, { expired_time: 1 },
  ]) {
    const f = fixture();
    f.ipc.ensureUserToken = () => ({ ...token, ...invalid });
    await expectNoWrites(f, ["workbuddy"]);
    assert.equal(f.args("fetchDshModels").length, 0);
  }
});

test("empty, unavailable and forbidden catalogs never trigger a fallback write", async () => {
  for (const scenario of [() => [], () => { throw new Error("raw-body " + key); },
    () => { throw new Error("HTTP 403 raw-body " + key); }]) {
    const f = fixture();
    f.ipc.fetchDshModels = scenario;
    await expectNoWrites(f, targets);
    assert.equal(f.args("fetchDshModels").length, targets.length);
  }
});

test("an invalid catalog must not fall back to a partial WorkBuddy or DS Harness sync", async () => {
  for (const value of [
    null, {}, [], ["valid", ""], ["valid", "   "], ["valid", 123], ["valid", null],
    ["valid", "broken\nid"], ["valid", "id\r"], ["\tbad"], ["bad\0id"], ["bad\u2028id"],
  ]) {
    const f = fixture();
    f.ipc.fetchDshModels = () => value;
    await assert.rejects(f.resolveWorkbuddy(root + "v1", key, "valid"), /已保留原配置/);
    await assert.rejects(f.buildDsh(key), /已保留原配置/);
    await expectNoWrites(f, targets);
  }
});

test("well-formed duplicates are trimmed and collapsed before the complete sync", async () => {
  const f = fixture();
  f.ipc.fetchDshModels = () => [" glm-new ", "glm-new", "gpt-new"];
  assert.deepEqual((await f.run(["workbuddy", "dsh"])).map(item => item.ok), [true, true]);
  assert.deepEqual(f.args("syncWorkbuddyModels")[0].slice(1), [["gpt-new"], true]);
  assert.deepEqual(f.args("setDshConfig")[0][0].models, ["glm-new", "gpt-new"]);
});

test("no preference can select a model outside the compatible catalog", async () => {
  const f = fixture();
  f.ipc.fetchDshModels = () => ["glm-new", "opus-new", "gpt-new"];
  await f.run(["claude", "chatgpt"]);
  assert.equal(f.saved.claude.model, "opus-new");
  assert.equal(f.saved.chatgpt.model, "gpt-new");
  const incompatible = fixture();
  incompatible.ipc.fetchDshModels = () => ["claude-only"];
  await expectNoWrites(incompatible, ["chatgpt"]);
});

test("a mismatched second read breaks the streak and never publishes a binding", async () => {
  const f = fixture();
  f.onRead = (target, saved, n) => {
    if (n !== 2) return;
    switch (target) {
      case "claude": saved.api_key = "wrong"; break;
      case "chatgpt": saved.requires_login_repair = true; break;
      case "cursor": saved.actual_port++; break;
      case "acciowork": saved.prevent_official_leak = false; break;
      case "workbuddy": saved.configured_models[1].url = "https://bob-api.com/v1"; break;
      case "dsh": saved.routes[0].models = []; break;
    }
  };
  const results = await f.run();
  assert.deepEqual(results.map(r => r.ok), targets.map(() => false));
  for (const t of targets) assert.equal(f.reads[t], 3, t);
  assert.equal(f.storage.size, 0);
  assert.deepEqual(f.events, []);
});

test("a transient read error can recover with two fresh matching reads and only one write", async () => {
  const f = fixture();
  f.onRead = (_target, _saved, n) => { if (n === 1) throw new Error("raw-body " + key); };
  assert.equal((await f.run(["chatgpt"]))[0].ok, true);
  assert.equal(f.reads.chatgpt, 3);
  assert.equal(f.args("setCodexConfig").length, 1);
});

test("WorkBuddy leftovers and changes to a protected DS Harness default prevent binding", async () => {
  const f = fixture();
  const official = { provider: "deepseek-account", model: "original" };
  const getDshConfig = f.ipc.getDshConfig;
  f.ipc.getDshConfig = () => ({
    ...getDshConfig(), official: { default_is_official: true },
    default_model: f.saved.dsh ? { ...official, model: "replaced" } : official,
  });
  f.onRead = (target, saved) => {
    if (target === "workbuddy") {
      saved.configured_models.push({ id: "stale", name: "X-AIO", vendor: "Custom" });
    }
  };
  const results = await f.run(["workbuddy", "dsh"]);
  assert.deepEqual(results.map(r => r.ok), [false, false]);
  assert.equal(f.args("setDshConfig")[0][0].default_model, null);
  assert.equal(f.storage.size, 0);
  assert.deepEqual(f.events, []);
});

test("switching accounts while resolving or verifying cancels the rest of the batch", async () => {
  for (const stage of ["ensureUserToken", "fetchDshModels", "verify"]) {
    const f = fixture();
    if (stage === "verify") {
      f.onRead = (_target, _saved, n) => { if (n === 2) f.active = false; };
    } else {
      const original = f.ipc[stage];
      f.ipc[stage] = (...args) => { f.active = false; return original(...args); };
    }
    assert.deepEqual(await f.run(), []);
    assert.deepEqual(Object.keys(f.saved), stage === "verify" ? ["claude"] : []);
    assert.equal(f.args("ensureUserToken").length, 1);
    assert.equal(f.storage.size, 0);
    assert.deepEqual(f.events, []);
  }
});

test("a failed write in the middle of a batch leaves prior bindings intact and later products run", async () => {
  const f = fixture();
  f.storage.set(binding("cursor"), "previous");
  f.ipc.setCursorConfig = () => { throw new Error("permission denied raw-body " + key); };
  const results = await f.run(["workbuddy", "cursor", "dsh"]);
  assert.deepEqual(results.map(r => r.ok), [true, false, true]);
  assert.equal(f.storage.get(binding("cursor")), "previous");
  assert.equal(f.args("startCursorBridge").length, 0);
  assert.deepEqual(f.events, [{ type: "ai_helper_sync_all_tokens", detail: { toolIds: ["workbuddy", "dsh-cn"] } }]);
});

test("DS Harness changes the default only if the selected group replaces the old default route", async () => {
  for (const overlapping of [true, false]) {
    const f = fixture();
    f.ipc.getDshConfig = () => ({
      selected_profile: "desktop",
      default_model: {provider: "aihelper-claude", model: "claude-original"},
      routes: [{configured: true, kind: "claude", route: "aihelper-claude", models: ["claude-original"], api_key: "other-key"}],
    });
    f.ipc.fetchDshModels = () => overlapping ? ["claude-new"] : ["gpt-new"];
    const built = await f.buildDsh(key);
    assert.equal(built.payload.default_model, overlapping ? "claude-new" : null);
    assert.equal(built.keptDefault, overlapping ? null : "aihelper-claude / claude-original");
  }
});

test("DS Harness refuses missing local protocol, endpoint and key reference even when the key matches", async () => {
  for (const [field, reason] of [["api", /协议/], ["base_url", /服务地址/], ["key_ref", /密钥引用/]]) {
    const f = fixture();
    f.onRead = (_, saved) => { saved.routes[0][field] = ""; };
    const [result] = await f.run(["dsh"]);
    assert.equal(result.ok, false);
    assert.match(result.message, reason);
    assert.equal(f.storage.size, 0);
  }
});

test("bob-api.com real group catalogs never fall back to fable, auto-review, or ASCII-first aliases", async () => {
  const ccDiscount = [
    "claude-fable-5", "claude-haiku-4-5-20251001", "claude-haiku-5-5",
    "claude-opus-4-6", "claude-opus-4-7", "claude-opus-4-8", "claude-opus-5",
    "claude-opus-5-5", "claude-sonnet-4-6", "claude-sonnet-5",
  ];
  const fCc = fixture();
  fCc.ipc.fetchDshModels = () => [...ccDiscount];
  const ccRes = await fCc.run(["claude", "cursor", "workbuddy", "acciowork", "dsh"]);
  assert.deepEqual(ccRes.map(r => r.ok), [true, true, true, true, true]);
  assert.equal(fCc.saved.claude.model, "claude-sonnet-5");
  assert.equal(fCc.saved.cursor.model, "claude-sonnet-5");
  assert.equal(fCc.saved.workbuddy.model, "claude-sonnet-5");
  assert.equal(fCc.saved.acciowork.model, "claude-sonnet-5");
  assert.equal(fCc.saved.dsh.default_model.model, "claude-sonnet-5");

  const codexBucket = [
    "codex-auto-review", "gpt-6.1-sol", "gpt-6.2-astra", "gpt-6.2-sol",
    "gpt-6.3-astra", "gpt-6-astra", "gpt-6-sol",
  ];
  const fCodex = fixture();
  fCodex.ipc.fetchDshModels = () => [...codexBucket];
  const codexRes = await fCodex.run(["chatgpt", "cursor", "workbuddy", "acciowork", "dsh"]);
  assert.deepEqual(codexRes.map(r => r.ok), [true, true, true, true, true]);
  assert.equal(fCodex.saved.chatgpt.model, "gpt-6.3-astra");
  assert.equal(fCodex.saved.cursor.model, "gpt-6.3-astra");
  assert.equal(fCodex.saved.workbuddy.model, "gpt-6.3-astra");
  assert.equal(fCodex.saved.acciowork.model, "gpt-6.3-astra");
  assert.equal(fCodex.saved.dsh.default_model.model, "gpt-6.3-astra");

  const domesticNoGlm53 = [
    "MiniMax-M2.5", "MiniMax-M2.7-highspeed", "bobapi-1", "deepseek-v4-flash",
    "deepseek-v4-pro", "deepseek-v4.1-flash", "glm-5.2", "glm-5.3-flash", "infi-1",
    "kimi-k3", "kimi-k3.1-pro", "qwen3.8-max", "qwen4-max", "qwen4-max-preview",
  ];
  const fDom = fixture();
  fDom.ipc.fetchDshModels = () => [...domesticNoGlm53];
  const domRes = await fDom.run(["workbuddy", "acciowork", "dsh"]);
  assert.deepEqual(domRes.map(r => r.ok), [true, true, true]);
  assert.equal(fDom.saved.workbuddy.model, "glm-5.2");
  assert.equal(fDom.saved.acciowork.model, "glm-5.2");
  assert.equal(fDom.saved.dsh.default_model.model, "deepseek-v4.1-flash");

  const svipMixed = [
    "claude-opus-4-6", "claude-opus-5-5", "codex-auto-review",
    "deepseek-v4.1-flash", "deepseek-v4.1-flash-1214", "doubao-seed-2-1-pro-260915",
    "gpt-6.1-sol", "gpt-6.2-sol", "gpt-6.3-astra",
  ];
  const fSvip = fixture();
  fSvip.ipc.fetchDshModels = () => [...svipMixed];
  const svipRes = await fSvip.run(["claude", "chatgpt", "cursor", "workbuddy", "acciowork", "dsh"]);
  assert.deepEqual(svipRes.map(r => r.ok), [true, true, true, true, true, true]);
  assert.equal(fSvip.saved.claude.model, "claude-opus-5-5");
  assert.equal(fSvip.saved.chatgpt.model, "gpt-6.3-astra");
  assert.equal(fSvip.saved.cursor.model, "gpt-6.3-astra");
  assert.equal(fSvip.saved.workbuddy.model, "deepseek-v4.1-flash");
  assert.equal(fSvip.saved.acciowork.model, "deepseek-v4.1-flash");
  assert.equal(fSvip.saved.dsh.default_model.model, "deepseek-v4.1-flash");

  const { pickDefaultModel } = fCc;
  // 点号别名让位给横杠规范版
  assert.equal(pickDefaultModel("claude", ["claude-opus-4.8", "claude-opus-4-8"]), "claude-opus-4-8");
  // 日期快照让位给无日期主版；qwen 版本号正确解析
  assert.equal(pickDefaultModel("dsh", ["deepseek-v4.1-flash-1214", "deepseek-v4.1-flash"]), "deepseek-v4.1-flash");
  assert.equal(pickDefaultModel("workbuddy", ["qwen3.8-max", "qwen4-max-preview", "qwen4-max"]), "qwen4-max");
  // 仅含 fable 或 auto-review 时仍能兜底返回，不报错
  assert.equal(pickDefaultModel("claude", ["claude-fable-5"]), "claude-fable-5");
  assert.equal(pickDefaultModel("chatgpt", ["codex-auto-review"]), "codex-auto-review");
  // 显式指定模型优先于语义推荐
  assert.equal(pickDefaultModel("claude", ccDiscount, "claude-opus-5-5"), "claude-opus-5-5");
  // 语义版本正确识别带字母前缀的版本号（kimi-k3.1 vs k3, MiniMax-M2.7 vs M2.5）
  assert.equal(pickDefaultModel("workbuddy", ["kimi-k3", "kimi-k3.1-pro"]), "kimi-k3.1-pro");
  assert.equal(pickDefaultModel("workbuddy", ["MiniMax-M2.5", "MiniMax-M2.7-highspeed"]), "MiniMax-M2.5");
  // GPT 同版本偏好 astra 优先于 sol，且新默认首选 gpt-6.3-astra
  assert.equal(pickDefaultModel("chatgpt", ["gpt-5.6-sol", "gpt-6.2-sol", "gpt-6.2-astra"]), "gpt-6.2-astra");
  assert.equal(pickDefaultModel("chatgpt", ["gpt-5.6-sol", "gpt-6.3-astra"], "gpt-6.3-astra"), "gpt-6.3-astra");
  // 审查回归：无横杠共存的点号版本 Claude 不被误罚
  assert.equal(pickDefaultModel("claude", ["claude-sonnet-5.6", "claude-sonnet-5-5"]), "claude-sonnet-5.6");
  // 审查回归：带供应商前缀的模型 ID 正确剥离前缀参与系列评分
  assert.equal(pickDefaultModel("chatgpt", ["openai/gpt-6.3-astra", "gpt-5.6-sol"]), "openai/gpt-6.3-astra");
  // 审查回归：doubao / minimax 主版优先于 lite / flash 轻量版
  assert.equal(
    pickDefaultModel("workbuddy", ["doubao-seed-2-0-pro-260215", "doubao-seed-2-1-pro-260915", "doubao-seed-2-1-lite-260915"]),
    "doubao-seed-2-1-pro-260915",
  );
  assert.equal(
    pickDefaultModel("workbuddy", ["MiniMax-M2.5", "MiniMax-M3", "minimax-m3.1-flash"]),
    "MiniMax-M3",
  );
  // 审查回归：realtime / 带横杠日期快照 / codex-mini / 旧版 claude-3-7-sonnet
  assert.equal(pickDefaultModel("chatgpt", ["codex-preview", "gpt-4o-realtime-preview"]), "codex-preview");
  assert.equal(pickDefaultModel("chatgpt", ["gpt-5-2025-08-07", "gpt-5"]), "gpt-5");
  assert.equal(pickDefaultModel("chatgpt", ["codex-mini-latest", "o3-mini"]), "o3-mini");
  assert.equal(pickDefaultModel("claude", ["claude-3-7-sonnet", "claude-opus-4-6"]), "claude-opus-4-6");
  // 审查回归：内部聚合别名在 claude 目标下低于 fable，但仍高于辅助模型
  assert.equal(pickDefaultModel("claude", ["bobapi-1", "infi-1", "claude-fable-5"]), "claude-fable-5");
  assert.equal(pickDefaultModel("claude", ["bobapi-1", "codex-auto-review"]), "bobapi-1");
  // 审查回归：o3-mini 在非 chatgpt 目标下优先于未知模型
  assert.equal(pickDefaultModel("cursor", ["mystery-model", "o3-mini"]), "o3-mini");
  // 审查回归：MM-DD 和中间日期快照正确罚分
  assert.equal(pickDefaultModel("chatgpt", ["gpt-5-03-25", "gpt-5"]), "gpt-5");
  assert.equal(pickDefaultModel("chatgpt", ["gpt-5-20250807-beta", "gpt-5-beta"]), "gpt-5-beta");
  // 审查回归：跨供应商前缀的点号 Claude 版本仍让位给横杠版
  assert.equal(pickDefaultModel("claude", ["anthropic/claude-opus-4.8", "claude-opus-4-8"]), "claude-opus-4-8");
  // 审查回归：chatgpt 目标下混入非 GPT 模型时按自身系列后缀偏好排序
  assert.equal(pickDefaultModel("chatgpt", ["qwen4-plus", "qwen4-max"]), "qwen4-max");
  // 审查回归：显式偏好支持忽略大小写命中并返回目录原始 ID
  assert.equal(pickDefaultModel("workbuddy", ["MiniMax-M2.5", "glm-5.2"], "minimax-m2.5"), "MiniMax-M2.5");
});

test("DS Harness connectivity tests pick representative models instead of fable or auto-review", async () => {
  const f = fixture();
  const tested = [];
  const ok = (_url, _key, model) => { tested.push(model); return { success: true, message: "ok" }; };
  f.ipc.testClaudeStream = ok;
  f.ipc.testCodexStream = ok;
  f.ipc.testWorkbuddyStream = ok;
  f.ipc.fetchDshModels = () => ["claude-fable-5", "claude-sonnet-5", "codex-auto-review", "gpt-6.3-astra", "bobapi-1", "deepseek-v4.1-flash"];
  const res = await f.runDshTests({
    profile: "desktop",
    api_key: key,
    base_url: root,
    models: ["claude-fable-5", "claude-sonnet-5", "codex-auto-review", "gpt-6.3-astra", "bobapi-1", "deepseek-v4.1-flash"],
    default_model: "deepseek-v4.1-flash",
  }, () => {}, () => {});
  assert.equal(res.success, true);
  assert.deepEqual(tested, ["deepseek-v4.1-flash", "claude-sonnet-5", "gpt-6.3-astra"]);
});
