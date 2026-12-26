import type { TokenItem } from "../types";

/** 旧版列表可能缺少有效期或剩余额度，只有明确不可用时才覆盖启用状态。 */
export function tokenStatus(token: TokenItem): number {
  if (token.status !== 1) return token.status;
  if (token.expired_time > 0 && token.expired_time * 1000 <= Date.now()) return 3;
  if (!token.unlimited_quota && token.remain_quota != null && token.remain_quota <= 0) return 4;
  return 1;
}

export function tokenUnavailableReason(token: TokenItem): string | null {
  switch (tokenStatus(token)) {
    case 1: return null;
    case 2: return "已禁用";
    case 3: return "已过期";
    case 4: return "额度耗尽";
    default: return "状态异常";
  }
}

export function requireUsableToken(token: TokenItem | undefined): asserts token is TokenItem {
  if (!token) throw new Error("当前账号未找到这把 API Key，请刷新列表后重新选择");
  const reason = tokenUnavailableReason(token);
  if (reason) throw new Error(`这把 API Key ${reason}，请重新选择`);
}

/** 操作前按 ID 复核，不能自动换成同名或同分组的另一把密钥。 */
export function currentUsableToken(tokens: TokenItem[], selected: TokenItem, userId: number | null) {
  const current = tokens.find((item) => item.id === selected.id);
  requireUsableToken(current);
  if (current.user_id != null && current.user_id !== userId) {
    throw new Error("API Key 所属账号已变化，请刷新列表后重新选择");
  }
  if ((current.group?.trim() || "default") !== (selected.group?.trim() || "default")) {
    throw new Error("这把 API Key 的分组已变化，请刷新列表后重新选择");
  }
  return current;
}

export function requireAvailableGroup(groups: string[], target: string) {
  if (!groups?.length) throw new Error("未能确认当前账号的可用分组，请刷新后重试");
  if (!groups.some((group) => group.trim() === target)) {
    throw new Error("当前账号不可使用目标分组，请重新选择");
  }
}

export function requirePlainTokenKey(key: string) {
  const raw = key?.trim();
  if (!raw || raw === "sk-" || /[\s*•…●]|\.\.\./.test(raw)) {
    throw new Error("未能读取完整的 API Key，请刷新列表后重试");
  }
}
