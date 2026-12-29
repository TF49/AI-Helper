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
const autoToken = { ...fakeToken, group: "auto", key: "sk-fake-account-key" };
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
    prepareMacosUpdate: () => undefined,
    installMacosUpdate: () => true,
    downloadAndInstallUpdate: () => undefined,
    relaunch: () => undefined, exit: () => undefined,
    getUserTokens: () => [fakeToken], getTokenKey: () => "sk-fake-test-only", setSelectedToken: () => undefined,
    applyApiKeyToAgents: (_key, targets) => ({ results: Object.fromEntries(targets.map(id => [id, true])), errors: {} }),
    getPricingData: () => pricing(), getChannelGroupOverview: () => [], getUserAvailableGroups: () => ["target", "auto"],
    getUserGroupOptions: async () => (await env.api.getUserAvailableGroups()).map(name => ({ name })),
    updateUserTokenGroup: (id, group) => ({ ...fakeToken, id, group }), getAuthState: () => auth(null),
    getUserWallet: () => ({ balance: "fake-wallet" }), logoutAccount: () => undefined, openUrl: () => undefined,
    checkAppProcessStatus: () => false, restartTargetApp: () => "ok",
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
      if (component === "ClientResetSection" && relative.endsWith("/SettingsView.tsx")) {
        source += "\nexport { ClientResetSection };";
      }
      if (component === "MemberRates" && relative.endsWith("/HomeBanner.tsx")) {
        source += "\nexport { MemberRates };";
      }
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
        if (name === "sonner") return { toast: {
          dismiss() {},
          ...Object.fromEntries(["success", "warning", "error", "info"].map((kind) =>
            [kind, (...args) => env.notices.push([kind, ...args])])),
        } };
        if (name.endsWith("/api") || name === "./api") return env.api;
        if (name === "@tauri-apps/api/core") return {
          invoke: (...args) => env.invoke(...args),
          Channel: class { constructor(onmessage) { this.onmessage = onmessage; } },
        };
        if (name === "@tauri-apps/plugin-process") return { relaunch: env.api.relaunch, exit: env.api.exit };
        if (name.endsWith("/platform")) return {
          isMac: () => !!env.mac, isAppleSiliconMacBuild: !!env.appleSilicon,
        };
        if (name.endsWith("/theme-provider") && component === "HomeBanner") return { useTheme: env.theme };
        if (name.endsWith("/useAuth")) return { useAuth: () => env.authContext };
        if (name.endsWith("/useModelFetch")) return { useModelFetch: () => ({ models: [], refreshingModels: false }) };
        if (name.endsWith("/useDshKeyStatus")) return {
          useDshKeyStatus: () => ({}), dshKeyStatusId: ({ url, apiKey }) => `${url}::${apiKey}`,
        };
        if (name.endsWith("/useAvatar")) return { AVATAR_ACCEPT: "image/*",
          useAvatar: () => ({ avatar: null, uploadAvatar: async () => {}, removeAvatar() {} }) };
        if (name.endsWith("/quickConfig")) return load("src/lib/quickConfig.ts");
        if (name.endsWith("/tokenStatus")) return load("src/lib/tokenStatus.ts");
        if (name.endsWith("/groupPricing")) return load("src/lib/groupPricing.ts");
        if (name.endsWith("/svipSkins")) return load("src/lib/svipSkins.ts");
        if (name.endsWith("/membership")) return load("src/lib/membership.ts");
        if (name.endsWith("/groupRestrictions")) return load("src/lib/groupRestrictions.ts");
        if (name.endsWith("/modelSelection")) return load("src/lib/modelSelection.ts");
        if (name.endsWith("/quotaDisplay")) return load("src/lib/quotaDisplay.ts");
        if (name.endsWith("/useBoundTokenGroup")) return load("src/lib/useBoundTokenGroup.ts");
        if (name.endsWith("/tokenKeyFingerprint")) return load("src/lib/tokenKeyFingerprint.ts");
        if (name.endsWith("/localPreferences")) return load("src/lib/localPreferences.ts");
        if (name.endsWith("/testFailure")) return load("src/lib/testFailure.ts");
        if (name.endsWith("/dshQuickPayload")) return load("src/lib/dshQuickPayload.ts");
        if (name.endsWith("/workbuddyQuick")) return load("src/lib/workbuddyQuick.ts");
        if (name.endsWith("/groupSetup")) return load("src/lib/groupSetup.ts");
        if (name.endsWith("/verifyQuickConfig")) return load("src/lib/verifyQuickConfig.ts");
        if (name.endsWith("/envConflicts")) return { warnEnvConflicts: async () => {} };
        if (name.endsWith("/secureClipboard")) return { scheduleClipboardClear: (key) => env.clipboardCleanup.push(key) };
        if (name.endsWith("/utils")) return { ...load("src/lib/utils.ts"), cn: (...args) => args.filter((arg) => typeof arg === "string").join(" ") };
        if (name.endsWith("/types")) return load("src/types.ts");
        if (name.endsWith("/ButtonToLoaderToSuccess")) return { ButtonToLoaderToSuccess: button };
        return placeholder;
      };
      const FakeDate = class extends Date { static now() { return env.now; } };
      const sandbox = { exports, URL, require: requireMock, console: { warn() {}, log() {} }, Date: FakeDate,
        __capture: (value) => { this.capture = value; }, window: env.window, document: { body: {}, get hidden() { return !!env.hidden; } },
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
    // Mounted as they are, without the closure-capturing transformer.
    const plain = { ThemeProvider: "src/components/theme-provider.tsx",
      HomeBanner: "src/components/workbench/HomeBanner.tsx",
      MemberRates: "src/components/workbench/HomeBanner.tsx",
      useAppUpdater: "src/components/ForceUpdateModal.tsx",
      ForceUpdateModal: "src/components/ForceUpdateModal.tsx",
      TerminalTestModal: "src/components/TerminalTestModal.tsx",
      ClientResetSection: "src/components/views/SettingsView.tsx",
      CursorPanel: "src/components/CursorPanel.tsx",
      AccioWorkPanel: "src/components/AccioWorkPanel.tsx",
      ClaudePanel: "src/components/ClaudePanel.tsx",
      ChatGPTPanel: "src/components/ChatGPTPanel.tsx",
      WorkbuddyPanel: "src/components/WorkbuddyPanel.tsx",
      DshPanel: "src/components/DshPanel.tsx",
      GroupConfigEntry: "src/components/GroupConfigEntry.tsx",
      InitializationModal: "src/components/InitializationModal.tsx",
      AgentCard: "src/components/workbench/AgentCard.tsx" }[component];
    const filename = plain ? plain
      : lobby ? "src/components/workbench/AgentMatrixLobby.tsx"
      : component === "AccountBalanceCard" ? "src/components/AccountBalanceCard.tsx"
      : component === "PersonalCenterPanel" ? "src/components/account/PersonalCenterPanel.tsx"
      : component === "UsageLogsPanel" ? "src/components/account/UsageLogsPanel.tsx"
      : component === "BoundTokenGroupHost" ? "src/lib/useBoundTokenGroup.ts"
      : component === "AuthProvider" ? "src/lib/useAuth.tsx"
      : component === "TokenSelectModal" ? "src/components/auth/TokenSelectModal.tsx"
        : component === "ApiKeyInput" ? "src/components/ApiKeyInput.tsx" : "src/components/ChannelGroupMonitor.tsx";
    this.fn = load(filename, lobby || plain ? undefined : component)[component];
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
  if ((tree.type === "button" || tree.type === "Button") && textOf(tree) === text) return tree;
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
  current_version: "1.0.93", latest_version: "1.0.94",
  has_update: true, manifest_verified: true, source: "signed-manifest",
};

const macCheckInterval = 6 * 60 * 60 * 1000;
const autoInstallKey = "ai_helper_macos_auto_install";

function macUpdaterEnvironment(check = () => macRelease) {
  const env = environment();
  env.mac = env.api.isTauri = true;
  env.invoke = (command, args) => {
    assert.equal(command, "check_for_updates");
    return check(args);
  };
  return env;
}

test("macOS update IPC works before login and passes only the version, progress channel and install mode", async () => {
  const env = macUpdaterEnvironment(), calls = [], events = [];
  env.window.__TAURI_INTERNALS__ = {};
  env.invoke = async (command, args) => {
    calls.push(command);
    assert.equal(args.version, macRelease.latest_version);
    if (command === "prepare_macos_update") {
      assert.deepEqual(Object.keys(args).sort(), ["onEvent", "version"]);
      args.onEvent.onmessage({ event: "Finished" });
      return;
    }
    assert.deepEqual(Object.keys(args).sort(), ["automatic", "version"]);
    return !args.automatic;
  };
  const api = new Harness("useAppUpdater", env).load("src/lib/api.ts");
  await api.prepareMacosUpdate(macRelease.latest_version, event => events.push(event.event));
  assert.deepEqual(events, ["Finished"]);
  assert.deepEqual(calls, ["prepare_macos_update"]);
  assert.equal(await api.installMacosUpdate(macRelease.latest_version, true), false);
  assert.equal(await api.installMacosUpdate(macRelease.latest_version, false), true);
  assert.deepEqual(calls, ["prepare_macos_update", "install_macos_update", "install_macos_update"]);
});

test("macOS starts unlocked, shares scheduled and manual checks, and stages only after verification", async () => {
  const release = deferred(), prepared = deferred(), install = deferred();
  let queries = 0;
  const env = macUpdaterEnvironment(() => ++queries === 1 ? { ...macRelease, has_update: false } : release.promise);
  env.impl.prepareMacosUpdate = () => prepared.promise;
  env.impl.installMacosUpdate = () => install.promise;
  const h = await ready("useAppUpdater", env);
  assert.equal(h.tree.isBootCheckComplete, true);
  assert.equal(h.tree.autoInstall, false);
  h.replayEffects();
  env.advance(100); await settle(h);
  assert.equal(queries, 1);
  assert.equal(env.notices.length, 0);
  env.advance(macCheckInterval);
  const manual = h.tree.checkForUpdates(true);
  release.resolve(macRelease); await settle(h);
  assert.equal(queries, 2);
  assert.equal(env.count("prepareMacosUpdate"), 1);
  assert.equal(env.count("downloadAndInstallUpdate"), 0);
  const [version, onEvent] = env.calls.get("prepareMacosUpdate")[0];
  assert.equal(version, macRelease.latest_version);
  onEvent({ event: "Started", data: { source: "GitHub", contentLength: 200 } });
  onEvent({ event: "Progress", data: { chunkLength: 80, downloaded: 80, totalBytes: 200 } });
  await settle(h);
  assert.equal(h.tree.downloadProgress, 40);
  assert.equal(h.tree.progressBytes, 80);
  assert.equal(h.tree.totalBytes, 200);
  onEvent({ event: "Finished" });
  h.tree.handleClose(); await settle(h);
  assert.equal(h.tree.phase, "downloading");
  await h.tree.handleInstall();
  assert.equal(env.count("installMacosUpdate"), 0);

  prepared.resolve(); await manual; await settle(h);
  assert.equal(h.tree.isManualChecking, false);
  assert.equal(h.tree.phase, "downloaded");
  assert.equal(env.count("installMacosUpdate"), 0);
  h.tree.handleClose(); await settle(h);
  assert.equal(h.tree.phase, "downloaded");
  await h.tree.checkForUpdates(true); await settle(h);
  assert.equal(env.count("prepareMacosUpdate"), 1);
  assert.equal(queries, 2);

  // A title-bar click and a notification action can race before React re-renders.
  const pending = h.tree.handleInstall();
  env.notices.at(-1)[2].action.onClick();
  await settle(h);
  assert.equal(h.tree.phase, "installing");
  assert.deepEqual(env.calls.get("installMacosUpdate"), [[version, false]]);
  assert.equal(env.count("relaunch"), 0);
  install.resolve(true); await pending; await settle(h);
  assert.equal(h.tree.phase, "ready");
  await h.tree.handleInstall();
  await h.tree.checkForUpdates(true); await settle(h);
  assert.equal(env.count("installMacosUpdate"), 1);
  assert.equal(env.count("relaunch"), 1);
  assert.equal(queries, 2);
  h.unmount();
  assert.equal(env.timers.size, 0);
});

