import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import type { AgentSyncResult } from "./api";
import { isMac } from "./platform";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// 进程已启动时，后端会把钥匙串恢复失败作为警告随启动结果返回。
export function isChatgptKeyRestoreWarning(result: string): boolean {
  return result?.includes("未能恢复 API 密钥") ?? false;
}

/** 只有后端确认已还原或清理，才可以解除本地密钥绑定。 */
export function isResetApplied(status: string): boolean {
  return status === "restored" || status === "cleaned";
}

/** 后端已核对落盘内容。前端刷新时仍需区分已保存的配置和文件缺失时的默认值。 */
export function requireSavedConfig(config: { config_exists?: boolean; api_key: string }) {
  if (!config || config.config_exists === false || !config.api_key?.trim()) {
    throw new Error("重新读取时未找到已保存的客户端配置或密钥");
  }
}

export const CURSOR_RESTORE_NOTICE = "撤销接入时会关闭 Cursor，请先保存工作。" + (isMac()
  ? "如果没有可用备份且无法在本地还原安装文件，AI Helper 会从 Cursor 官方下载同版本文件并校验。"
  : "");

export function summarizeAgentSync(targets: string[], outcome: AgentSyncResult) {
  const names: Record<string, string> = {
    chatgpt: "ChatGPT / Codex", claude: "Claude Code", workbuddy: "WorkBuddy",
    acciowork: "Accio Work", cursor: "Cursor",
  };
  const toolIds: string[] = [];
  const failures: string[] = [];
  for (const id of targets) {
    const error = outcome.errors[id];
    if (outcome.results[id] === true && !error) toolIds.push(id);
    else failures.push(`${names[id] ?? id}：${error || "未收到写入确认"}`);
  }
  return { toolIds, description: failures.join("\n") };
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
