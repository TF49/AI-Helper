// 配置 Claude Code 后检查 shell 启动文件里有没有会盖过新配置的旧环境变量
// （例如以前在 ~/.zshrc 里写过 ANTHROPIC_BASE_URL）。有就提示，并提供一键停用。
import { toast } from "sonner";
import { checkEnvConflicts, disableEnvConflicts, type EnvConflict } from "./api";

function shortPath(file: string): string {
  return file.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");
}

export function describeEnvConflicts(conflicts: EnvConflict[]): string {
  const inFiles = conflicts.filter((item) => item.file);
  const files = Array.from(new Set(inFiles.map((item) => shortPath(item.file!))));
  const parts: string[] = [];
  if (files.length > 0) {
    parts.push(`${files.join("、")} 里有 ${inFiles.length} 行旧设置`);
  }
  if (conflicts.some((item) => !item.file)) {
    parts.push("系统环境里也有旧设置");
  }
  return `${parts.join("；")}，从终端打开 Claude Code 时可能还会用旧的地址或密钥。`;
}

export async function warnClaudeEnvConflicts(): Promise<void> {
  let conflicts: EnvConflict[];
  try {
    conflicts = (await checkEnvConflicts("claude")) ?? [];
  } catch (error) {
    console.warn("环境变量检查失败", error);
    return;
  }
  if (conflicts.length === 0) return;
  const fixable = conflicts.filter((item) => item.file);
  toast.warning("发现会影响 Claude Code 的旧设置", {
    description: describeEnvConflicts(conflicts),
    duration: 20000,
    action:
      fixable.length > 0
        ? {
            label: "停用旧设置",
            onClick: async () => {
              try {
                const count = await disableEnvConflicts("claude", fixable);
                toast.success(`已停用 ${count} 行旧设置`, {
                  description: "原文件已备份为 .bak。重新打开终端后生效。",
                });
              } catch (error) {
                toast.error("没能停用旧设置", { description: String(error) });
              }
            },
          }
        : undefined,
  });
}
