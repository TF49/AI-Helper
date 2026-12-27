import { isClaudeModel } from "./utils";

/** 支持默认选模的目标客户端标识（与 QuickTarget 对齐，避免循环依赖）。 */
export type ModelSelectionTarget =
  | "claude"
  | "chatgpt"
  | "cursor"
  | "workbuddy"
  | "acciowork"
  | "dsh";

/** 非主对话 / 专用模型（参与默认竞选时降到最低，避免误选 codex-auto-review、realtime 等）。 */
const AUX_OR_NON_CHAT_MARKER =
  /(?:^|[-_./])(auto-review|review|realtime|moderation|rerank|embedding|image|audio|video|tts|asr|whisper|speech|dall-e)(?:$|[-_./])/i;

/** 预览 / 实验版标记（同系列存在稳定主版时让位）。 */
const PREVIEW_MARKER = /(?:^|[-_./])(preview|exp|experimental|beta|alpha|canary)(?:$|[-_./])/i;

/** 中转站内部聚合/泛化别名（不应抢在主流系列模型前成为默认项）。 */
const INTERNAL_ALIAS_PATTERN = /^(?:bobapi|infi)(?:[-_]\d+|$)/i;

/** 日期快照后缀，例如 -2025-08-07、-20251001、-260915、-0813、-1017、-1214、-03-25。 */
const DATE_SUFFIX_PATTERN =
  /-(?:\d{4}-\d{2}-\d{2}|\d{8}|\d{6}|(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))$/;

