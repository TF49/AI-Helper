// Isolated behavior tests: transpile the real TS/TSX, mock hooks, IPC and browser APIs.
// No network, real credentials, real localStorage, clipboard or HOME are accessed.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fakeToken = { id: 11, name: "fake-token", key: "masked", status: 1,
  expired_time: -1, unlimited_quota: true, remain_quota: 0, group: "default", user_id: 1 };
const auth = (id) => ({ is_logged_in: id !== null, user: id === null ? null : { id, username: `fake-${id}` } });
const pricing = (ratio = 1.2) => ({ success: true, group_ratio: { default: 1, target: ratio },
  usable_group: { default: "default", target: "target" }, data: [], vendors: [], auto_groups: [], pricing_version: "test" });
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
};

const fields = {
  TokenSelectModal: ["tokens", "loading", "errorMsg", "revealedKeys", "copiedId", "fetchingKeyId", "syncingKeyId",
    "editingGroupToken", "availableGroups", "pricingInfo", "pricingLoading", "isUpdatingGroup", "pendingRestrictionConfirm",
    "setSelectedNewGroup", "setRateConfirmed", "loadTokens", "handleSmoothClose", "handleCloseEditGroup",
    "handleSelectToken", "handleApplyToAll", "handleCopyKey", "handleToggleReveal", "handleOpenEditGroup", "handleSaveTokenGroup"],
  ChannelGroupMonitor: ["groups", "loading", "pricingInfo", "pricingLoading", "switchModalState", "boundTokenInfo",
    "setSwitchModalState", "loadData", "handleInitiateSwitchGroup", "handleConfirmSwitchGroup", "handleCloseSwitchModal"],
  AuthProvider: ["authState", "wallet", "walletError", "isLoadingWallet", "authSessionGeneration", "isAuthReady",
    "refreshState", "refreshWallet", "logout", "onLoginSuccess", "onTokenSelected", "loginModalOpen"],
  ApiKeyInput: ["credentialStatus", "confirmingDestination", "credentialError", "boundToken", "groupRestriction", "handleConfirmDestination", "handleKeySelected"],
  BoundTokenGroupHost: ["group", "onBoundTokenChange"],
};

// Expose existing component closures for the harness without reimplementing handlers.
function captureTransformer(component) {
  return (context) => (source) => ts.visitNode(source, function visit(node) {
    if (ts.isFunctionDeclaration(node) && node.name?.text === component) {
      const statements = [...node.body.statements];
      const index = statements.findIndex((statement) => ts.isReturnStatement(statement) ||
        (ts.isIfStatement(statement) && ts.isReturnStatement(statement.thenStatement)));
      statements.splice(index, 0, ts.factory.createExpressionStatement(ts.factory.createCallExpression(
        ts.factory.createIdentifier("__capture"), undefined,
        [ts.factory.createObjectLiteralExpression(fields[component].map((name) => ts.factory.createShorthandPropertyAssignment(name)))],
      )));
      return ts.factory.updateFunctionDeclaration(node, node.modifiers, node.asteriskToken, node.name,
        node.typeParameters, node.parameters, node.type, ts.factory.updateBlock(node.body, statements));
    }
    return ts.visitEachChild(node, visit, context);
  });
}

function environment() {
  const env = { now: 1_000_000, calls: new Map(), impl: {}, storage: new Map(), events: [], notices: [],
    clipboard: [], clipboardCleanup: [], timers: new Map(), nextTimer: 1,
    authContext: { authState: auth(1), authSessionGeneration: 1, setLoginModalOpen() {},
      wallet: null, walletError: null, isLoadingWallet: false,
      refreshWallet: async () => true, refreshState: async () => {}, logout: async () => {} } };
  const listeners = new Map();
  const schedule = (callback, ms, interval = false) => {
    const id = env.nextTimer++;
    env.timers.set(id, { callback, due: env.now + ms, interval: interval ? ms : 0 });
    return id;
  };
  env.window = {
    addEventListener(name, callback) {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name).add(callback);
    },
    removeEventListener(name, callback) { listeners.get(name)?.delete(callback); },
    dispatchEvent(event) {
      env.events.push(event);
      for (const callback of [...(listeners.get(event.type) || [])]) callback(event);
      return true;
    },
    setTimeout: (callback, ms) => schedule(callback, ms), clearTimeout: (id) => env.timers.delete(id),
    setInterval: (callback, ms) => schedule(callback, ms, true), clearInterval: (id) => env.timers.delete(id),
  };
  env.advance = (ms) => {
    env.now += ms;
    for (const [id, timer] of [...env.timers]) {
      if (timer.due > env.now) continue;
      if (timer.interval) timer.due = env.now + timer.interval;
      else env.timers.delete(id);
      timer.callback();
    }
  };
  env.impl = {
    getUserTokens: () => [fakeToken], getTokenKey: () => "sk-fake-test-only", setSelectedToken: () => undefined,
    applyApiKeyToAgents: () => ({ chatgpt: true, claude: true, workbuddy: true, acciowork: true }),
    getPricingData: () => pricing(), getChannelGroupOverview: () => [], getUserAvailableGroups: () => ["target"],
    updateUserTokenGroup: (id, group) => ({ ...fakeToken, id, group }), getAuthState: () => auth(null),
    getUserWallet: () => ({ balance: "fake-wallet" }), logoutAccount: () => undefined, openUrl: () => undefined,
    checkBobApiNetwork: () => ({ reachable: true }),
    getDshConfig: () => null, fetchDshModels: () => [],
    getUserUsageLogs: () => ({ items: [], total: 0, page: 1, page_size: 20 }),
    getUserUsageStat: () => null,
    getCredentialStatus: () => ({ source: "unknown", authorized: false, can_confirm: true,
      origin: "https://fake.example", message: null }),
    confirmCredentialDestination: () => ({ source: "external", authorized: true, can_confirm: false,
      origin: "https://fake.example", message: null }),
  };
  env.api = Object.fromEntries(Object.keys(env.impl).map((name) => [name, (...args) => {
    if (!env.calls.has(name)) env.calls.set(name, []);
    env.calls.get(name).push(args);
    try { return Promise.resolve(env.impl[name](...args)); } catch (error) { return Promise.reject(error); }
  }]));
  env.count = (name) => env.calls.get(name)?.length || 0;
  env.changeAuth = (id, session = env.authContext.authSessionGeneration + 1) => {
    env.authContext = { ...env.authContext, authState: auth(id), authSessionGeneration: session };
    env.window.dispatchEvent({ type: "ai_helper_auth_changed", detail: { userId: id, sessionGeneration: session } });
  };
  return env;
}

class Harness {
  constructor(component, env = environment(), props = {}) {
    this.component = component;
    this.env = env;
    this.props = { open: true, onSelectKey: (...args) => this.selected.push(args), onClose() {},
      value: "sk-fake-input-only", destinationUrl: "https://fake.example/v1", toolId: "chatgpt",
      onChange: (value) => this.changed.push(value), ...props };
    this.selected = [];
    this.changed = [];
    this.slots = [];
    this.dirty = true;
    const same = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
    const memo = (factory, deps) => {
      const index = this.index++;
      if (!this.slots[index] || !same(this.slots[index].deps, deps)) this.slots[index] = { value: factory(), deps };
      return this.slots[index].value;
    };
    const effect = (callback, deps) => {
      const index = this.index++;
      const previous = this.slots[index];
      if (!previous || !same(previous.deps, deps)) {
        this.slots[index] = { deps, cleanup: previous?.cleanup, effect: callback };
        this.effects.push(() => {
          this.slots[index].cleanup?.();
          this.slots[index].cleanup = callback();
        });
      }
    };
    const hooks = {
      useState: (initial) => {
        const index = this.index++;
        if (!this.slots[index]) this.slots[index] = { value: typeof initial === "function" ? initial() : initial };
        const set = (next) => {
          const previous = this.slots[index].value;
          const value = typeof next === "function" ? next(previous) : next;
          if (!Object.is(previous, value)) { this.slots[index].value = value; this.dirty = true; }
        };
        return [this.slots[index].value, set];
      },
      useRef: (initial) => {
        const index = this.index++;
        if (!this.slots[index]) this.slots[index] = { current: initial };
        return this.slots[index];
      },
      useMemo: memo, useCallback: (callback, deps) => memo(() => callback, deps), useEffect: effect,
      useLayoutEffect: effect, createContext: () => ({ Provider: "AuthContext.Provider" }), useContext: () => env.authContext,
    };
    const jsx = (type, props, key) => ({ type, props, key });
    const placeholder = new Proxy({}, { get: (_target, name) => String(name) });
    const button = function ButtonToLoaderToSuccess() {};
    const gsap = { killTweensOf() {}, fromTo() {}, to() {}, timeline: () => ({ to() {} }) };
    const modules = new Map();
    const load = (relative, capture) => {
      if (modules.has(relative)) return modules.get(relative);
      const filename = path.join(root, relative);
      let source = fs.readFileSync(filename, "utf8");
      if (capture === "BoundTokenGroupHost") {
        // Mount the real hook with the same mocked React/IPC runtime as the
        // components. The resolver and its asynchronous helpers stay unmodified.
        source += "\nexport function BoundTokenGroupHost({ toolId, value, preserveWhileResolving }: { toolId: string; value: string; preserveWhileResolving?: boolean }) { const { group, onBoundTokenChange } = useBoundTokenGroup(toolId, value, { preserveWhileResolving }); return null; }";
      }
      const output = ts.transpileModule(source, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
        fileName: filename, transformers: capture ? { before: [captureTransformer(capture)] } : undefined,
      }).outputText;
      const exports = {};
      const requireMock = (name) => {
        if (name === "react") return { ...hooks, default: hooks };
        if (name === "react/jsx-runtime") return { jsx, jsxs: jsx, Fragment: "Fragment" };
        if (name === "react-dom") return { createPortal: (tree) => tree };
        if (name === "gsap") return { default: gsap };
        if (name === "sonner") return { toast: Object.fromEntries(["success", "warning", "error", "info"].map((kind) =>
          [kind, (...args) => env.notices.push([kind, ...args])])) };
        if (name.endsWith("/api") || name === "./api") return env.api;
        if (name === "@tauri-apps/api/core") return {
          invoke: (...args) => env.invoke(...args),
          Channel: class { constructor(onmessage) { this.onmessage = onmessage; } },
        };
        if (name.endsWith("/platform")) return { isMac: () => !!env.mac };
        if (name.endsWith("/useAuth")) return { useAuth: () => env.authContext };
        if (name.endsWith("/useAvatar")) return { AVATAR_ACCEPT: "image/*",
          useAvatar: () => ({ avatar: null, uploadAvatar: async () => {}, removeAvatar() {} }) };
        if (name.endsWith("/groupPricing")) return load("src/lib/groupPricing.ts");
        if (name.endsWith("/groupRestrictions")) return load("src/lib/groupRestrictions.ts");
        if (name.endsWith("/quotaDisplay")) return load("src/lib/quotaDisplay.ts");
        if (name.endsWith("/useBoundTokenGroup")) return load("src/lib/useBoundTokenGroup.ts");
        if (name.endsWith("/tokenKeyFingerprint")) return load("src/lib/tokenKeyFingerprint.ts");
        if (name.endsWith("/testFailure")) return load("src/lib/testFailure.ts");
        if (name.endsWith("/dshQuickPayload")) return load("src/lib/dshQuickPayload.ts");
        if (name.endsWith("/workbuddyQuick")) return load("src/lib/workbuddyQuick.ts");
        if (component === "BatchTerminalModal" && name === "./AgentCard")
          return load("src/components/workbench/AgentCard.tsx");
        if (name.endsWith("/secureClipboard")) return { scheduleClipboardClear: (key) => env.clipboardCleanup.push(key) };
        if (name.endsWith("/utils")) return { ...load("src/lib/utils.ts"), cn: (...args) => args.filter((arg) => typeof arg === "string").join(" ") };
        if (name.endsWith("/types")) return load("src/types.ts");
        if (name.endsWith("/ButtonToLoaderToSuccess")) return { ButtonToLoaderToSuccess: button };
        return placeholder;
      };
      const FakeDate = class extends Date { static now() { return env.now; } };
      const sandbox = { exports, URL, require: requireMock, console: { warn() {}, log() {} }, Date: FakeDate,
        __capture: (value) => { this.capture = value; }, window: env.window, document: { body: {} },
        CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options?.detail; } },
        navigator: { clipboard: { writeText: async (value) => { env.clipboard.push(value); } } },
        localStorage: { getItem: (key) => env.storage.get(key) ?? null, setItem: (key, value) => env.storage.set(key, value),
          removeItem: (key) => env.storage.delete(key) },
        // Same SHA-256 as WebCrypto, but settled on the microtask queue like the other mocked IPC calls.
        crypto: { subtle: { digest: async (_algorithm, data) => {
          const bytes = createHash("sha256").update(data).digest();
          return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
        } } },
        TextEncoder,
        setTimeout: env.window.setTimeout, clearTimeout: env.window.clearTimeout,
        setInterval: env.window.setInterval, clearInterval: env.window.clearInterval,
      };
      vm.runInNewContext(output, sandbox, { filename });
      modules.set(relative, exports);
      return exports;
    };
    const lobby = component === "AgentMatrixLobby";
    const updater = component === "useAppUpdater" || component === "ForceUpdateModal";
    // Mounted as they are, without the closure-capturing transformer.
    const plain = { TerminalTestModal: "src/components/TerminalTestModal.tsx",
      BatchTerminalModal: "src/components/workbench/BatchTerminalModal.tsx",
      AgentCard: "src/components/workbench/AgentCard.tsx" }[component];
    const filename = updater ? "src/components/ForceUpdateModal.tsx"
      : plain ? plain
      : lobby ? "src/components/workbench/AgentMatrixLobby.tsx"
      : component === "AccountBalanceCard" ? "src/components/AccountBalanceCard.tsx"
      : component === "PersonalCenterPanel" ? "src/components/account/PersonalCenterPanel.tsx"
      : component === "UsageLogsPanel" ? "src/components/account/UsageLogsPanel.tsx"
      : component === "BoundTokenGroupHost" ? "src/lib/useBoundTokenGroup.ts"
      : component === "AuthProvider" ? "src/lib/useAuth.tsx"
      : component === "TokenSelectModal" ? "src/components/auth/TokenSelectModal.tsx"
        : component === "ApiKeyInput" ? "src/components/ApiKeyInput.tsx" : "src/components/ChannelGroupMonitor.tsx";
    this.fn = load(filename, updater || lobby || plain ? undefined : component)[component];
    this.load = load;
    this.groupPricing = load("src/lib/groupPricing.ts");
    this.groupRestrictions = load("src/lib/groupRestrictions.ts");
    this.boundTokenGroup = load("src/lib/useBoundTokenGroup.ts");
  }
  flush() {
    let count = 0;
    while (this.dirty) {
      assert.ok(++count <= 30, "hook render/effect loop");
      this.dirty = false;
      this.index = 0;
      this.effects = [];
      this.tree = this.fn(this.props);
      for (const effect of this.effects) effect();
    }
    return this.capture;
  }
  render(props = {}) { this.props = { ...this.props, ...props }; this.dirty = true; return this.flush(); }
  renderBeforeEffects(props = {}) {
    this.props = { ...this.props, ...props };
    this.dirty = false;
    this.index = 0;
    this.effects = [];
    this.tree = this.fn(this.props);
    return this.capture;
  }
  commitEffects() {
    const effects = this.effects;
    this.effects = [];
    for (const effect of effects) effect();
    return this.flush();
  }
  replayEffects() {
    const effects = this.slots.filter((slot) => typeof slot?.effect === "function");
    for (const slot of effects) slot.cleanup?.();
    for (const slot of effects) slot.cleanup = slot.effect();
    return this.flush();
  }
  unmount() { for (const slot of this.slots) slot?.cleanup?.(); }
}

