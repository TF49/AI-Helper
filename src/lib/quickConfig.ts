import { accountGateway } from "../types";
import { ensureUserToken, fetchDshModels, getPricingData, getUserAvailableGroups } from "./api";
import { catalogFallbackReason, checkedChatModels, dshBindingToolId, DSH_QUICK_MODEL } from "./dshQuickPayload";
import { requirePlainTokenKey, tokenStatus } from "./tokenStatus";
import { getGroupClientRestriction } from "./groupRestrictions";
import { isClaudeModel } from "./utils";

export const QUICK_GROUP = "auto";
export function isValidGroup(value: unknown): value is string {
  return typeof value === "string" && !!value && value === value.trim() && !/[\p{Cc}\u2028\u2029]/u.test(value);
}

export const QUICK_MODELS = {
  claude: "claude-sonnet-5-5",
  chatgpt: "gpt-5.6-sol",
  cursor: "claude-sonnet-5-5",
  workbuddy: "glm-5.3",
  acciowork: "glm-5.3",
  dsh: DSH_QUICK_MODEL,
};
export type QuickTarget = keyof typeof QUICK_MODELS;

function preferredId(target: QuickTarget, selectedGroup: string): number | null {
  try {
    const saved = localStorage.getItem(`bound_token_${dshBindingToolId(target)}`);
    if (!saved) return null;
    const { id, group } = JSON.parse(saved);
    return group === selectedGroup && Number.isSafeInteger(id) && id > 0 ? id : null;
  } catch {
    return null;
  }
}

// Never send raw server bodies, keys or response headers to cards or batch logs.
export class QuickKeyError extends Error {}

function keyError(error: unknown, stage: "groups" | "token", group: string): QuickKeyError {
  if (error instanceof QuickKeyError) return error;
  const message = error instanceof Error ? error.message : String(error);
  let text: string;
  if (/429|请求受限|请求频繁|限流/i.test(message)) {
    text = "请求太频繁，请稍后重试";
  } else if (/切换|会话已变化|已取消/.test(message)) {
    text = "账号已切换，请重新配置";
  } else if (/未登录|重新登录|登录已失效|HTTP 401/.test(message)) {
    text = "登录已失效，请重新登录";
  } else if (/均不可用|已有停用|已停用|已禁用|令牌不可用|令牌已过期|额度耗尽|没有可用的令牌/.test(message)) {
    text = `「${group}」分组没有可用密钥，请检查启用状态、有效期和额度，或重新选择分组`;
  } else if (/待确认|可能已创建|已暂停重复创建/.test(message)) {
    text = "密钥创建结果待确认，请稍后重试，避免重复创建";
  } else if (/明文|掩码|密钥格式/.test(message)) {
    text = `无法读取「${group}」分组的完整密钥，请检查分组权限后重试`;
  } else if (/HTTP 403|无权|权限不足/.test(message)) {
    text = "账号没有操作权限，请检查分组权限或重新选择分组";
  } else if (stage === "groups") {
    text = "无法读取账号分组，请检查网络后重试";
  } else if (/列表|分页|令牌数据/.test(message)) {
    text = "无法确认完整密钥列表，请稍后重试";
  } else if (/创建/.test(message)) {
    text = `无法为「${group}」分组创建密钥，请检查账号权限或重新选择分组`;
  } else {
    text = `读取「${group}」分组密钥失败，请检查网络和分组权限后重试`;
  }
  return new QuickKeyError(text);
}

async function authorizedGroups(selectedGroup: string) {
  let groups: string[];
  try {
    groups = await getUserAvailableGroups();
  } catch (error) {
    throw keyError(error, "groups", selectedGroup);
  }
  if (!Array.isArray(groups)) throw new QuickKeyError("无法确认账号分组，请重试");
  if (!groups.includes(selectedGroup)) {
    throw new QuickKeyError(groups.length
      ? `账号未开通 ${selectedGroup}，请重新选择分组`
      : "账号没有可用分组，请先检查分组权限");
  }
  // Pricing only describes restrictions. It can never grant access to a group.
  const pricing = await getPricingData().catch(() => null);
  return pricing?.success ? pricing.usable_group ?? {} : {};
}

