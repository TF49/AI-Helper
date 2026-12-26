import {
  classifyDshModels,
  getAccioBridgeStatus,
  getAccioConfig,
  getClaudeConfig,
  getCodexConfig,
  getCursorBridgeStatus,
  getCursorConfig,
  getCursorPatchStatus,
  getDshConfig,
  getWorkbuddyConfig,
} from "./api";
import type { QuickTarget } from "./quickConfig";
import type { AccioConfig, AgentConfig, CursorConfig, DshSavePayload, WorkbuddyUIConfig } from "../types";

interface ExpectedQuickConfig {
  target: QuickTarget;
  key: string;
  url: string;
  model: string;
  /** 完整目录只有一项时传 []。仅更新首选模型、其余保留时省略。 */
  workbuddyExtraModels?: string[];
  dshPayload?: DshSavePayload;
  /** buildDshQuickPayload 返回的、写入前选中的「提供方 / 模型」。 */
  dshKeptDefault?: string | null;
  cursorPayload?: CursorConfig;
  accioPayload?: AccioConfig;
}

// 只展示这里定义的提示。原生读取异常可能包含文件内容或凭据。
export class ConfigVerificationError extends Error {}
class Cancelled extends Error {}

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new ConfigVerificationError(message);
}

function withoutSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

function nodeRoot(url: string): string {
  return withoutSlash(url).replace(/\/v1$/, "");
}

function checkConfig(
  expected: ExpectedQuickConfig,
  saved: AgentConfig | CursorConfig | AccioConfig,
): void {
  check(saved?.config_exists, "没有读到已保存的配置文件");
  check(saved.api_key === expected.key, "本地密钥与所选分组不一致");
  check(saved.model === expected.model, "本地默认模型与本次选择不一致");
  // Codex 和 WorkBuddy 的汇总字段会去掉实际端点中的 /v1。
  const url = expected.target === "chatgpt" || expected.target === "workbuddy"
    ? nodeRoot(expected.url) : withoutSlash(expected.url);
  check(withoutSlash(saved.base_url) === url, "本地服务地址与本次选择不一致");
}

function checkWorkbuddy(expected: ExpectedQuickConfig, saved: WorkbuddyUIConfig): void {
  checkConfig(expected, saved);
  const items = saved.configured_models;
  const wanted = new Set([expected.model, ...(expected.workbuddyExtraModels ?? [])]);
  const url = `${nodeRoot(expected.url)}/v1`;
  const custom = items.filter(item => item.vendor.toLowerCase() === "custom");
  check(!saved.use_custom_protocol && custom[0]?.id === expected.model, "WorkBuddy 首选模型或协议不一致");
  if (expected.workbuddyExtraModels !== undefined) {
    check(custom.length === wanted.size, "WorkBuddy 自定义模型数量与分组列表不一致");
  }
  const seen = new Set<string>();
  for (const item of items) {
    if (!wanted.has(item.id)) continue;
    check(!seen.has(item.id), "WorkBuddy 有重复的目标模型");
    check(
      item.vendor === "Custom" && item.name === item.id && item.api === "openai-responses" &&
      !item.useCustomProtocol && !item.disabled && item.url === url && item.apiKey === expected.key,
      "WorkBuddy 有模型的名称、提供方、地址、密钥、协议或启用状态不一致",
    );
    seen.add(item.id);
  }
  check(seen.size === wanted.size, "WorkBuddy 缺少本次配置的模型");
}

const dshApi = {
  claude: "anthropic-messages",
  codex: "openai-responses",
  domestic: "openai-completions",
} as const;

const dshKeyRef = {
  claude: "AIHELPER_CLAUDE_API_KEY",
  codex: "AIHELPER_CODEX_API_KEY",
  domestic: "AIHELPER_CN_API_KEY",
} as const;

async function checkDsh(expected: ExpectedQuickConfig, ensureActive: () => void): Promise<string> {
  const payload = expected.dshPayload;
  check(payload?.models.length && payload.models.includes(expected.model) &&
    (!payload.default_model || payload.default_model === expected.model), "缺少待核对的 DeepSeek Harness 模型");
  const saved = await getDshConfig(payload.profile);
  ensureActive();
  check(!saved.read_error && saved.selected_profile === (payload.profile ?? "desktop"),
    "无法读取本次配置的 DeepSeek Harness 档案");
  // 本地 Rust 纯函数，与写入时使用相同的协议分类规则，不请求网关。
  const classified = await classifyDshModels(payload.models);
  ensureActive();
  check(classified.length === payload.models.length && classified.every((item, i) => item.model === payload.models[i]),
    "无法确认 DeepSeek Harness 模型的目标路由");
  const routes = saved.routes.filter(route => route.configured && route.api_key === expected.key);
  const targetRoutes = new Set(classified.map(item => item.route));
  check(routes.length === targetRoutes.size, "DeepSeek Harness 中该密钥对应的路由数量不一致");
  for (const name of targetRoutes) {
    const group = classified.filter(item => item.route === name);
    const { kind } = group[0];
    const route = routes.find(item => item.route === name);
    const url = nodeRoot(expected.url) + (kind === "claude" ? "" : "/v1");
    check(route && route.kind === kind, "DeepSeek Harness 缺少目标路由");
    check(route.key_ref === dshKeyRef[kind], "DeepSeek Harness 路由的密钥引用不一致");
    check(route.api === dshApi[kind], "DeepSeek Harness 路由的协议不一致");
    check(withoutSlash(route.base_url) === url, "DeepSeek Harness 路由的服务地址不一致");
    check(route.models.length === group.length && group.every((item, i) => route.models[i] === item.model),
      "DeepSeek Harness 路由的模型列表不一致");
  }
  const selected = saved.default_model;
  check(selected?.provider && selected.model, "没有读到 DeepSeek Harness 默认模型");
  const current = `${selected.provider} / ${selected.model}`;
  if (payload.default_model) {
    const target = classified.find(item => item.model === payload.default_model);
    check(selected.provider === target?.route && selected.model === payload.default_model,
      "DeepSeek Harness 默认路由或模型不一致");
  } else {
    const valid = saved.official?.default_is_official || saved.routes.some(route =>
      route.configured && route.route === selected.provider && route.api_key && route.models.includes(selected.model));
    check(valid && (!expected.dshKeptDefault || expected.dshKeptDefault === current),
      "无法确认 DeepSeek Harness 原有默认模型已保留");
  }
  return current;
}