test("macOS opt-in installs an existing download and persists across launches without restarting", async () => {
  const env = macUpdaterEnvironment();
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "downloaded");
  h.tree.setAutoInstall(true); await settle(h);
  assert.equal(h.tree.autoInstall, true);
  assert.equal(env.storage.get(autoInstallKey), "true");
  assert.deepEqual(env.calls.get("installMacosUpdate"), [[macRelease.latest_version, true]]);
  assert.equal(h.tree.phase, "ready");
  h.unmount();

  const next = await ready("useAppUpdater", env);
  assert.equal(next.tree.autoInstall, true);
  env.advance(100); await settle(next);
  assert.equal(next.tree.phase, "ready");
  assert.equal(env.count("installMacosUpdate"), 2);
  assert.deepEqual(env.calls.get("installMacosUpdate")[1], [macRelease.latest_version, true]);
  env.advance(macCheckInterval); await settle(next);
  assert.equal(env.count("relaunch"), 0);
  assert.equal(env.count("exit"), 0);
  assert.equal(env.count("prepareMacosUpdate"), 2);
  env.notices.at(-1)[2].action.onClick(); await settle(next);
  assert.equal(env.count("relaunch"), 1);
});

test("macOS uses the latest auto-install preference when an in-flight download completes", async () => {
  const env = macUpdaterEnvironment(), prepared = deferred();
  env.storage.set(autoInstallKey, "true");
  env.impl.prepareMacosUpdate = () => prepared.promise;
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "downloading");
  h.tree.setAutoInstall(false);
  prepared.resolve(); await settle(h);
  assert.equal(h.tree.phase, "downloaded");
  assert.equal(h.tree.autoInstall, false);
  assert.notEqual(env.storage.get(autoInstallKey), "true");
  assert.equal(env.count("installMacosUpdate"), 0);
});

test("macOS defers an automatic install that needs permission until explicit confirmation", async () => {
  const env = macUpdaterEnvironment();
  env.storage.set(autoInstallKey, "true");
  env.impl.installMacosUpdate = (_version, automatic) => !automatic;
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "downloaded");
  assert.equal(env.count("relaunch"), 0);
  assert.deepEqual(env.calls.get("installMacosUpdate"), [[macRelease.latest_version, true]]);
  await h.tree.handleInstall(); await settle(h);
  assert.equal(h.tree.phase, "ready");
  assert.equal(env.count("prepareMacosUpdate"), 1);
  assert.deepEqual(env.calls.get("installMacosUpdate")[1], [macRelease.latest_version, false]);
  assert.equal(env.count("relaunch"), 1);
});

test("macOS polls past a staged package and ignores its install notification after a newer build is verified", async () => {
  let info = macRelease;
  const checks = [];
  const env = macUpdaterEnvironment(args => {
    checks.push(args && { ...args });
    if (checks.length > 1 && !args?.refresh) return { ...macRelease, source: "macos_prepared" };
    return info;
  });
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.deepEqual(checks, [undefined]);
  const staleAction = env.notices.at(-1)[2].action;
  env.advance(macCheckInterval); await settle(h);
  assert.deepEqual(checks, [undefined, { refresh: true }]);
  assert.equal(env.count("prepareMacosUpdate"), 1);
  info = { ...macRelease, latest_version: "1.0.100" };
  env.advance(macCheckInterval); await settle(h);
  assert.deepEqual(checks, [undefined, { refresh: true }, { refresh: true }]);
  assert.equal(env.count("prepareMacosUpdate"), 2);
  assert.equal(h.tree.phase, "downloaded");
  assert.equal(h.tree.backendInfo.latest_version, info.latest_version);
  staleAction.onClick(); await settle(h);
  assert.equal(env.count("installMacosUpdate"), 0);
  env.notices.at(-1)[2].action.onClick(); await settle(h);
  assert.deepEqual(env.calls.get("installMacosUpdate"), [[info.latest_version, false]]);
});

test("macOS retries failed verification and installation without relaunching on either failure", async () => {
  const env = macUpdaterEnvironment();
  env.impl.prepareMacosUpdate = (_version, onEvent) => {
    onEvent({ event: "Finished" });
    throw new Error("更新包验证失败");
  };
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "error");
  assert.match(h.tree.errorMessage, /更新包验证失败/);
  await h.tree.handleInstall();
  assert.equal(env.count("installMacosUpdate"), 0);
  env.impl.prepareMacosUpdate = () => undefined;
  h.tree.handleRetry(); await settle(h);
  assert.equal(h.tree.phase, "downloaded");
  env.impl.installMacosUpdate = () => { throw new Error("安装失败"); };
  await h.tree.handleInstall(); await settle(h);
  assert.equal(h.tree.phase, "error");
  assert.match(h.tree.errorMessage, /安装失败/);
  assert.equal(env.count("relaunch"), 0);
  env.impl.installMacosUpdate = () => true;
  h.tree.handleRetry(); await settle(h);
  assert.equal(h.tree.phase, "downloaded");
  await h.tree.handleInstall(); await settle(h);
  assert.equal(h.tree.phase, "ready");
  assert.equal(env.count("relaunch"), 1);
});

test("macOS restores the restart action after a WebView reload without another download", async () => {
  const env = macUpdaterEnvironment(() => ({ ...macRelease, source: "macos_installed" }));
  env.storage.set(autoInstallKey, "true");
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "ready");
  assert.equal(h.tree.backendInfo.latest_version, macRelease.latest_version);
  await h.tree.checkForUpdates(true); await settle(h);
  assert.equal(env.count("prepareMacosUpdate"), 0);
  assert.equal(env.count("installMacosUpdate"), 0);
  assert.equal(env.count("relaunch"), 0);
  env.notices.at(-1)[2].action.onClick(); await settle(h);
  assert.equal(env.count("relaunch"), 1);
});

test("macOS reports relaunch failure without force-quitting or reinstalling", async () => {
  const env = macUpdaterEnvironment();
  env.impl.relaunch = () => { throw new Error("relaunch failed"); };
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  await h.tree.handleInstall(); await settle(h);
  assert.equal(h.tree.phase, "ready");
  assert.equal(env.count("exit"), 0);
  assert.equal(env.notices.at(-1)[0], "error");
  env.impl.relaunch = () => undefined;
  await h.tree.handleRestart(); await settle(h);
  assert.equal(env.count("relaunch"), 2);
  assert.equal(env.count("installMacosUpdate"), 1);
});

test("macOS reports automatic manifest verification errors and refuses unsigned downloads", async () => {
  const env = macUpdaterEnvironment(() => { throw "更新清单验证失败：签名不匹配"; });
  env.storage.set(autoInstallKey, "true");
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "error");
  assert.match(h.tree.errorMessage, /更新清单验证失败/);
  assert.equal(env.notices.at(-1)[0], "error");
  for (const manifest_verified of [undefined, false]) {
    env.invoke = async () => ({ ...macRelease, manifest_verified });
    await h.tree.checkForUpdates(true); await settle(h);
    assert.equal(h.tree.phase, "error");
  }
  assert.equal(env.count("prepareMacosUpdate"), 0);
  assert.equal(env.count("installMacosUpdate"), 0);
});

test("macOS restores verified DMGs and distinguishes manual replacement from a completed install", async () => {
  const env = macUpdaterEnvironment(() => ({ ...macRelease, source: "macos_prepared" }));
  env.storage.set(autoInstallKey, "true");
  env.impl.installMacosUpdate = () => false;
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "downloaded");
  assert.deepEqual(env.calls.get("installMacosUpdate"), [[macRelease.latest_version, true]]);
  assert.match(env.notices.at(-1)[1], /手动安装/);
  await h.tree.handleInstall(); await settle(h);
  assert.deepEqual(env.calls.get("installMacosUpdate")[1], [macRelease.latest_version, false]);
  assert.equal(h.tree.phase, "opened");
  const notice = env.notices.at(-1);
  assert.match(notice[1], /已打开/);
  assert.match(notice[2].description, /退出 AI Helper.*拖入.*应用程序/);
  assert.doesNotMatch(notice[1] + notice[2].description, /已安装|重启/);
  await h.tree.checkForUpdates(true); await settle(h);
  env.advance(macCheckInterval); await settle(h);
  assert.equal(h.tree.phase, "opened");
  assert.equal(env.count("prepareMacosUpdate"), 0);
  assert.equal(env.count("installMacosUpdate"), 2);
  assert.equal(env.count("relaunch"), 0);
  assert.equal(env.count("exit"), 0);
});

test("macOS release links stay on the official TF49 repository", async () => {
  const env = macUpdaterEnvironment();
  const { releasePage } = new Harness("useAppUpdater", env).load("src/components/ForceUpdateModal.tsx");
  assert.equal(releasePage({ ...macRelease, download_url: "https://example.com" }),
    "https://github.com/TF49/AI-Helper/releases/tag/v1.0.94");
  assert.equal(releasePage({ ...macRelease, latest_version: "../bad-version" }),
    "https://github.com/TF49/AI-Helper/releases/latest");
});

test("offline macOS checks stay silent at startup and offer the official release page on manual retry", async () => {
  const env = macUpdaterEnvironment(() => { throw new Error("GitHub 无法连接"); });
  const h = await ready("useAppUpdater", env);
  env.advance(100); await settle(h);
  assert.equal(h.tree.phase, "idle");
  assert.equal(h.tree.isBootCheckComplete, true);
  assert.equal(env.notices.length, 0);
  await h.tree.checkForUpdates(true); await settle(h);
  assert.equal(h.tree.phase, "error");
  env.notices.at(-1)[2].action.onClick();
  assert.equal(env.calls.get("openUrl").at(-1)[0], "https://github.com/TF49/AI-Helper/releases/latest");
  assert.equal(env.count("prepareMacosUpdate"), 0);
});

