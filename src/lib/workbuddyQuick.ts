// 仅在拿到完整分组列表时，才允许一键配置替换 WorkBuddy 的自定义模型。
import { fetchDshModels, syncWorkbuddyModels, type WorkbuddySyncResult } from "./api";
import { catalogFallbackReason, checkedChatModels, ModelCatalogAccessError } from "./dshQuickPayload";
import { pickDefaultModel } from "./modelSelection";
import type { WorkbuddySavePayload, WorkbuddyUIConfig } from "../types";

/** 对应后端 normalized_workbuddy_url。自定义协议路径（包括尾斜杠）必须完整保留。 */
function savedWorkbuddyUrl(url: string, customProtocol: boolean): string {
  if (customProtocol) return url.trim();
  const base = url.trim().replace(/\/+$/, "");
  return base.endsWith("/v1") ? base : `${base}/v1`;
}

/** 读取配置时默认项可能是别的模型，只验证本次保存的目标。 */
export function requireSavedWorkbuddyModel(
  config: WorkbuddyUIConfig,
  expected: Pick<WorkbuddySavePayload, "model" | "api_key" | "url" | "use_custom_protocol">,
): void {
  const model = expected.model.trim();
  const key = expected.api_key.trim();
  const saved = config?.configured_models?.find((item) => item.id === model);
  if (
    !config?.config_exists || !model || !key || !expected.url.trim() ||
    !saved || saved.apiKey !== key ||
    (saved.useCustomProtocol ?? false) !== expected.use_custom_protocol ||
    saved.url !== savedWorkbuddyUrl(expected.url, expected.use_custom_protocol)
  ) {
    throw new Error("未能确认 WorkBuddy 已保存所选模型、密钥和服务地址，请重新读取配置");
  }
}

/**
 * 一键配置的默认模型参数。整批写入时，每个模型的图片、思考和长度上限
 * 由应用按模型名单独设置，这里的能力字段只在单独保存时使用。
 */
export function workbuddyQuickPayload(
  url: string,
  apiKey: string,
  model: string,
): WorkbuddySavePayload {
  return {
    url,
    api_key: apiKey.trim(),
    model: model.trim(),
    supports_tool_call: true,
    supports_images: true,
    supports_reasoning: true,
    only_reasoning: false,
    can_disable_thinking: true,
    use_custom_protocol: false,
    default_effort: null,
    supported_efforts: ["medium"],
    max_input_tokens: 262144,
    max_output_tokens: 32768,
  };
}

export interface WorkbuddyQuickModels {
  /** 作为默认项写入的模型 */
  defaultModel: string;
  /** 和默认模型一并写入的其余模型 */
  extraModels: string[];
}

/**
 * 取这把密钥可用的全部对话模型。首选模型在列表里就用它做默认项，
 * 否则用列表里的第一个。获取不到完整列表时中止，避免用一个首选模型替换全部配置。
 */
export async function resolveWorkbuddyQuickModels(
  url: string,
  apiKey: string,
  preferred: string,
): Promise<WorkbuddyQuickModels> {
  const fallback = preferred.trim();
  let models: string[];
  try {
    models = await fetchDshModels(url, apiKey.trim());
  } catch (error) {
    throw new ModelCatalogAccessError(catalogFallbackReason(error) + "，已保留 WorkBuddy 原配置。");
  }
  const unique = checkedChatModels(models);
  const defaultModel = pickDefaultModel("workbuddy", unique, fallback);
  return {
    defaultModel,
    extraModels: unique.filter((model) => model !== defaultModel),
  };
}

/** 收到确认后再显示成功，防止只写了其他模型却仍在使用旧的首选模型。 */
export async function syncWorkbuddyQuickModels(
  base: WorkbuddySavePayload,
  extraModels: string[],
  prune = false,
): Promise<WorkbuddySyncResult> {
  const result = await syncWorkbuddyModels(base, extraModels, prune);
  const confirmed = new Set(result?.written);
  if (![base.model, ...extraModels].every((model) => confirmed.has(model.trim()))) {
    throw new Error(result?.skipped?.length
      ? "有同名模型未更新，请重新读取 WorkBuddy 配置"
      : "未能确认 WorkBuddy 已写入所有目标模型，请重新读取配置");
  }
  return result;
}

export function describeWorkbuddySync(result: WorkbuddySyncResult, prune: boolean): string {
  if (!prune) return `未获取完整列表，仅写入 ${result.written[0]}，已保留其他模型`;
  const removed = result.removed.length ? `，移除 ${result.removed.length} 个旧模型` : "";
  return `已更新自定义模型列表，共 ${result.written.length} 个模型${removed}`;
}