async function settle(harness) {
  for (let i = 0; i < 30; i++) { await Promise.resolve(); harness.flush(); }
  return harness.capture;
}
async function ready(component, env = environment(), props = {}) {
  const harness = new Harness(component, env, props);
  harness.flush();
  await settle(harness);
  return harness;
}
function buttons(tree) {
  const result = [];
  const visit = (node) => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (!node || typeof node !== "object") return;
    if (node.type?.name === "ButtonToLoaderToSuccess") result.push(node.props);
    visit(node.props?.children);
  };
  visit(tree);
  return result;
}

function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (typeof node === "string" || typeof node === "number") return String(node);
  return node && typeof node === "object" ? textOf(node.props?.children) : "";
}
function findButton(tree, text) {
  if (Array.isArray(tree)) return tree.map((node) => findButton(node, text)).find(Boolean);
  if (!tree || typeof tree !== "object") return undefined;
  if (tree.type === "button" && textOf(tree) === text) return tree;
  return findButton(tree.props?.children, text);
}

function findByTitle(tree, title) {
  if (Array.isArray(tree)) return tree.map((node) => findByTitle(node, title)).find(Boolean);
  if (!tree || typeof tree !== "object") return undefined;
  if (tree.props?.title === title) return tree;
  return findByTitle(tree.props?.children, title);
}

const tests = [];
const test = (name, run) => tests.push({ name, run });

const macRelease = {
  current_version: "1.0.88-macos.6", latest_version: "1.0.88-macos.7",
  has_update: true, manifest_verified: true, source: "macos_github",
};

test("macOS checks at startup and every six hours, sharing a concurrent manual check and installing once", async () => {
  const env = environment(), release = deferred(), install = deferred(), installed = [];
  env.mac = true;
  env.api.isTauri = true;
  let queries = 0;
  env.invoke = (command) => {
    assert.equal(command, "check_for_updates");
    queries++;
    return queries === 1 ? { ...macRelease, has_update: false } : release.promise;
  };
  env.api.downloadAndInstallUpdate = (version) => { installed.push(version); return install.promise; };
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(queries, 1);
  assert.equal(env.notices.length, 0);
  env.advance(6 * 60 * 60 * 1000);
  const manual = h.tree.checkForUpdates(true);
  release.resolve(macRelease); await settle(h);
  assert.equal(queries, 2);
  assert.deepEqual(installed, [macRelease.latest_version]);
  assert.equal(h.tree.phase, "downloading");
  install.resolve(); await manual; await settle(h);
  assert.equal(h.tree.phase, "ready");
  assert.equal(h.tree.isManualChecking, false);
  h.tree.handleClose(); await settle(h);
  await h.tree.checkForUpdates(true); await settle(h);
  assert.equal(h.tree.phase, "ready");
  assert.equal(queries, 2);
  h.unmount();
  assert.equal(env.timers.size, 0);
});

test("macOS shows failed automatic installs and retries against the release channel", async () => {
  const env = environment();
  env.mac = env.api.isTauri = true;
  env.invoke = async () => macRelease;
  env.api.downloadAndInstallUpdate = async () => { throw new Error("安装失败"); };
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "error");
  const modal = await ready("ForceUpdateModal", env, {
    ...h.tree, backendInfo: { ...macRelease, download_url: "https://example.com/old-channel",
      candidate_mirrors: [{ name: "old-mirror", url: "https://example.com/old-mirror" }] },
  });
  const link = findByTitle(modal.tree, "在 GitHub Releases 页面查看");
  assert.equal(link.props.href, "https://github.com/d100000/AI-Helper/releases/tag/v1.0.88-macos.7");
  assert.equal(textOf(modal.tree).includes("old-mirror"), false);
  link.props.onClick({ preventDefault() {} });
  assert.equal(env.calls.get("openUrl")[0][0], link.props.href);
  env.api.downloadAndInstallUpdate = async () => {};
  h.tree.handleRetry(); await settle(h);
  assert.equal(h.tree.phase, "ready");
  let restarts = 0;
  modal.render({ ...h.tree, onRestart: () => { restarts++; } });
  env.advance(3000); await settle(modal);
  assert.equal(restarts, 0);
});

test("macOS refuses unverified updates, keeps legacy releases manual and distinguishes missing packages", async () => {
  const env = environment();
  env.mac = env.api.isTauri = true;
  let info = { ...macRelease, manifest_verified: undefined }, installs = 0;
  env.invoke = async () => info;
  env.api.downloadAndInstallUpdate = async () => { installs++; };
  const h = await ready("useAppUpdater", env);
  await h.tree.checkForUpdates(true); await settle(h);
  assert.equal(h.tree.phase, "error");
  info = { ...info, source: "notify_only", download_url: "https://example.com/old-channel" };
  await h.tree.checkForUpdates(true); await settle(h);
  env.notices.at(-1)[2].action.onClick();
  assert.equal(env.calls.get("openUrl").at(-1)[0], "https://github.com/d100000/AI-Helper/releases/tag/v1.0.88-macos.7");
  info = { ...info, source: "macos_no_package", has_update: false };
  await h.tree.checkForUpdates(true); await settle(h);
  assert.match(env.notices.at(-1)[2].description, /没有适用于这台 Mac/);
  env.notices.at(-1)[2].action.onClick();
  assert.equal(env.calls.get("openUrl").at(-1)[0], "https://github.com/d100000/AI-Helper/releases");
  assert.equal(installs, 0);
});

test("offline macOS checks stay silent at startup and offer the fork release page on manual retry", async () => {
  const env = environment();
  env.mac = env.api.isTauri = true;
  env.invoke = async () => { throw new Error("GitHub 无法连接"); };
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "idle");
  assert.equal(h.tree.isBootCheckComplete, true);
  await h.tree.checkForUpdates(true); await settle(h);
  assert.equal(h.tree.phase, "error");
  const modal = await ready("ForceUpdateModal", env, h.tree);
  assert.equal(findByTitle(modal.tree, "在 GitHub Releases 页面查看").props.href,
    "https://github.com/d100000/AI-Helper/releases");
  assert.match(textOf(modal.tree), /无法检查更新/);
});

test("Windows retains its release link, startup-only schedule and restart countdown", async () => {
  const env = environment();
  env.api.isTauri = true;
  let queries = 0, restarts = 0;
  env.invoke = async () => { queries++; return { has_update: false, source: "self_update_disabled" }; };
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  env.advance(24 * 60 * 60 * 1000); await settle(h);
  assert.equal(queries, 1);
  const modal = await ready("ForceUpdateModal", env, { phase: "error", backendInfo: null });
  assert.equal(findByTitle(modal.tree, "在 GitHub Releases 页面查看").props.href,
    "https://github.com/TF49/AI-Helper/releases/latest");
  modal.render({ phase: "ready", onRestart: () => { restarts++; } });
  env.advance(1000); await settle(modal);
  env.advance(1000); await settle(modal);
  assert.equal(restarts, 1);
});

const rawWallet = (extra = {}) => {

  const quota = extra.quota !== undefined ? extra.quota : 1234567;

  const used_quota = extra.used_quota !== undefined ? extra.used_quota : 42;

  const quota_per_unit = 500000;

  const rmb_to_usd_rate = 4.0;

  const quota_usd = typeof quota === "number" ? quota / quota_per_unit : 0;

  const quota_cny = quota_usd / rmb_to_usd_rate;

  const used_quota_usd = typeof used_quota === "number" ? used_quota / quota_per_unit : 0;

  const used_quota_cny = used_quota_usd / rmb_to_usd_rate;

  return {

    quota,

    used_quota,

    request_count: 0,

    quota_usd,

    quota_cny,

    used_quota_usd,

    used_quota_cny,

    quota_per_unit,

    rmb_to_usd_rate,

    group: "test",

    ...extra,

  };

};



test("wallet cards display USD balances only using 1:4 rate and 500k quota per unit", async () => {

  for (const component of ["AccountBalanceCard", "PersonalCenterPanel"]) {

    const env = environment();

    env.authContext.wallet = rawWallet({

      quota: 163638029,

      used_quota: 380572158,

      quota_usd: 163638029 / 500000,

      quota_cny: (163638029 / 500000) / 4,

      used_quota_usd: 380572158 / 500000,

      used_quota_cny: (380572158 / 500000) / 4,

      request_count: 22649,

    });

    const h = await ready(component, env);

    const text = textOf(h.tree);

    assert.ok(text.includes("327.2761"), `${component} did not display correct USD balance`);

    // 余额只显示美元，不显示人民币换算金额
    assert.ok(!text.includes("≈ ¥") && !text.includes("= ¥"), `${component} should not display a CNY amount`);
    assert.ok(!text.includes("81.82"), `${component} should not display the CNY balance`);

  }

});



test("wallet balance copy copies USD amount to clipboard", async () => {

  for (const value of [null, undefined, NaN]) {

    const env = environment(); env.authContext.wallet = rawWallet({ quota_usd: value });

    const h = await ready("AccountBalanceCard", env);

    const copy = findByTitle(h.tree, "复制美元余额");

    assert.equal(copy.props.disabled, true);

    await copy.props.onClick();

    assert.equal(env.clipboard.length, 0);

  }

  const env = environment();

  env.authContext.wallet = rawWallet({ quota_usd: 327.2761 });

  const h = await ready("AccountBalanceCard", env);

  await findByTitle(h.tree, "复制美元余额").props.onClick();

  assert.deepEqual(env.clipboard, ["327.2761"]);

  env.authContext.wallet = rawWallet({ quota_usd: 0 }); h.render();

  await findByTitle(h.tree, "复制美元余额").props.onClick();

  assert.deepEqual(env.clipboard, ["327.2761", "0.0000"]);

});



test("failed wallet refresh clears unknown balance and cannot announce successful synchronization", async () => {
  const env = environment(); env.authContext.refreshWallet = async () => false;
  const h = await ready("AccountBalanceCard", env);
  findByTitle(h.tree, "刷新额度").props.onClick(); await settle(h);
  assert.equal(env.notices.some(([kind]) => kind === "success"), false);
  assert.ok(env.notices.some(([kind]) => kind === "error"));
  const provider = await ready("AuthProvider");
  provider.env.impl.getAuthState = () => auth(1);
  provider.env.impl.getUserWallet = () => rawWallet();
  provider.capture.onLoginSuccess(auth(1).user); await settle(provider);
  provider.env.impl.getUserWallet = () => { throw "Test wallet unavailable"; };
  assert.equal(await provider.capture.refreshWallet(), false); await settle(provider);
  assert.equal(provider.capture.wallet, null);
  assert.ok(provider.capture.walletError.includes("unavailable"));
});

test("usage logs show cost in USD and CNY at 1:4 rate and 500k points per USD", async () => {

  const env = environment();

  const log = { id: 1, created_at: 1, model_name: "test-model", token_name: "fake-token",

    quota: 1250, prompt_tokens: 1, completion_tokens: 2, use_time: 1 };

  env.impl.getUserUsageLogs = () => ({ items: [log], total: 1, page: 1, page_size: 20 });

  const h = await ready("UsageLogsPanel", env);

  const text = textOf(h.tree);

  assert.ok(text.includes("0.0025"), "Did not show USD cost for 1250 points");

  assert.ok(text.includes("0.0006"), "Did not show CNY cost");

});