test("Windows retains its release link, startup-only schedule and restart countdown", async () => {
  const env = environment();
  env.api.isTauri = true;
  let queries = 0, restarts = 0;
  env.invoke = async () => { queries++; return { has_update: false, source: "signed-manifest" }; };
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

  const rmb_to_usd_rate = 1.0;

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



async function themeHarness() {
  const env = environment();
  const root = { dataset: {}, classList: { toggle(name, active) { root[name] = active; } } };
  const media = { matches: false, addEventListener(_, fn) { this.change = fn; }, removeEventListener() {} };
  env.window.document = { documentElement: root };
  env.window.matchMedia = () => media;
  env.window.localStorage = {
    getItem: key => env.storage.get(key) ?? null,
    setItem: (key, value) => env.storage.set(key, value),
  };
  env.storage.set("ai-helper-theme", "system");
  const h = await ready("ThemeProvider", env);
  const setGroup = group => {
    env.authContext.wallet = rawWallet({ group });
    h.render();
  };
  return { h, env, root, media, setGroup, theme: () => h.tree.props.value };
}

test("SVIP follows the signed-in account, restores the base mode and keeps skin choices separate", async () => {
  const { h, env, root, media, setGroup, theme } = await themeHarness();
  const { SVIP_SKINS } = h.load("src/lib/svipSkins.ts");
  assert.ok(new Set(SVIP_SKINS.map(s => s.id)).size >= 6);
  assert.equal(root.light, true);
  env.storage.set("ai-helper-theme-svip-1", "invalid");
  for (const group of [null, "default", "VIP", "SVIP-codex", "not-svip", ""]) {
    setGroup(group);
    assert.equal(theme().isSvip, false);
    assert.equal(root.dataset.svipSkin, undefined);
  }
  setGroup("  sVip ");
  assert.equal(root.dataset.svipSkin, SVIP_SKINS[0].id);
  assert.equal(root.dark, true);
  for (const skin of SVIP_SKINS) {
    theme().setSkin(skin); h.flush();
    assert.equal(root.dataset.svipSkin, skin.id);
  }
  assert.equal(env.storage.get("ai-helper-theme"), "system");
  env.changeAuth(null); h.render();
  assert.equal(root.light, true);
  assert.equal(root.dataset.svipSkin, undefined);
  media.matches = true; media.change(); h.flush();
  assert.equal(root.dark, true);
  env.changeAuth(2); setGroup("svip");
  assert.equal(root.dataset.svipSkin, SVIP_SKINS[0].id);
  env.changeAuth(1); setGroup("svip");
  assert.equal(root.dataset.svipSkin, SVIP_SKINS.at(-1).id);
  theme().setTheme("light"); h.flush();
  setGroup("SVIP");
  assert.equal(root.light, true);
  assert.equal(root.dataset.svipSkin, undefined);
  env.changeAuth(1); setGroup("SVIP");
  assert.equal(root.dataset.svipSkin, SVIP_SKINS.at(-1).id);
  setGroup("default");
  assert.equal(root.light, true);
  assert.equal(root.dataset.svipSkin, undefined);
});

test("member wallet labels SVIP separately and never applies an additional discount to points", async () => {
  const env = environment();
  env.authContext.wallet = rawWallet({ group: "svip", quota: 500000 });
  const h = await ready("PersonalCenterPanel", env);
  assert.match(textOf(h.tree), /SVIP 会员/);
  assert.match(textOf(h.tree), /你已享有 SVIP/);
  assert.match(textOf(h.tree), /\$1\.0000/);
  const mock = h.load("src/lib/api.ts");
  const wallet = await mock.getUserWallet();
  assert.equal(wallet.rmb_to_usd_rate, 1);
  assert.equal(wallet.quota_usd, wallet.quota_cny);
  assert.equal(wallet.used_quota_usd, wallet.used_quota_cny);
  env.authContext.wallet = rawWallet({ group: "SVIP-codex" }); h.render();
  assert.match(textOf(h.tree), /标准用户/);
  assert.doesNotMatch(textOf(h.tree), /你已享有 SVIP/);
});

test("wallet cards display USD balances only using 1:1 rate and 500k quota per unit", async () => {

  for (const component of ["AccountBalanceCard", "PersonalCenterPanel"]) {

    const env = environment();

    env.authContext.wallet = rawWallet({

      quota: 163638029,

      used_quota: 380572158,

      quota_usd: 163638029 / 500000,

      quota_cny: 163638029 / 500000,

      used_quota_usd: 380572158 / 500000,

      used_quota_cny: 380572158 / 500000,

      request_count: 22649,

    });

    const h = await ready(component, env);

    const text = textOf(h.tree);

    assert.ok(text.includes("327.2761"), `${component} did not display correct USD balance`);

    // 余额只显示美元，不显示人民币换算金额
    assert.ok(!text.includes("≈ ¥") && !text.includes("= ¥"), `${component} should not display a CNY amount`);
    if (component === "PersonalCenterPanel") assert.match(text, /¥1 = \$1 额度.*500,000 点/);

  }

});



test("an unconfirmed wallet never looks like zero or a full quota pool", async () => {
  for (const component of ["PersonalCenterPanel", "AccountBalanceCard"]) {
    const env = environment();
    env.authContext.wallet = null;
    env.authContext.walletError = "offline";
    const h = await ready(component, env);
    assert.match(textOf(h.tree), /余额未确认/);
    assert.doesNotMatch(textOf(h.tree), /\$0\.0000|100\.0%|标准用户/);
    env.authContext.wallet = rawWallet({ quota_usd: 0, used_quota_usd: 0 });
    env.authContext.walletError = null;
    h.render();
    assert.match(textOf(h.tree), /\$0\.0000/);
    assert.doesNotMatch(textOf(h.tree), /100\.0%/);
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

test("usage logs show cost in USD and CNY at 1:1 rate and 500k points per USD", async () => {

  const env = environment();

  const log = { id: 1, created_at: 1, model_name: "test-model", token_name: "fake-token",

    quota: 1250, prompt_tokens: 1, completion_tokens: 2, use_time: 1 };

  const cutoffs = [];
  env.impl.getUserUsageLogs = (params) => {
    cutoffs.push(params.end_timestamp);
    return { items: [log], total: 1, page: 1, page_size: 20 };
  };

  const h = await ready("UsageLogsPanel", env);

  const text = textOf(h.tree);

  assert.ok(text.includes("0.0025"), "Did not show USD cost for 1250 points");

  assert.match(text, /¥0\.0025/);
  assert.match(text, /¥1 = \$1/);
  assert.ok(!text.includes("0.0006"));
  assert.match(text, /导出本页（\s*1\s*条）/);
  env.advance(60_000);
  await findByTitle(h.tree, "刷新日志").props.onClick();
  await settle(h);
  assert.equal(cutoffs.at(-1), cutoffs[0] + 60);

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

test("only the wallet SVIP group can override base rates, independent of cached pricing identity", async () => {
  const { createGroupPricing, getValidGroupRatio } = (await ready("TokenSelectModal")).groupPricing;
  const rates = { ...pricing(3), user_group: "svip", svip_group_ratio: { target: 0.7, exclusive: 0.5 } };
  for (const group of [undefined, null, "default", "vip", "SVIP-codex"]) {
    const snapshot = createGroupPricing(rates, 100, group);
    assert.equal(getValidGroupRatio(snapshot, "target", 100), 3);
    assert.equal(getValidGroupRatio(snapshot, "exclusive", 100), null);
  }
  const member = createGroupPricing({ ...rates, user_group: "default" }, 100, " SVip ");
  assert.equal(getValidGroupRatio(member, "target", 100), 0.7);
  assert.equal(getValidGroupRatio(member, "default", 100), 1);
  const invalid = createGroupPricing({ ...rates, svip_group_ratio: { target: -1 } }, 100, "svip");
  assert.equal(getValidGroupRatio(invalid, "target", 100), null);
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
  const h = await ready("TokenSelectModal");
  h.env.impl.applyApiKeyToAgents = () => ({ results: { chatgpt: false, claude: true }, errors: { chatgpt: "回读内容不一致" } });
  await h.capture.handleApplyToAll(fakeToken); await settle(h);
  assert.deepEqual(Array.from(h.env.calls.get("applyApiKeyToAgents")[0][1]), ["chatgpt", "claude", "workbuddy", "acciowork"]);
  assert.match(h.env.notices.at(-1)[2].description, /ChatGPT.*回读内容不一致/);
  assert.equal(h.selected.length, 0); assert.equal(h.env.storage.has("bound_token_chatgpt"), false);
  assert.ok(h.env.storage.has("bound_token_claude"));
  const event = h.env.events.find((item) => item.type === "ai_helper_sync_all_tokens");
  assert.equal(event.detail.toolIds.join(","), "claude");
});

test("all failed token writes leave bindings intact and show the verification reason", async () => {
  const h = await ready("TokenSelectModal");
  h.env.impl.applyApiKeyToAgents = () => ({ results: { claude: false }, errors: { claude: "配置回读失败" } });
  await h.capture.handleApplyToAll(fakeToken); await settle(h);
  assert.equal(h.env.notices.at(-1)[0], "error");
  assert.match(h.env.notices.at(-1)[2].description, /Claude Code.*配置回读失败/);
  assert.equal(h.env.storage.size, 0);
  assert.equal(h.selected.length, 0);
  assert.ok(h.env.events.every(event => event.type !== "ai_helper_sync_all_tokens"));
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
    const pending = h.capture[action](fakeToken); await settle(h);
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
  const pending = h.capture.handleSaveTokenGroup(); await settle(h); h.capture.handleCloseEditGroup(); h.flush();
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

test("wallet changes reprice both editors locally, reset consent and stop stale submissions", async () => {
  for (const openEditor of [monitorEditor, tokenEditor]) {
    const env = environment();
    env.impl.getPricingData = () => ({ ...pricing(3), user_group: "svip", svip_group_ratio: { target: 0.7 } });
    const h = await openEditor(env);
    const submit = () => (h.capture.handleConfirmSwitchGroup ?? h.capture.handleSaveTokenGroup)();
    const loadedAt = h.capture.pricingInfo.loadedAt;
    const reads = env.count("getPricingData");
    assert.equal(h.capture.pricingInfo.groupRatio.target, 3);
    await assert.rejects(submit(), /高倍率/);
    if (openEditor === monitorEditor) h.capture.setSwitchModalState(s => ({ ...s, ackHighRatio: true }));
    else h.capture.setRateConfirmed(true);
    h.flush();
    env.now += 1000;
    env.authContext.wallet = rawWallet({ group: "svip" });
    h.render();
    assert.equal(h.capture.pricingInfo.groupRatio.target, 0.7);
    assert.equal(h.capture.pricingInfo.loadedAt, loadedAt);
    const wait = deferred();
    env.impl.getUserAvailableGroups = () => wait.promise;
    const pending = submit();
    env.authContext.wallet = rawWallet({ group: "default" });
    h.render();
    wait.resolve(["target"]);
    await assert.rejects(pending, /费率已变化/);
    await assert.rejects(submit(), /高倍率/);
    assert.equal(env.count("getPricingData"), reads);
    assert.equal(env.count("updateUserTokenGroup"), 0);
    h.unmount();
  }
});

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
  const pending = h.capture.handleConfirmSwitchGroup(); await settle(h); h.env.changeAuth(2); h.render();
  wait.resolve({ ...fakeToken, group: "target" }); await pending; await settle(h);
  assert.equal(h.env.count("updateUserTokenGroup"), 1); assert.equal(h.env.count("getTokenKey"), 0);
  assert.equal(h.env.storage.size, 0); assert.equal(h.capture.switchModalState.open, false);
});

test("monitor partial local-sync failure preserves cloud success and only binds successful tools", async () => {
  const h = await monitorEditor();
  h.env.impl.applyApiKeyToAgents = () => ({ results: { chatgpt: true, claude: false }, errors: { claude: "回读内容不一致" } });
  h.capture.setSwitchModalState((previous) => ({ ...previous, syncToAllAgents: true })); h.flush();
  await h.capture.handleConfirmSwitchGroup(); await settle(h);
  assert.equal(h.env.count("updateUserTokenGroup"), 1);
  assert.ok(h.env.storage.has("bound_token_chatgpt")); assert.equal(h.env.storage.has("bound_token_claude"), false);
  assert.ok(h.env.notices.some(([kind, message]) => kind === "warning" && message.includes("云端分组已修改")));
  assert.equal(h.capture.switchModalState.open, false);
  assert.match(h.env.notices.at(-1)[2].description, /Claude Code.*回读内容不一致/);
});

test("monitor reports all local writes failing without announcing a successful switch", async () => {
  const h = await monitorEditor();
  h.env.impl.applyApiKeyToAgents = () => ({ results: {}, errors: { cursor: "没有权限" } });
  h.capture.setSwitchModalState((previous) => ({ ...previous, syncToAllAgents: true })); h.flush();
  await h.capture.handleConfirmSwitchGroup(); await settle(h);
  assert.equal(h.env.count("updateUserTokenGroup"), 1);
  assert.equal(h.env.storage.has("bound_token_default"), false);
  assert.deepEqual(h.env.notices.map(([kind]) => kind), ["error"]);
  assert.match(h.env.notices[0][2].description, /Cursor.*没有权限/);
  assert.equal(h.capture.switchModalState.open, false);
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
  env.impl.getUserTokens = () => [fakeToken, { ...fakeToken, id: 22 }];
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
    assert.equal(accountGateway(target), "https://api.bob-api.com/");
  }
  assert.equal(accountGateway("workbuddy"), "https://api.bob-api.com/v1");
  const { buildDshQuickPayload } = h.load("src/lib/dshQuickPayload.ts");
  h.env.impl.getDshConfig = () => ({ routes: [
    { configured: true, base_url: "https://old.example/v1", api_key: "fake-old", models: ["old"] },
  ] });
  h.env.impl.fetchDshModels = () => ["new-model"];
  const { payload } = await buildDshQuickPayload("fake-new");
  assert.deepEqual(h.env.calls.get("fetchDshModels")[0], ["https://api.bob-api.com/", "fake-new"]);
  assert.equal(payload.base_url, "https://api.bob-api.com/");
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
  assert.deepEqual(h.destinations, ["https://api.bob-api.com/v1"]);
});

test("selecting an account key replaces a previous relay destination", async () => {
  const h = await credentialInput();
  h.render({ destinationUrl: "https://api.kunkunapi.top/" });
  assert.deepEqual(h.destinations, []);
  h.capture.handleKeySelected("sk-fake-new", fakeToken);
  assert.deepEqual(h.destinations, ["https://api.bob-api.com/"]);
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
  assert.deepEqual(first.destinations, ["https://api.bob-api.com/"]);
  assert.deepEqual(second.destinations, ["https://api.bob-api.com/v1"]);
  assert.equal(env.notices.filter(([kind]) => kind === "info").length, 0);
});

test("credential sync events affect only toolIds that actually succeeded", async () => {
  const h = await credentialInput();
  h.env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens", detail: { id: 11, name: "fake", toolIds: ["claude"] } });
  await settle(h); assert.equal(h.env.count("getTokenKey"), 0); assert.equal(h.changed.length, 0);
  h.env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens", detail: { id: 11, name: "fake", toolIds: ["chatgpt"] } });
  await settle(h); assert.equal(h.env.count("getTokenKey"), 1); assert.equal(h.changed[0], "sk-fake-test-only");
  assert.deepEqual(h.destinations, ["https://api.bob-api.com/"]);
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

test("single restore only reports and unbinds confirmed changes", async () => {
  for (const [status, kind] of [["skipped", "info"], ["failed", "error"], ["unknown", "error"],
    [null, "error"], ["restored", "success"], ["cleaned", "success"], ["warn", "warning"]]) {
    const env = environment();
    env.storage.set("bound_token_claude", "previous");
    env.api.previewClientRestore = async client => ({ clients: [{ client, action: "clean_managed_fields", reason: "恢复默认连接" }] });
    env.api.restoreClientToOfficial = async client => ({
      clients: status ? [{ client, status: status === "warn" ? "cleaned" : status, message: "配置回读校验失败" }] : [],
      warnings: status === "warn" ? ["仍有其他连接设置"] : [],
    });
    const lobby = await mountLobby({ detected: ["claude"], configs: { claude: written }, env });
    const card = lobby.card("claude-cli");
    card.onRestore(card.agent); await settle(lobby.h);
    assert.match(textOf(lobby.h.tree), /恢复默认连接/);
    findButton(lobby.h.tree, "恢复为官方").props.onClick(); await settle(lobby.h);
    assert.deepEqual(env.notices.map(([type]) => type), [kind], status);
    if (status === "failed") assert.match(env.notices[0][2].description, /回读校验失败/);
    assert.equal(env.storage.has("bound_token_claude"), !["restored", "cleaned", "warn"].includes(status), status);
    lobby.h.unmount();
  }
});

test("single and full restore confirmations disclose the same-version Cursor download on macOS", async () => {
  const env = environment();
  env.mac = true;
  env.api.previewClientRestore = async client => ({ clients: [{ client, action: "clean_managed_fields", reason: "恢复默认连接" }] });
  env.api.previewClientReset = async () => ({ clients: [] });
  const lobby = await mountLobby({ detected: ["cursor"], configs: { cursor: written }, env });
  const cursor = lobby.card("cursor-ide");
  cursor.onRestore(cursor.agent); await settle(lobby.h);
  assert.match(textOf(lobby.h.tree), /从 Cursor 官方下载同版本文件并校验/);
  lobby.h.unmount();
  const settings = await ready("ClientResetSection", env);
  findButton(settings.tree, "清除配置").props.onClick(); await settle(settings);
  assert.match(textOf(settings.tree), /从 Cursor 官方下载同版本文件并校验/);
  settings.unmount();
});

test("settings restore reports incomplete, skipped and failed results and keeps unconfirmed bindings", async () => {
  const clients = ["Codex / ChatGPT", "Claude Code", "Cursor", "Accio Work", "WorkBuddy", "DeepSeek Harness"];
  for (const [status, kind] of [["failed", "error"], ["unknown", "error"], ["skipped", "info"],
    ["missing", "error"], ["cleaned", "success"]]) {
    const env = environment();
    env.storage.set("bound_token_cursor", "previous");
    env.api.isTauri = true;
    env.api.previewClientReset = async () => ({ clients: [] });
    env.api.resetAllClientConfigs = async () => ({
      clients: clients.filter(client => client !== "Cursor" || status !== "missing").map(client => ({
        client, status: client === "Cursor" ? status : "skipped", message: "回读校验失败",
      })), warnings: [], requires_restart: false,
    });
    const h = await ready("ClientResetSection", env);
    findButton(h.tree, "清除配置").props.onClick(); await settle(h);
    findButton(h.tree, "确认清除").props.onClick(); await settle(h);
    assert.deepEqual(env.notices.map(([type]) => type), [kind], status);
    if (status === "failed") assert.match(env.notices[0][2].description, /回读校验失败/);
    assert.equal(env.storage.has("bound_token_cursor"), status !== "cleaned");
    h.unmount();
  }
});

function panelNodes(tree, type) {
  if (Array.isArray(tree)) return tree.flatMap(child => panelNodes(child, type));
  if (!tree?.props) return [];
  return [...(tree.type === type ? [tree.props] : []), ...panelNodes(tree.props.children, type)];
}

const savedPanelConfig = {
  config_exists: true, config_path: "fake-path", model: "glm-5.3",
  base_url: "https://previous.example/v1", api_key: "sk-fake-previous-provider",
};
const savedPanelModel = {
  id: savedPanelConfig.model, url: savedPanelConfig.base_url, apiKey: savedPanelConfig.api_key,
};
function panelEnvironment(configured) {
  const env = environment();
  const config = configured ? savedPanelConfig : { config_exists: false, config_path: "unused" };
  Object.assign(env.api, {
    getClaudeConfig: async () => config, getCodexConfig: async () => config,
    getWorkbuddyConfig: async () => ({ ...config, configured_models: configured ? [savedPanelModel] : [] }),
    getCursorConfig: async () => ({ ...config, custom_models: ["glm-5.3", "extra"] }),
    getAccioConfig: async () => ({ ...config, cached_models: ["glm-5.3", "extra"] }),
    getCursorBridgeStatus: async () => ({ is_running: false }),
    getAccioBridgeStatus: async () => ({ is_running: false }),
    getCursorPatchStatus: async () => null, checkAppProcessStatus: async () => false,
    getDshConfig: async () => ({ selected_profile: "desktop", routes: configured
      ? [{ ...config, kind: "domestic", configured: true, models: [config.model], route: "aihelper-cn" }]
      : [] }),
    classifyDshModels: async models => models.map(model => ({ model, kind: "domestic" })),
  });
  return env;
}

test("client panels open only group selection for new configuration without forwarding saved credentials", async () => {
  for (const component of ["ClaudePanel", "ChatGPTPanel", "CursorPanel", "AccioWorkPanel", "WorkbuddyPanel", "DshPanel"]) {
    for (const configured of [false, true]) {
      const env = panelEnvironment(configured), calls = [];
      const h = await ready(component, env, { onSelectGroup: (...args) => calls.push(args) });
      assert.deepEqual(env.notices, [], component);
      for (const removed of ["NodeCardSelector", "ApiKeyInput", "ModelInput", "StepIndicator"]) {
        assert.equal(panelNodes(h.tree, removed).length, 0, component);
      }
      assert.ok(!panelNodes(h.tree, "TerminalTestModal").some(modal => modal.open));
      const entries = panelNodes(h.tree, "GroupConfigEntry");
      assert.equal(entries.length, 1, component);
      assert.equal(!!entries[0].empty, !configured, component);
      const entry = await ready("GroupConfigEntry", env, entries[0]);
      assert.deepEqual(calls, []);
      findButton(entry.tree, "选择分组").props.onClick({ type: "click" });
      assert.deepEqual(calls, [[]], component);
      assert.equal(env.count("applyApiKeyToAgents"), 0);
      assert.equal(env.count("fetchDshModels"), 0);
      entry.unmount();
      h.unmount();
    }
  }
  const detached = await ready("GroupConfigEntry", environment(), { empty: true });
  assert.match(textOf(detached.tree), /首页选择分组/);
  assert.equal(findButton(detached.tree, "选择分组"), undefined);
  detached.unmount();
});

test("bridge maintenance preserves each client's existing origin, credential and saved model list", async () => {
  for (const [component, payload, models] of [
    ["CursorPanel", "cursorPayload", "custom_models"],
    ["AccioWorkPanel", "accioPayload", "cached_models"],
  ]) {
    const h = await ready(component, panelEnvironment(true));
    findButton(h.tree, "手动编辑桥接设置").props.onClick(); await settle(h);
    findButton(h.tree, "保存桥接设置").props.onClick(); await settle(h);
    const [modal] = panelNodes(h.tree, "TerminalTestModal");
    assert.equal(modal.open, true);
    assert.equal(modal[payload].base_url, savedPanelConfig.base_url);
    assert.equal(modal[payload].api_key, savedPanelConfig.api_key);
    assert.deepEqual(Array.from(modal[payload][models]), ["glm-5.3", "extra"]);
    assert.equal(panelNodes(h.tree, "ApiKeyInput").length, 0);
    h.unmount();
  }
});

test("WorkBuddy maintenance verifies the specific saved model and keeps its custom endpoint", async () => {
  const env = panelEnvironment(true);
  const other = { id: "other", url: "https://other.example/proxy/", apiKey: "sk-fake-other", useCustomProtocol: true };
  let rows = [savedPanelModel, other];
  env.api.getWorkbuddyConfig = async () => ({ ...savedPanelConfig, configured_models: rows });
  const h = await ready("WorkbuddyPanel", env);
  panelNodes(h.tree, "button").find(button => button["aria-label"] === "手动编辑 other").onClick();
  await settle(h);
  findButton(h.tree, "保存模型参数").props.onClick(); await settle(h);
  const [modal] = panelNodes(h.tree, "TerminalTestModal");
  assert.equal(modal.open, true);
  assert.equal(modal.workbuddyPayload.model, other.id);
  assert.equal(modal.workbuddyPayload.url, other.url);
  assert.equal(modal.workbuddyPayload.api_key, other.apiKey);
  for (const stale of [{ apiKey: savedPanelModel.apiKey }, { url: other.url.slice(0, -1) }, { useCustomProtocol: false }]) {
    rows = [savedPanelModel, { ...other, ...stale }];
    await assert.rejects(modal.onSuccess(), /未能确认 WorkBuddy/);
  }
  rows = [savedPanelModel, other];
  await modal.onSuccess(); await settle(h);
  assert.equal(panelNodes(h.tree, "GroupConfigEntry").length, 1);
  h.unmount();
});

test("WorkBuddy never reuses the previous credential on a keyless model or after the last deletion", async () => {
  const env = panelEnvironment(true);
  let rows = [savedPanelModel, { id: "keyless", url: "https://unrelated.example/v1" }];
  env.api.getWorkbuddyConfig = async () => ({ ...savedPanelConfig, configured_models: rows });
  env.api.deleteWorkbuddyModel = async id => (rows = rows.filter(row => row.id !== id));
  const h = await ready("WorkbuddyPanel", env);
  const bound = "bound_token_workbuddy";
  const byLabel = label => panelNodes(h.tree, "button").find(button => button["aria-label"] === label);
  const modal = () => panelNodes(h.tree, "TerminalTestModal")[0];
  env.storage.set(bound, JSON.stringify({ id: 11, group: "default" }));
  byLabel("手动编辑 keyless").onClick(); await settle(h);
  assert.equal(modal().apiKey, "");
  assert.equal(modal().apiKeyGroup, null);
  assert.equal(env.storage.has(bound), false);
  assert.equal(findButton(h.tree, "保存模型参数"), undefined);
  const remove = async id => {
    byLabel(`从 WorkBuddy 中移除模型 ${id}`).onClick({ stopPropagation() {} });
    await settle(h);
  };
  env.window.confirm = () => false;
  await remove("keyless");
  assert.equal(rows.length, 2);
  env.window.confirm = () => true;
  await remove("keyless");
  assert.equal(modal().apiKey, savedPanelModel.apiKey);
  env.storage.set(bound, JSON.stringify({ id: 11, group: "default" }));
  await remove(savedPanelModel.id);
  assert.equal(rows.length, 0);
  assert.equal(modal().apiKey, "");
  assert.equal(modal().model, "");
  assert.equal(modal().url, "");
  assert.equal(env.storage.has(bound), false);
  assert.equal(panelNodes(h.tree, "GroupConfigEntry")[0].empty, true);
  h.unmount();
});

test("DeepSeek Harness manual route maintenance keeps the saved credential on its original gateway", async () => {
  const env = panelEnvironment(true);
  env.impl.fetchDshModels = () => [savedPanelConfig.model, "other"];
  const h = await ready("DshPanel", env);
  findButton(h.tree, "手动编辑").props.onClick(); await settle(h);
  assert.deepEqual(env.calls.get("fetchDshModels"), [["https://previous.example/", savedPanelConfig.api_key]]);
  assert.equal(panelNodes(h.tree, "ApiKeyInput").length, 0);
  assert.equal(panelNodes(h.tree, "StepIndicator")[0].steps.length, 2);
  assert.equal(panelNodes(h.tree, "TerminalTestModal")[0].dshPayload.api_key, savedPanelConfig.api_key);
  h.unmount();
});

test("Cursor panel waits for the official route to be confirmed before reporting success", async () => {
  for (const status of ["patched", "unreadable", "error", "clean"]) {
    const env = environment(), after = deferred();
    env.mac = true;
    const before = { is_installed: true, core_files_readable: true, is_patched: true };
    let restored = false;
    Object.assign(env.api, {
      getCursorConfig: async () => ({ ...written, cursor_path: "fake-path" }),
      getCursorBridgeStatus: async () => ({ is_running: false }),
      checkAppProcessStatus: async () => false,
      getCursorPatchStatus: async () => restored ? after.promise : before,
      restoreCursorClient: async () => { restored = true; return "ok"; },
    });
    const h = await ready("CursorPanel", env);
    findButton(h.tree, "恢复官方连接").props.onClick(); await settle(h);
    assert.equal(restored, false);
    assert.match(textOf(h.tree), /从 Cursor 官方下载同版本文件并校验/);
    findButton(h.tree, "确认恢复").props.onClick(); await settle(h);
    assert.equal(restored, true);
    assert.deepEqual(env.notices, []);
    if (status === "error") after.reject(Error("read failed"));
    else after.resolve({ ...before, is_patched: status === "patched", core_files_readable: status !== "unreadable" });
    await settle(h);
    assert.deepEqual(env.notices.map(([type]) => type), [status === "clean" ? "success" : "error"]);
    h.unmount();
  }
});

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
    dsh: { is_installed: true, routes: [{ kind: "domestic", configured: true, api_key: "sk-fake-test-only", base_url: "https://api.bob-api.com/v1", models: ["fake-model"] }] } };
  const ids = ["claude-cli", "codex-cli", "workbuddy-app", "dsh-app"];
  // A config file left on disk is not an installed program.
  const missing = await lobbyCards({ configs });
  for (const id of ids) {
    assert.equal(missing[id].status, "installed", id);
    assert.equal(missing[id].appExists, false, id);
  }
  assert.equal(missing["claude-cli"].uninstalledNote, undefined);
  const broken = await lobbyCards({detected: ["dsh"], configs: {dsh: {
    routes: [{...configs.dsh.routes[0], base_url: ""}],
  }}});
  assert.equal(broken["dsh-app"].status, "unconfigured");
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

test("save waits for the panel to refresh and keeps restart disabled when refresh fails", async () => {
  const wait = deferred();
  const { h, env, outcome } = await configModal({ props: { onSuccess: () => wait.promise } });
  assert.deepEqual(env.notices, []);
  assert.doesNotMatch(textOf(h.tree), /立即重启|配置已保存/);
  wait.reject(Error("无法读取客户端文件")); await settle(h);
  assert.match(outcome.failure[0][0], /无法读取客户端文件/);
  assert.match(textOf(h.tree), /重试写入/);
  assert.deepEqual(env.notices.map(([kind]) => kind), ["error"]);
  h.unmount();
});

test("a rejected disk verification never reaches successful save callbacks or restart", async () => {
  for (const [type, method] of [["claude", "setClaudeConfig"], ["codex", "setCodexConfig"],
    ["workbuddy", "setWorkbuddyConfig"], ["dsh", "setDshConfig"], ["cursor", "setCursorConfig"],
    ["acciowork", "setAccioConfig"]]) {
    let starts = 0;
    const { h, env, outcome } = await configModal({ props: { type, dshPayload: { models: ["fake"] } },
      api: {
        [method]: async () => { throw "配置回读校验失败"; },
        startCursorBridge: async () => ++starts, startAccioBridge: async () => ++starts,
      } });
    assert.equal(outcome.success, 0, type);
    assert.equal(starts, 0, type);
    assert.match(outcome.failure[0][0], /配置回读校验失败/, type);
    assert.match(textOf(h.tree), /配置回读校验失败/, type);
    assert.deepEqual(env.notices.map(([kind]) => kind), ["error"], type);
    h.unmount();
  }
});

test("Cursor one-click waits for patch verification on the actual port; manual save leaves patching separate", async () => {
  for (const connectCursor of [false, true]) {
    const patched = [];
    const { h, env, outcome } = await configModal({ props: { type: "cursor", connectCursor,
      cursorPayload: { cursor_path: "chosen", bridge_port: 8969 } }, api: {
      setCursorConfig: async () => {}, startCursorBridge: async () => 8970,
      patchCursorClient: async (...args) => { patched.push(args); throw "挂接回读失败"; },
    } });
    assert.deepEqual(patched, connectCursor ? [["chosen", 8970]] : []);
    assert.equal(outcome.success, connectCursor ? 0 : 1);
    if (connectCursor) assert.match(outcome.failure[0][0], /挂接回读失败/);
    assert.deepEqual(env.notices.map(([kind]) => kind), [connectCursor ? "error" : "success"]);
    h.unmount();
  }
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

async function groupPicker(env, targets, props = {}) {
  return ready("InitializationModal", env, { targets, ...props });
}

async function selectGroup(h, label = "auto默认") {
  const choice = findButton(h.tree, label);
  assert.ok(choice, textOf(h.tree));
  choice.props.onClick();
  await finishGroupChecks(h);
}

async function finishGroupChecks(h) {
  for (let round = 0; round < 5; round++) {
    await settle(h);
    h.env.advance(500);
  }
  await settle(h);
}

test("picker uses the latest wallet for late pricing and never grants a group from a discount", async () => {
  const env = environment(), wait = deferred();
  env.impl.getPricingData = () => wait.promise;
  const h = await groupPicker(env, ["workbuddy"]);
  env.authContext.wallet = rawWallet({ group: "svip" });
  h.render();
  wait.resolve({ ...pricing(3), svip_group_ratio: { target: 0.7, exclusive: 0.5 } });
  await settle(h);
  assert.ok(findButton(h.tree, "target0.7×"), textOf(h.tree));
  assert.doesNotMatch(textOf(h.tree), /SVIP|折|3×/);
  assert.doesNotMatch(textOf(h.tree), /exclusive/);
  env.authContext.wallet = null;
  h.render();
  assert.match(textOf(h.tree), /target3×/);
  assert.doesNotMatch(textOf(h.tree), /0\.7×|SVIP/);
  assert.equal(env.count("getPricingData"), 1);
  assert.equal(env.count("getUserAvailableGroups"), 1);
  h.unmount();
});

test("Apple silicon SVIP shows only its effective rate when the picker falls back to cached pricing", async () => {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.authContext.wallet = rawWallet({ group: " SVip " });
  env.impl.getPricingData = () => ({ ...pricing(3), svip_group_ratio: { target: 0.7 } });
  const h = await groupPicker(env, ["workbuddy"]);
  assert.ok(findButton(h.tree, "target0.7×"), textOf(h.tree));
  assert.doesNotMatch(textOf(h.tree), /SVIP|折|3×/);
  assert.equal(panelNodes(h.tree, "s").length, 0);
  env.authContext.wallet = rawWallet({ group: "default" });
  h.render();
  assert.match(textOf(h.tree), /SVIP 参考.*target3×0\.7×/);
  h.unmount();
});

test("Apple silicon picker compares live account rates with SVIP without applying them or granting access", async () => {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.authContext.wallet = rawWallet({ group: "default" });
  env.impl.getUserGroupOptions = () => [
    { name: "auto", ratio: null, svip_ratio: null },
    { name: "target", ratio: 3.75, svip_ratio: 3 },
    { name: "other", ratio: 0.375, svip_ratio: 0.25 },
    { name: "same", ratio: 1, svip_ratio: 1 },
    { name: "higher", ratio: 1, svip_ratio: 2 },
    { name: "unknown", svip_ratio: 0.1 },
    { name: "Claude code Max【DR】", ratio: 2.5, svip_ratio: 0.5 },
  ];
  env.impl.getPricingData = () => ({ ...pricing(5), user_group: "SVIP",
    svip_group_ratio: { target: 0.7, exclusive: 0.05 } });
  const h = await groupPicker(env, ["workbuddy", "cursor"]);
  const text = textOf(h.tree);
  assert.match(text, /当前倍率SVIP 参考/);
  assert.ok(findButton(h.tree, "target3.75×3×8 折"));
  assert.ok(findButton(h.tree, "other0.375×0.25×约6.7 折"));
  assert.ok(findButton(h.tree, "same1×—"));
  assert.ok(findButton(h.tree, "higher1×—"));
  assert.ok(findButton(h.tree, "unknown——"));
  assert.doesNotMatch(text, /exclusive|0\.7×|【DR】/);
  assert.equal(env.count("getUserGroupOptions"), 1);
  assert.equal(env.count("getUserAvailableGroups"), 0);
  env.impl.getUserAvailableGroups = () => ["auto"];
  await selectGroup(h, "target3.75×3×8 折");
  assert.match(textOf(h.tree), /未开通 target/);
  assert.equal(env.count("fetchDshModels"), 0);
  h.unmount();
});

test("picker hides comparison for unconfirmed and SVIP wallets, on expiration and after refreshing", async () => {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.impl.getUserGroupOptions = () => [{ name: "target", ratio: 1, svip_ratio: 0.75 }];
  env.impl.getPricingData = () => { throw new Error("pricing unavailable"); };
  const h = await groupPicker(env, ["workbuddy"]);
  for (const group of [null, " VIP ", "SVip", "default"]) {
    env.authContext.wallet = group ? rawWallet({ group }) : null;
    h.render();
    assert.equal(textOf(h.tree).includes("SVIP 参考"), [" VIP ", "default"].includes(group));
  }
  assert.ok(findButton(h.tree, "target1×0.75×7.5 折"));
  env.advance(h.groupPricing.GROUP_PRICING_MAX_AGE_MS);
  await settle(h);
  assert.doesNotMatch(textOf(h.tree), /SVIP|折|×/);
  env.impl.getUserGroupOptions = () => [{ name: "target", ratio: 1, svip_ratio: 1 }];
  findByTitle(h.tree, "刷新分组").props.onClick(); await settle(h);
  assert.ok(findButton(h.tree, "target1×"));
  assert.doesNotMatch(textOf(h.tree), /SVIP|折/);
  h.unmount();
});

test("picker compares paired legacy prices on all platforms and rejects invalid offers", async () => {
  for (const mac of [false, true]) {
    const env = environment();
    env.mac = env.appleSilicon = mac;
    env.authContext.wallet = rawWallet({ group: "default" });
    env.impl.getPricingData = () => ({ ...pricing(1), svip_group_ratio: { target: 0.8 } });
    const h = await groupPicker(env, ["workbuddy"]);
    assert.equal(textOf(h.tree).includes("0.8×8 折"), true);
    for (const value of [0, -1, NaN, Infinity, "0.9", null, undefined]) {
      const { previews } = h.groupPricing.groupPickerRates([{ name: "target", ratio: 1, svip_ratio: value }], null);
      assert.equal(previews.size, 0);
    }
    h.unmount();
  }
});

test("picker shows only authorized compatible groups and does nothing until a row is chosen", async () => {
  const env = environment();
  env.impl.getUserAvailableGroups = () => ["target", "auto", "target", "  ", "Claude code Max【DR】", "private"];
  env.impl.getPricingData = () => ({ ...pricing(), usable_group: { private: "禁止外接" } });
  const h = await groupPicker(env, ["workbuddy", "claude"]);
  const text = textOf(h.tree);
  assert.match(text, /选择分组.*WorkBuddy.*Claude Code.*2 个可用分组.*auto.*target/);
  assert.match(text, /先备份，再替换/);
  assert.doesNotMatch(text, /选择来源|选择模型|测试接口|节点|private|default|【DR】/);
  assert.equal(env.count("fetchDshModels"), 0);
  assert.equal(env.count("getUserAvailableGroups"), 1);
  env.impl.getUserAvailableGroups = () => ["changed"];
  findByTitle(h.tree, "刷新分组").props.onClick(); await settle(h);
  assert.ok(findButton(h.tree, "changed"));
  assert.doesNotMatch(textOf(h.tree), /target|auto/);
  h.unmount();
});

test("logged out picker requests login before discovery, then autodetects only installed clients", async () => {
  const env = environment();
  env.changeAuth(null);
  let login = false;
  env.authContext.setLoginModalOpen = v => { login = v; };
  env.api.detectAllAppPaths = async () => ["codex","chatgpt","claude_desktop","workbuddy"].map(app_type =>
    ({ app_type, exists: app_type !== "workbuddy" }));
  const h = await groupPicker(env);
  assert.equal(env.count("getUserAvailableGroups"), 0);
  findButton(h.tree, "登录 Bob API").props.onClick();
  assert.ok(login);
  env.changeAuth(1); h.render(); await settle(h);
  assert.match(textOf(h.tree), /ChatGPT .*Codex/);
  assert.doesNotMatch(textOf(h.tree), /WorkBuddy|Claude|Codex、ChatGPT/);
  h.unmount();
});

test("fresh permissions on click cannot be replaced by pricing, token history or an inactive session", async () => {
  for (const [groups, reason] of [
    [() => [], /没有可用分组/],
    [() => ["default"], /未开通 auto/],
    [() => { throw "HTTP 429"; }, /频繁/],
    [() => { throw "HTTP 401"; }, /重新登录/],
    [() => { throw "offline sk-do-not-show"; }, /网络/],
  ]) {
    const env = environment();
    let attempts = 0;
    env.api.ensureUserToken = async () => { attempts++; return autoToken; };
    const h = await groupPicker(env, ["workbuddy"]);
    env.impl.getUserAvailableGroups = groups;
    await selectGroup(h);
    assert.match(textOf(h.tree), /配置失败/);
    assert.match(textOf(h.tree), reason);
    assert.doesNotMatch(textOf(h.tree), /sk-do-not-show/);
    assert.equal(attempts, 0);
    assert.equal(env.storage.size, 0);
    h.unmount();
  }
});

test("switching accounts during model discovery cannot write, bind, or complete the old selection", async () => {
  const env = environment(), wait = deferred(), writes = [];
  env.api.ensureUserToken = async () => autoToken;
  env.impl.fetchDshModels = () => wait.promise;
  env.api.setClaudeConfig = async (...args) => writes.push(args);
  const h = await groupPicker(env, ["claude"], { onFinish: () => writes.push("stale finish") });
  await selectGroup(h);
  assert.match(textOf(h.tree), /正在配置/);
  env.changeAuth(2); h.render();
  wait.resolve(["claude-sonnet-5-5"]); await settle(h);
  assert.deepEqual(writes, []);
  assert.equal(env.storage.size, 0);
  assert.match(textOf(h.tree), /选择分组/);
  h.unmount();
});

test("cancelled batch cannot save a key after an asynchronous config read", async () => {
  const env = environment(), wait = deferred(), writes = [];
  env.api.ensureUserToken = async () => autoToken;
  env.impl.fetchDshModels = () => ["glm-5.3"];
  env.api.getAccioConfig = () => wait.promise;
  env.api.setAccioConfig = async () => writes.push("write");
  const h = await groupPicker(env, ["acciowork","workbuddy"]);
  await selectGroup(h);
  assert.match(textOf(h.tree), /正在读取本地设置/);
  h.unmount(); wait.resolve({}); await settle(h);
  assert.deepEqual(writes, []);
  assert.equal(env.count("fetchDshModels"), 1);
});

test("auto keys must match the account, group and valid metadata, with no secrets in failures", async () => {
  const env = environment();
  for (const [override, reason] of [
    [{ user_id: 2 }, /不匹配/], [{ group: "default" }, /不匹配/],
    [{ status: 2 }, /不可用/], [{ expired_time: 500 }, /不可用/],
    [{ unlimited_quota: false, remain_quota: 0 }, /不可用/],
    [{ key: "sk-****" }, /完整密钥/], [{ key: "" }, /完整密钥/],
    ["「auto」分组已有令牌，但均不可用", /启用状态/],
    ["读取明文失败 sk-do-not-show", /完整密钥/],
    ["分页期间 API Key 列表已变化", /列表/],
    ["令牌创建结果待确认", /重复创建/],
  ]) {
    env.api.ensureUserToken = async () => {
      if (typeof override === "string") throw override;
      return { ...autoToken, ...override };
    };
    const h = await groupPicker(env, ["workbuddy"]);
    await selectGroup(h);
    assert.match(textOf(h.tree), /配置失败/);
    assert.match(textOf(h.tree), reason);
    assert.doesNotMatch(textOf(h.tree), /sk-do-not-show|sk-fake/);
    h.unmount();
  }
  assert.equal(env.count("fetchDshModels"), 0);
});

test("model access denials and partial catalogs stop WorkBuddy and DeepSeek writes and hide response bodies", async () => {
  const env = environment(), writes = [];
  env.api.ensureUserToken = async () => autoToken;
  env.api.getDshConfig = async () => ({ routes: [] });
  env.api.setDshConfig = env.api.syncWorkbuddyModels = async () => writes.push("write");
  for (const status of [401, 402, 403, 500]) {
    env.impl.fetchDshModels = () => { throw `HTTP ${status} denied: sk-do-not-show`; };
    const h = await groupPicker(env, ["workbuddy","dsh"]);
    await selectGroup(h);
    assert.match(textOf(h.tree), /配置失败/);
    assert.match(textOf(h.tree), /未写入配置|已保留/);
    assert.doesNotMatch(textOf(h.tree), /sk-do-not-show/);
    h.unmount();
  }
  assert.deepEqual(writes, []);
});

test("changing a key group requires live permissions on open and again at submit", async () => {
  const env = environment();
  env.impl.getUserAvailableGroups = () => ["target"];
  const h = await tokenEditor(env);
  assert.deepEqual(Array.from(h.capture.availableGroups), ["target"]);
  env.impl.getUserAvailableGroups = () => ["unrelated"];
  await assert.rejects(h.capture.handleSaveTokenGroup());
  assert.equal(env.count("updateUserTokenGroup"), 0);
  h.unmount();
  const m = await monitorEditor();
  m.env.impl.getUserAvailableGroups = () => [];
  await assert.rejects(m.capture.handleConfirmSwitchGroup());
  assert.equal(m.env.count("updateUserTokenGroup"), 0);
  m.unmount();
});

test("stale, revoked or exhausted selections cannot reach account-key reads or writes", async () => {
  for (const action of ["handleSelectToken", "handleApplyToAll"]) {
    const h = await ready("TokenSelectModal");
    for (const token of [null, {status: 2}, {expired_time: 500}, {unlimited_quota: false, remain_quota: 0},
      {user_id: 2}, {group: "other"}]) {
      h.env.impl.getUserTokens = () => token ? [{ ...fakeToken, ...token }] : [];
      await h.capture[action](fakeToken); await settle(h);
    }
    for (const call of ["getTokenKey", "setSelectedToken", "applyApiKeyToAgents"]) assert.equal(h.env.count(call), 0);
    assert.equal(h.selected.length, 0);
    h.unmount();
  }
});

test("home card opens group picker; selecting once writes once and checks twice without a chat request", async () => {
  const env = environment(), writes = [], keys = [];
  const lobby = await mountLobby({ detected: ["claude"], env });
  const card = lobby.card("claude-cli");
  assert.equal(card.onTest, undefined);
  assert.equal(card.onOpenAdvanced, undefined);
  card.onConfigure(card.agent); await settle(lobby.h);
  const props = lobby.nodes("InitializationModal")[0].props;
  assert.deepEqual([...props.targets], ["claude"]);
  env.api.ensureUserToken = async (...args) => { keys.push(args); return { ...autoToken, group: "target" }; };
  env.impl.fetchDshModels = () => ["glm-5.3","claude-picked"];
  env.api.setClaudeConfig = async (...args) => writes.push(args);
  let reads = 0;
  env.api.getClaudeConfig = async () => {
    reads++;
    const [base_url, api_key, model] = writes[0];
    return { config_exists: true, base_url, api_key, model };
  };
  const h = await groupPicker(env, props.targets, props);
  assert.deepEqual(keys, []);
  const button = findButton(h.tree, "target1.2×");
  button.props.onClick(); button.props.onClick(); await settle(h);
  assert.equal(reads, 1);
  assert.equal(env.storage.has("bound_token_claude"), false);
  await finishGroupChecks(h); await settle(lobby.h);
  assert.equal(keys.length, 1);
  assert.equal(keys[0][1], "target");
  assert.deepEqual(writes, [["https://api.bob-api.com/", autoToken.key, "claude-picked"]]);
  assert.equal(reads, 3); // Two verified reads plus the lobby's normal sync refresh.
  assert.match(textOf(h.tree), /配置成功/);
  assert.doesNotMatch(textOf(h.tree), /sk-fake|测试接口/);
  assert.equal(lobby.card("claude-cli").phase.kind, "done");
  assert.equal(JSON.parse(env.storage.get("bound_token_claude")).group, "target");
  findButton(h.tree, "完成").props.onClick(); await settle(lobby.h);
  assert.equal(lobby.nodes("InitializationModal").length, 0);
  h.unmount(); lobby.h.unmount();
});

test("unverified writes and unreadable configs are failures and never bind a new token", async () => {
  for (const fail of ["saved", "permissions"]) {
    const env = environment(), writes = [];
    env.api.ensureUserToken = async () => autoToken;
    env.impl.fetchDshModels = () => ["claude-sonnet-5-5"];
    env.api.getClaudeConfig = async () => ({ config_exists: true, api_key: "sk-old" });
    env.api.getCursorConfig = async () => { throw "permission denied sk-do-not-show"; };
    env.api.setClaudeConfig = env.api.setCursorConfig = async () => writes.push(1);
    const h = await groupPicker(env, [fail === "saved" ? "claude" : "cursor"]);
    await selectGroup(h);
    assert.equal(writes.length, fail === "saved" ? 1 : 0);
    assert.match(textOf(h.tree), /配置失败/);
    assert.match(textOf(h.tree), fail === "saved" ? /本地配置|本地密钥/ : /权限/);
    assert.doesNotMatch(textOf(h.tree), /sk-/);
    assert.equal(env.storage.size, 0);
    findButton(h.tree, "重新选择分组").props.onClick(); await settle(h);
    assert.equal(env.count("getUserAvailableGroups"), 3);
    h.unmount();
  }
});

test("retry after a partial batch success only reconfigures failed clients", async () => {
  const env = environment(), writes = [], notifications = [];
  env.api.ensureUserToken = async () => autoToken;
  env.impl.fetchDshModels = () => ["claude-sonnet-5-5","gpt-new"];
  env.api.setClaudeConfig = async () => writes.push("claude");
  env.api.getClaudeConfig = async () => ({ config_exists: true, api_key: autoToken.key,
    base_url: "https://api.bob-api.com/", model: "claude-sonnet-5-5" });
  env.api.setCodexConfig = async () => { writes.push("chatgpt"); throw new Error("permission denied"); };
  const h = await groupPicker(env, ["claude","chatgpt"], { onFinish: items => notifications.push(items.length) });
  await selectGroup(h);
  assert.match(textOf(h.tree), /部分配置成功/);
  findButton(h.tree, "为失败的软件重新选择").props.onClick(); await settle(h);
  assert.doesNotMatch(textOf(h.tree), /Claude Code/);
  await selectGroup(h);
  assert.deepEqual(notifications, [2,1]);
  assert.deepEqual(writes, ["claude","chatgpt","chatgpt"]);
  h.unmount();
});

test("group setup result detects running clients and supports one-click restart all", async () => {
  const env = environment(), restarted = [];
  let cursorSaved = null;
  env.api.ensureUserToken = async () => autoToken;
  env.impl.fetchDshModels = () => ["claude-sonnet-5-5", "gpt-new"];
  env.api.setCodexConfig = async () => {};
  env.api.getCodexConfig = async () => ({ config_exists: true, api_key: autoToken.key,
    base_url: "https://api.bob-api.com/", model: "gpt-new",
    requires_key_migration: false, requires_login_repair: false });
  env.api.getCursorConfig = async () => cursorSaved ?? { bridge_port: 8969, cursor_path: "/apps/Cursor.app" };
  env.api.setCursorConfig = async (cfg) => { cursorSaved = { ...cfg, config_exists: true }; };
  env.api.startCursorBridge = async () => {
    cursorSaved = { ...cursorSaved, bridge_running: true, actual_port: 8969 };
    return 8969;
  };
  env.api.getCursorBridgeStatus = async () => ({ is_running: true, port: 8969 });
  env.api.patchCursorClient = async () => {};
  env.api.getCursorPatchStatus = async () => ({ is_installed: true, is_patched: true,
    core_files_readable: true, current_bridge_target: "http://127.0.0.1:8969" });
  env.api.checkAppProcessStatus = async (appType) => appType === "chatgpt" || appType === "cursor";
  env.api.restartTargetApp = async (...args) => { restarted.push(args); return "ok"; };
  const h = await groupPicker(env, ["chatgpt", "cursor"]);
  await selectGroup(h);
  assert.match(textOf(h.tree), /检测到 2 款客户端正在运行/);
  assert.ok(findButton(h.tree, "重启 ChatGPT"), textOf(h.tree));
  assert.ok(findButton(h.tree, "重启 Cursor"), textOf(h.tree));
  assert.equal(findButton(h.tree, "重启 Codex CLI"), undefined);
  const restartAll = findButton(h.tree, "一键重启全部 (2)");
  assert.ok(restartAll, textOf(h.tree));
  restartAll.props.onClick();
  await settle(h);
  assert.deepEqual(restarted, [["chatgpt", undefined], ["cursor", "/apps/Cursor.app"]]);
  assert.match(textOf(h.tree), /已重启所有检测到的客户端/);
  assert.equal(findButton(h.tree, "一键重启全部 (2)"), undefined);
  assert.ok(findButton(h.tree, "完成"), textOf(h.tree));
  h.unmount();
});

test("group setup result handles restart failure and macOS keychain warning safely", async () => {
  const env = environment(), calls = [];
  env.api.ensureUserToken = async () => autoToken;
  env.impl.fetchDshModels = () => ["claude-sonnet-5-5"];
  env.api.setClaudeConfig = async () => {};
  env.api.getClaudeConfig = async () => ({ config_exists: true, api_key: autoToken.key,
    base_url: "https://api.bob-api.com/", model: "claude-sonnet-5-5" });
  env.api.checkAppProcessStatus = async (appType) => appType === "claude";
  let shouldFail = true;
  env.api.restartTargetApp = async (appType) => {
    calls.push(appType);
    if (shouldFail) throw new Error("process busy");
    return "ok";
  };
  const h = await groupPicker(env, ["claude"]);
  await selectGroup(h);
  const btn = findButton(h.tree, "重启 Claude Code");
  assert.ok(btn, textOf(h.tree));
  btn.props.onClick();
  await settle(h);
  assert.match(textOf(h.tree), /Claude Code 重启失败/);
  assert.ok(findButton(h.tree, "重启 Claude Code"), textOf(h.tree));
  shouldFail = false;
  findButton(h.tree, "重启 Claude Code").props.onClick();
  await settle(h);
  assert.deepEqual(calls, ["claude", "claude"]);
  assert.match(textOf(h.tree), /已重启所有检测到的客户端/);
  h.unmount();
});

test("home page exposes the Claude desktop app separately and only ever opens it", async () => {
  const absent = await mountLobby({ detected: ["claude"], configs: { claude: written } });
  assert.equal(findButton(absent.h.tree, "打开 Claude App"), undefined);
  absent.h.unmount();
  const env = environment();
  const opened = [];
  Object.assign(env.api, {
    openClaudeDesktop: async () => { opened.push("desktop"); return "ok"; },
    restartTargetApp: async (...args) => { opened.push(["restart", ...args]); return "ok"; },
    checkAppProcessStatus: async () => true,
  });
  const lobby = await mountLobby({ detected: ["claude", "claude_desktop"], configs: { claude: written }, env });
  const ids = lobby.nodes("AgentCard").map((node) => node.props.agent.id);
  assert.ok(!ids.includes("claude-desktop"));
  const button = findButton(lobby.h.tree, "打开 Claude App");
  assert.ok(button);
  assert.match(button.props.title, /命令行版 Claude Code/);
  // It is never restarted (that would quit the app), never configured, never counted as configured.
  button.props.onClick(); await settle(lobby.h);
  assert.deepEqual(opened, ["desktop"]);
  assert.ok(lobby.tray.length > 0);
  assert.ok(lobby.tray.flat().every((row) => !/Claude Desktop/i.test(row.name)));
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

test("home card offers group selection and a single retry after failure", async () => {
  let view = await cardView({ agent: configuredCard });
  assert.equal(view.main, "打开 Fake App");
  view.link("切换分组").props.onClick();
  assert.deepEqual(view.clicks, ["configure"]);
  assert.equal(view.link("测试接口"), undefined);
  view = await cardView({ agent: { ...configuredCard, status: "unconfigured" } });
  assert.equal(view.main, "选择分组");
  view = await cardView({ agent: configuredCard, phase: { kind: "failed", text: "fake failure" } });
  assert.match(view.text, /配置失败.*fake failure/);
  assert.equal(view.main, "选择分组");
  assert.equal(view.link("切换分组"), undefined);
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

test("Mac cards match groups per configuration, preserve long names and never reveal or fetch credentials", async () => {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.authContext.wallet = rawWallet({ group: "SVIP" });
  const long = "ClaudeCode 跨区域团队专属分组 " + "ABC".repeat(35);
  const configs = { workbuddy: { ...written, model: "demo-model" }, claude: { ...written, api_key: autoToken.key },
    cursor: { ...written, api_key: "sk-ambiguous-match" }, acciowork: { ...written, api_key: "sk-different-user" } };
  env.api.getCursorBridgeStatus = env.api.getCursorPatchStatus = env.api.getAccioBridgeStatus = async () => null;
  env.impl.getUserTokens = () => [
    { ...fakeToken, key: "fake-****only", group: long }, { ...autoToken, id: 12 },
    { ...fakeToken, id: 13, key: "ambig****atch", group: "A" },
    { ...fakeToken, id: 14, key: "ambig****atch", group: "B" },
    { ...fakeToken, id: 15, key: "different-user", group: "private", user_id: 2 },
  ];
  const lobby = await mountLobby({ env, detected: ["workbuddy", "claude", "cursor", "acciowork"], configs });
  assert.equal(env.count("getUserTokens"), 1);
  assert.equal(lobby.card("workbuddy-app").groupName, long);
  assert.equal(lobby.card("claude-cli").groupName, "auto");
  assert.equal(lobby.card("cursor-ide").groupName, undefined);
  assert.equal(lobby.card("accio-work").groupName, undefined);
  const card = lobby.card("workbuddy-app");
  const view = await cardView(card);
  assert.ok(view.text.includes(long));
  assert.match(view.text, /模型demo-model/);
  assert.doesNotMatch(view.text, /sk-fake|SVIP/);
  assert.equal(panelNodes(view.tree, "dt").map(label => textOf(label.children)).join(","), "分组,模型");
  for (const detection of ["missing", "unknown", "checking"]) {
    assert.ok(!(await cardView({ ...card, detection })).text.includes(long));
  }
  env.impl.getUserTokens = () => [{ ...fakeToken, key: written.api_key, group: "更换后" }];
  env.window.dispatchEvent({ type: "ai_helper_group_updated", detail: { tokenId: 11, group: "更换后" } });
  await settle(lobby.h);
  assert.equal(lobby.card("workbuddy-app").groupName, "更换后");
  configs.workbuddy.api_key = "";
  env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens" });
  await settle(lobby.h);
  assert.equal(lobby.card("workbuddy-app").groupName, undefined);
  assert.equal(env.count("getTokenKey"), 0);
  lobby.h.unmount();
});

test("Mac cards keep verified group names offline after success expires and after reopening", async () => {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.impl.getUserTokens = () => { throw new Error("offline"); };
  env.impl.fetchDshModels = () => ["claude-picked"];
  env.api.ensureUserToken = async () => ({ ...autoToken, group: "target" });
  const configs = {};
  env.api.setClaudeConfig = async (base_url, api_key, model) => {
    configs.claude = { ...leftover, base_url, api_key, model };
  };
  const options = { env, detected: ["claude"], configs };
  const lobby = await mountLobby(options);
  const card = lobby.card("claude-cli");
  card.onConfigure(card.agent); await settle(lobby.h);
  const props = lobby.nodes("InitializationModal")[0].props;
  const picker = await groupPicker(env, props.targets, props);
  await selectGroup(picker, "target1.2×");
  await settle(lobby.h);
  const current = () => lobby.card("claude-cli");
  assert.equal(current().phase.kind, "done");
  assert.equal(current().groupName, "target");
  assert.equal((await cardView(current())).text.split("target").length, 2);
  env.advance(61000); await settle(lobby.h);
  assert.equal(current().phase, null);
  assert.equal(current().groupName, "target");
  assert.ok(![...env.storage.values()].some(value => value.includes(autoToken.key)));
  picker.unmount(); lobby.h.unmount();
  const next = await mountLobby(options);
  assert.equal(next.card("claude-cli").groupName, "target");
  configs.claude.api_key = "sk-unrelated";
  env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens" }); await settle(next.h);
  assert.equal(next.card("claude-cli").groupName, undefined);
  assert.equal(env.count("getTokenKey"), 0);
  next.h.unmount();
});

test("Mac cards check legacy bindings locally and prefer the latest group for the same token", async () => {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.storage.set("bound_token_claude", JSON.stringify({ id: 11, group: "old" }));
  env.impl.getUserTokens = () => [{ ...fakeToken, key: "", group: "new" }];
  const digest = createHash("sha256").update("ai-helper:token-key:v1:card-fixture").digest("hex");
  env.api.matchCachedCardToken = async (user, id, value) => user === 1 && id === 11 && value === digest;
  const configs = { claude: { ...written, api_key: "sk-card-fixture" } };
  const lobby = await mountLobby({ env, detected: ["claude"], configs });
  assert.equal(lobby.card("claude-cli").groupName, "new");
  configs.claude.api_key = written.api_key;
  env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens" }); await settle(lobby.h);
  assert.equal(lobby.card("claude-cli").groupName, undefined);
  assert.equal(env.count("getTokenKey"), 0);
  lobby.h.unmount();
});

test("all six Mac software cards follow the shared token after batch configuration", async () => {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.api.getCursorBridgeStatus = env.api.getCursorPatchStatus = env.api.getAccioBridgeStatus = async () => null;
  const configs = {};
  const detected = ["workbuddy", "acciowork", "codex", "claude", "cursor", "dsh"];
  const lobby = await mountLobby({ detected, configs, env });
  assert.equal(env.count("getUserTokens"), 0);
  Object.assign(configs, { workbuddy: written, acciowork: written, cursor: written, claude: written,
    codex: { ...written, base_url: "https://bob-api.com/", model: "gpt-5.6-sol" },
    dsh: { is_installed: true, routes: [{ kind: "domestic", configured: true,
      api_key: written.api_key, base_url: "https://api.bob-api.com/v1", models: ["fake-model"] }] } });
  env.impl.getUserTokens = () => [{ ...fakeToken, key: written.api_key, group: "团队 Pro" }];
  env.window.dispatchEvent({ type: "ai_helper_sync_all_tokens" });
  await settle(lobby.h);
  assert.equal(lobby.nodes("AgentCard").length, 6);
  for (const { props } of lobby.nodes("AgentCard")) assert.equal(props.groupName, "团队 Pro", props.agent.id);
  assert.equal(env.count("getUserTokens"), 1);
  assert.equal(env.count("getTokenKey"), 0);
  lobby.h.unmount();
});

test("Mac cards ignore delayed group metadata after switching accounts", async () => {
  const env = environment(), wait = deferred();
  env.mac = env.appleSilicon = true;
  env.impl.getUserTokens = () => wait.promise;
  const lobby = await mountLobby({ detected: ["workbuddy"], configs: { workbuddy: written }, env });
  env.impl.getUserTokens = () => [];
  env.changeAuth(2);
  lobby.h.render();
  wait.resolve([{ ...fakeToken, key: written.api_key, group: "previous" }]);
  await settle(lobby.h);
  assert.equal(lobby.card("workbuddy-app").groupName, undefined);
  lobby.h.unmount();
});

test("Apple silicon keeps the dashboard when the wallet is missing or is not SVIP", async () => {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.storage.set("ai_helper_more_apps_expanded", "false");
  const lobby = await mountLobby({ env, detected: ["workbuddy", "cursor"], configs: { workbuddy: written } });
  for (const group of [null, "svip", "default", "VIP", "SVIP-codex", ""]) {
    env.authContext.wallet = group === null ? null : rawWallet({ group });
    lobby.h.render();
    assert.equal(lobby.nodes("AgentCard").length, 6);
    assert.equal(lobby.nodes("HomeBanner").length, 1);
    assert.equal(lobby.card("workbuddy-app").detection, "present");
    assert.equal(lobby.card("cursor-ide").agent.status, "unconfigured");
    assert.equal(lobby.card("claude-cli").detection, "missing");
    assert.equal(findButton(lobby.h.tree, "一键配置所有软件").props.disabled, false);
  }
  findButton(lobby.h.tree, "一键配置所有软件").props.onClick();
  await settle(lobby.h);
  assert.deepEqual([...lobby.nodes("InitializationModal")[0].props.targets].sort(), ["cursor","workbuddy"]);
  lobby.h.unmount();
});

test("Mac dashboard retains Bob AI and mounts member rates only for a signed-in SVIP wallet", async () => {
  const { h, env, theme, setGroup } = await themeHarness();
  env.theme = theme;
  const banner = await ready("HomeBanner", env);
  const check = (member) => {
    banner.render();
    assert.match(textOf(banner.tree), /Bob AI/);
    assert.equal(banner.tree.props.children[0].props.children[0].type, "HolographicBrandLogo");
    assert.equal(textOf(banner.tree).includes("SVIP"), member);
    assert.equal(textOf(banner.tree).includes("累计用量"), !member);
    assert.equal(banner.tree.props.children.some(node => node?.type?.name === "MemberRates"), member);
  };
  check(false);
  setGroup(" SvIP "); check(true);
  theme().setTheme("light"); h.flush(); check(true);
  setGroup("default"); check(false);
  setGroup("SVIP-codex"); check(false);
  env.changeAuth(null); setGroup("svip"); check(false);
  banner.unmount(); h.unmount();
});

function memberRatesEnv() {
  const env = environment();
  env.mac = env.appleSilicon = true;
  env.authContext.wallet = rawWallet({ group: " SVIP " });
  return env;
}

test("Mac SVIP banner uses the same live prices as the picker even with an empty cached SVIP table", async () => {
  const env = memberRatesEnv();
  env.impl.getPricingData = () => ({ ...pricing(3.75), user_group: "default", svip_group_ratio: {} });
  env.impl.getUserGroupOptions = () => [
    { name: "auto", ratio: null }, { name: "target", ratio: 3, svip_ratio: 2 },
    { name: "SVIP专属国产福利", ratio: 0.15 }, { name: "SVIP限时GPT", ratio: 0.05 },
    { name: "zero", ratio: 0 }, { name: "invalid", ratio: Infinity },
    { name: "bad\nname", ratio: 0.01 }, { name: "noRate", svip_ratio: 0.001 },
  ];
  const h = await ready("MemberRates", env);
  assert.match(textOf(h.tree), /分组优惠 · SVIP限时GPT0\.05×/);
  assert.match(textOf(h.tree), /会员分组倍率（3）/);
  assert.match(textOf(h.tree), /SVIP限时GPT0\.05×SVIP专属国产福利0\.15×target3×/);
  assert.doesNotMatch(textOf(h.tree), /折|暂无|invalid|zero|noRate|bad|3\.75×|2×/);
  assert.equal(panelNodes(h.tree, "s").length, 0);
  assert.equal(env.count("getPricingData"), 0);
  assert.equal(env.count("getUserGroupOptions"), 1);
  const picker = await groupPicker(env, ["claude"]);
  for (const row of ["SVIP限时GPT0.05×", "SVIP专属国产福利0.15×", "target3×"]) assert.ok(findButton(picker.tree, row));
  picker.unmount();
  env.impl.getUserGroupOptions = () => [{ name: "new", ratio: 0.3 }];
  panelNodes(h.tree, "button").find(b => b["aria-label"] === "刷新分组费率").onClick();
  await settle(h);
  assert.match(textOf(h.tree), /new0\.3×/);
  assert.doesNotMatch(textOf(h.tree), /SVIP限时GPT/);
  h.unmount();
});

test("Mac member rates distinguish failures, empty access and unconfirmed legacy rates", async () => {
  const env = memberRatesEnv();
  env.impl.getUserGroupOptions = () => { throw new Error("offline"); };
  const h = await ready("MemberRates", env);
  assert.match(textOf(h.tree), /分组读取失败/);
  assert.equal(env.count("getPricingData"), 0);
  env.impl.getUserGroupOptions = () => [];
  h.tree.props.onOpenChange(true); await settle(h);
  assert.match(textOf(h.tree), /暂无可用分组/);
  const refresh = async () => {
    panelNodes(h.tree, "button").find(b => b["aria-label"] === "刷新分组费率").onClick();
    await settle(h);
  };
  env.impl.getUserGroupOptions = () => [{ name: "target" }];
  env.impl.getPricingData = () => ({ ...pricing(3), user_group: "default", svip_group_ratio: {} });
  await refresh();
  assert.match(textOf(h.tree), /费率未确认/);
  assert.doesNotMatch(textOf(h.tree), /3×|暂无可用分组/);
  env.impl.getPricingData = () => ({ ...pricing(3), svip_group_ratio: { target: 0.75, forbidden: 0.01 } });
  await refresh();
  assert.match(textOf(h.tree), /target0\.75×/);
  assert.doesNotMatch(textOf(h.tree), /forbidden|3×|普通倍率/);
  h.unmount();
});

test("Mac member rates renew after five minutes and defer background refresh until focus", async () => {
  const env = memberRatesEnv();
  env.impl.getUserGroupOptions = () => [{ name: "target", ratio: env.count("getUserGroupOptions") }];
  const h = await ready("MemberRates", env);
  assert.match(textOf(h.tree), /target1×/);
  env.advance(h.groupPricing.GROUP_PRICING_MAX_AGE_MS); await settle(h);
  assert.match(textOf(h.tree), /target2×/);
  env.hidden = true;
  env.advance(h.groupPricing.GROUP_PRICING_MAX_AGE_MS); await settle(h);
  assert.equal(env.count("getUserGroupOptions"), 2);
  env.hidden = false;
  env.window.dispatchEvent({ type: "focus" }); await settle(h);
  assert.match(textOf(h.tree), /target3×/);
  h.unmount();
  env.advance(h.groupPricing.GROUP_PRICING_MAX_AGE_MS);
  assert.equal(env.count("getUserGroupOptions"), 3);
});

test("SVIP home shows six clients even with more apps collapsed and batches only installed targets", async () => {
  const env = environment();
  env.authContext.wallet = rawWallet({ group: " SvIp " });
  env.storage.set("ai_helper_more_apps_expanded", "false");
  const lobby = await mountLobby({
    env, detected: ["workbuddy", "claude_desktop", "codex", "chatgpt", "cursor"],
    configs: { workbuddy: written, claude: written },
  });
  assert.equal(lobby.nodes("AgentCard").length, 6);
  assert.equal(lobby.card("workbuddy-app").detection, "present");
  assert.equal(lobby.card("workbuddy-app").agent.status, "installed");
  assert.equal(lobby.card("claude-cli").detection, "missing");
  assert.equal(lobby.card("cursor-ide").detection, "present");
  assert.equal(lobby.card("cursor-ide").agent.status, "unconfigured");
  const button = findButton(lobby.h.tree, "一键配置所有软件");
  assert.equal(button.props.disabled, false);
  button.props.onClick(); await settle(lobby.h);
  assert.deepEqual([...lobby.nodes("InitializationModal")[0].props.targets].sort(),
    ["chatgpt", "cursor", "workbuddy"]);
  lobby.h.unmount();
});

test("SVIP home distinguishes failed detection from an empty scan and recovers on recheck", async () => {
  const env = environment();
  env.authContext.wallet = rawWallet({ group: "svip" });
  const lobby = await mountLobby({ env });
  const batch = () => findButton(lobby.h.tree, "一键配置所有软件");
  assert.equal(lobby.card("workbuddy-app").detection, "missing");
  assert.equal(batch().props.disabled, true);
  const scan = env.api.detectAllAppPaths;
  env.api.detectAllAppPaths = async () => { throw Error("unavailable"); };
  lobby.card("workbuddy-app").onRecheck(); await settle(lobby.h);
  assert.equal(lobby.card("workbuddy-app").detection, "unknown");
  assert.equal(batch().props.disabled, true);
  env.api.detectAllAppPaths = async () => (await scan()).map(info => ({ ...info, exists: info.app_type === "workbuddy" }));
  lobby.card("workbuddy-app").onRecheck(); await settle(lobby.h);
  assert.equal(lobby.card("workbuddy-app").detection, "present");
  assert.equal(batch().props.disabled, false);
  lobby.h.unmount();
});

test("batch uses the same picker for each installed client, with WorkBuddy replacement disclosed", async () => {
  const lobby = await mountLobby({ detected: ["claude","claude_desktop","chatgpt","codex","cursor","workbuddy","acciowork","dsh"] });
  const button = findButton(lobby.h.tree, "一键配置所有软件");
  assert.match(button.props.title, /先备份.*替换/);
  button.props.onClick(); await settle(lobby.h);
  const props = lobby.nodes("InitializationModal")[0].props;
  assert.deepEqual([...props.targets].sort(), ["acciowork","chatgpt","claude","cursor","dsh","workbuddy"]);
  assert.equal(lobby.env.count("getUserAvailableGroups"), 0);
  props.onFinish([{target:"workbuddy",ok:false,message:"未核对"},{target:"claude",ok:true,message:"已核对"}], "target");
  await settle(lobby.h);
  assert.equal(lobby.card("workbuddy-app").phase.kind, "failed");
  assert.equal(lobby.card("claude-cli").phase.kind, "done");
  lobby.h.unmount();
});

test("WorkBuddy verifies the edited row instead of accepting another valid model", () => {
  const h = new Harness("AgentCard");
  const { requireSavedWorkbuddyModel } = h.load("src/lib/workbuddyQuick.ts");
  const expected = { model: "target", url: "https://fake.example/", api_key: "sk-new", use_custom_protocol: false };
  const row = { id: "target", url: "https://fake.example/v1", apiKey: "sk-new" };
  const saved = (edit) => ({ config_exists: true, api_key: "sk-old", configured_models: [
    { ...row, id: "other", apiKey: "sk-old" }, { ...row, ...edit },
  ] });
  requireSavedWorkbuddyModel(saved({}), expected);
  for (const edit of [{id: "other"}, {url: "https://other.example/v1"}, {apiKey: "sk-old"}, {useCustomProtocol: true}]) {
    assert.throws(() => requireSavedWorkbuddyModel(saved(edit), expected), /未能确认/);
  }
  requireSavedWorkbuddyModel(saved({ url: expected.url, useCustomProtocol: true }), { ...expected, use_custom_protocol: true });
});

test("WorkBuddy default sync is non-destructive and rejects partial write confirmations", async () => {
  for (const written of [["other"], ["target"]]) {
    const calls = [];
    const { h, outcome } = await configModal({ props: { type: "workbuddy", workbuddyPayload: { model: "target" },
      workbuddyExtraModels: ["other"] }, api: { syncWorkbuddyModels: async (_base, _extra, prune) => {
        calls.push(prune); return { written, skipped: [], removed: [] };
      } } });
    assert.deepEqual(calls, [false]);
    assert.equal(outcome.success, 0);
    assert.match(outcome.failure[0][0], /所有目标模型/);
    h.unmount();
  }
});

test("ordinary browser preview never confirms a native configuration write", async () => {
  const api = new Harness("AgentCard").load("src/lib/api.ts");
  for (const write of [api.setClaudeConfig, api.setCodexConfig, api.setWorkbuddyConfig, api.syncWorkbuddyModels,
    api.setDshConfig, api.setAccioConfig, api.setCursorConfig, api.deleteWorkbuddyModel, api.patchCursorClient,
    api.restoreCursorClient, api.applyApiKeyToAgents, api.saveAppPaths, api.startCursorBridge,
    api.stopCursorBridge, api.startAccioBridge, api.stopAccioBridge]) {
    await assert.rejects(write(), /浏览器预览无法写入本机配置/);
  }
});

test("bridge starts and stops require confirmation on the actual port", async () => {
  const env = environment();
  env.window.__TAURI_INTERNALS__ = {};
  let status;
  env.invoke = async (command) => command.endsWith("_status") ? status : 8970;
  const api = new Harness("AgentCard", env).load("src/lib/api.ts");
  for (const [start, stop] of [[api.startCursorBridge, api.stopCursorBridge], [api.startAccioBridge, api.stopAccioBridge]]) {
    status = { is_running: false };
    await assert.rejects(start(8969), /未在预期地址运行/);
    await stop();
    status = { is_running: true, port: 8969 };
    await assert.rejects(start(8969), /未在预期地址运行/);
    await assert.rejects(stop(), /未能确认/);
    status = { is_running: true, port: 8970 };
    assert.equal(await start(8969), 8970);
  }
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
  h.env.impl.getUserTokens = () => [drToken];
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
  claude.env.impl.getUserTokens = () => [drToken];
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
