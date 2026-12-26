import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// 进程已启动时，后端会把钥匙串恢复失败作为警告随启动结果返回。
export function isChatgptKeyRestoreWarning(result: string): boolean {
  return result?.includes("未能恢复 API 密钥") ?? false;
}

/** ChatGPT 禁止配置 Claude 模型时的提示。 */
export const CLAUDE_MODEL_IN_CODEX_MESSAGE =
  "ChatGPT 不支持配置 Claude 模型，请改用 GPT 系列模型；Claude 模型请在 Claude Code 中配置";

/** 中转常把 Claude 模型去掉 claude 前缀发布（sonnet-4-5、opus-5-5 …），按整段名匹配避免误伤。 */
const CLAUDE_FAMILY_SEGMENTS = new Set(["sonnet", "opus", "haiku", "fable", "mythos"]);

/**
 * 模型名是否属于 Claude 系列（ChatGPT 不允许使用）。
 * 与 src-tauri/src/codex.rs 的 `is_claude_model` 保持一致。
 */
export function isClaudeModel(model: string): boolean {
  const lower = model.trim().toLowerCase();
  return (
    lower.includes("claude") ||
    lower.includes("anthropic") ||
    lower.split(/[^a-z0-9]+/).some((segment) => CLAUDE_FAMILY_SEGMENTS.has(segment))
  );
}