test("shared pricing rejects missing/invalid/expired/future rates and requires high-rate acknowledgement", async () => {
  const h = await ready("TokenSelectModal");
  const { createGroupPricing, getValidGroupRatio, getGroupSwitchError, GROUP_PRICING_MAX_AGE_MS } = h.groupPricing;
  for (const ratio of [0, -1, NaN, Infinity, "1"])
    assert.equal(getValidGroupRatio(createGroupPricing(pricing(ratio), 100), "target", 100), null);
  const valid = createGroupPricing(pricing(2), 100);
  assert.equal(getValidGroupRatio(valid, "target", 99), null);
  assert.equal(getValidGroupRatio(valid, "target", 100 + GROUP_PRICING_MAX_AGE_MS), null);
  assert.equal(getValidGroupRatio(valid, "missing", 100), null);
  assert.ok(getGroupSwitchError(valid, "target", false, 100));
  assert.equal(getGroupSwitchError(valid, "target", true, 100), null);
  assert.equal(getValidGroupRatio(createGroupPricing({ ...pricing(), success: false }, 100), "target", 100), null);
});

test("token list late success/error cannot refill a closed window or overwrite a newer request", async () => {
  const env = environment(), old = deferred(), current = deferred();
  env.impl.getUserTokens = () => old.promise;
  const h = new Harness("TokenSelectModal", env); h.flush();
  env.impl.getUserTokens = () => current.promise;
  const refresh = h.capture.loadTokens();
  current.resolve([{ ...fakeToken, id: 22 }]); await refresh; await settle(h);
  old.reject(new Error("old error")); await settle(h);
  assert.equal(h.capture.tokens[0].id, 22); assert.equal(h.capture.errorMsg, null);
  const late = deferred(); env.impl.getUserTokens = () => late.promise;
  const pending = h.capture.loadTokens(); h.capture.handleSmoothClose(); h.flush();
  late.resolve([fakeToken]); await pending; await settle(h);
  assert.equal(h.capture.tokens.length, 0); assert.equal(h.capture.loading, false);
});

test("copy closes before fake key returns: no plaintext cache, clipboard, or stale notification", async () => {
  const h = await ready("TokenSelectModal"), key = deferred();
  h.env.impl.getTokenKey = () => key.promise;
  const pending = h.capture.handleCopyKey(fakeToken);
  h.capture.handleSmoothClose(); h.flush(); key.resolve("sk-fake-delayed"); await pending; await settle(h);
  assert.equal(Object.keys(h.capture.revealedKeys).length, 0);
  assert.equal(h.env.clipboard.length, 0); assert.equal(h.env.notices.length, 0);
});

test("successful copy uses fake clipboard and expiry cleanup without caching plaintext", async () => {
  const h = await ready("TokenSelectModal"); await h.capture.handleCopyKey(fakeToken); await settle(h);
  assert.equal(h.env.clipboard[0], "sk-fake-test-only");
  assert.equal(h.env.clipboardCleanup[0], "sk-fake-test-only");
  assert.equal(Object.keys(h.capture.revealedKeys).length, 0);
});

test("partial token sync cannot mark the current failed tool as bound through its callback", async () => {
  const h = await ready("TokenSelectModal"); h.env.impl.applyApiKeyToAgents = () => ({ chatgpt: false, claude: true });
  await h.capture.handleApplyToAll(fakeToken); await settle(h);
  assert.equal(h.selected.length, 0); assert.equal(h.env.storage.has("bound_token_chatgpt"), false);
  assert.ok(h.env.storage.has("bound_token_claude"));
  const event = h.env.events.find((item) => item.type === "ai_helper_sync_all_tokens");
  assert.equal(event.detail.toolIds.join(","), "claude");
});

test("reveal and stale event callbacks cannot survive an auth-session change or reopen", async () => {
  const h = await ready("TokenSelectModal"), key = deferred(), oldHandlers = h.capture;
  h.env.impl.getTokenKey = () => key.promise;
  const pending = oldHandlers.handleToggleReveal(fakeToken);
  h.env.changeAuth(2); h.render(); key.resolve("sk-fake-old-account"); await pending; await settle(h);
  assert.equal(Object.keys(h.capture.revealedKeys).length, 0);
  const before = h.env.count("getTokenKey");
  await oldHandlers.handleCopyKey(fakeToken);
  assert.equal(h.env.count("getTokenKey"), before); assert.equal(h.env.clipboard.length, 0);
});

for (const action of ["handleSelectToken", "handleApplyToAll"]) {
  for (const stopAt of ["getTokenKey", "setSelectedToken", ...(action === "handleApplyToAll" ? ["applyApiKeyToAgents"] : [])]) {
    test(`${action}: close while ${stopAt} awaits stops subsequent side effects`, async () => {
      const h = await ready("TokenSelectModal"), wait = deferred();
      h.env.impl[stopAt] = () => wait.promise;
      const pending = h.capture[action](fakeToken); await settle(h);
      h.capture.handleSmoothClose(); h.flush();
      wait.resolve(stopAt === "getTokenKey" ? "sk-fake-only" : { chatgpt: true });
      await pending; await settle(h);
      assert.equal(h.selected.length, 0); assert.equal(h.env.storage.size, 0);
      if (stopAt === "getTokenKey") assert.equal(h.env.count("setSelectedToken"), 0);
      if (stopAt !== "applyApiKeyToAgents") assert.equal(h.env.count("applyApiKeyToAgents"), 0);
    });
  }
}

for (const action of ["handleCopyKey", "handleToggleReveal", "handleSelectToken", "handleApplyToAll"]) {
  test(`${action}: obsolete key failure cannot notify or mutate the new account`, async () => {
    const h = await ready("TokenSelectModal"), wait = deferred();
    h.env.impl.getTokenKey = () => wait.promise;
    const pending = h.capture[action](fakeToken);
    h.env.changeAuth(2); h.render(); wait.reject("fake old-account error"); await pending; await settle(h);
    assert.equal(h.env.notices.length, 0); assert.equal(h.env.clipboard.length, 0);
    assert.equal(Object.keys(h.capture.revealedKeys).length, 0);
    assert.equal(h.capture.fetchingKeyId, null); assert.equal(h.capture.syncingKeyId, null);
  });
}

test("pricing and fallback group responses cannot repopulate a closed editor", async () => {
  const h = await ready("TokenSelectModal"), wait = deferred();
  h.env.impl.getPricingData = () => Promise.reject("fake pricing failure");
  h.env.impl.getUserAvailableGroups = () => wait.promise;
  const pending = h.capture.handleOpenEditGroup(fakeToken); await settle(h);
  h.capture.handleCloseEditGroup(); h.flush(); wait.resolve(["old-private-group"]); await pending; await settle(h);
  assert.equal(h.capture.availableGroups.length, 0); assert.equal(h.capture.pricingInfo.loadedAt, null);
  assert.equal(h.capture.editingGroupToken, null);
});

async function tokenEditor(env = environment()) {
  const h = await ready("TokenSelectModal", env);
  await h.capture.handleOpenEditGroup(fakeToken); await settle(h);
  h.capture.setSelectedNewGroup("target"); h.flush();
  return h;
}

test("token group submit rechecks expiry and high-rate confirmation; a valid request succeeds", async () => {
  const env = environment(); env.impl.getPricingData = () => pricing(2);
  const h = await tokenEditor(env);
  await assert.rejects(h.capture.handleSaveTokenGroup()); assert.equal(env.count("updateUserTokenGroup"), 0);
  h.capture.setRateConfirmed(true); h.flush();
  env.now += 5 * 60 * 1000;
  await assert.rejects(h.capture.handleSaveTokenGroup()); assert.equal(env.count("updateUserTokenGroup"), 0);
  await h.capture.handleOpenEditGroup(fakeToken); await settle(h);
  h.capture.setSelectedNewGroup("target"); h.capture.setRateConfirmed(true); h.flush();
  await h.capture.handleSaveTokenGroup(); assert.equal(env.count("updateUserTokenGroup"), 1);
});

test("cloud group success after close stays success but cannot update local metadata or a new editor", async () => {
  const h = await tokenEditor(), wait = deferred();
  const oldButton = buttons(h.tree).find((button) => button.onAction === h.capture.handleSaveTokenGroup);
  h.env.impl.updateUserTokenGroup = () => wait.promise;
  const pending = h.capture.handleSaveTokenGroup(); h.capture.handleCloseEditGroup(); h.flush();
  await h.capture.handleOpenEditGroup({ ...fakeToken, id: 22 }); await settle(h);
  wait.resolve({ ...fakeToken, group: "target" }); await pending; await settle(h);
  oldButton.onBusyChange(false); oldButton.onComplete(); h.flush();
  assert.equal(h.capture.editingGroupToken.id, 22); assert.equal(h.env.storage.size, 0);
  assert.equal(h.env.events.filter((event) => event.type === "ai_helper_group_updated").length, 0);
});

async function monitorEditor(env = environment()) {
  const h = await ready("ChannelGroupMonitor", env);
  await h.capture.handleInitiateSwitchGroup("target"); await settle(h);
  return h;
}

function monitorBindingEnvironment() {
  const env = environment();
  env.storage.set("bound_token_chatgpt", JSON.stringify({ id: 11, name: "tool-bound-A", group: "default" }));
  env.authContext.authState = { ...auth(1), selected_token_id: 22 };
  env.impl.getUserTokens = () => [{ ...fakeToken, id: 22, name: "other-tool-B" }, fakeToken];
  return env;
}

test("monitor preserves the current tool binding and defaults to A instead of globally selected B", async () => {
  const env = monitorBindingEnvironment();
  const h = await ready("ChannelGroupMonitor", env);
  assert.equal(h.capture.boundTokenInfo.id, 11);
  await h.capture.handleInitiateSwitchGroup("target"); await settle(h);
  assert.equal(h.capture.switchModalState.selectedTokenId, 11);
});

test("monitor effect cleanup/setup replay keeps the same account's tool binding", async () => {
  const h = await ready("ChannelGroupMonitor", monitorBindingEnvironment());
  h.replayEffects(); await settle(h);
  assert.equal(h.capture.boundTokenInfo.id, 11);
  await h.capture.handleInitiateSwitchGroup("target"); await settle(h);
  assert.equal(h.capture.switchModalState.selectedTokenId, 11);
});

test("monitor does not substitute another account's B when bound A is absent", async () => {
  const env = monitorBindingEnvironment();
  const h = await ready("ChannelGroupMonitor", env);
  env.changeAuth(2);
  env.impl.getUserTokens = () => [{ ...fakeToken, id: 22, name: "account-B-key" }];
  h.render(); await settle(h);
  assert.equal(h.capture.boundTokenInfo, null);
  await h.capture.handleInitiateSwitchGroup("target"); await settle(h);
  assert.equal(h.capture.switchModalState.selectedTokenId, undefined);
  assert.ok(h.capture.switchModalState.errorMessage.includes("请明确选择"));
  await assert.rejects(h.capture.handleConfirmSwitchGroup());
  assert.equal(env.count("updateUserTokenGroup"), 0);
});

test("monitor verifies the bound token's full key before choosing it for a configured tool", async () => {
  const env = monitorBindingEnvironment();
  env.impl.getTokenKey = () => "sk-fake-current-tool";
  const h = await ready("ChannelGroupMonitor", env, { configuredKey: "sk-fake-current-tool", hasConfiguredKey: true });
  await h.capture.handleInitiateSwitchGroup("target"); await settle(h);
  assert.equal(h.capture.switchModalState.selectedTokenId, 11);
  assert.equal(env.calls.get("getTokenKey")[0][0], 11);
});

test("monitor requires an explicit selection when the saved binding does not match the configured key", async () => {
  const env = monitorBindingEnvironment();
  env.impl.getTokenKey = () => "sk-fake-different-key";
  const h = await ready("ChannelGroupMonitor", env, { configuredKey: "sk-fake-current-tool", hasConfiguredKey: true });
  await h.capture.handleInitiateSwitchGroup("target"); await settle(h);
  assert.equal(h.capture.switchModalState.selectedTokenId, undefined);
  assert.ok(h.capture.switchModalState.errorMessage.includes("重新关联"));
});

test("monitor key verification cannot complete after the current tool key changes", async () => {
  const env = monitorBindingEnvironment(), wait = deferred();
  env.impl.getTokenKey = () => wait.promise;
  const h = await ready("ChannelGroupMonitor", env, { configuredKey: "sk-fake-current-tool", hasConfiguredKey: true });
  const pending = h.capture.handleInitiateSwitchGroup("target"); await settle(h);
  h.render({ configuredKey: "sk-fake-replacement-tool" });
  wait.resolve("sk-fake-current-tool"); await pending; await settle(h);
  assert.equal(h.capture.switchModalState.open, false);
  assert.equal(h.capture.switchModalState.selectedTokenId, undefined);
});

test("monitor may use the global default only when no tool credential or binding exists", async () => {
  const env = environment();
  env.authContext.authState = { ...auth(1), selected_token_id: 22 };
  env.impl.getUserTokens = () => [fakeToken, { ...fakeToken, id: 22 }];
  const h = await ready("ChannelGroupMonitor", env);
  await h.capture.handleInitiateSwitchGroup("target"); await settle(h);
  assert.equal(h.capture.switchModalState.selectedTokenId, 22);
});

test("monitor refresh immediately invalidates rates; failure cannot reuse old cheap pricing", async () => {
  const h = await monitorEditor(), wait = deferred();
  h.env.impl.getPricingData = () => wait.promise;
  const oldSubmit = h.capture.handleConfirmSwitchGroup;
  const refresh = h.capture.loadData(true);
  await assert.rejects(oldSubmit()); assert.equal(h.env.count("updateUserTokenGroup"), 0);
  wait.reject("fake price outage"); await refresh; await settle(h);
  assert.equal(h.capture.pricingInfo.loadedAt, null);
  await assert.rejects(h.capture.handleConfirmSwitchGroup()); assert.equal(h.env.count("updateUserTokenGroup"), 0);
});

