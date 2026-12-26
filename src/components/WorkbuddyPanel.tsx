import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Loader2,
  Save,
  RefreshCw,
  Server,
  Cpu,
  Sliders,
  HelpCircle,
  Trash2,
  Layers,
  Info,
  CheckCircle2,
  KeyRound,
} from "lucide-react";
import { WorkbuddyIcon } from "./BrandIcons";
import {
  deleteWorkbuddyModel,
  getWorkbuddyConfig,
} from "../lib/api";
import { ConfigPathBar } from "./ConfigPathBar";
import { GroupConfigEntry, type GroupPanelProps } from "./GroupConfigEntry";
import { ChannelGroupMonitor } from "./ChannelGroupMonitor";
import { Label } from "./ui/label";
import { requireSavedWorkbuddyModel } from "../lib/workbuddyQuick";
import {
  type WorkbuddyModelItem,
  type WorkbuddySavePayload,
} from "../types";
import { useBoundTokenGroup } from "../lib/useBoundTokenGroup";
import { SpotlightCard } from "./react-bits/SpotlightCard";
import { TerminalTestModal } from "./TerminalTestModal";

const EFFORT_OPTIONS = [
  { id: "low", label: "低 (low)" },
  { id: "medium", label: "中 (medium)" },
  { id: "high", label: "高 (high)" },
  { id: "xhigh", label: "超高 (xhigh)" },
  { id: "max", label: "极致 (max)" },
] as const;

const INPUT_TOKEN_PRESETS = [
  { label: "32K", value: 32768 },
  { label: "64K", value: 65536 },
  { label: "128K", value: 131072 },
  { label: "256K", value: 262144 },
];

const OUTPUT_TOKEN_PRESETS = [
  { label: "8K", value: 8192 },
  { label: "16K", value: 16384 },
  { label: "32K", value: 32768 },
  { label: "64K", value: 65536 },
];

const READ_CONFIG_ERROR = "读取 WorkBuddy 配置失败。请检查 models.json 的格式和读取权限后重试。";

