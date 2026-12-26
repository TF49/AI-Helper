import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, RefreshCw, Server, CheckCircle2, KeyRound, Cpu } from "lucide-react";
import { ClaudeIcon } from "./BrandIcons";
import { getClaudeConfig } from "../lib/api";
import { ConfigPathBar } from "./ConfigPathBar";
import { GroupConfigEntry, type GroupPanelProps } from "./GroupConfigEntry";
import { ChannelGroupMonitor } from "./ChannelGroupMonitor";
import { useBoundTokenGroup } from "../lib/useBoundTokenGroup";
import { SpotlightCard } from "./react-bits/SpotlightCard";
import type { AgentConfig } from "../types";

export function ClaudePanel({ onSelectGroup }: GroupPanelProps) {
  const [config, setConfig] = useState<AgentConfig | null>(null);
  const [loading, setLoading] = useState(true);
  const configExists = Boolean(config?.config_exists);
  const configPath = config?.config_path ?? "";
  const url = config?.base_url?.trim() ?? "";
  const apiKey = config?.api_key?.trim() ?? "";
  const model = config?.model?.trim() ?? "";
  const showSummary = Boolean(configExists && apiKey && model && url);
  const { group: apiKeyGroup } = useBoundTokenGroup("claude", apiKey);

  const load = async () => {
    setLoading(true);
    try {
      setConfig(await getClaudeConfig());
    } catch {
      setConfig(null);
      toast.error("读取配置失败，请检查配置文件后重新载入");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const urlSummary = url
    ? url
        .replace(/https?:\/\//, "")
        .replace(/\/$/, "")
        .split("/")[0]
    : undefined;
  const keySummary =
    apiKey.length > 8
      ? `${apiKey.slice(0, 4)}...${apiKey.slice(-4)}`
      : apiKey
        ? "已填写"
        : undefined;

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 h-full min-h-[300px] gap-3">
        <Loader2 className="animate-spin text-black dark:text-white" size={36} />
        <span className="text-xs text-slate-500 dark:text-gray-400 animate-pulse">
          正在读取 Claude Code 本地配置文件...
        </span>
      </div>
    );
  }

  return (
    <div className="w-full min-h-full flex flex-col justify-between gap-5 pb-2">
      {/* ── 顶部面板标题栏 ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-slate-200/80 dark:border-white/10 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-neutral-100 text-black border border-neutral-200 dark:bg-white/10 dark:text-white dark:border-white/20 flex items-center justify-center flex-shrink-0 shadow-xs">
            <ClaudeIcon size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-slate-900 dark:text-white">
                Claude Code 终端配置
              </h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-800 border border-neutral-200 dark:bg-white/10 dark:text-white dark:border-white/20">
                Anthropic Protocol
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">
              查看 Claude Code 的本地配置，或选择分组更新模型。
            </p>
          </div>
        </div>

        <div className="self-start md:self-auto flex flex-wrap items-center gap-2">
          {showSummary && <GroupConfigEntry onSelectGroup={onSelectGroup} />}
          <button
            type="button"
            onClick={() => void load()}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors bg-white hover:bg-slate-50 border-slate-200 text-slate-700 dark:bg-white/5 dark:hover:bg-white/10 dark:border-white/10 dark:text-gray-300 shadow-2xs cursor-pointer"
            title="重新载入本地配置"
          >
            <RefreshCw size={12} />
            <span>重新载入</span>
          </button>
          <ConfigPathBar
            path={configPath}
            shortPath="~/.claude/settings.json"
            exists={configExists}
            accentColor="purple"
          />
        </div>
      </div>

      {/* ── 主内容工作区 ── */}
      <div className="w-full flex-1 flex flex-col gap-4">
        {showSummary ? (
          /* ── 摘要视图（已有配置时默认呈现） ── */
          <div className="w-full flex flex-col gap-4">
            <SpotlightCard
              className="p-5 rounded-2xl border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-black/60 shadow-sm"
              spotlightColor="rgba(255, 255, 255, 0.08)"
            >
              <div className="flex items-center justify-between mb-4 pb-3 border-b border-slate-100 dark:border-white/5">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={18} className="text-emerald-500" />
                  <span className="text-sm font-semibold text-slate-900 dark:text-white">
                    当前配置概览
                  </span>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-neutral-800 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-900 px-2.5 py-0.5 rounded-full border border-neutral-200 dark:border-neutral-800">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  已就绪
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-slate-200/60 dark:border-white/5">
                  <div className="flex items-center gap-1.5 text-slate-400 dark:text-gray-500 text-[11px] mb-1">
                    <Server size={13} className="text-black dark:text-white" />
                    <span>服务网关节点</span>
                  </div>
                  <div
                    className="text-xs font-mono font-medium text-slate-800 dark:text-gray-200 truncate"
                    title={url}
                  >
                    {urlSummary || url}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-slate-200/60 dark:border-white/5 min-w-0">
                  <div className="flex items-center gap-1.5 text-slate-400 dark:text-gray-500 text-[11px] mb-1">
                    <KeyRound size={13} className="text-black dark:text-white shrink-0" />
                    <span>Auth Token / Key</span>
                  </div>
                  {apiKeyGroup ? (
                    <div className="mb-1 min-w-0">
                      <span
                        className="inline-block max-w-full px-1.5 py-0.5 rounded-md border text-[10px] font-medium leading-snug break-words bg-neutral-100 text-black border-neutral-200/80 dark:bg-white/10 dark:text-white dark:border-white/20"
                        title={`所属分组：${apiKeyGroup}`}
                      >
                        {apiKeyGroup}
                      </span>
                    </div>
                  ) : null}
                  <div className="text-xs font-mono font-medium text-slate-800 dark:text-gray-200 truncate">
                    {keySummary || "未配置"}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-slate-200/60 dark:border-white/5">
                  <div className="flex items-center gap-1.5 text-slate-400 dark:text-gray-500 text-[11px] mb-1">
                    <Cpu size={13} className="text-black dark:text-white" />
                    <span>默认模型</span>
                  </div>
                  <div className="text-xs font-mono font-medium text-black dark:text-white truncate">
                    {model || "未配置"}
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-white/5">
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50/70 border border-slate-200/80 dark:bg-white/[0.03] dark:border-white/5 text-xs text-slate-500 dark:text-gray-400">
                  <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                  <span className="leading-relaxed">
                    Claude Code 启动时将自动读取此 settings.json 载入认证密钥与
                    API 路由。
                  </span>
                </div>
              </div>
            </SpotlightCard>

            {/* 实时通道分组健康监控面板（概览模式直接呈现） */}
            <ChannelGroupMonitor
              toolName="Claude Code"
              toolId="claude"
              accentColor="purple"
              hasConfiguredKey={Boolean(apiKey?.trim())}
              configuredKey={apiKey}
              currentGroupName={apiKeyGroup}
            />
          </div>
        ) : (
          <GroupConfigEntry onSelectGroup={onSelectGroup} empty />
        )}
      </div>
    </div>
  );
}

export default ClaudePanel;