test("monitor blocks nonpositive, expired and unconfirmed high rates", async () => {
  for (const ratio of [0, -1, Infinity, 2]) {
    const env = environment(); env.impl.getPricingData = () => pricing(ratio);
    const h = await monitorEditor(env);
    await assert.rejects(h.capture.handleConfirmSwitchGroup()); assert.equal(env.count("updateUserTokenGroup"), 0);
  }
  const h = await monitorEditor(); h.env.now += 5 * 60 * 1000;
  await assert.rejects(h.capture.handleConfirmSwitchGroup()); assert.equal(h.env.count("updateUserTokenGroup"), 0);
});

test("monitor accepts confirmed high pricing and invalidates the acknowledgement on refresh", async () => {
  const env = environment(); env.impl.getPricingData = () => pricing(2);
  const h = await monitorEditor(env);
  h.capture.setSwitchModalState((previous) => ({ ...previous, ackHighRatio: true })); h.flush();
  await h.capture.handleConfirmSwitchGroup(); assert.equal(env.count("updateUserTokenGroup"), 1);
  await h.capture.loadData(true); await settle(h);
  assert.equal(h.capture.switchModalState.ackHighRatio, false);
  await assert.rejects(h.capture.handleConfirmSwitchGroup()); assert.equal(env.count("updateUserTokenGroup"), 1);
});

test("monitor old pricing response and old button callbacks cannot refill a different account", async () => {
  const h = await monitorEditor(), wait = deferred();
  const oldButton = buttons(h.tree).find((button) => button.onAction === h.capture.handleConfirmSwitchGroup);
  h.env.impl.getPricingData = () => wait.promise;
  const pending = h.capture.loadData(true);
  h.env.changeAuth(2); h.render(); h.env.impl.getPricingData = () => pricing(3);
  await h.capture.loadData(true); await settle(h);
  wait.resolve(pricing(0.1)); await pending; await settle(h);
  oldButton.onBusyChange(true); oldButton.onComplete(); h.flush();
  assert.equal(h.capture.pricingInfo.groupRatio.target, 3);
  assert.equal(h.capture.switchModalState.open, false); assert.equal(h.capture.switchModalState.isSubmitting, false);
});

test("monitor token-list completion after close cannot refill the modal", async () => {
  const h = await ready("ChannelGroupMonitor"), wait = deferred(); h.env.impl.getUserTokens = () => wait.promise;
  const pending = h.capture.handleInitiateSwitchGroup("target"); h.capture.handleCloseSwitchModal(); h.flush();
  wait.resolve([fakeToken]); await pending; await settle(h);
  assert.equal(h.capture.switchModalState.open, false); assert.equal(h.capture.switchModalState.tokensList.length, 0);
});

test("monitor cloud mutation already sent is not reported as cancelled after account change", async () => {
  const h = await monitorEditor(), wait = deferred(); h.env.impl.updateUserTokenGroup = () => wait.promise;
  h.capture.setSwitchModalState((previous) => ({ ...previous, syncToAllAgents: true })); h.flush();
  const pending = h.capture.handleConfirmSwitchGroup(); h.env.changeAuth(2); h.render();
  wait.resolve({ ...fakeToken, group: "target" }); await pending; await settle(h);
  assert.equal(h.env.count("updateUserTokenGroup"), 1); assert.equal(h.env.count("getTokenKey"), 0);
  assert.equal(h.env.storage.size, 0); assert.equal(h.capture.switchModalState.open, false);
});

test("monitor partial local-sync failure preserves cloud success and only binds successful tools", async () => {
  const h = await monitorEditor(); h.env.impl.applyApiKeyToAgents = () => ({ chatgpt: true, claude: false });
  h.capture.setSwitchModalState((previous) => ({ ...previous, syncToAllAgents: true })); h.flush();
  await h.capture.handleConfirmSwitchGroup(); await settle(h);
  assert.equal(h.env.count("updateUserTokenGroup"), 1);
  assert.ok(h.env.storage.has("bound_token_chatgpt")); assert.equal(h.env.storage.has("bound_token_claude"), false);
  assert.ok(h.env.notices.some(([kind, message]) => kind === "warning" && message.includes("云端分组已修改")));
});

test("failed session restore prompts relogin once and never displays a logged-in account", async () => {
  const h = await ready("AuthProvider");
  const failure = { ...auth(null), session_restore_error: "Test session restore requires login" };
  h.env.impl.getAuthState = () => failure;
  await h.capture.refreshState(); await settle(h);
  await h.capture.refreshState(); await settle(h);
  assert.equal(h.capture.authState.is_logged_in, false);
  assert.equal(h.env.notices.length, 1);
  const [kind, message, options] = h.env.notices[0];
  assert.equal(kind, "error"); assert.equal(message, failure.session_restore_error);
  options.action.onClick(); h.flush();
  assert.equal(h.capture.loginModalOpen, true);
  h.env.impl.getAuthState = () => auth(null);
  await h.capture.refreshState(); await settle(h);
  h.env.impl.getAuthState = () => failure;
  await h.capture.refreshState(); await settle(h);
  assert.equal(h.env.notices.length, 2);
});

test("A-to-B login with logged_in unchanged fetches and accepts B wallet", async () => {
  const h = await ready("AuthProvider"); let account = 1;
  h.env.impl.getAuthState = () => auth(account); h.env.impl.getUserWallet = () => ({ owner: account });
  h.capture.onLoginSuccess(auth(1).user); await settle(h); assert.equal(h.capture.wallet.owner, 1);
  account = 2; h.capture.onLoginSuccess(auth(2).user); await settle(h);
  assert.equal(h.capture.authState.user.id, 2); assert.equal(h.capture.wallet.owner, 2);
});

test("old wallet error/finally cannot clear B wallet loading or trigger B auth refresh", async () => {
  const h = await ready("AuthProvider"), old = deferred(), current = deferred(); let account = 1;
  h.env.impl.getAuthState = () => auth(account);
  h.env.impl.getUserWallet = () => account === 1 ? old.promise : current.promise;
  h.capture.onLoginSuccess(auth(1).user); await settle(h);
  account = 2; h.capture.onLoginSuccess(auth(2).user); await settle(h);
  const authReads = h.env.count("getAuthState"); old.reject("Unauthorized old account"); await settle(h);
  assert.equal(h.capture.isLoadingWallet, true); assert.equal(h.capture.walletError, null);
  assert.equal(h.env.count("getAuthState"), authReads);
  current.resolve({ owner: 2 }); await settle(h); assert.equal(h.capture.wallet.owner, 2);
});

test("older auth reads and wallet role refresh cannot overwrite a newer login", async () => {
  const h = await ready("AuthProvider"), older = deferred(), newer = deferred();
  h.env.impl.getAuthState = () => older.promise; const oldRead = h.capture.refreshState();
  h.env.impl.getAuthState = () => newer.promise; const newRead = h.capture.refreshState();
  newer.resolve(auth(2)); await newRead; await settle(h);
  older.resolve(auth(1)); await oldRead; await settle(h); assert.equal(h.capture.authState.user.id, 2);
  const roleRead = deferred(); h.env.impl.getAuthState = () => roleRead.promise;
  const walletRead = h.capture.refreshWallet(); await settle(h);
  h.env.impl.getAuthState = () => auth(3); h.capture.onLoginSuccess(auth(3).user); await settle(h);
  roleRead.resolve(auth(2)); await walletRead; await settle(h); assert.equal(h.capture.authState.user.id, 3);
});

test("pending logout blocks auth refresh from restoring the old session; same-user relog invalidates old callbacks", async () => {
  const h = await ready("AuthProvider"); h.env.impl.getAuthState = () => auth(1);
  h.capture.onLoginSuccess(auth(1).user); await settle(h);
  const oldWalletCallback = h.capture.refreshWallet;
  h.capture.onLoginSuccess(auth(1).user); await settle(h);
  const beforeWallet = h.env.count("getUserWallet"); await oldWalletCallback();
  assert.equal(h.env.count("getUserWallet"), beforeWallet);
  const wait = deferred(); h.env.impl.logoutAccount = () => wait.promise;
  const pending = h.capture.logout(); h.flush(); const beforeAuth = h.env.count("getAuthState");
  await h.capture.refreshState(); assert.equal(h.env.count("getAuthState"), beforeAuth);
  assert.equal(h.capture.authState.is_logged_in, false);
  h.env.impl.getAuthState = () => auth(null); wait.resolve(); await pending; await settle(h);
  assert.equal(h.capture.authState.is_logged_in, false);
});

test("unmounted wallet and token requests cannot apply results", async () => {
  const token = await ready("TokenSelectModal"), key = deferred(); token.env.impl.getTokenKey = () => key.promise;
  const copy = token.capture.handleCopyKey(fakeToken); token.unmount(); key.resolve("sk-fake-unmounted"); await copy;
  assert.equal(token.env.clipboard.length, 0);
  const h = await ready("AuthProvider"), wallet = deferred(); h.env.impl.getAuthState = () => auth(1);
  h.env.impl.getUserWallet = () => wallet.promise; h.capture.onLoginSuccess(auth(1).user); await settle(h);
  h.unmount(); wallet.resolve({ owner: "unmounted" }); await settle(h);
  assert.equal(h.capture.wallet, null);
});

async function credentialInput(env = environment()) {
  env.impl.getUserTokens = () => [];
  const destinations = [];
  const h = await ready("ApiKeyInput", env, { onDestinationChange: (url) => destinations.push(url) });
  h.destinations = destinations;
  env.advance(150); await settle(h);
  return h;
}

test("unknown credential displays an explicit destination confirmation and updates only after success", async () => {
  const h = await credentialInput();
  const button = findButton(h.tree, "确认用于此节点"); assert.ok(button, "confirmation button must be reachable");
  button.props.onClick(); await settle(h);
  assert.equal(h.env.count("confirmCredentialDestination"), 1);
  assert.equal(h.capture.credentialStatus.authorized, true);
  assert.equal(h.env.events.filter((event) => event.type === "ai_helper_credential_authorized").length, 1);
  assert.equal(findButton(h.tree, "确认用于此节点"), undefined);
});

for (const changed of [{ value: "sk-fake-replacement" }, { destinationUrl: "https://other-fake.example/v1" }]) {
  test(`credential confirmation does not send a grant when ${Object.keys(changed)[0]} changes before the click or effects`, async () => {
    const h = await credentialInput();
    const oldConfirm = h.capture.handleConfirmDestination;
    assert.equal(h.capture.credentialStatus.can_confirm, true);
    // Render the changed input while retaining the old status state. This
    // deliberately leaves passive effect cleanup pending, as in the UI race.
    h.renderBeforeEffects(changed);
    assert.equal(h.capture.credentialStatus.can_confirm, true);
    assert.equal(findButton(h.tree, "确认用于此节点"), undefined);
    await oldConfirm();
    await h.capture.handleConfirmDestination();
    assert.equal(h.env.count("confirmCredentialDestination"), 0);
    assert.equal(h.env.events.filter((event) => event.type === "ai_helper_credential_authorized").length, 0);
    assert.equal(h.env.notices.length, 0);
    h.commitEffects();
    assert.equal(h.capture.credentialStatus, null);
    assert.equal(h.capture.confirmingDestination, false);
  });

  test(`credential confirmation ignores an old success after ${Object.keys(changed)[0]} changes`, async () => {
    const h = await credentialInput(), wait = deferred(); h.env.impl.confirmCredentialDestination = () => wait.promise;
    const pending = h.capture.handleConfirmDestination(); h.render(changed);
    wait.resolve({ source: "external", authorized: true, can_confirm: false, origin: "https://fake.example" });
    await pending; await settle(h);
    assert.equal(h.capture.credentialStatus, null); assert.equal(h.capture.confirmingDestination, false);
    assert.equal(h.env.events.filter((event) => event.type === "ai_helper_credential_authorized").length, 0);
    assert.equal(h.env.notices.length, 0); assert.equal(h.changed.length, 0);
  });

  test(`old credential offer cannot confirm a replacement ${Object.keys(changed)[0]} after its new status arrives`, async () => {
    const h = await credentialInput();
    const oldConfirm = h.capture.handleConfirmDestination;
    h.render(changed);
    h.env.advance(150); await settle(h);
    assert.equal(h.capture.credentialStatus.can_confirm, true);
    assert.ok(findButton(h.tree, "确认用于此节点"));
    await oldConfirm(); await settle(h);
    assert.equal(h.env.count("confirmCredentialDestination"), 0);
    assert.equal(h.env.events.filter((event) => event.type === "ai_helper_credential_authorized").length, 0);
    // Only the handler belonging to the newly displayed offer may grant it.
    await h.capture.handleConfirmDestination(); await settle(h);
    assert.equal(h.env.count("confirmCredentialDestination"), 1);
    assert.deepEqual(h.env.calls.get("confirmCredentialDestination")[0], [h.props.value, h.props.destinationUrl]);
    assert.equal(h.capture.credentialStatus.authorized, true);
    assert.equal(h.env.events.filter((event) => event.type === "ai_helper_credential_authorized").length, 1);
  });
}

test("managed credential at a forbidden external destination never offers BYOK confirmation", async () => {
  const env = environment(); env.impl.getCredentialStatus = () => ({ source: "managed", authorized: false,
    can_confirm: false, origin: "https://fake.example", message: "fake managed destination is forbidden" });
  const h = await credentialInput(env);
  assert.equal(findButton(h.tree, "确认用于此节点"), undefined);
  assert.ok(textOf(h.tree).includes("fake managed destination is forbidden"));
  assert.equal(env.count("confirmCredentialDestination"), 0);
});

test("a missing group subscription does not suggest signing in again", async () => {
  const h = await credentialInput();
  const { classifyTestFailure } = h.load("src/lib/testFailure.ts");
  const failure = classifyTestFailure({ statusCode: 403, message: "当前密钥所属分组没有有效订阅" });
  assert.match(failure.text, /没有有效订阅/);
  assert.equal(failure.fix, undefined);
  assert.equal(classifyTestFailure({ statusCode: 403 }).fix, "reconfigure");
});