export function WorkbuddyPanel({ onSelectGroup }: GroupPanelProps) {
  const [url, setUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [configExists, setConfigExists] = useState(false);
  const [configPath, setConfigPath] = useState("");
  const [loading, setLoading] = useState(true);
  const [testModalOpen, setTestModalOpen] = useState(false);
  const [configuredModels, setConfiguredModels] = useState<
    WorkbuddyModelItem[]
  >([]);
  const [deletingModelId, setDeletingModelId] = useState<string | null>(null);

  const [showSummary, setShowSummary] = useState(true);

  // 高级能力开关
  const [supportsToolCall, setSupportsToolCall] = useState(true);
  const [supportsImages, setSupportsImages] = useState(true);
  const [supportsReasoning, setSupportsReasoning] = useState(true);
  const [onlyReasoning, setOnlyReasoning] = useState(false);
  const [canDisableThinking, setCanDisableThinking] = useState(true);
  const [useCustomProtocol, setUseCustomProtocol] = useState(false);

  // 思考强度设置
  const [defaultEffort, setDefaultEffort] = useState<string>("");
  const [supportedEfforts, setSupportedEfforts] = useState<string[]>([
    "medium",
  ]);

  // Token 限制
  const [maxInputTokens, setMaxInputTokens] = useState<number | "">(262144);
  const [maxOutputTokens, setMaxOutputTokens] = useState<number | "">(32768);

  const { group: boundGroup } = useBoundTokenGroup("workbuddy", apiKey);
  const apiKeyGroup = apiKey.trim() ? boundGroup : null;

  // 空密钥不能沿用上一个模型的分组绑定。
  const selectCredential = (value?: string) => {
    const key = value?.trim() ?? "";
    setApiKey(key);
    if (!key) {
      try {
        localStorage.removeItem("bound_token_workbuddy");
      } catch {}
    }
  };

  const applyModelConfig = (item?: WorkbuddyModelItem) => {
    setModel(item?.id ?? "");
    const endpoint = item?.url?.trim() ?? "";
    const key = endpoint ? item?.apiKey?.trim() ?? "" : "";
    selectCredential(key);
    setUrl(endpoint);
    setSupportsToolCall(item?.supportsToolCall ?? true);
    setSupportsImages(item?.supportsImages ?? true);
    setSupportsReasoning(item?.supportsReasoning ?? true);
    setOnlyReasoning(item?.onlyReasoning ?? false);
    setUseCustomProtocol(item?.useCustomProtocol ?? false);
    setCanDisableThinking(item?.reasoning?.canDisableThinking ?? true);
    setDefaultEffort(item?.reasoning?.defaultEffort ?? "");
    setSupportedEfforts(
      item?.reasoning?.supportedEfforts &&
        item.reasoning.supportedEfforts.length > 0
        ? item.reasoning.supportedEfforts
        : ["medium"],
    );
    setMaxInputTokens(item?.maxInputTokens ?? 262144);
    setMaxOutputTokens(item?.maxOutputTokens ?? 32768);
    return key;
  };

  const resetEmptyDraft = () => {
    applyModelConfig();
    setShowSummary(true);
  };

  const load = async (afterSave = false) => {
    if (!afterSave) {
      setLoading(true);
    }
    let cfg;
    try {
      cfg = await getWorkbuddyConfig();
    } catch {
      if (afterSave) throw new Error(READ_CONFIG_ERROR);
      toast.error(READ_CONFIG_ERROR);
      setLoading(false);
      return;
    }
    if (afterSave) requireSavedWorkbuddyModel(cfg, currentPayload);
    setConfigExists(cfg.config_exists);
    setConfigPath(cfg.config_path);
    setConfiguredModels(cfg.configured_models || []);

    if (cfg.config_exists && cfg.configured_models?.length) {
      setShowSummary(true);
      if (!afterSave) {
        const selected = cfg.configured_models.find((item) => item.id === cfg.model);
        applyModelConfig(selected ?? cfg.configured_models[0]);
      }
    } else if (!afterSave) {
      resetEmptyDraft();
    }
    setLoading(false);
  };

  useEffect(() => {
    void load();
  }, []);

  const handleReload = () => {
    void load(false);
  };

  const toggleEffort = (effortId: string) => {
    setSupportedEfforts((prev) =>
      prev.includes(effortId)
        ? prev.filter((id) => id !== effortId)
        : [...prev, effortId],
    );
  };

  const handleDeleteModel = async (e: React.MouseEvent, modelId: string) => {
    e.stopPropagation();
    if (!window.confirm(`确定要从 WorkBuddy 中移除模型 "${modelId}" 吗？`)) {
      return;
    }
    setDeletingModelId(modelId);
    try {
      const updated = await deleteWorkbuddyModel(modelId);
      setConfiguredModels(updated);
      toast.success(`已从 WorkBuddy 成功移除模型 "${modelId}"`);
      if (!updated.length) {
        resetEmptyDraft();
      } else if (model.trim() === modelId.trim()) {
        applyModelConfig(updated[0]);
      }
    } catch {
      toast.error("删除模型失败。请重新读取 WorkBuddy 配置，确认文件可写后重试。");
    } finally {
      setDeletingModelId(null);
    }
  };

  const editModel = (item: WorkbuddyModelItem) => {
    const key = applyModelConfig(item);
    if (!key) {
      toast.warning("该模型缺少原服务地址或密钥。请重新选择分组，或删除该条目。");
      return;
    }
    setShowSummary(false);
  };

  const currentPayload: WorkbuddySavePayload = {
    url,
    api_key: apiKey.trim(),
    model: model.trim(),
    supports_tool_call: supportsToolCall,
    supports_images: supportsImages,
    supports_reasoning: supportsReasoning,
    only_reasoning: onlyReasoning,
    can_disable_thinking: canDisableThinking,
    use_custom_protocol: useCustomProtocol,
    default_effort: defaultEffort || null,
    supported_efforts: supportedEfforts,
    max_input_tokens: maxInputTokens === "" ? null : Number(maxInputTokens),
    max_output_tokens: maxOutputTokens === "" ? null : Number(maxOutputTokens),
  };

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
          正在读取 WorkBuddy 本地配置文件...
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
            <WorkbuddyIcon size={22} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-slate-900 dark:text-white">
                WorkBuddy 接入配置
              </h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-800 border border-neutral-200 dark:bg-white/10 dark:text-white dark:border-white/20">
                自定义模型
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">
              选择分组更新模型列表。手动编辑仅修改所选模型的高级参数。
            </p>
          </div>
        </div>

        <div className="self-start md:self-auto flex flex-wrap items-center gap-2">
          {showSummary && configuredModels.length > 0 && <GroupConfigEntry onSelectGroup={onSelectGroup} />}
          <button
            type="button"
            onClick={handleReload}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors bg-white hover:bg-slate-50 border-slate-200 text-slate-700 dark:bg-white/5 dark:hover:bg-white/10 dark:border-white/10 dark:text-gray-300 shadow-2xs cursor-pointer"
            title="重新载入本地配置"
          >
            <RefreshCw size={12} />
            <span>重新载入</span>
          </button>
          <ConfigPathBar
            path={configPath}
            shortPath={
              configPath.includes(".workbuddy-ai")
                ? "~/.workbuddy-ai/models.json"
                : "~/.workbuddy/models.json"
            }
            exists={configExists}
          />
        </div>
      </div>

      {/* ── 主内容工作区 ── */}
      <div className="w-full flex-1 flex flex-col gap-4">
        {!configuredModels.length ? (
          <GroupConfigEntry onSelectGroup={onSelectGroup} empty />
        ) : showSummary ? (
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
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-neutral-800 dark:text-neutral-200 bg-neutral-100 dark:bg-neutral-900 px-2.5 py-0.5 rounded-full border border-neutral-200 dark:border-neutral-800">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                    已就绪 (共 {configuredModels.length} 个模型)
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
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
                    <span>API Key 凭据</span>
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
                    <span>当前操作模型</span>
                  </div>
                  <div className="text-xs font-mono font-medium text-black dark:text-white truncate">
                    {model || "未配置"}
                  </div>
                </div>

                <div className="p-3 rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-slate-200/60 dark:border-white/5">
                  <div className="flex items-center gap-1.5 text-slate-400 dark:text-gray-500 text-[11px] mb-1">
                    <Layers size={13} className="text-black dark:text-white" />
                    <span>已保存模型数</span>
                  </div>
                  <div className="text-xs font-mono font-medium text-slate-800 dark:text-gray-200 truncate">
                    {configuredModels.length} 个独立配置
                  </div>
                </div>
              </div>

              <div className="mt-4 max-h-80 divide-y divide-slate-100 overflow-y-auto border-t border-slate-100 dark:divide-white/5 dark:border-white/5">
                {configuredModels.map((item) => (
                  <div key={item.id} className="flex items-center gap-3 py-2 text-xs">
                    <span className="min-w-0 flex-1 truncate font-mono" title={item.id}>{item.id}</span>
                    <button
                      type="button"
                      disabled={deletingModelId !== null}
                      className="shrink-0 rounded-lg border border-slate-200 px-2 py-1 dark:border-white/10"
                      onClick={() => editModel(item)}
                      aria-label={`手动编辑 ${item.id}`}
                    >
                      手动编辑
                    </button>
                    <button
                      type="button"
                      disabled={deletingModelId !== null}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-slate-500 hover:text-red-500"
                      onClick={(e) => void handleDeleteModel(e, item.id)}
                      aria-label={`从 WorkBuddy 中移除模型 ${item.id}`}
                    >
                      {deletingModelId === item.id ? <Loader2 className="animate-spin" size={13} /> : <Trash2 size={13} />}
                      删除
                    </button>
                  </div>
                ))}
              </div>
              <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-white/5">
                <div className="flex items-center gap-2 p-2.5 rounded-xl bg-slate-50/70 border border-slate-200/80 dark:bg-white/[0.03] dark:border-white/5 text-xs text-slate-500 dark:text-gray-400">
                  <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0" />
                  <span className="leading-relaxed">
                    当前已存储{" "}
                    <strong className="text-black dark:text-white font-mono">
                      {configuredModels.length}
                    </strong>{" "}
                    个自定义模型。
                  </span>
                </div>
              </div>
            </SpotlightCard>

            {/* 实时通道分组健康监控面板（概览模式直接呈现） */}
            <ChannelGroupMonitor
              toolName="WorkBuddy"
              toolId="workbuddy"
              hasConfiguredKey={Boolean(apiKey?.trim())}
              configuredKey={apiKey}
              currentGroupName={apiKeyGroup}
            />
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-3 text-xs dark:bg-white/5">
              <Info size={14} className="shrink-0" />
              <span className="break-all">手动编辑 {model} 的高级参数。保留原地址和密钥，不影响其他模型。</span>
            </div>
            {/* 特性开关卡片 */}
            <SpotlightCard
              className="p-5 rounded-2xl border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-black/60 shadow-sm"
              spotlightColor="rgba(255, 255, 255, 0.08)"
            >
              <div className="flex items-center justify-between mb-3">
                <Label className="text-xs font-semibold text-slate-800 dark:text-gray-200 flex items-center gap-2">
                  <Cpu size={14} className="text-black dark:text-white" />
                  高级配置与能力开关
                </Label>
                <span className="text-[11px] text-slate-400 dark:text-gray-500">
                  当前模型特性
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pt-1">
                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/5 transition-colors">
                  <input
                    type="checkbox"
                    checked={supportsToolCall}
                    onChange={(e) =>
                      setSupportsToolCall(e.target.checked)
                    }
                    className="w-3.5 h-3.5 rounded text-black focus:ring-black dark:text-white dark:focus:ring-white border-slate-300 dark:border-white/20 dark:bg-white/5"
                  />
                  <span className="text-xs text-slate-700 dark:text-gray-300 select-none">
                    工具调用
                  </span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/5 transition-colors">
                  <input
                    type="checkbox"
                    checked={supportsImages}
                    onChange={(e) => setSupportsImages(e.target.checked)}
                    className="w-3.5 h-3.5 rounded text-black focus:ring-black dark:text-white dark:focus:ring-white border-slate-300 dark:border-white/20 dark:bg-white/5"
                  />
                  <span className="text-xs text-slate-700 dark:text-gray-300 select-none">
                    图片输入
                  </span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/5 transition-colors">
                  <input
                    type="checkbox"
                    checked={supportsReasoning}
                    onChange={(e) =>
                      setSupportsReasoning(e.target.checked)
                    }
                    className="w-3.5 h-3.5 rounded text-black focus:ring-black dark:text-white dark:focus:ring-white border-slate-300 dark:border-white/20 dark:bg-white/5"
                  />
                  <span className="text-xs text-slate-700 dark:text-gray-300 select-none">
                    思考模式
                  </span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/5 transition-colors">
                  <input
                    type="checkbox"
                    checked={onlyReasoning}
                    onChange={(e) => setOnlyReasoning(e.target.checked)}
                    className="w-3.5 h-3.5 rounded text-black focus:ring-black dark:text-white dark:focus:ring-white border-slate-300 dark:border-white/20 dark:bg-white/5"
                  />
                  <span className="text-xs text-slate-700 dark:text-gray-300 select-none">
                    仅思考模式
                  </span>
                </label>

                <label className="flex items-center gap-2 p-2 rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/5 transition-colors">
                  <input
                    type="checkbox"
                    checked={canDisableThinking}
                    onChange={(e) =>
                      setCanDisableThinking(e.target.checked)
                    }
                    className="w-3.5 h-3.5 rounded text-black focus:ring-black dark:text-white dark:focus:ring-white border-slate-300 dark:border-white/20 dark:bg-white/5"
                  />
                  <span className="text-xs text-slate-700 dark:text-gray-300 select-none">
                    允许关闭思考
                  </span>
                </label>

                <label
                  className="flex items-center gap-2 p-2 rounded-lg border border-slate-200/70 dark:border-white/10 bg-slate-50/50 dark:bg-white/[0.02] cursor-pointer hover:bg-slate-100/70 dark:hover:bg-white/5 transition-colors"
                  title="为 true 时原样请求该 URL；为 false (推荐) 时自动规整并追加 /chat/completions"
                >
                  <input
                    type="checkbox"
                    checked={useCustomProtocol}
                    onChange={(e) =>
                      setUseCustomProtocol(e.target.checked)
                    }
                    className="w-3.5 h-3.5 rounded text-black focus:ring-black dark:text-white dark:focus:ring-white border-slate-300 dark:border-white/20 dark:bg-white/5"
                  />
                  <span className="text-xs text-slate-700 dark:text-gray-300 select-none flex items-center gap-1">
                    自定义协议
                    <HelpCircle size={11} className="text-slate-400" />
                  </span>
                </label>
              </div>
            </SpotlightCard>

            {/* 思考强度与 Token 限制卡片 */}
            <SpotlightCard
              className="p-5 rounded-2xl border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-black/60 shadow-sm"
              spotlightColor="rgba(255, 255, 255, 0.08)"
            >
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold text-slate-800 dark:text-gray-200 flex items-center gap-2">
                    <Sliders size={14} className="text-black dark:text-white" />
                    思考强度与 Token 上限
                  </Label>
                  <span className="text-[11px] text-slate-400 dark:text-gray-500">
                    Reasoning & Tokens
                  </span>
                </div>

                {/* 默认思考强度与支持档位 */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-slate-700 dark:text-gray-300">
                      默认思考强度:
                    </span>
                    <select
                      value={defaultEffort}
                      onChange={(e) => setDefaultEffort(e.target.value)}
                      className="text-xs bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-white/10 rounded-lg px-2.5 py-1 text-slate-800 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-black dark:focus:ring-white"
                    >
                      <option value="">自动（使用请求层默认值）</option>
                      <option value="low">低 (low)</option>
                      <option value="medium">中 (medium)</option>
                      <option value="high">高 (high)</option>
                      <option value="xhigh">超高 (xhigh)</option>
                      <option value="max">极致 (max)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-gray-400">
                      支持的思考强度档位:
                    </span>
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      {EFFORT_OPTIONS.map((item) => {
                        const checked = supportedEfforts.includes(
                          item.id,
                        );
                        return (
                          <button
                            key={item.id}
                            type="button"
                            onClick={() => toggleEffort(item.id)}
                            className={`text-xs px-2.5 py-1 rounded-lg border transition-all cursor-pointer flex items-center gap-1.5 ${
                              checked
                                ? "bg-neutral-100 border-black text-black dark:bg-white/10 dark:border-white dark:text-white font-medium"
                                : "bg-slate-50 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-600 dark:text-gray-400 hover:border-slate-300 dark:hover:border-white/20"
                            }`}
                          >
                            <span
                              className={`w-3 h-3 rounded flex items-center justify-center border text-[9px] ${
                                checked
                                  ? "bg-black border-black text-white dark:bg-white dark:border-white dark:text-black"
                                  : "border-slate-300 dark:border-white/20"
                              }`}
                            >
                              {checked ? "✓" : ""}
                            </span>
                            <span>{item.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 输入/输出 Token 限制网格 */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-100 dark:border-white/5">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-gray-300">
                      输入 Token 上限:
                    </span>
                    <input
                      type="number"
                      value={maxInputTokens}
                      onChange={(e) =>
                        setMaxInputTokens(
                          e.target.value === ""
                            ? ""
                            : Number(e.target.value),
                        )
                      }
                      placeholder="默认 262144"
                      className="w-full text-xs font-mono bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-white/10 rounded-lg px-2.5 py-1.5 text-slate-800 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-black dark:focus:ring-white"
                    />
                    <div className="flex gap-1">
                      {INPUT_TOKEN_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => setMaxInputTokens(p.value)}
                          className={`text-[10px] px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
                            maxInputTokens === p.value
                              ? "bg-neutral-200 border-neutral-300 text-black dark:bg-white/20 dark:border-white/30 dark:text-white font-semibold"
                              : "bg-slate-100 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 dark:text-gray-400"
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-slate-700 dark:text-gray-300">
                      输出 Token 上限:
                    </span>
                    <input
                      type="number"
                      value={maxOutputTokens}
                      onChange={(e) =>
                        setMaxOutputTokens(
                          e.target.value === ""
                            ? ""
                            : Number(e.target.value),
                        )
                      }
                      placeholder="默认 32768"
                      className="w-full text-xs font-mono bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-white/10 rounded-lg px-2.5 py-1.5 text-slate-800 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-black dark:focus:ring-white"
                    />
                    <div className="flex gap-1">
                      {OUTPUT_TOKEN_PRESETS.map((p) => (
                        <button
                          key={p.label}
                          type="button"
                          onClick={() => setMaxOutputTokens(p.value)}
                          className={`text-[10px] px-1.5 py-0.5 rounded border transition-colors cursor-pointer ${
                            maxOutputTokens === p.value
                              ? "bg-neutral-200 border-neutral-300 text-black dark:bg-white/20 dark:border-white/30 dark:text-white font-semibold"
                              : "bg-slate-100 dark:bg-white/5 border-slate-200 dark:border-white/10 text-slate-500 dark:text-gray-400"
                          }`}
                        >
                          {p.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </SpotlightCard>
            <div className="flex items-center justify-end gap-3 text-xs">
              <button type="button" disabled={testModalOpen} onClick={handleReload}>取消</button>
              <button
                type="button"
                disabled={testModalOpen || !apiKey || !url || !model.trim()}
                onClick={() => setTestModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-black px-4 py-2 text-white dark:bg-white dark:text-black"
              >
                <Save size={14} />保存模型参数
              </button>
            </div>
          </div>
        )}
      </div>

      <TerminalTestModal
        open={testModalOpen}
        onClose={() => setTestModalOpen(false)}
        type="workbuddy"
        url={url}
        apiKey={apiKey}
        apiKeyGroup={apiKeyGroup}
        model={model}
        workbuddyPayload={currentPayload}
        onSuccess={() => load(true)}
      />
    </div>
  );
}

export default WorkbuddyPanel;