// One live check per click or batch. Never share authorization across runs, or
// a key across clients with different preferred IDs. The backend serializes creation.
export function createQuickKeyResolver(
  userId: number | undefined,
  sessionCurrent: () => boolean,
  selectedGroup: string,
) {
  let permission: ReturnType<typeof authorizedGroups> | undefined;
  return async (target: QuickTarget, active = () => true) => {
    const check = () => {
      if (userId == null || !Number.isSafeInteger(userId) || userId < 1 || !sessionCurrent() || !active()) {
        throw new QuickKeyError("账号或配置任务已变化，请重试");
      }
    };
    check();
    if (!isValidGroup(selectedGroup)) {
      throw new QuickKeyError("分组无效，请重新选择分组");
    }
    const usableGroup = await (permission ??= authorizedGroups(selectedGroup));
    check();
    const restriction = getGroupClientRestriction(selectedGroup, { toolId: target, usableGroup });
    if (restriction && !restriction.isTargetCompatible) {
      throw new QuickKeyError(`「${selectedGroup}」分组不支持此客户端，请重新选择分组`);
    }
    const token = await ensureUserToken(
      `AI Helper (${selectedGroup})`, selectedGroup, preferredId(target, selectedGroup),
    ).catch(error => { throw keyError(error, "token", selectedGroup); });
    check();
    if (!token || !Number.isSafeInteger(token.id) || token.id < 1 ||
      (token.user_id != null && token.user_id !== userId) || token.group !== selectedGroup) {
      throw new QuickKeyError(`密钥与当前账号或「${selectedGroup}」分组不匹配，请重新选择分组`);
    }
    if (tokenStatus(token) !== 1) {
      throw new QuickKeyError(`「${selectedGroup}」分组密钥不可用，请检查启用状态、有效期和额度，或重新选择分组`);
    }
    const key = checkedKey(token.key);
    return { key, token, usableGroup };
  };
}

function checkedKey(value: string): string {
  const key = typeof value === "string" ? value.trim() : "";
  try {
    requirePlainTokenKey(key);
    if (!key.startsWith("sk-")) throw new Error();
    return key;
  } catch {
    throw new QuickKeyError("未读取到完整密钥，请检查分组权限或重新选择分组");
  }
}

/** 从这把密钥的完整对话模型目录中选取默认项，推荐名本身不代表授权。 */
export async function resolveQuickModel(
  target: QuickTarget,
  key: string,
  preferred: string,
  active: () => boolean = () => true,
): Promise<string> {
  const check = () => {
    if (!active()) throw new QuickKeyError("账号或配置任务已变化，请重试");
  };
  check();
  const credential = checkedKey(key);
  let models: string[];
  try {
    // 共用后端 /v1/models 的完整性检查与对话模型过滤，不发送聊天请求。
    models = await fetchDshModels(accountGateway(target), credential);
  } catch (error) {
    check();
    throw new QuickKeyError(catalogFallbackReason(error));
  }
  check();
  const compatible = checkedChatModels(models).filter((id) => {
    if (target === "claude") return isClaudeModel(id);
    if (target === "chatgpt") return !isClaudeModel(id);
    // Cursor 和 Accio Work 会根据模型自动选择协议。
    return true;
  });
  if (!compatible.length) {
    throw new QuickKeyError("当前分组没有适用于此客户端的对话模型，未写入配置。请重新选择分组");
  }
  if (compatible.includes(preferred.trim())) return preferred.trim();
  if (compatible.includes(QUICK_MODELS[target])) return QUICK_MODELS[target];
  if (target === "chatgpt") {
    const responses = compatible.find((id) => /^(gpt-|o1|o3|o4)|codex/i.test(id));
    if (responses) return responses;
  }
  return compatible[0];
}