test("quick setup uses the account gateway throughout a relay switch", async () => {
  const h = await credentialInput();
  const { accountGateway } = h.load("src/types.ts");
  for (const target of ["chatgpt", "claude", "cursor", "acciowork", "dsh"]) {
    assert.equal(accountGateway(target), "https://bob-api.com/");
  }
  assert.equal(accountGateway("workbuddy"), "https://bob-api.com/v1");
  const { buildDshQuickPayload } = h.load("src/lib/dshQuickPayload.ts");
  h.env.impl.getDshConfig = () => ({ routes: [
    { configured: true, base_url: "https://old.example/v1", api_key: "fake-old", models: ["old"] },
  ] });
  h.env.impl.fetchDshModels = () => ["new-model"];
  const { payload } = await buildDshQuickPayload("fake-new");
  assert.deepEqual(h.env.calls.get("fetchDshModels")[0], ["https://bob-api.com/", "fake-new"]);
  assert.equal(payload.base_url, "https://bob-api.com/");
  assert.equal(payload.default_model, "new-model");
});

test("Codex recognizes complete preset configurations and official aliases", async () => {
  const h = await credentialInput();
  const { hasManagedCodexConfig } = h.load("src/types.ts");
  const ready = { config_exists: true, api_key: "fake-new", model: "gpt-5.6-sol", base_url: "https://bob-api.com/" };
  assert.equal(hasManagedCodexConfig(ready), true);
  assert.equal(hasManagedCodexConfig({ ...ready, requires_login_repair: true }), true);
  assert.equal(hasManagedCodexConfig({ ...ready, base_url: "https://bob-api.com/v1/" }), true);
  for (const host of ["www.bob-api.com", "api.bob-api.com", "helper.bob-api.com", "taijiai.online"]) {
    assert.equal(hasManagedCodexConfig({ ...ready, base_url: `https://${host}/v1` }), true);
  }
  for (const base_url of ["https://taijiai.online.bad.example", "http://taijiai.online",
    "https://bob-api.com:8080", "https://user@bob-api.com", "https://bob-api.com/path",
    "https://bob-api.com/v1?group=old", "not a url"]) {
    assert.equal(hasManagedCodexConfig({ ...ready, base_url }), false);
  }
  assert.equal(hasManagedCodexConfig(null), false);
  assert.equal(hasManagedCodexConfig({ config_exists: true }), false);
  for (const change of [
    { config_exists: false }, { requires_key_migration: true }, { api_key: " " }, { model: "" }, { base_url: "" },
    { base_url: "https://old.example/v1" }, { base_url: "https://bob-api.com.example/v1" },
  ]) assert.equal(hasManagedCodexConfig({ ...ready, ...change }), false);
});

test("selecting a WorkBuddy account key includes the API version", async () => {
  const h = await credentialInput();
  h.render({ toolId: "workbuddy", destinationUrl: "https://old.example/v1" });
  h.capture.handleKeySelected("sk-fake-new", fakeToken);
  assert.deepEqual(h.destinations, ["https://bob-api.com/v1"]);
});

test("selecting an account key replaces a previous relay destination", async () => {
  const h = await credentialInput();
  h.render({ destinationUrl: "https://api.kunkunapi.top/" });
  assert.deepEqual(h.destinations, []);
  h.capture.handleKeySelected("sk-fake-new", fakeToken);
  assert.deepEqual(h.destinations, ["https://bob-api.com/"]);
  assert.deepEqual(h.changed, ["sk-fake-new"]);
  assert.equal(h.env.notices.filter(([, text]) => text.includes("切换到 BobAPI")).length, 1);
  assert.equal(h.env.count("confirmCredentialDestination"), 0);
});

test("credential broadcasts switch all mounted panels without duplicate notices", async () => {
  const env = environment();
  const first = await credentialInput(env), second = await credentialInput(env);
  second.render({ toolId: "workbuddy" });
  env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens",
    detail: { id: 11, name: "fake", toolIds: ["chatgpt", "workbuddy"] } });
  await settle(first); await settle(second);
  assert.deepEqual(first.destinations, ["https://bob-api.com/"]);
  assert.deepEqual(second.destinations, ["https://bob-api.com/v1"]);
  assert.equal(env.notices.filter(([kind]) => kind === "info").length, 0);
});

test("credential sync events affect only toolIds that actually succeeded", async () => {
  const h = await credentialInput();
  h.env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens", detail: { id: 11, name: "fake", toolIds: ["claude"] } });
  await settle(h); assert.equal(h.env.count("getTokenKey"), 0); assert.equal(h.changed.length, 0);
  h.env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens", detail: { id: 11, name: "fake", toolIds: ["chatgpt"] } });
  await settle(h); assert.equal(h.env.count("getTokenKey"), 1); assert.equal(h.changed[0], "sk-fake-test-only");
  assert.deepEqual(h.destinations, ["https://bob-api.com/"]);
});

test("credential confirmation cannot authorize after the auth session changes", async () => {
  const h = await credentialInput(), wait = deferred(); h.env.impl.confirmCredentialDestination = () => wait.promise;
  const pending = h.capture.handleConfirmDestination(); h.env.changeAuth(2); h.render();
  wait.resolve({ authorized: true }); await pending; await settle(h);
  assert.equal(h.capture.credentialStatus, null);
  assert.equal(h.env.events.filter((event) => event.type === "ai_helper_credential_authorized").length, 0);
});

test("credential sync key response cannot overwrite a manually replaced input", async () => {
  const h = await credentialInput(), wait = deferred(); h.env.impl.getTokenKey = () => wait.promise;
  h.env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens", detail: { id: 11, name: "fake", toolIds: ["chatgpt"] } });
  h.render({ value: "sk-fake-manually-edited" }); wait.resolve("sk-fake-old-sync"); await settle(h);
  assert.equal(h.changed.length, 0); assert.deepEqual(h.destinations, []);
});

test("credential sync keeps the latest event when key responses arrive in reverse order", async () => {
  const h = await credentialInput(), old = deferred(), current = deferred();
  h.env.impl.getTokenKey = (id) => id === 11 ? old.promise : current.promise;
  h.env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens", detail: { id: 11, name: "fake-old", toolIds: ["chatgpt"] } });
  h.env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens", detail: { id: 22, name: "fake-new", toolIds: ["chatgpt"] } });
  current.resolve("sk-fake-latest-sync"); await settle(h);
  old.resolve("sk-fake-old-sync"); await settle(h);
  assert.deepEqual(h.changed, ["sk-fake-latest-sync"]);
});

for (const nextAccount of [2, 1]) {
  test(`real bound-token hook drops a late list response after ${nextAccount === 1 ? "same-user relogin" : "A-to-B login"}`, async () => {
    const env = environment(), old = deferred();
    env.impl.getUserTokens = () => old.promise;
    const h = new Harness("BoundTokenGroupHost", env); h.flush();
    env.changeAuth(nextAccount);
    env.impl.getUserTokens = () => [];
    h.render();
    old.resolve([{ ...fakeToken, key: "sk-fake-input-only", group: "old-account-private-group" }]);
    await settle(h);
    assert.equal(h.capture.group, null);
    assert.equal(env.storage.has("bound_token_chatgpt"), false);
  });
}

test("real bound-token hook invalidates old requests and callbacks on auth event before rerender", async () => {
  const env = environment(), old = deferred();
  env.impl.getUserTokens = () => old.promise;
  const h = new Harness("BoundTokenGroupHost", env); h.flush();
  const oldCallbacks = h.capture;
  env.changeAuth(2);
  oldCallbacks.onBoundTokenChange({ id: 11, name: "old", group: "obsolete-group" });
  env.window.dispatchEvent({ type: "ai_helper_group_updated", detail: { toolId: "chatgpt" } });
  old.resolve([{ ...fakeToken, key: "sk-fake-input-only", group: "old-account-private-group" }]);
  await Promise.resolve(); await Promise.resolve();
  env.impl.getUserTokens = () => [];
  h.render(); await settle(h);
  assert.equal(h.capture.group, null);
  assert.equal(env.storage.has("bound_token_chatgpt"), false);
});

test("real bound-token hook stops known-binding lookup when the session changes", async () => {
  const env = environment(), key = deferred();
  env.storage.set("bound_token_claude", JSON.stringify({ id: 11, name: "old-other-tool" }));
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "" }];
  env.impl.getTokenKey = () => key.promise;
  const h = await ready("BoundTokenGroupHost", env);
  assert.equal(env.count("getTokenKey"), 1);
  env.changeAuth(2); env.impl.getUserTokens = () => [];
  h.render();
  key.resolve("sk-fake-input-only");
  await settle(h);
  assert.equal(h.capture.group, null);
  assert.equal(env.storage.has("bound_token_chatgpt"), false);
  assert.equal(env.count("getTokenKey"), 1);
});

test("real bound-token hook does not fetch every unbound token Key", async () => {
  const env = environment();
  env.impl.getUserTokens = () => [
    { ...fakeToken, key: "" },
    { ...fakeToken, id: 12, key: "" },
    { ...fakeToken, id: 13, key: "" },
  ];
  const h = await ready("BoundTokenGroupHost", env);
  assert.equal(h.capture.group, null);
  assert.equal(env.count("getTokenKey"), 0);
});

test("real bound-token hook can resolve a key through the cursor binding", async () => {
  const env = environment();
  env.storage.set("bound_token_cursor", JSON.stringify({ id: 11, name: "cursor-token" }));
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "" }];
  env.impl.getTokenKey = () => "sk-fake-input-only";
  const h = await ready("BoundTokenGroupHost", env);
  assert.equal(h.capture.group, "default");
  assert.equal(env.count("getTokenKey"), 1);
});

test("real bound-token hook clears preserved group after an empty token list", async () => {
  const env = environment();
  env.storage.set("bound_token_chatgpt", JSON.stringify({ id: 11, name: "old", group: "stale-group" }));
  env.impl.getUserTokens = () => [];
  const h = await ready("BoundTokenGroupHost", env, { preserveWhileResolving: true });
  assert.equal(h.capture.group, null);
});

test("real bound-token hook clears preserved group after a failed token-list read", async () => {
  const env = environment();
  env.storage.set("bound_token_chatgpt", JSON.stringify({ id: 11, name: "old", group: "stale-group" }));
  // Not a rate limit or network failure: the cached group cannot be trusted.
  env.impl.getUserTokens = () => { throw new Error("登录状态已失效，请重新登录"); };
  const h = await ready("BoundTokenGroupHost", env, { preserveWhileResolving: true });
  assert.equal(h.capture.group, null);
});

for (const [label, message] of [
  ["HTTP 429", "Bob API 请求受限 (HTTP 429)，请在 5 秒后重试"],
  ["server 429 text", "请求过于频繁（HTTP 429）"],
  ["network failure", "获取 API Key 列表失败: error sending request for url (https://example.test/api/token/search)"],
]) {
  for (const preserveWhileResolving of [true, false]) {
    test(`real bound-token hook keeps the shown group after a ${label} (preserve=${preserveWhileResolving})`, async () => {
      const env = environment();
      env.storage.set("bound_token_chatgpt", JSON.stringify({ id: 11, name: "old", group: "kept-group" }));
      env.impl.getUserTokens = () => { throw new Error(message); };
      const h = await ready("BoundTokenGroupHost", env, { preserveWhileResolving });
      assert.equal(h.capture.group, "kept-group");
      assert.equal(JSON.parse(env.storage.get("bound_token_chatgpt")).group, "kept-group");
    });
  }
}

test("real bound-token hook keeps the shown group when the bound key read is rate limited", async () => {
  const env = environment();
  env.storage.set("bound_token_chatgpt", JSON.stringify({ id: fakeToken.id, name: "old", group: "kept-group" }));
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "" }];
  env.impl.getTokenKey = () => { throw new Error("读取明文 API Key 失败: Bob API 请求受限 (HTTP 429)，请在 3 秒后重试"); };
  const h = await ready("BoundTokenGroupHost", env, { preserveWhileResolving: true });
  assert.equal(h.capture.group, "kept-group");
});

test("real bound-token hook ignores a key result after unmount", async () => {
  const env = environment(), key = deferred();
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "" }];
  env.impl.getTokenKey = () => key.promise;
  const h = await ready("BoundTokenGroupHost", env);
  h.unmount(); key.resolve("sk-fake-input-only"); await Promise.resolve(); await Promise.resolve();
  assert.equal(env.storage.has("bound_token_chatgpt"), false);
});

test("real bound-token hook commits a current match after effect cleanup/setup replay", async () => {
  const env = environment(), old = deferred();
  env.impl.getUserTokens = () => old.promise;
  const h = new Harness("BoundTokenGroupHost", env); h.flush();
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "sk-fake-input-only", group: "current-group" }];
  h.replayEffects(); await settle(h);
  old.resolve([{ ...fakeToken, key: "sk-fake-input-only", group: "obsolete-group" }]);
  await settle(h);
  assert.equal(h.capture.group, "current-group");
  assert.equal(JSON.parse(env.storage.get("bound_token_chatgpt")).group, "current-group");
});

test("bound-token hook matches a masked list Key locally without reading plaintext", async () => {
  const env = environment();
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "fake**********only", group: "masked-group" }];
  const h = await ready("BoundTokenGroupHost", env);
  assert.equal(h.capture.group, "masked-group");
  assert.equal(env.count("getTokenKey"), 0);
});

test("bound-token hook refuses an ambiguous masked Key match", async () => {
  const env = environment();
  env.impl.getUserTokens = () => [
    { ...fakeToken, key: "fake**********only", group: "group-a" },
    { ...fakeToken, id: 12, key: "fake**********only", group: "group-b" },
  ];
  const h = await ready("BoundTokenGroupHost", env);
  assert.equal(h.capture.group, null);
  assert.equal(env.count("getTokenKey"), 0);
});