function checkBridge(
  saved: CursorConfig | AccioConfig,
  payload: CursorConfig | AccioConfig | undefined,
  status: { is_running: boolean; port?: number | null },
): number {
  // 调用方传入启动服务实际返回的端口，端口被占用时它可能与最初请求的端口不同。
  const port = saved.bridge_port;
  check(Number.isInteger(port) && port > 0 && port <= 65535 && (!payload || payload.bridge_port === port) &&
    saved.bridge_running &&
    saved.actual_port === port && status.is_running && status.port === port,
    "本地连接服务未启动，或监听端口与配置文件不一致");
  check(payload?.auto_start_bridge === undefined || saved.auto_start_bridge === payload.auto_start_bridge,
    "本地连接服务的自动启动设置不一致");
  return port;
}

/** 返回允许自动选择的值，确保连续两次读取时它们也保持一致。 */
async function readAndCheck(expected: ExpectedQuickConfig, ensureActive: () => void): Promise<string> {
  switch (expected.target) {
    case "claude":
      checkConfig(expected, await getClaudeConfig());
      return "";
    case "chatgpt": {
      const saved = await getCodexConfig();
      checkConfig(expected, saved);
      check(saved.requires_login_repair === false && saved.requires_key_migration === false,
        "无法确认 ChatGPT 登录凭据已生效，请检查登录项和密钥设置");
      return "";
    }
    case "workbuddy":
      checkWorkbuddy(expected, await getWorkbuddyConfig());
      return "";
    case "dsh":
      return checkDsh(expected, ensureActive);
    case "cursor": {
      const saved = await getCursorConfig();
      ensureActive();
      checkConfig(expected, saved);
      const payload = expected.cursorPayload;
      check(!payload || (saved.cursor_path ?? null) === (payload.cursor_path ?? null), "Cursor 客户端路径不一致");
      const [status, patch] = await Promise.all([
        getCursorBridgeStatus(), getCursorPatchStatus(saved.cursor_path || undefined),
      ]);
      const port = checkBridge(saved, payload, status);
      check(saved.is_patched !== false && patch.is_installed && patch.core_files_readable && patch.is_patched &&
        patch.current_bridge_target === `http://127.0.0.1:${port}`, "Cursor 未接入当前本地连接服务");
      return String(port);
    }
    case "acciowork": {
      const saved = await getAccioConfig();
      ensureActive();
      checkConfig(expected, saved);
      const payload = expected.accioPayload;
      check(!payload || (saved.official_gateway === payload.official_gateway &&
        saved.fallback_official === payload.fallback_official &&
        saved.prevent_official_leak === payload.prevent_official_leak), "Accio Work 官方网关或回退设置不一致");
      return String(checkBridge(saved, payload, await getAccioBridgeStatus()));
    }
    default:
      throw new ConfigVerificationError("无法识别需要核对的客户端");
  }
}

/** 最多读取三轮。只有连续两轮与本次写入目标一致才允许提示配置成功。 */
export async function verifyQuickConfig(expect: ExpectedQuickConfig, active: () => boolean): Promise<void> {
  const ensureActive = () => {
    if (!active()) throw new Cancelled("账号或配置任务已变化，已取消核对");
  };
  ensureActive();
  check(expect.key?.trim() && expect.model?.trim() && expect.url?.trim(), "缺少待核对的密钥、模型或服务地址");
  let previous: string | undefined;
  let reason = "本地配置仍在变化";
  for (let attempt = 0; attempt < 3; attempt++) {
    // 给仍在运行的客户端留出回写时间，两次读取之间绝不重复保存。
    if (attempt > 0) await new Promise<void>(resolve => setTimeout(resolve, 250 * attempt));
    ensureActive();
    try {
      const current = await readAndCheck(expect, ensureActive);
      ensureActive();
      if (current === previous) return;
      if (previous !== undefined) reason = "本地配置仍在变化";
      previous = current;
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      ensureActive();
      previous = undefined;
      reason = error instanceof ConfigVerificationError ? error.message : "无法重新读取本地配置";
    }
  }
  throw new ConfigVerificationError(`${reason}。请检查客户端设置后重试。`);
}