/** 任意位置出现的日期快照片段（含 -20250807-beta、-preview-03-25 等）。 */
const DATE_SNAPSHOT_MARKER =
  /-(?:\d{4}-\d{2}-\d{2}|\d{8}|\d{6}|(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?=$|[-_./])/i;

/** 轻量高速后缀（默认优先同系列主版）。 */
const LIGHT_TIER_MARKER = /(?:^|[-_./])(flash|flashx|mini|nano|lite)(?:$|[-_./])/i;

/** Claude 家族模型中点号形式版本号（如 claude-opus-4.8），与横杠版共存时让位给横杠版。 */
const DOTTED_CLAUDE_VERSION = /^claude-[a-z]+-\d+\.\d+/i;

interface ModelScore {
  /** 0 = 常规主对话候选，1 = 非主对话/审查/专用模型（仅无其他候选时兜底） */
  auxTier: number;
  /** 0 = 常规模型，1 = 中转站内部聚合别名（如 bobapi-1、infi-1，低于常规模型但高于辅助模型） */
  aliasTier: number;
  /** 越小越优先：按目标 Agent 的系列偏好排列 */
  familyRank: number;
  /** 0 = 规范/主版，数值越大表示越应让位（预览、日期快照、highspeed、重复点号别名） */
  variantPenalty: number;
  /** 语义版本号（如 [6, 3]、[5, 5]），越高越优先 */
  version: number[];
  /** 同版本后缀偏好，越小越优先 */
  suffixRank: number;
  /** 原始 ID（兜底确定性排序） */
  id: string;
}

function normalizeId(id: string): string {
  return id.trim().toLowerCase();
}

/** 剥离可能存在的供应商前缀（如 openai/gpt-6.3-astra → gpt-6.3-astra）。 */
function bareModelId(lower: string): string {
  const slash = lower.lastIndexOf("/");
  return slash >= 0 ? lower.slice(slash + 1) : lower;
}

function stripDateSuffix(lower: string): string {
  return lower.replace(DATE_SUFFIX_PATTERN, "");
}

function extractVersion(id: string): number[] {
  const cleaned = stripDateSuffix(bareModelId(normalizeId(id)));
  // 匹配模型名中第一组版本号（如 v4.1 / 5-5 / 6.3 / qwen3.8 / kimi-k3.1 / M2.5 / hy4），排除纯 6/8 位日期
  const match = /(?:^|[-_/]|[a-z])(\d{1,2})(?:[.-](\d{1,2}))?(?:[.-](\d{1,2}))?(?=$|[-_/a-z])/i.exec(
    cleaned,
  );
  if (!match) return [];
  const nums = [match[1], match[2], match[3]]
    .filter((part): part is string => part !== undefined)
    .map((part) => Number.parseInt(part, 10));
  while (nums.length > 1 && nums[nums.length - 1] === 0) {
    nums.pop();
  }
  return nums;
}

function compareVersionsDesc(a: number[], b: number[]): number {
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const diff = (b[i] ?? 0) - (a[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function isMainGpt(bare: string): boolean {
  return bare.startsWith("gpt-") && !LIGHT_TIER_MARKER.test(bare);
}

function isReasoningOpenAI(bare: string): boolean {
  return /^o[134](?:$|[-_.])/i.test(bare) && !LIGHT_TIER_MARKER.test(bare);
}

function isClaudeFamily(lower: string, family: string): boolean {
  return isClaudeModel(lower) && new RegExp(`(?:^|[-_./])${family}(?:$|[-_./])`).test(lower);
}

function suffixPreference(target: ModelSelectionTarget, bare: string): number {
  if (bare.startsWith("qwen")) {
    if (/(?:^|[-_])max(?:$|[-_])/.test(bare)) return 0;
    if (/(?:^|[-_])pro(?:$|[-_])/.test(bare)) return 1;
    if (/(?:^|[-_])plus(?:$|[-_])/.test(bare)) return 2;
    return 3;
  }
  if (bare.startsWith("deepseek")) {
    if (/(?:^|[-_])flash(?:$|[-_])/.test(bare) && !/(?:^|[-_])highspeed(?:$|[-_])/.test(bare)) {
      return 0;
    }
    if (/(?:^|[-_])pro(?:$|[-_])/.test(bare)) return 1;
    return 2;
  }
  if (bare.startsWith("doubao-") || bare.startsWith("minimax-") || bare.startsWith("kimi-")) {
    if (/(?:^|[-_])pro(?:$|[-_])/.test(bare)) return 0;
    if (/(?:^|[-_])max(?:$|[-_])/.test(bare)) return 1;
    if (/(?:^|[-_])plus(?:$|[-_])/.test(bare)) return 2;
    if (LIGHT_TIER_MARKER.test(bare)) return 4;
    if (/(?:^|[-_])highspeed(?:$|[-_])/.test(bare)) return 5;
    return 3;
  }
  if (bare.startsWith("gpt-") || target === "chatgpt") {
    if (/(?:^|[-_])astra(?:$|[-_])/.test(bare)) return 0;
    if (/(?:^|[-_])sol(?:$|[-_])/.test(bare)) return 1;
    if (/(?:^|[-_])terra(?:$|[-_])/.test(bare)) return 2;
    if (/(?:^|[-_])luna(?:$|[-_])/.test(bare)) return 3;
    if (/(?:^|[-_])highspeed(?:$|[-_])/.test(bare)) return 5;
    return 4;
  }
  if (/(?:^|[-_])highspeed(?:$|[-_])/.test(bare)) return 5;
  return 0;
}

function familyRankFor(target: ModelSelectionTarget, lower: string, version: number[]): number {
  const bare = bareModelId(lower);
  const major = version[0] ?? 0;
  const isSonnet = isClaudeFamily(lower, "sonnet");
  const isModernSonnet = isSonnet && (major === 0 || major >= 4);
  const isLegacySonnet = isSonnet && !isModernSonnet;
  const isOpus = isClaudeFamily(lower, "opus");
  const isHaiku = isClaudeFamily(lower, "haiku");
  const isFable = isClaudeFamily(lower, "fable");
  const isAnyClaude = isClaudeModel(lower);
  const isGptMain = isMainGpt(bare);
  const isGptLight = bare.startsWith("gpt-") && !isGptMain;
  const isOSeries = isReasoningOpenAI(bare);
  const isOSeriesLight = /^o[134]-/i.test(bare) && !isOSeries;
  const isCodex = bare.includes("codex");
  const isCodexMain = isCodex && !LIGHT_TIER_MARKER.test(bare);
  const isGlm = bare.startsWith("glm-") || bare === "glm";
  const isGlmMain = isGlm && !LIGHT_TIER_MARKER.test(bare);
  const isDeepseek = bare.startsWith("deepseek-");
  const isKimi = bare.startsWith("kimi-");
  const isQwen = bare.startsWith("qwen");
  const isQwenMain = isQwen && !LIGHT_TIER_MARKER.test(bare);
  const isMinimax = bare.startsWith("minimax-");
  const isMinimaxMain = isMinimax && !LIGHT_TIER_MARKER.test(bare);
  const isDoubao = bare.startsWith("doubao-");
  const isDoubaoMain = isDoubao && !LIGHT_TIER_MARKER.test(bare);
  const isGemini = bare.startsWith("gemini-");
  const isOtherDomestic =
    isGlm ||
    isQwen ||
    isMinimax ||
    isDoubao ||
    bare.startsWith("mimo-") ||
    /^hy\d/.test(bare);

  switch (target) {
    case "claude":
      if (isModernSonnet) return 0;
      if (isOpus) return 1;
      if (isLegacySonnet) return 2;
      if (isHaiku) return 3;
      if (!isFable) return 4;
      // claude-fable-* 倍率较高，垫底避免抢占默认模型位置
      return 9;

    case "chatgpt":
      if (isGptMain) return 0;
      if (isOSeries) return 1;
      if (isCodexMain) return 2;
      if (isGptLight || isCodex || /^o[134]-/.test(bare)) return 3;
      if (isGemini) return 4;
      if (isDeepseek) return 5;
      return 6;

    case "cursor":
      if (isModernSonnet) return 0;
      if (isGptMain) return 1;
      if (isOpus) return 2;
      if (isLegacySonnet) return 3;
      if (isGlmMain) return 4;
      if (isDeepseek) return 5;
      if (isKimi) return 6;
      if (isQwenMain) return 7;
      if (isMinimaxMain) return 8;
      if (isDoubaoMain) return 9;
      if (isOSeries) return 10;
      if (isGemini) return 11;
      if (isOtherDomestic) return 12;
      if (isHaiku || isGptLight || isOSeriesLight) return 13;
      if (isFable) return 19;
      if (isAnyClaude) return 14;
      return 15;

    case "workbuddy":
    case "acciowork":
      if (isGlmMain) return 0;
      if (isDeepseek) return 1;
      if (isKimi) return 2;
      if (isQwenMain) return 3;
      if (isMinimaxMain) return 4;
      if (isDoubaoMain) return 5;
      if (isOtherDomestic) return 6;
      if (isModernSonnet) return 7;
      if (isGptMain) return 8;
      if (isOpus) return 9;
      if (isLegacySonnet) return 10;
      if (isOSeries) return 11;
      if (isGemini) return 12;
      if (isHaiku || isGptLight || isOSeriesLight) return 13;
      if (isFable) return 19;
      return 15;

    case "dsh":
      if (isDeepseek) return 0;
      if (isGlmMain) return 1;
      if (isKimi) return 2;
      if (isQwenMain) return 3;
      if (isMinimaxMain) return 4;
      if (isDoubaoMain) return 5;
      if (isOtherDomestic) return 6;
      if (isModernSonnet) return 7;
      if (isGptMain) return 8;
      if (isOpus) return 9;
      if (isLegacySonnet) return 10;
      if (isOSeries) return 11;
      if (isGemini) return 12;
      if (isHaiku || isGptLight || isOSeriesLight) return 13;
      if (isFable) return 19;
      return 15;
  }
}

function variantPenaltyFor(
  lower: string,
  allLower: Set<string>,
  allBareLower: Set<string>,
): number {
  const bare = bareModelId(lower);
  let penalty = 0;
  if (PREVIEW_MARKER.test(bare)) penalty += 4;
  if (DATE_SNAPSHOT_MARKER.test(bare)) penalty += 2;
  if (/(?:^|[-_])highspeed(?:$|[-_])/.test(bare)) penalty += 1;
  // 仅当同一目录同时存在横杠规范版（如 claude-opus-4.8 与 claude-opus-4-8）时让位给横杠版
  if (DOTTED_CLAUDE_VERSION.test(bare)) {
    const dashed = lower.replace(/(\d)\.(\d)/g, "$1-$2");
    const dashedBare = bare.replace(/(\d)\.(\d)/g, "$1-$2");
    if (allLower.has(dashed) || allBareLower.has(dashedBare)) penalty += 8;
  }
  return penalty;
}

function scoreModel(
  target: ModelSelectionTarget,
  id: string,
  allLower: Set<string>,
  allBareLower: Set<string>,
): ModelScore {
  const lower = normalizeId(id);
  const bare = bareModelId(lower);
  const version = extractVersion(id);
  return {
    auxTier: AUX_OR_NON_CHAT_MARKER.test(bare) ? 1 : 0,
    aliasTier: INTERNAL_ALIAS_PATTERN.test(bare) ? 1 : 0,
    familyRank: familyRankFor(target, lower, version),
    variantPenalty: variantPenaltyFor(lower, allLower, allBareLower),
    version,
    suffixRank: suffixPreference(target, bare),
    id,
  };
}

function compareScores(a: ModelScore, b: ModelScore): number {
  if (a.auxTier !== b.auxTier) return a.auxTier - b.auxTier;
  if (a.aliasTier !== b.aliasTier) return a.aliasTier - b.aliasTier;
  if (a.familyRank !== b.familyRank) return a.familyRank - b.familyRank;
  const variantDiff = a.variantPenalty - b.variantPenalty;
  if (variantDiff !== 0) return variantDiff;
  const versionDiff = compareVersionsDesc(a.version, b.version);
  if (versionDiff !== 0) return versionDiff;
  if (a.suffixRank !== b.suffixRank) return a.suffixRank - b.suffixRank;
  return a.id.localeCompare(b.id, "en", { numeric: true });
}

/**
 * 按目标 Agent 的协议与模型系列偏好，从当前分组的真实可用对话模型目录中选取默认项。
 * - 若显式传入的 `preferred` 或 `fallbackPreferred` 精确（或忽略大小写）存在于目录中，则直接命中；
 * - 否则按「非辅助对话优先 → 非内部聚合别名 → 系列偏好 → 稳定规范版 → 语义版本降序 → 后缀偏好」动态挑选，
 *   避免因 `/v1/models` 字典序排列而误选 `claude-fable-5`、`codex-auto-review`、`bobapi-1` 或 `MiniMax-M2.5`。
 */
export function pickDefaultModel(
  target: ModelSelectionTarget,
  candidates: readonly string[],
  preferred?: string | null,
  fallbackPreferred?: string | null,
): string {
  if (!candidates.length) {
    throw new Error("没有可用的对话模型");
  }
  const byLower = new Map<string, string>();
  for (const id of candidates) {
    const key = normalizeId(id);
    if (!byLower.has(key)) byLower.set(key, id);
  }
  const exactPreferred = preferred?.trim();
  if (exactPreferred) {
    if (candidates.includes(exactPreferred)) return exactPreferred;
    const ci = byLower.get(normalizeId(exactPreferred));
    if (ci) return ci;
  }
  const exactFallback = fallbackPreferred?.trim();
  if (exactFallback) {
    if (candidates.includes(exactFallback)) return exactFallback;
    const ci = byLower.get(normalizeId(exactFallback));
    if (ci) return ci;
  }
  const allLower = new Set(byLower.keys());
  const allBareLower = new Set([...allLower].map(bareModelId));
  const ranked = candidates
    .map((id) => scoreModel(target, id, allLower, allBareLower))
    .sort(compareScores);
  return ranked[0].id;
}