test("masked Key comparison requires enough visible characters", async () => {
  const { isKeyMatch } = new Harness("BoundTokenGroupHost", environment()).boundTokenGroup;
  assert.equal(isKeyMatch("fa*****y", "sk-fake-input-only"), false);
  assert.equal(isKeyMatch("fake****only", "sk-fake-input-only"), true);
  assert.equal(isKeyMatch("fake****only", "fake****only"), false);
  assert.equal(isKeyMatch("fake****nope", "sk-fake-input-only"), false);
});

test("bound-token hook reads a plaintext Key once and later resolves it from the local fingerprint", async () => {
  const env = environment();
  env.storage.set("bound_token_cursor", JSON.stringify({ id: 11, name: "cursor-token" }));
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "" }];
  env.impl.getTokenKey = () => "sk-fake-input-only";
  const first = await ready("BoundTokenGroupHost", env);
  assert.equal(first.capture.group, "default");
  assert.equal(env.count("getTokenKey"), 1);
  first.unmount();
  for (const toolId of ["chatgpt", "claude"]) {
    const next = await ready("BoundTokenGroupHost", env, { toolId });
    assert.equal(next.capture.group, "default");
  }
  assert.equal(env.count("getTokenKey"), 1);
});

test("bound-token hook skips the plaintext read when the stored fingerprint proves a different Key", async () => {
  const env = environment();
  env.storage.set("bound_token_chatgpt", JSON.stringify({ id: 11, name: "old", group: "stale-group" }));
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "" }];
  env.impl.getTokenKey = () => "sk-fake-some-other-key";
  const first = await ready("BoundTokenGroupHost", env);
  assert.equal(first.capture.group, null);
  assert.equal(env.count("getTokenKey"), 1);
  first.unmount();
  env.storage.set("bound_token_chatgpt", JSON.stringify({ id: 11, name: "old", group: "stale-group" }));
  const second = await ready("BoundTokenGroupHost", env);
  assert.equal(second.capture.group, null);
  assert.equal(env.storage.has("bound_token_chatgpt"), false);
  assert.equal(env.count("getTokenKey"), 1);
});

test("Key fingerprints persist while logged in and are cleared on logout or account switch", async () => {
  const fpKey = "ai_helper_token_key_fp_v1";
  const h = await ready("AuthProvider");
  h.env.impl.getAuthState = () => auth(1);
  h.capture.onLoginSuccess(auth(1).user); await settle(h);
  h.env.storage.set(fpKey, JSON.stringify({ 11: "fp" }));
  await h.capture.refreshState(); await settle(h);
  assert.ok(h.env.storage.has(fpKey), "same logged-in account keeps local fingerprints");
  h.env.impl.getAuthState = () => auth(2);
  h.capture.onLoginSuccess(auth(2).user); await settle(h);
  assert.equal(h.env.storage.has(fpKey), false, "account switch clears fingerprints");
  h.env.storage.set(fpKey, JSON.stringify({ 12: "fp" }));
  h.env.impl.getAuthState = () => auth(null);
  await h.capture.refreshState(); await settle(h);
  assert.equal(h.env.storage.has(fpKey), false, "logged-out state clears fingerprints");
});

test("token modal reads the local list on open and forces a server read only on manual refresh", async () => {
  const h = await ready("TokenSelectModal");
  const reads = h.env.calls.get("getUserTokens");
  assert.ok(reads.length >= 1);
  assert.ok(reads.every((args) => !args[1]), "opening the modal must not bypass the local cache");
  await h.capture.loadTokens(true); await settle(h);
  assert.equal(reads.at(-1)[1], true);
});

// Home page: mount the real lobby with mocked detection and read what each card is told.
async function mountLobby({ detected = [], running = [], configs = {}, env = environment() } = {}) {
  const info = (app_type) => ({ app_type, exists: detected.includes(app_type),
    path: detected.includes(app_type) ? `/fake/${app_type}` : "", source: "test", is_running: running.includes(app_type) });
  const config = (name, base) => async () => ({ ...base, ...configs[name] });
  const tray = [];
  Object.assign(env.api, {
    detectAllAppPaths: async () =>
      ["claude", "codex", "chatgpt", "workbuddy", "acciowork", "cursor", "dsh", "claude_desktop"].map(info),
    getAppPaths: async () => ({}),
    getClaudeConfig: config("claude", { api_key: "", model: "" }),
    getCodexConfig: config("codex", { api_key: "", model: "" }),
    getCursorConfig: config("cursor", { api_key: "", model: "" }),
    getWorkbuddyConfig: config("workbuddy", { api_key: "", model: "", configured_models: [] }),
    getAccioConfig: config("acciowork", { api_key: "", model: "" }),
    getDshConfig: config("dsh", { routes: [] }),
    updateTray: async (rows) => { tray.push(rows); },
  });
  const h = await ready("AgentMatrixLobby", env, { onSelectTool() {}, onOpenEnvironmentCheck() {} });
  const nodes = (type) => {
    const found = [];
    (function visit(node) {
      if (Array.isArray(node)) return node.forEach(visit);
      if (!node || typeof node !== "object") return;
      if (node.type === type) found.push(node);
      visit(node.props?.children);
    })(h.tree);
    return found;
  };
  return { h, env, tray, nodes,
    card: (id) => nodes("AgentCard").find((node) => node.props.agent.id === id)?.props };
}
async function lobbyCards(options) {
  const lobby = await mountLobby(options);
  const cards = Object.fromEntries(lobby.nodes("AgentCard").map((node) => [node.props.agent.id, node.props.agent]));
  lobby.h.unmount();
  return cards;
}
const leftover = { config_exists: true, is_installed: true };
const written = { ...leftover, api_key: "sk-fake-test-only" };

test("home page never treats the Claude desktop app as the Claude Code CLI", async () => {
  // Only the desktop app is installed: no configure, no open, and the card says why.
  let claude = (await lobbyCards({ detected: ["claude_desktop"], configs: { claude: leftover } }))["claude-cli"];
  assert.equal(claude.status, "uninstalled");
  assert.equal(claude.appExists, false);
  assert.match(claude.uninstalledNote, /桌面版/);
  // Configured before this was understood: still nothing to open.
  claude = (await lobbyCards({ detected: ["claude_desktop"], configs: { claude: written } }))["claude-cli"];
  assert.equal(claude.status, "installed");
  assert.equal(claude.appExists, false);
  assert.match(claude.uninstalledNote, /桌面版/);
  // With the CLI installed next to the desktop app the card behaves as usual.
  claude = (await lobbyCards({ detected: ["claude", "claude_desktop"], configs: { claude: written } }))["claude-cli"];
  assert.equal(claude.appExists, true);
  assert.equal(claude.uninstalledNote, undefined);
});

test("the shared card shows the running state of the client it actually opens", async () => {
  const cli = (await lobbyCards({ detected: ["codex"], running: ["codex"] }))["codex-cli"];
  assert.equal(cli.name, "Codex CLI");
  assert.equal(cli.running, true);
  const both = (await lobbyCards({ detected: ["chatgpt", "codex"], running: ["codex"] }))["codex-cli"];
  assert.equal(both.name, "ChatGPT");
  assert.match(both.subtitle, /Codex CLI/);
  assert.equal(both.running, false);
});

test("home page offers to open software only when it can be started", async () => {
  const configs = { claude: written, codex: { ...written, base_url: "https://bob-api.com/", model: "gpt-5.6-sol" }, workbuddy: written,
    dsh: { is_installed: true, routes: [{ kind: "domestic", configured: true, api_key: "sk-fake-test-only", models: ["fake-model"] }] } };
  const ids = ["claude-cli", "codex-cli", "workbuddy-app", "dsh-app"];
  // A config file left on disk is not an installed program.
  const missing = await lobbyCards({ configs });
  for (const id of ids) {
    assert.equal(missing[id].status, "installed", id);
    assert.equal(missing[id].appExists, false, id);
  }
  assert.equal(missing["claude-cli"].uninstalledNote, undefined);
  const present = await lobbyCards({ detected: ["claude", "codex", "workbuddy", "dsh"], configs });
  for (const id of ids) assert.equal(present[id].appExists, true, id);
  // Detection can miss an install, so a leftover config still allows configuring.
  const fresh = await lobbyCards({ detected: ["codex"], configs: { claude: leftover, codex: written } });
  assert.equal(fresh["codex-cli"].status, "unconfigured");
  assert.equal(fresh["claude-cli"].status, "unconfigured");
});

// The config modal: writing the config and testing the interface are two separate actions.
const restrictedBody = '错误详情: {"error":{"message":"已拦截（Key 有效，无需重新登录）：Claude 模型目前只接受 Claude Code 这类客户端发来的请求。 | Blocked: Claude models currently accept requests only from clients such as Claude Code"}}';
async function configModal({ mode, test = () => ({ success: true, message: "ok", statusCode: 200, latencyMs: 5 }),
  save = async () => {}, props = {}, api = {}, managed = true } = {}) {
  const env = environment();
  const calls = [], outcome = { success: 0, failure: [] };
  Object.assign(env.api, {
    setClaudeConfig: async (...args) => { calls.push(["setClaudeConfig", ...args]); return save(); },
    getCredentialStatus: async () => ({ source: managed ? "managed" : "external", authorized: true }),
    testClaudeStream: async (url, key, model, onEvent) => {
      calls.push(["testClaudeStream", url, key, model]);
      return test(onEvent);
    },
    checkAppProcessStatus: async () => false,
    ...api,
  });
  const h = await ready("TerminalTestModal", env, { type: "claude", url: "https://fake.example/",
    apiKey: "sk-fake-test-only", model: "fake-model", ...(mode ? { mode } : {}),
    onSuccess: () => { outcome.success++; }, onFailure: (...args) => { outcome.failure.push(args); }, ...props });
  const count = (name) => calls.filter(([call]) => call === name).length;
  return { h, env, calls, outcome, count };
}
const http403 = (onEvent, body) => {
  if (body) onEvent({ type: "log", data: { text: body, level: "error" } });
  onEvent({ type: "finish", data: { success: false, message: "服务返回 HTTP 403", latency_ms: 5, status_code: 403 } });
  return { success: false, message: "服务返回 HTTP 403", statusCode: 403 };
};

test("ChatGPT and Codex reject Claude aliases before either saving or testing", async () => {
  for (const mode of ["test", "apply"]) {
    let calls = 0;
    const { h, outcome } = await configModal({
      mode, props: { type: "codex", model: "sonnet-4-5" },
      api: { setCodexConfig: async () => { calls++; }, testCodexStream: async () => { calls++; } },
    });
    assert.equal(calls, 0);
    assert.match(outcome.failure[0][0], /不支持配置 Claude/);
    assert.equal(outcome.failure[0][1], "change-model");
    h.unmount();
  }
});

test("Claude-only groups block incompatible writes but still allow saving Claude Code without a test", async () => {
  for (const apiKeyGroup of ["Claude code Max【DR】", "new-group"]) {
    let writes = 0;
    const api = {
      getPricingData: async () => ({ success: true, usable_group: { "new-group": "禁止外接" } }),
      setCodexConfig: async () => { writes++; },
    };
    const blocked = await configModal({ props: { type: "codex", apiKeyGroup }, api });
    assert.equal(writes, 0);
    assert.match(blocked.outcome.failure[0][0], /只能在 Claude Code/);
    blocked.h.unmount();
    const allowed = await configModal({ props: { type: "claude", apiKeyGroup }, api });
    assert.equal(allowed.count("setClaudeConfig"), 1);
    assert.equal(allowed.count("testClaudeStream"), 0);
    assert.equal(allowed.outcome.success, 1);
    allowed.h.unmount();
  }
});

test("a missing subscription takes precedence over other HTTP 403 troubleshooting", async () => {
  const { h, outcome, count } = await configModal({
    mode: "test", test: event => http403(event, restrictedBody + " SUBSCRIPTION_NOT_FOUND"),
  });
  assert.equal(count("setClaudeConfig"), 0);
  assert.match(outcome.failure[0][0], /没有有效订阅/);
  assert.equal(outcome.failure[0][1], undefined);
  h.unmount();
});

test("saving a client config never waits for a test request to succeed", async () => {
  let reply = (onEvent) => http403(onEvent, restrictedBody);
  const { h, calls, outcome, count } = await configModal({ test: (onEvent) => reply(onEvent) });
  // Default mode writes straight away and sends no request.
  assert.deepEqual(calls, [["setClaudeConfig", "https://fake.example/", "sk-fake-test-only", "fake-model"]]);
  assert.equal(outcome.success, 1);
  assert.deepEqual(outcome.failure, []);
  // Testing afterwards is optional. A failing test changes nothing that was saved and is not reported as a failed save.
  findButton(h.tree, "测试接口").props.onClick(); await settle(h);
  assert.equal(count("testClaudeStream"), 1);
  assert.equal(count("setClaudeConfig"), 1);
  assert.equal(outcome.success, 1);
  assert.deepEqual(outcome.failure, []);
  assert.match(textOf(h.tree), /接口测试未通过，已写入的配置不受影响/);
  assert.match(textOf(h.tree), /只接受软件本身发来的请求/);
  // It can be repeated, still without touching the config.
  reply = () => ({ success: true, message: "ok", statusCode: 200 });
  findButton(h.tree, "重新测试").props.onClick(); await settle(h);
  assert.equal(count("testClaudeStream"), 2);
  assert.equal(count("setClaudeConfig"), 1);
  assert.match(textOf(h.tree), /接口测试通过/);
  h.unmount();
});

