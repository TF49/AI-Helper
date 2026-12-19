export type GroupRestrictionId = "claude_code_only";

export interface GroupClientRestriction {
  id: GroupRestrictionId;
  groupName: string;
  /** 目标工具是否为 Claude Code（即便兼容，直连 URL 测试仍可能被上游拦截） */
  isTargetCompatible: boolean;
  badgeText: string;
  shortTitle: string;
  reason: string;
  message: string;
  suggestion: string;
}

export interface GroupRestrictionOptions {
  toolId?: string | null;
  toolName?: string | null;
  usableGroup?: Record<string, string> | null;
}

function normalizeGroupName(groupName?: string | null): string {
  if (typeof groupName !== "string") return "";
  return groupName
    .trim()
    .toLowerCase()
    .replace(/[【\[（(]/g, "[")
    .replace(/[】\]）)]/g, "]")
    .replace(/\s+/g, " ");
}

/** 仅依据分组名匹配的已知 Claude Code 客户端专属分组（无网络依赖，即时生效） */
const CLAUDE_CODE_ONLY_NAME_PATTERNS: RegExp[] = [
  /^claude\s*code\s*max\s*\[dr\]$/,
];

/** 依据官网 usable_group 描述动态识别禁止外接/仅限 Claude Code 客户端的分组 */
const CLAUDE_CODE_ONLY_DESC_PATTERN =
  /禁止外接|禁止第三方客户端|不支持直接\s*api|仅限\s*claude\s*code|仅支持\s*claude\s*code|只能在\s*claude\s*code|仅限客户端/i;

export function isClaudeCodeTool(
  toolId?: string | null,
  toolName?: string | null,
): boolean {
  const id = (toolId ?? "").trim().toLowerCase();
  if (id) {
    return id === "claude" || id === "claudecode" || id === "claude-code";
  }
  const name = (toolName ?? "").trim();
  if (!name) return false;
  return /claude\s*code/i.test(name);
}

export function isClaudeCodeOnlyGroup(
  groupName?: string | null,
  usableGroup?: Record<string, string> | null,
): boolean {
  if (typeof groupName !== "string" || !groupName.trim()) return false;
  const normalized = normalizeGroupName(groupName);
  if (CLAUDE_CODE_ONLY_NAME_PATTERNS.some((re) => re.test(normalized))) {
    return true;
  }
  const rawName = groupName.trim();
  const description = usableGroup?.[rawName] ?? usableGroup?.[groupName];
  if (typeof description === "string" && CLAUDE_CODE_ONLY_DESC_PATTERN.test(description)) {
    return true;
  }
  return false;
}

/**
 * 前置检查：判定某个分组是否仅限 Claude Code 客户端 / CLI 使用，
 * 并结合目标工具返回对应等级的提示文案与建议。
 */
export function getGroupClientRestriction(
  groupName?: string | null,
  options: GroupRestrictionOptions = {},
): GroupClientRestriction | null {
  if (!isClaudeCodeOnlyGroup(groupName, options.usableGroup)) return null;
  const cleanGroup = groupName!.trim();
  const targetLabel = options.toolName?.trim() || "当前工具";
  const isTargetCompatible = isClaudeCodeTool(options.toolId, options.toolName);
  const description = options.usableGroup?.[cleanGroup] ?? options.usableGroup?.[groupName!];
  const reason =
    typeof description === "string" && description.includes("禁止外接")
      ? "上游限制「禁止外接」，仅允许 Claude Code 客户端 / CLI 调用"
      : "该分组受上游客户端限制，只能在 Claude Code 客户端 / CLI 中使用";

  if (isTargetCompatible) {
    return {
      id: "claude_code_only",
      groupName: cleanGroup,
      isTargetCompatible: true,
      badgeText: "仅限 Claude Code",
      shortTitle: "仅限 Claude Code 客户端 / CLI 使用",
      reason,
      message: `「${cleanGroup}」只能在 Claude Code 客户端 / CLI 中使用，无法通过直接 URL 请求访问。写入本地配置后可直接在 Claude Code 中使用，但 AI Helper 的直连连通性测试可能会失败。`,
      suggestion: "如需同时用于直连测试或其他工具，建议切换到 CC-Kiro-Max、CC限时满血特价 等分组。",
    };
  }

  return {
    id: "claude_code_only",
    groupName: cleanGroup,
    isTargetCompatible: false,
    badgeText: "仅限 Claude Code",
    shortTitle: "该分组只能在 Claude Code 中使用",
    reason,
    message: `当前 Key 所属分组「${cleanGroup}」只能在 Claude Code 客户端 / CLI 中使用，直接 URL 请求或在「${targetLabel}」中调用将无法正常请求。`,
    suggestion: "建议改选其他分组的 Key，或在令牌管理中将该 Key 修改为兼容分组后再配置。",
  };
}
