import {
  classifyDshModels,
  fetchDshModels,
  getDshConfig,
  testClaudeStream,
  testCodexStream,
  testWorkbuddyStream,
} from "./api";
import { accountGateway } from "../types";
import { pickDefaultModel } from "./modelSelection";
import type {
  ApiTestResult,
  DshRouteKind,
  DshSavePayload,
  DshUIConfig,
  TestStreamEvent,
} from "../types";

/** 大厅为 DeepSeek Harness 使用的服务地址和推荐模型 */
export const DSH_QUICK_URL = accountGateway("dsh");
export const DSH_QUICK_MODEL = "deepseek-v4.1-flash";

/** DeepSeek Harness 只绑定一个令牌；沿用历史 ID，已有的绑定记录不会丢失 */
export const DSH_BINDING_TOOL_ID = "dsh-cn";

export function dshBindingToolId(target: string): string {
  return target === "dsh" ? DSH_BINDING_TOOL_ID : target;
}

/** 后端存的是协议化地址（Claude 带尾斜杠，OpenAI 带 /v1），统一还原为节点根地址 */
export function dshNodeUrl(baseUrl: string | null | undefined): string {
  const trimmed = (baseUrl ?? "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
  return trimmed ? `${trimmed}/` : "";
}

/**
 * 已接入的 aihelper-* 路由中当前使用的 Key / 节点 / 模型（国产路由优先）。
 * 不同分组的 Key 可并存（如 Claude 分组 Key + GPT 分组 Key），这里只汇总与主 Key 相同的路由的模型，
 * 其它 Key 的路由保存时保持不变。
 */
export function dshCurrentSelection(config: DshUIConfig | null | undefined): {
  apiKey: string;
  url: string;
  models: string[];
} | null {
  const configured = (config?.routes ?? []).filter((r) => r.configured);
  if (configured.length === 0) return null;
  const primary = configured.find((r) => r.kind === "domestic") ?? configured[0];
  return {
    apiKey: primary.api_key,
    url: dshNodeUrl(primary.base_url),
    models: Array.from(
      new Set(configured.filter((r) => r.api_key === primary.api_key).flatMap((r) => r.models)),
    ),
  };
}

/** 首页显示和测试同一条已保存路由，保留该路由自己的密钥、端点和协议。 */
export function dshSavedTestModel(config: DshUIConfig | null | undefined) {
  const routes = config?.routes.filter((route) => route.configured && route.api_key.trim()) ?? [];
  const selected = config?.default_model;
  const defaultRoute = selected ? routes.find((route) => route.route === selected.provider) : undefined;
  const route = defaultRoute ?? routes.find((item) => item.kind === "domestic") ?? routes[0];
  if (!route?.base_url?.trim()) return null;
  const model = defaultRoute ? selected?.model : route.models[0];
  return { route, model: model?.trim() ?? "" };
}

/** 首页测试已保存的指定路由。高级设置仍可按待测模型列表分别测试各协议。 */
export type DshTestPayload = DshSavePayload & { savedRouteKind?: DshRouteKind };

export interface DshQuickPayload {
  payload: DshSavePayload;
  url: string;
  /** 本次写入的默认模型；保留官方默认模型时为 null */
  defaultModel: string | null;
  /** 本次保留不改的默认模型：DeepSeek 官方路由，或另一个 Key 已接入的 aihelper-* 路由（如 Claude 分组） */
  keptDefault: string | null;
}

/** 只承载可直接展示的提示，绝不包含网关响应正文。 */
export class ModelCatalogAccessError extends Error {}

/** 空列表或单项异常都不能用于替换已有配置，尤其不能过滤坏项后当作完整列表。 */
export function checkedChatModels(value: unknown): string[] {
  if (!Array.isArray(value) || !value.length) {
    throw new ModelCatalogAccessError("没有可用的对话模型，已保留原配置。请检查分组权限。");
  }
  const models = new Set<string>();
  for (const id of value) {
    if (typeof id !== "string" || !id.trim() || /[\p{Cc}\u2028\u2029]/u.test(id)) {
      throw new ModelCatalogAccessError("模型列表格式异常，已保留原配置。请稍后重试。");
    }
    models.add(id.trim());
  }
  return [...models];
}

/** WorkBuddy 和 DeepSeek Harness 共用模型目录。明确拒绝授权时停止写入。 */
export function catalogFallbackReason(error: unknown): string {
  const message = String(error).trim().replace(/^Error:\s*/i, "");
  const status = /^HTTP\s+(401|402|403)\b/i.exec(message)?.[1];
  if (status === "402" || /insufficient_quota|subscription_not_found|没有有效订阅|额度不足/i.test(message)) {
    throw new ModelCatalogAccessError("未写入配置。请检查密钥额度和分组订阅后重试。");
  }
  if (status || /invalid_api_key|invalid_token|令牌无效|令牌已过期/i.test(message)) {
    const code = status ? `（HTTP ${status}）` : "";
    throw new ModelCatalogAccessError(`模型列表请求被拒绝${code}，未写入配置。请检查密钥和分组权限后重试。`);
  }
  if (
    /凭据来源未知|凭据来源登记不可用|密钥尚未获准|受管 Key 不得发往/.test(message) ||
    /目标 URL 无效|拒绝 URL 中的用户名|拒绝在 query\/fragment|远程节点仅允许 HTTPS/.test(message) ||
    /API Key or request headers are required|API Key contains invalid|Invalid API Key header/i.test(message)
  ) {
    throw new ModelCatalogAccessError("未写入配置。请核对密钥和服务地址，确认密钥可用于该地址后重试。");
  }
  return "暂时无法获取完整模型列表，请稍后重试";
}

/**
 * 一键配置：用该 Key 拉取中转站上它可用的全部对话模型并全部写入，
 * 后端按协议更新 aihelper-* 路由，保留本次未涉及的其他分组路由及用户自建路由。
 * 未确认完整模型列表时中止，不使用旧目录补齐。
 *
 * 与 DeepSeek 官方并存：官方账号 / 官方 API Key 路由及其凭据从不改动；
 * 用户明确选过的官方默认模型也保留，否则默认模型优先 deepseek-v4.1-flash。
 */
export async function buildDshQuickPayload(
  apiKey: string,
  model: string = DSH_QUICK_MODEL,
  isCurrent: () => boolean = () => true,
): Promise<DshQuickPayload> {
  const key = apiKey.trim();
  const config = await getDshConfig();
  if (!isCurrent()) throw new Error("已取消");
  if (config.read_error) {
    throw new ModelCatalogAccessError("无法读取 DeepSeek Harness 原配置，请检查本地配置后重试。");
  }
  const url = DSH_QUICK_URL;

  let fetched: string[];
  try {
    fetched = await fetchDshModels(url, key);
  } catch (e) {
    throw new ModelCatalogAccessError(catalogFallbackReason(e));
  }
  if (!isCurrent()) throw new Error("已取消");
  const models = checkedChatModels(fetched);
  const preferred = model.trim();
  const chosen = pickDefaultModel("dsh", models, preferred, DSH_QUICK_MODEL);
  // 默认模型排在首位，DeepSeek Harness 的模型列表按此顺序展示
  const ordered = [chosen, ...models.filter((m) => m !== chosen)];

  const officialDefault = config?.official?.default_is_official ? config.default_model : null;
  // 一种协议只有一条受管路由。新分组覆盖旧默认路由时要同时指定新默认项，
  // 否则原模型不在新目录中时，后端会清除默认值。
  let keptDefault = officialDefault;
  const previous = config.default_model;
  if (!officialDefault && previous) {
    const other = config.routes.find((route) =>
      route.configured && route.route === previous.provider && route.api_key?.trim() &&
      route.api_key !== key && route.models.includes(previous.model));
    if (other) {
      if (!isCurrent()) throw new Error("已取消");
      const routes = await classifyDshModels(ordered).catch(() => null);
      if (!isCurrent()) throw new Error("已取消");
      if (!Array.isArray(routes) || routes.length !== ordered.length ||
        routes.some((item, index) => item?.model !== ordered[index] || !item.route || !item.kind)) {
        throw new ModelCatalogAccessError("无法确认模型对应的路由，未写入配置。请重新获取分组模型。");
      }
      if (!routes.some((item) => item.route === other.route)) keptDefault = previous;
    }
  }

  return {
    url,
    defaultModel: keptDefault ? null : chosen,
    keptDefault: keptDefault ? `${keptDefault.provider} / ${keptDefault.model}` : null,
    payload: {
      profile: config?.selected_profile ?? null,
      api_key: key,
      base_url: url,
      models: ordered,
      default_model: keptDefault ? null : chosen,
    },
  };
}

const DSH_ROUTE_LABELS: Record<DshRouteKind, string> = {
  claude: "aihelper-claude (Anthropic Messages)",
  codex: "aihelper-codex (OpenAI Responses)",
  domestic: "aihelper-cn (OpenAI Chat Completions)",
};

/**
 * 接口测试（只发请求，不写配置）：模型按协议会落到哪几条路由，就各测一个代表模型
 * （优先默认模型，其次 deepseek-v4.1-flash，再次该路由第一个模型），任一失败即返回失败。
 */
export async function runDshConnectivityTests(
  payload: DshTestPayload,
  onEvent: (event: TestStreamEvent) => void,
  log: (text: string, level: "info" | "success" | "error") => void,
  isCurrent: () => boolean = () => true,
): Promise<ApiTestResult> {
  const url = payload.base_url || DSH_QUICK_URL;
  const key = payload.api_key.trim();
  const cancelled = { success: false, message: "已取消" };
  if (!isCurrent()) return cancelled;

  const testRoute = (kind: DshRouteKind, model: string) => {
    log(`▶ 测试 ${DSH_ROUTE_LABELS[kind]} · 模型 ${model}`, "info");
    const runner =
      kind === "claude" ? testClaudeStream : kind === "codex" ? testCodexStream : testWorkbuddyStream;
    return isCurrent() ? runner(url, key, model, onEvent) : Promise.resolve(cancelled);
  };
  if (payload.savedRouteKind && payload.default_model) {
    const result = await testRoute(payload.savedRouteKind, payload.default_model);
    return isCurrent() ? result : cancelled;
  }

  // 中转站按 Key 当前所属分组返回可用模型。分组在 bob-api 网页被切换后，原先的模型可能已无渠道，
  // 这时 DeepSeek Harness 里会报 model_not_found；代表模型测试只覆盖每条路由的一个模型，因此先逐个核对。
  // 拉取失败或返回为空时无法判断，交给后面的请求测试
  const listed = await fetchDshModels(url, key).catch(() => null);
  if (!isCurrent()) return cancelled;
  if (listed && listed.length > 0) {
    const missing = payload.models.filter((m) => !listed.includes(m));
    if (missing.length > 0) {
      log(`✗ 以下模型不在此 API Key 当前分组中：${missing.join("、")}`, "error");
      log(
        "分组可能已在 Bob API 网页切换。请重新选择分组，同步当前可用的模型。",
        "error",
      );
      return { success: false, message: `${missing.length} 个模型不在 Key 当前分组中` };
    }
  }

  const classified = await classifyDshModels(payload.models);
  if (!isCurrent()) return cancelled;
  const kinds = (["domestic", "claude", "codex"] as DshRouteKind[]).filter((kind) =>
    classified.some((c) => c.kind === kind),
  );
  if (kinds.length === 0) return { success: false, message: "没有可测试的模型" };

  let last: ApiTestResult = { success: false, message: "未执行测试" };
  for (const kind of kinds) {
    const models = classified.filter((c) => c.kind === kind).map((c) => c.model);
    const target = kind === "claude" ? "claude" : kind === "codex" ? "chatgpt" : "dsh";
    const model = pickDefaultModel(target, models, payload.default_model, DSH_QUICK_MODEL);
    last = await testRoute(kind, model);
    if (!isCurrent()) return cancelled;
    if (!last.success) {
      log(`✗ ${DSH_ROUTE_LABELS[kind]} 测试未通过`, "error");
      return { ...last, success: false };
    }
    log(`✓ ${DSH_ROUTE_LABELS[kind]} 测试通过`, "success");
  }
  return last;
}