test("testing an interface sends one request and never writes a config", async () => {
  const passed = await configModal({ mode: "test" });
  assert.deepEqual(passed.calls, [["testClaudeStream", "https://fake.example/", "sk-fake-test-only", "fake-model"]]);
  assert.equal(passed.outcome.success, 1);
  passed.h.unmount();
  // A model that only answers its own client is not a broken key: no "reconfigure", no "log in again".
  const restricted = await configModal({ mode: "test", test: (onEvent) => http403(onEvent, restrictedBody) });
  assert.equal(restricted.count("setClaudeConfig"), 0);
  assert.equal(restricted.outcome.success, 0);
  assert.equal(restricted.outcome.failure.length, 1);
  assert.match(restricted.outcome.failure[0][0], /只接受软件本身发来的请求.*已保存的设置不受影响/);
  assert.equal(restricted.outcome.failure[0][1], undefined);
  restricted.h.unmount();
  // Any other 403 points at the saved key.
  const refused = await configModal({ mode: "test", test: (onEvent) => http403(onEvent) });
  assert.equal(refused.count("setClaudeConfig"), 0);
  assert.equal(refused.outcome.failure[0][1], "reconfigure");
  refused.h.unmount();
});

test("save retries run once and a later test uses the confirmed target even if the form changes", async () => {
  const saved = deferred();
  let attempts = 0;
  const { h, calls, outcome, count } = await configModal({
    save: () => ++attempts === 1 ? Promise.reject(new Error("write failed")) : saved.promise,
  });
  assert.equal(outcome.failure.length, 1);
  h.render({ url: "https://another.example/", model: "other", apiKey: "different-fake-key" });
  const retry = findButton(h.tree, "重试写入").props.onClick;
  retry(); retry(); h.replayEffects();
  assert.equal(count("setClaudeConfig"), 2);
  assert.equal(count("testClaudeStream"), 0);
  saved.resolve(); await settle(h);
  const testSaved = findButton(h.tree, "测试接口").props.onClick;
  testSaved(); testSaved(); await settle(h);
  assert.deepEqual(calls.at(-1), ["testClaudeStream", "https://fake.example/", "sk-fake-test-only", "fake-model"]);
  assert.equal(count("testClaudeStream"), 1);
  assert.equal(outcome.success, 1);
  h.unmount();
});

test("late stream events, successes and rejections cannot reach a reopened or logged-out modal", async () => {
  const oldTest = deferred(), newTest = deferred();
  let first = true, oldEvent;
  const { h, env, outcome } = await configModal({ mode: "test", test: (onEvent) => {
    if (!first) return newTest.promise;
    first = false; oldEvent = onEvent; return oldTest.promise;
  } });
  h.render({ open: false });
  h.render({ open: true, model: "new-model" });
  oldEvent({ type: "chunk", data: { delta: "obsolete stream chunk" } });
  oldTest.resolve({ success: true }); await settle(h);
  assert.doesNotMatch(textOf(h.tree), /obsolete stream chunk/);
  assert.equal(outcome.success, 0);
  env.changeAuth(2);
  newTest.reject(new Error("obsolete failure")); await settle(h);
  assert.deepEqual(outcome.failure, []);
  assert.deepEqual(env.notices, []);
  h.unmount();
});

test("an unmounted home save finishes only in the same account; a closed modal cannot run follow-up actions", async () => {
  for (const action of ["navigate", "switch account", "close"]) {
    const saved = deferred();
    let starts = 0;
    const { h, env, outcome } = await configModal({
      props: { type: "acciowork", isSessionCurrent: () => true },
      api: { setAccioConfig: () => saved.promise, startAccioBridge: async () => ++starts },
    });
    if (action === "close") h.render({ open: false });
    else h.unmount();
    if (action === "switch account") env.changeAuth(2);
    saved.resolve(); await settle(h);
    assert.equal(starts, action === "navigate" ? 1 : 0, action);
    assert.equal(outcome.success, action === "navigate" ? 1 : 0, action);
    assert.deepEqual(env.notices, []);
  }
});

test("failure actions distinguish model access, billing, rate limits and external credentials", async () => {
  for (const [message, statusCode, managed, fix, expected] of [
    ["insufficient_quota", 403, true, "topup", /余额不足/],
    ["insufficient permissions", 403, true, "reconfigure", /权限/],
    ["quota rate limit", 429, true, undefined, /暂时限流/],
    ["insufficient_quota", 402, false, undefined, /密钥所属的服务/],
    ["unauthorized", 401, false, undefined, /高级设置/],
    ["此密钥尚未获准用于当前节点，请在密钥输入处确认目标", null, false, undefined, /密钥输入处确认/],
  ]) {
    const { h, outcome } = await configModal({ mode: "test", managed,
      test: (onEvent) => {
        if (statusCode) onEvent({ type: "log", data: { level: "error", text: "错误详情: " + message } });
        return { success: false, statusCode, message: statusCode ? "服务返回 HTTP " + statusCode : message };
      } });
    assert.equal(outcome.failure[0][1], fix, message);
    assert.match(outcome.failure[0][0], expected, message);
    h.unmount();
  }
});

test("WorkBuddy tests use the saved protocol; custom endpoints stay in the client", async () => {
  for (const [protocol, expected] of [[undefined, "responses"], ["messages", "messages"], ["chat-completions", "chat"]]) {
    const seen = [];
    const record = (name) => async () => { seen.push(name); return { success: true }; };
    const { h } = await configModal({ mode: "test", props: { type: "workbuddy", workbuddyTestProtocol: protocol },
      api: { testCodexStream: record("responses"), testClaudeStream: record("messages"), testWorkbuddyStream: record("chat") } });
    assert.deepEqual(seen, [expected]);
    h.unmount();
  }
  let writes = 0;
  const { h } = await configModal({ props: { type: "workbuddy", workbuddyPayload: { use_custom_protocol: true } },
    api: { setWorkbuddyConfig: async () => { writes++; } } });
  assert.equal(writes, 1);
  assert.equal(findButton(h.tree, "测试接口"), undefined);
  assert.match(textOf(h.tree), /在 WorkBuddy 中验证自定义协议/);
  h.unmount();
});

test("batch configure writes configs without sending test requests", () => {
  const source = fs.readFileSync(path.join(root, "src/components/workbench/BatchTerminalModal.tsx"), "utf8");
  assert.doesNotMatch(source, /test(Claude|Codex|Workbuddy|Accio|Cursor)Stream|runDshConnectivityTests/);
  assert.match(source, /setClaudeConfig\(/);
});

test("cancelled batch cannot save a key after an asynchronous config read", async () => {
  for (const cancel of ["unmount", "change account"]) {
    const env = environment(), config = deferred();
    let current = true, reads = 0, writes = 0;
    env.api.getAccioConfig = async () => { reads++; return config.promise; };
    env.api.setAccioConfig = async () => { writes++; };
    const h = await ready("BatchTerminalModal", env, { targets: ["acciowork"],
      onResolveKey: async () => ({ key: "sk-fake-test-only", token: null }),
      isSessionCurrent: () => current });
    assert.equal(reads, 1);
    if (cancel === "unmount") h.unmount();
    else current = false;
    config.resolve({ base_url: "https://fake.example" });
    await settle(h);
    assert.equal(writes, 0, cancel);
    assert.equal(env.events.length, 0, cancel);
  }
});

test("a partially saved batch offers restart and refresh only for saved clients", async () => {
  const env = environment(), probed = [];
  let writes = 0, refreshed = 0;
  env.api.setClaudeConfig = async () => { writes++; };
  env.api.setCodexConfig = async () => { throw Error("read-only file"); };
  env.api.checkAppProcessStatus = async (target) => { probed.push(target); return true; };
  const h = await ready("BatchTerminalModal", env, { targets: ["claude", "chatgpt"],
    onResolveKey: async () => ({ key: "sk-fake-test-only", token: null }),
    onSuccess: () => { refreshed++; } });
  assert.equal(writes, 1);
  assert.equal(refreshed, 1);
  assert.deepEqual(probed, ["claude"]);
  assert.deepEqual(Array.from(env.events.at(-1).detail.toolIds), ["claude"]);
  assert.match(textOf(h.tree), /部分软件已保存/);
  h.unmount();
});

test("home page configures without testing and tests the saved config on request", async () => {
  const saved = { ...written, base_url: "https://fake.example/", model: "fake-model[1m]" };
  const env = environment();
  env.api.ensureUserToken = async () => ({ ...fakeToken, key: "sk-fake-account-key" });
  const lobby = await mountLobby({ detected: ["claude"], configs: { claude: saved }, env });
  const agent = lobby.card("claude-cli").agent;
  assert.match(agent.subtitle, /^命令行版/);
  assert.match(agent.openLabel, /终端/);
  // 「测试接口」 uses what is saved (no account token is fetched) and only tests.
  lobby.card("claude-cli").onTest(agent); await settle(lobby.h);
  let modal = lobby.nodes("TerminalTestModal")[0].props;
  assert.equal(modal.mode, "test");
  assert.deepEqual([modal.url, modal.apiKey, modal.model], ["https://fake.example/", "sk-fake-test-only", "fake-model"]);
  assert.equal(lobby.card("claude-cli").phase.task, "test");
  modal.onFailure("fake failure", "reconfigure"); await settle(lobby.h);
  assert.deepEqual({ ...lobby.card("claude-cli").phase },
    { kind: "failed", task: "test", text: "fake failure", fix: "reconfigure" });
  // A passing test is shown on the card and binds nothing.
  lobby.card("claude-cli").onTest(agent); await settle(lobby.h);
  modal = lobby.nodes("TerminalTestModal")[0].props;
  await modal.onSuccess(); await settle(lobby.h);
  assert.equal(lobby.card("claude-cli").phase.kind, "done");
  assert.equal(lobby.card("claude-cli").phase.task, "test");
  assert.match(lobby.card("claude-cli").phase.text, /测试通过，「fake-model」可以正常使用/);
  assert.equal(lobby.env.storage.has("bound_token_claude"), false);
  assert.equal(lobby.nodes("TerminalTestModal").length, 0);
  // 「一键配置」 fetches the account key and writes, without a test.
  lobby.card("claude-cli").onConfigure(agent); await settle(lobby.h);
  modal = lobby.nodes("TerminalTestModal")[0].props;
  assert.equal(modal.mode, "apply");
  assert.equal(modal.apiKey, "sk-fake-account-key");
  assert.equal(lobby.card("claude-cli").phase.task, undefined);
  lobby.h.unmount();
});

test("home page shows the Claude desktop app as its own card that is only ever opened", async () => {
  assert.equal((await lobbyCards({ detected: ["claude"], configs: { claude: written } }))["claude-desktop"], undefined);
  const env = environment();
  const opened = [];
  Object.assign(env.api, {
    openClaudeDesktop: async () => { opened.push("desktop"); return "ok"; },
    restartTargetApp: async (...args) => { opened.push(["restart", ...args]); return "ok"; },
    checkAppProcessStatus: async () => true,
  });
  const lobby = await mountLobby({ detected: ["claude", "claude_desktop"], configs: { claude: written }, env });
  const ids = lobby.nodes("AgentCard").map((node) => node.props.agent.id);
  assert.equal(ids[ids.indexOf("claude-cli") + 1], "claude-desktop");
  const desktop = lobby.card("claude-desktop");
  assert.match(desktop.agent.infoOnly.text, /命令行版 Claude Code/);
  // It is never restarted (that would quit the app), never configured, never counted as configured.
  desktop.onOpenApp(desktop.agent); await settle(lobby.h);
  assert.deepEqual(opened, ["desktop"]);
  assert.ok(lobby.tray.length > 0);
  assert.match(desktop.agent.subtitle, /^桌面版/);
  assert.ok(lobby.tray.flat().every((row) => row.name !== desktop.agent.name));
  lobby.h.unmount();
});

async function cardView(props) {
  const clicks = [];
  const on = (name) => () => clicks.push(name);
  const h = await ready("AgentCard", environment(), { onConfigure: on("configure"), onOpenApp: on("open"),
    onInstall: on("install"), onRestore: on("restore"), onResolveAttention: on("attention"), onTest: on("test"),
    onFixFailure: (_agent, fix) => clicks.push(`fix:${fix}`), onOpenAdvanced: on("advanced"), ...props });
  const main = (function find(node) {
    if (Array.isArray(node)) return node.map(find).find(Boolean);
    if (!node || typeof node !== "object") return undefined;
    return node.type === "TactileButton" ? node : find(node.props?.children);
  })(h.tree);
  return { tree: h.tree, clicks, main: textOf(main), text: textOf(h.tree),
    link: (label) => findButton(h.tree, label) };
}
const configuredCard = { id: "claude-cli", name: "Fake App", subtitle: "", category: "cli", icon: "Icon",
  status: "installed", toolKey: "claude", modelFamily: "Claude", appExists: true, configuredModel: "fake-model" };

test("a configured card offers an interface test that leaves the main action alone", async () => {
  let view = await cardView({ agent: configuredCard });
  assert.equal(view.main, "打开 Fake App");
  view.link("测试接口").props.onClick();
  assert.deepEqual(view.clicks, ["test"]);
  assert.equal((await cardView({ agent: { ...configuredCard, status: "unconfigured" } })).link("测试接口"), undefined);
  // While testing the card is busy and says so.
  view = await cardView({ agent: configuredCard, phase: { kind: "working", task: "test", text: "testing" } });
  assert.equal(view.main, "正在测试…");
  assert.equal(view.link("测试接口"), undefined);
  // A failed test did not change the config: the app can still be opened, and the test repeated.
  view = await cardView({ agent: configuredCard, phase: { kind: "failed", task: "test", text: "fake failure" } });
  assert.equal(view.main, "打开 Fake App");
  assert.match(view.text, /测试失败.*fake failure/);
  view.link("重新测试").props.onClick();
  assert.deepEqual(view.clicks, ["test"]);
  assert.ok(view.link("重新配置"));
  // When there is a better next step it becomes the main button, once.
  view = await cardView({ agent: configuredCard,
    phase: { kind: "failed", task: "test", text: "fake failure", fix: "reconfigure" } });
  assert.equal(view.main, "重新配置");
  assert.equal(view.link("重新配置"), undefined);
  assert.equal(view.link("重试"), undefined);
  view = await cardView({ agent: configuredCard, phase: { kind: "done", task: "test", text: "12:00 测试通过" } });
  assert.match(view.text, /测试通过/);
  assert.equal(view.main, "打开 Fake App");
});

test("an info-only card explains itself and offers nothing but opening the app", async () => {
  const view = await cardView({ agent: { ...configuredCard, id: "claude-desktop", status: "unconfigured", toolKey: undefined,
    infoOnly: { badge: "仅官方账号", text: "fake explanation", openLabel: "打开 Fake Desktop" } } });
  assert.equal(view.main, "打开 Fake Desktop");
  assert.match(view.text, /仅官方账号.*fake explanation/);
  for (const label of ["测试接口", "恢复为官方", "重新配置", "高级设置"]) assert.equal(view.link(label), undefined, label);
});

test("a running Cursor connection on a different port still needs attention on the home card", async () => {
  const env = environment();
  env.api.getCursorBridgeStatus = async () => ({ is_running: true, port: 8970 });
  env.api.getCursorPatchStatus = async () => ({ is_installed: true, is_patched: true,
    current_bridge_target: "http://127.0.0.1:8969" });
  const cards = await lobbyCards({ detected: ["cursor"], configs: { cursor: written }, env });
  assert.equal(cards["cursor-ide"].attention.actionLabel, "重试连接");
});

test("home tests the saved DeepSeek default with its own key, URL and route protocol", async () => {
  const domestic = { kind: "domestic", route: "aihelper-cn", configured: true,
    api_key: "fake-domestic", base_url: "https://first.example/v1", models: ["domestic-model"] };
  const claude = { kind: "claude", route: "aihelper-claude", configured: true,
    api_key: "fake-claude", base_url: "https://second.example/team/", models: ["private-alias"] };
  const dsh = { routes: [domestic, claude], default_model: { provider: claude.route, model: "private-alias" } };
  const lobby = await mountLobby({ detected: ["dsh"], configs: { dsh } });
  const card = lobby.card("dsh-app");
  assert.equal(card.agent.configuredKey, claude.api_key);
  assert.equal(card.agent.configuredModel, "private-alias");
  card.onTest(card.agent); await settle(lobby.h);
  const modal = lobby.nodes("TerminalTestModal")[0].props;
  assert.deepEqual([modal.url, modal.apiKey, modal.model], [claude.base_url, claude.api_key, "private-alias"]);
  const calls = [];
  const { h, outcome } = await configModal({ mode: "test", props: { type: "dsh", dshPayload: modal.dshPayload },
    api: { testClaudeStream: async (url, key, model) => {
      calls.push([url, key, model]); return { success: true };
    } } });
  assert.deepEqual(calls, [[claude.base_url, claude.api_key, "private-alias"]]);
  assert.equal(outcome.success, 1);
  h.unmount(); lobby.h.unmount();
});

test("closing a DeepSeek test while its model classification is pending sends no request", async () => {
  const classification = deferred();
  let sent = 0;
  const { h } = await configModal({ mode: "test", props: { type: "dsh",
    dshPayload: { base_url: "https://fake.example/", api_key: "fake", models: ["alias"] } },
    api: { fetchDshModels: async () => ["alias"], classifyDshModels: () => classification.promise,
      testClaudeStream: async () => { sent++; return { success: true }; } } });
  h.unmount();
  classification.resolve([{ model: "alias", kind: "claude" }]); await settle(h);
  assert.equal(sent, 0);
});

test("WorkBuddy reads one saved entry for a test and ignores old results after closing it", async () => {
  const env = environment();
  const entry = { id: "custom-model", name: "My model", url: "https://fake.example/team/v1",
    apiKey: "fake-local-key", api: "openai-responses" };
  env.api.getWorkbuddyTestModel = async () => entry;
  const lobby = await mountLobby({ detected: ["workbuddy"], configs: {
    workbuddy: { ...written, base_url: "https://different.example/", model: "fallback" } }, env });
  const card = lobby.card("workbuddy-app");
  card.onTest(card.agent); await settle(lobby.h);
  const first = lobby.nodes("TerminalTestModal")[0].props;
  assert.deepEqual([first.url, first.apiKey, first.model, first.workbuddyTestProtocol],
    [entry.url, entry.apiKey, entry.id, "responses"]);
  first.onClose(); await settle(lobby.h);
  assert.equal(lobby.card("workbuddy-app").phase, null);
  card.onTest(card.agent); await settle(lobby.h);
  const second = lobby.nodes("TerminalTestModal")[0].props;
  first.onFailure("stale"); await first.onSuccess(); await settle(lobby.h);
  assert.equal(lobby.card("workbuddy-app").phase.kind, "working");
  assert.equal(lobby.nodes("TerminalTestModal")[0].props.model, second.model);
  second.onClose(); await settle(lobby.h);
  env.api.getWorkbuddyTestModel = async () => ({ ...entry, useCustomProtocol: true });
  card.onTest(card.agent); await settle(lobby.h);
  assert.equal(lobby.nodes("TerminalTestModal").length, 0);
  assert.match(lobby.card("workbuddy-app").phase.text, /直接在 WorkBuddy/);
  lobby.h.unmount();
});

test("a missing WorkBuddy model catalog preserves existing models and never fakes a successful write", async () => {
  const env = environment();
  env.api.ensureUserToken = async () => fakeToken;
  env.api.fetchDshModels = async () => { throw Error("offline"); };
  const lobby = await mountLobby({ detected: ["workbuddy"], env });
  const card = lobby.card("workbuddy-app");
  card.onConfigure(card.agent); await settle(lobby.h);
  const modal = lobby.nodes("TerminalTestModal")[0].props;
  assert.equal(modal.workbuddyPrune, false);
  let pruneWas;
  const { h, outcome } = await configModal({ props: { type: "workbuddy", workbuddyPayload: modal.workbuddyPayload,
    workbuddyExtraModels: modal.workbuddyExtraModels, workbuddyPrune: modal.workbuddyPrune }, api: {
    syncWorkbuddyModels: async (_payload, _extra, prune) => {
      pruneWas = prune; return { written: [], skipped: ["glm-5.3"], removed: [] };
    } } });
  assert.equal(pruneWas, false);
  assert.equal(outcome.success, 0);
  assert.match(outcome.failure[0][0], /同名模型/);
  h.unmount(); lobby.h.unmount();
});

test("native connection tests keep the HTTP status, latency and response preview", async () => {
  const env = environment();
  env.window.__TAURI_INTERNALS__ = {};
  env.invoke = async () => ({
    success: false, message: "HTTP 403", status_code: 403, latency_ms: 12, response_preview: "restricted",
  });
  const api = new Harness("AgentCard", env).load("src/lib/api.ts");
  for (const probe of [
    api.testCodexConfig, api.testClaudeConfig, api.testCodexStream, api.testClaudeStream,
    api.testWorkbuddyStream, api.testAccioStream, api.testCursorStream,
  ]) {
    const result = await probe("https://test.example", "fake", "model", () => {});
    assert.equal(result.statusCode, 403);
    assert.equal(result.latencyMs, 12);
    assert.equal(result.responsePreview, "restricted");
  }
});

test("group restrictions flag Claude code Max【DR】 and dynamic 禁止外接 groups without false positives", async () => {
  const h = new Harness("TokenSelectModal");
  const { isClaudeCodeOnlyGroup, getGroupClientRestriction } = h.groupRestrictions;
  assert.equal(isClaudeCodeOnlyGroup("Claude code Max【DR】"), true);
  assert.equal(isClaudeCodeOnlyGroup("claude code max [dr]"), true);
  assert.equal(isClaudeCodeOnlyGroup("Custom-DR", { "Custom-DR": "合作号池，禁止外接" }), true);
  assert.equal(isClaudeCodeOnlyGroup("Custom-DR2", { "Custom-DR2": "禁止第三方客户端接入" }), true);
  assert.equal(isClaudeCodeOnlyGroup("Custom-DR3", { "Custom-DR3": "不支持直接 API 调用" }), true);
  assert.equal(isClaudeCodeOnlyGroup("CC-Kiro-Max", { "CC-Kiro-Max": "【Kiro】Pro 账号，带缓存，" }), false);
  assert.equal(isClaudeCodeOnlyGroup("CC-Kiro-ultra"), false);
  assert.equal(isClaudeCodeOnlyGroup("CC限时满血特价"), false);
  assert.equal(isClaudeCodeOnlyGroup("ClaudeCode Kiro-1"), false);
  assert.equal(isClaudeCodeOnlyGroup("SVIP无限使用", { "SVIP无限使用": "SVIP每日赠送金额仅限改分组可用" }), false);
  const incompatible = getGroupClientRestriction("Claude code Max【DR】", { toolId: "cursor", toolName: "Cursor IDE" });
  assert.equal(incompatible.isTargetCompatible, false);
  assert.match(incompatible.message, /Cursor IDE/);
  const compatible = getGroupClientRestriction("Claude code Max【DR】", { toolId: "claude", toolName: "Claude Code" });
  assert.equal(compatible.isTargetCompatible, true);
});

test("token modal preflight pauses selection for non-Claude tools and full sync on Claude code Max【DR】", async () => {
  const drToken = { ...fakeToken, id: 99, name: "dr-key", group: "Claude code Max【DR】" };
  const h = await ready("TokenSelectModal", environment(), { toolId: "cursor", toolName: "Cursor IDE" });
  await h.capture.handleSelectToken(drToken);
  h.flush();
  assert.equal(h.env.count("getTokenKey"), 0, "must pause before reading plaintext key");
  assert.equal(h.capture.pendingRestrictionConfirm?.action, "select");
  assert.equal(h.capture.pendingRestrictionConfirm?.restriction.isTargetCompatible, false);
  // Explicit confirmation proceeds with selection and emits a warning toast.
  await h.capture.handleSelectToken(drToken, true);
  await settle(h);
  assert.equal(h.env.count("getTokenKey"), 1);
  assert.ok(h.env.notices.some(([kind]) => kind === "warning"));

  const claude = await ready("TokenSelectModal", environment(), { toolId: "claude", toolName: "Claude Code" });
  await claude.capture.handleApplyToAll(drToken);
  claude.flush();
  assert.equal(claude.env.count("applyApiKeyToAgents"), 0, "full sync must pause even when opened from Claude Code");
  assert.equal(claude.capture.pendingRestrictionConfirm?.action, "sync");
  await claude.capture.handleSelectToken(drToken);
  await settle(claude);
  assert.equal(claude.capture.pendingRestrictionConfirm, null, "direct Claude Code selection proceeds with warning toast");
  assert.equal(claude.env.count("getTokenKey"), 1);
  assert.ok(claude.env.notices.some(([kind]) => kind === "warning"));
});

test("ApiKeyInput surfaces client restriction state for bound Claude code Max【DR】 keys", async () => {
  const env = environment();
  env.impl.getUserTokens = () => [{ ...fakeToken, id: 99, name: "dr-key", group: "Claude code Max【DR】", key: "sk-fake-input-only" }];
  env.storage.set("bound_token_cursor", JSON.stringify({ id: 99, name: "dr-key", group: "Claude code Max【DR】" }));
  const h = await ready("ApiKeyInput", env, { toolId: "cursor", toolName: "Cursor IDE" });
  assert.equal(h.capture.groupRestriction?.id, "claude_code_only");
  assert.equal(h.capture.groupRestriction?.isTargetCompatible, false);

  // Parent resolvedGroup overrides stale local boundToken (e.g. after fingerprint match or key change).
  h.render({ resolvedGroup: "default" });
  await settle(h);
  assert.equal(h.capture.groupRestriction, null);
  h.render({ resolvedGroup: "Custom-DR", usableGroup: { "Custom-DR": "禁止外接" } });
  await settle(h);
  assert.equal(h.capture.groupRestriction?.groupName, "Custom-DR");
});

test("TokenSelectModal preloads usableGroup on open and monitor excludes restricted groups from recommendations", async () => {
  const env = environment();
  env.impl.getPricingData = () => ({
    ...pricing(),
    group_ratio: { "Claude code Max【DR】": 2.5, "CC-Kiro-Max": 1, "Custom-DR": 2 },
    usable_group: {
      "Claude code Max【DR】": "Derouter-合作号池，禁止外接",
      "CC-Kiro-Max": "【Kiro】Pro 账号，带缓存",
      "Custom-DR": "禁止第三方客户端",
    },
  });
  const modal = await ready("TokenSelectModal", env, { toolId: "cursor", toolName: "Cursor IDE" });
  assert.equal(modal.capture.pricingInfo.usableGroup["Custom-DR"], "禁止第三方客户端");
  await modal.capture.handleSelectToken({ ...fakeToken, id: 100, name: "dyn-dr", group: "Custom-DR" });
  modal.flush();
  assert.equal(modal.capture.pendingRestrictionConfirm?.action, "select");
  assert.equal(modal.capture.pendingRestrictionConfirm?.restriction.groupName, "Custom-DR");

  const monitor = await ready("ChannelGroupMonitor", env, { toolId: "claude", toolName: "Claude Code" });
  monitor.flush();
  assert.equal(monitor.capture.pricingInfo.usableGroup["Claude code Max【DR】"], "Derouter-合作号池，禁止外接");
});

let failed = 0;
for (const { name, run } of tests) {
  try { await run(); console.log(`PASS ${name}`); }
  catch (error) { failed++; console.error(`FAIL ${name}\n${error.stack}`); }
}
console.log(`${tests.length - failed}/${tests.length} frontend security behavior checks passed`);
if (failed) process.exitCode = 1;
