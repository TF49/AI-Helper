import { useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Loader2,
  Save,
  RefreshCw,
  Server,
  ShieldCheck,
  Sliders,
  Power,
  RotateCcw,
  Radio,
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Cpu,
} from "lucide-react";
import { AccioWorkIcon } from "./BrandIcons";
import {
  getAccioConfig,
  startAccioBridge,
  stopAccioBridge,
  getAccioBridgeStatus,
  checkAppProcessStatus,
  restartTargetApp,
} from "../lib/api";
import { ConfigPathBar } from "./ConfigPathBar";
import { GroupConfigEntry, type GroupPanelProps } from "./GroupConfigEntry";
import { ChannelGroupMonitor } from "./ChannelGroupMonitor";
import { Label } from "./ui/label";
import { requireSavedConfig } from "../lib/utils";
import {
  type AccioConfig,
  type AccioBridgeStatus,
} from "../types";
import { useBoundTokenGroup } from "../lib/useBoundTokenGroup";
import { SpotlightCard } from "./react-bits/SpotlightCard";
import { TerminalTestModal } from "./TerminalTestModal";

export function AccioWorkPanel({ onSelectGroup }: GroupPanelProps) {
  const [url, setUrl] = useState("");
  const [savedModels, setSavedModels] = useState<string[]>([]);
  const [apiKey, setApiKey] = useState("");
  const [model, setModel] = useState("");
  const [imageModel, setImageModel] = useState("");
  const [bridgePort, setBridgePort] = useState<number>(8787);
  const [officialGateway, setOfficialGateway] = useState(
    "https://phoenix-gw.alibaba.com",
  );
  const [fallbackOfficial, setFallbackOfficial] = useState(false);
  const [preventOfficialLeak, setPreventOfficialLeak] = useState(true);
  const [autoStartBridge, setAutoStartBridge] = useState(true);

  const [configExists, setConfigExists] = useState(false);
  const [configPath, setConfigPath] = useState("");
  const [isInstalled, setIsInstalled] = useState(false);
  const [appPath, setAppPath] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [bridgeStatus, setBridgeStatus] = useState<AccioBridgeStatus>({
    is_running: false,
    port: null,
  });
  const [bridgeActionLoading, setBridgeActionLoading] = useState(false);

  const [clientRunning, setClientRunning] = useState(false);
  const [restartingClient, setRestartingClient] = useState(false);

  const [testModalOpen, setTestModalOpen] = useState(false);

  const [editingBridge, setEditingBridge] = useState(false);
  const configured = Boolean(configExists && url && apiKey.trim() && model.trim());
  const { group: apiKeyGroup } = useBoundTokenGroup("acciowork", apiKey);

  const load = async (afterSave = false) => {
    if (!afterSave) {
      setLoading(true);
    }
    try {
      const cfg = await getAccioConfig();
      if (afterSave) requireSavedConfig(cfg);
      setConfigExists(cfg.config_exists ?? false);
      setConfigPath(cfg.config_path ?? "");
      setIsInstalled(cfg.is_installed ?? false);
      setAppPath(cfg.app_path ?? null);

      if (!afterSave) {
        // 维护桥接参数时沿用原服务地址和模型列表。
        setUrl(cfg.base_url?.trim() ?? "");
        setSavedModels(cfg.cached_models ?? []);
        setApiKey(cfg.api_key || "");
        setModel(cfg.model || "");
        setImageModel(cfg.image_model || "");
        setBridgePort(cfg.bridge_port || 8787);
        setOfficialGateway(
          cfg.official_gateway || "https://phoenix-gw.alibaba.com",
        );
        setFallbackOfficial(cfg.fallback_official ?? false);
        setPreventOfficialLeak(cfg.prevent_official_leak ?? true);
        setAutoStartBridge(cfg.auto_start_bridge ?? true);
      }

      // 刷新 Bridge 状态与客户端运行状态
      const [bs, running] = await Promise.all([
        getAccioBridgeStatus().catch(() => ({
          is_running: false,
          port: null,
        })),
        checkAppProcessStatus("acciowork").catch(() => false),
      ]);
      setBridgeStatus(bs);
      setClientRunning(running);

      setEditingBridge(false);
    } catch (e) {
      if (afterSave) throw e;
      toast.error(`读取 Accio Work 配置失败: ${e}`);
    } finally {
      if (!afterSave) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    void load();
    const timer = setInterval(() => {
      void getAccioBridgeStatus()
        .then((s) => {
          setBridgeStatus((prev) => {
            if (prev.is_running === s.is_running && prev.port === s.port) {
              return prev;
            }
            return s;
          });
        })
        .catch(() => {});
      void checkAppProcessStatus("acciowork")
        .then((running) => {
          setClientRunning((prev) => (prev === running ? prev : running));
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, []);

  const handleToggleBridge = async () => {
    setBridgeActionLoading(true);
    try {
      if (bridgeStatus.is_running) {
        await stopAccioBridge();
        setBridgeStatus({ is_running: false, port: null });
        toast.info("已停止 Accio Work 本地 Bridge 网关");
      } else {
        const boundPort = await startAccioBridge(bridgePort);
        setBridgeStatus({ is_running: true, port: boundPort });
        setBridgePort(boundPort);
        toast.success(
          `Accio Work Bridge 已成功启动，监听端口: ${boundPort}`,
        );
      }
    } catch (e) {
      toast.error(`Bridge 网关操作失败: ${e}`);
    } finally {
      setBridgeActionLoading(false);
    }
  };

  const handleRestartBridge = async () => {
    setBridgeActionLoading(true);
    try {
      await stopAccioBridge();
      const boundPort = await startAccioBridge(bridgePort);
      setBridgeStatus({ is_running: true, port: boundPort });
      toast.success(`Accio Work Bridge 已重启，监听端口: ${boundPort}`);
    } catch (e) {
      toast.error(`重启 Bridge 失败: ${e}`);
    } finally {
      setBridgeActionLoading(false);
    }
  };

  const handleLaunchClient = async () => {
    setRestartingClient(true);
    try {
      // 启动前确保 Bridge 在运行
      if (!bridgeStatus.is_running) {
        const boundPort = await startAccioBridge(bridgePort);
        setBridgeStatus({ is_running: true, port: boundPort });
      }
      const msg = await restartTargetApp("acciowork");
      toast.success(msg || "已拉起 Accio Work 客户端 (自动注入本地网关环境)");
      setClientRunning(true);
    } catch (e) {
      toast.error(`拉起 Accio Work 客户端失败: ${e}`);
    } finally {
      setRestartingClient(false);
    }
  };

  const currentPayload: AccioConfig = {
    base_url: url,
    api_key: apiKey,
    model: model,
    bridge_port: Number(bridgePort) || 8787,
    official_gateway: officialGateway.trim(),
    fallback_official: fallbackOfficial,
    prevent_official_leak: preventOfficialLeak,
    auto_start_bridge: autoStartBridge,
    cached_models: savedModels,
    image_model: imageModel.trim(),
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

  const renderBridgeSettings = () => (
    <div className="p-4 flex flex-col gap-4">
      <SpotlightCard
        className="p-5 rounded-2xl border border-slate-200/90 dark:border-white/10 bg-white/80 dark:bg-black/60 shadow-sm dark:shadow-none flex flex-col"
        spotlightColor="rgba(255, 255, 255, 0.08)"
      >
        <div className="flex items-center justify-between mb-3 flex-shrink-0">
          <Label className="text-xs font-semibold text-slate-800 dark:text-gray-200 flex items-center gap-2">
            <Sliders size={14} className="text-black dark:text-white" />
            本地 Bridge 网关与熔断防护
          </Label>
          <span className="text-[11px] text-slate-400 dark:text-gray-500">
            进程安全守护
          </span>
        </div>

        {/* 核心架构说明横幅：为什么必须开启 Bridge */}
        <div className="p-3 rounded-xl border border-neutral-200 bg-neutral-50 dark:border-white/10 dark:bg-white/5 mb-3.5 flex items-start gap-2.5">
          <AlertCircle
            size={15}
            className="text-black dark:text-white shrink-0 mt-0.5"
          />
          <div className="space-y-0.5 text-[11px]">
            <span className="font-semibold text-black dark:text-white">
              核心说明：必须开启 Bridge 才能在 Accio Work 中使用自定义模型
            </span>
            <p className="text-slate-600 dark:text-gray-300 leading-relaxed">
              Accio Work 桌面端通过专有的阿里巴巴 RLab ADK
              协议通信，不支持直接配置第三方 API。必须保持本地 Bridge
              网关在后台常驻运行，才能实时转译请求。AI Helper
              支持托盘守护，关闭主窗口时网关不中断。
            </p>
          </div>
        </div>

        {/* 随 AI Helper 自动拉起 Bridge 开关 */}
        <div className="p-3 rounded-xl border border-slate-200/80 bg-slate-50/60 dark:border-white/10 dark:bg-white/[0.03] mb-3">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <Radio size={14} className="text-black dark:text-white" />
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  随 AI Helper 自动拉起 Bridge (后台常驻)
                </span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-gray-400 leading-relaxed">
                开启后，AI Helper 启动时将自动在后台保持 Bridge
                在线。关闭主窗口时将自动最小化至系统托盘，避免 Bridge
                中断退出。
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
              <input
                type="checkbox"
                checked={autoStartBridge}
                onChange={(e) => setAutoStartBridge(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-white/10 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-black dark:peer-checked:bg-white dark:peer-checked:after:bg-black" />
            </label>
          </div>
        </div>

        {/* 防耗豆熔断开关 */}
        <div className="p-3 rounded-xl border border-neutral-200/80 bg-neutral-100/50 dark:border-white/10 dark:bg-white/5 mb-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <ShieldCheck
                  size={15}
                  className="text-black dark:text-white"
                />
                <span className="text-xs font-semibold text-slate-900 dark:text-white">
                  防官方直连熔断 (保护 i 豆余额)
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-gray-300 leading-relaxed">
                启动客户端时自动注入专属网关，并在后台严密守护。一旦检测到未路由的直连请求，将自动阻断，杜绝意外消耗阿里巴巴国际站官方
                i 豆。
              </p>
            </div>
            <label className="relative inline-flex items-center cursor-pointer shrink-0 mt-0.5">
              <input
                type="checkbox"
                checked={preventOfficialLeak}
                onChange={(e) => setPreventOfficialLeak(e.target.checked)}
                className="sr-only peer"
              />
              <div className="w-9 h-5 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-white/10 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-black dark:peer-checked:bg-white dark:peer-checked:after:bg-black" />
            </label>
          </div>
        </div>

        {/* 网关端口与透明代理配置 */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-gray-300 flex items-center justify-between">
              <span>本地网关端口 (Port)</span>
              <span className="text-[10px] text-slate-400 font-mono">
                8787..=8807
              </span>
            </label>
            <input
              type="number"
              min={1024}
              max={65535}
              value={bridgePort}
              onChange={(e) =>
                setBridgePort(Number(e.target.value) || 8787)
              }
              className="w-full h-9 px-3 rounded-lg font-mono text-xs bg-slate-50/80 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-slate-900 dark:text-gray-200 focus:bg-white dark:focus:bg-black focus:border-black dark:focus:border-white focus:ring-1 focus:ring-black/20 dark:focus:ring-white/20 outline-none"
              placeholder="8787"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-700 dark:text-gray-300">
              透明代理官方网关
            </label>
            <div className="flex items-center justify-between h-9 px-3 rounded-lg bg-slate-50/80 dark:bg-white/5 border border-slate-200 dark:border-white/10">
              <span className="text-xs text-slate-600 dark:text-gray-300">
                业务接口透传
              </span>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={fallbackOfficial}
                  onChange={(e) => setFallbackOfficial(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-8 h-4 bg-slate-200 peer-focus:outline-none rounded-full peer dark:bg-white/10 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-black dark:peer-checked:bg-white dark:peer-checked:after:bg-black" />
              </label>
            </div>
          </div>
        </div>

        <div className="mt-3 pt-2.5 border-t border-slate-100 dark:border-white/5 text-[11px] text-slate-400 dark:text-gray-500 flex items-center justify-between">
          <span>官方网关: {officialGateway}</span>
          <span className="text-[10px] font-mono">动态端口自动顺延</span>
        </div>
        <div className="mt-4 space-y-1.5">
          <label className="text-xs font-medium text-slate-700 dark:text-gray-300">
            生图模型（可选，未填写时生图保持关闭）
          </label>
          <input
            value={imageModel}
            onChange={(e) => setImageModel(e.target.value)}
            placeholder="例如 dall-e-3"
            className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs outline-none focus:border-black dark:border-white/10 dark:bg-white/5 dark:text-white"
          />
          <div className="mt-2 p-2 rounded-lg bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/20">
            <div className="flex items-start gap-2">
              <svg className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                  重要说明：本地预算限制
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-400 leading-relaxed">
                  生图需要有效的<strong>本地次数预算</strong>。注意：本地预算仅限制请求次数，不能替代服务端账户额度硬限。服务端扣费仍以实际使用量为准。预算不可用时自动禁用生图功能。
                </p>
                <p className="text-[10px] text-amber-600 dark:text-amber-500">
                  清空模型并保存即可关闭生图功能。
                </p>
              </div>
            </div>
          </div>
        </div>
      </SpotlightCard>
    </div>
  );

  // ── 摘要视图 ──
  const renderSummarySection = () => (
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
          <span className="text-[11px] font-mono text-neutral-800 dark:text-neutral-200 bg-neutral-100 dark:bg-white/10 px-2 py-0.5 rounded-full border border-neutral-200 dark:border-white/10">
            {bridgeStatus.is_running ? "Bridge 运行中" : "Bridge 未启动"}
          </span>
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
                  className="inline-block max-w-full px-1.5 py-0.5 rounded-md border text-[10px] font-medium leading-snug break-words bg-neutral-100 text-neutral-800 border-neutral-200 dark:bg-white/10 dark:text-neutral-200 dark:border-white/10"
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
              <span>目标映射模型</span>
            </div>
            <div className="text-xs font-mono font-medium text-black dark:text-white truncate">
              {model || "未配置"}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50/80 dark:bg-white/[0.02] border border-slate-200/60 dark:border-white/5">
            <div className="flex items-center gap-1.5 text-slate-400 dark:text-gray-500 text-[11px] mb-1">
              <Radio size={13} className="text-black dark:text-white" />
              <span>Bridge 网关端口</span>
            </div>
            <div className="text-xs font-mono font-medium text-slate-800 dark:text-gray-200 truncate">
              :{bridgeStatus.port || bridgePort} (
              {bridgeStatus.is_running ? "在线" : "未启动"})
            </div>
          </div>
        </div>
        <div className="mt-4 pt-3.5 border-t border-slate-100 dark:border-white/5">
          <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50/70 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/5 text-xs">
            <div className="flex items-center gap-2 truncate pr-2">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  clientRunning
                    ? "bg-emerald-500 animate-pulse"
                    : isInstalled
                      ? "bg-neutral-500"
                      : "bg-neutral-300 dark:bg-neutral-700"
                }`}
              />
              <span className="text-slate-700 dark:text-gray-300 truncate">
                {clientRunning
                  ? "Accio Work 客户端运行中"
                  : isInstalled
                    ? "客户端已安装就绪"
                    : "未检测到默认安装路径"}
              </span>
            </div>
            {appPath ? (
              <span
                className="text-[10px] font-mono text-slate-400 dark:text-gray-500 truncate max-w-[160px]"
                title={appPath}
              >
                {appPath}
              </span>
            ) : (
              <span className="text-[10px] text-amber-500">
                可在【路径管理】中指定
              </span>
            )}
          </div>
        </div>
      </SpotlightCard>

      {/* 实时通道分组健康监控面板（概览模式直接呈现） */}
      <ChannelGroupMonitor
        toolName="Accio Work"
        toolId="acciowork"
        hasConfiguredKey={Boolean(apiKey?.trim())}
        configuredKey={apiKey}
        currentGroupName={apiKeyGroup}
      />
    </div>
  );

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center flex-1 h-full min-h-[300px] gap-3">
        <Loader2 className="animate-spin text-black dark:text-white" size={36} />
        <span className="text-xs text-slate-500 dark:text-gray-400 animate-pulse">
          正在读取 Accio Work 本地配置与网关状态...
        </span>
      </div>
    );
  }

  return (
    <div className="w-full min-h-full flex flex-col justify-between gap-5 pb-2">
      {/* ── 标题栏 ── */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3.5 border-b border-slate-200/80 dark:border-white/10 flex-shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-neutral-100 text-black border border-neutral-200 dark:bg-white/10 dark:text-white dark:border-white/10 flex items-center justify-center flex-shrink-0 shadow-xs">
            <AccioWorkIcon size={24} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-base font-bold text-slate-900 dark:text-white">
                Accio Work 接入配置
              </h1>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-neutral-100 text-neutral-800 border border-neutral-200 dark:bg-white/10 dark:text-neutral-200 dark:border-white/10">
                Alibaba International / RLab Bridge
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-gray-400 mt-0.5">
              选择分组配置模型，或维护 Accio Work 的本地桥接设置。
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* Bridge 网关运行状态微胶囊 */}
          <div
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono border ${
              bridgeStatus.is_running
                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                : "bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-gray-400 border-slate-200 dark:border-white/10"
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                bridgeStatus.is_running
                  ? "bg-emerald-500 animate-pulse"
                  : "bg-slate-400"
              }`}
            />
            <span>
              {bridgeStatus.is_running
                ? `Bridge 在线 (:${bridgeStatus.port || bridgePort})`
                : "Bridge 未启动"}
            </span>
          </div>

          {configured && !editingBridge && (
            <>
              <GroupConfigEntry onSelectGroup={onSelectGroup} />
              <button
                type="button"
                onClick={() => setEditingBridge(true)}
                className="rounded-lg border border-slate-200 px-3 py-2 text-xs dark:border-white/10"
              >
                手动编辑桥接设置
              </button>
            </>
          )}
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
            shortPath="~/.ai-helper/accio_config.json"
            exists={configExists}
          />
        </div>
      </div>

      <div className="w-full flex-1 flex flex-col gap-4">
        {!configured ? (
          <GroupConfigEntry onSelectGroup={onSelectGroup} empty />
        ) : editingBridge ? (
          <>
            {renderBridgeSettings()}
            <div className="flex items-center justify-end gap-3 text-xs">
              <button type="button" disabled={testModalOpen} onClick={() => void load()}>
                取消
              </button>
              <button
                type="button"
                disabled={testModalOpen}
                onClick={() => setTestModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-black px-4 py-2 text-white dark:bg-white dark:text-black"
              >
                <Save size={14} />
                保存桥接设置
              </button>
            </div>
          </>
        ) : renderSummarySection()}
      </div>

      {/* ── Bridge 控制固定浮层（始终可见）── */}
      <div className="flex-shrink-0 mt-2 pt-2.5 border-t border-slate-200/80 dark:border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {/* Bridge 在线/离线状态胶囊 */}
            <div
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono border ${
                bridgeStatus.is_running
                  ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/30"
                  : "bg-slate-100 dark:bg-white/5 text-slate-500 dark:text-gray-400 border-slate-200 dark:border-white/10"
              }`}
            >
              <span
                className={`w-2 h-2 rounded-full ${bridgeStatus.is_running ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`}
              />
              <span>
                {bridgeStatus.is_running
                  ? `Bridge 在线 (:${bridgeStatus.port || bridgePort})`
                  : "Bridge 未启动"}
              </span>
            </div>
            {/* 启动/停止 */}
            <button
              onClick={() => void handleToggleBridge()}
              disabled={bridgeActionLoading}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors shadow-2xs cursor-pointer disabled:opacity-60 ${
                bridgeStatus.is_running
                  ? "bg-neutral-100 border-neutral-300 text-neutral-800 hover:bg-neutral-200 dark:bg-neutral-900 dark:border-neutral-700 dark:text-neutral-200 dark:hover:bg-neutral-800"
                  : "bg-black border-transparent text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
              }`}
            >
              {bridgeActionLoading ? (
                <Loader2 size={12} className="animate-spin" />
              ) : bridgeStatus.is_running ? (
                <Power size={12} />
              ) : (
                <Radio size={12} />
              )}
              <span>{bridgeStatus.is_running ? "停止" : "启动"} Bridge</span>
            </button>
            {/* 重启（仅在线时显示） */}
            {bridgeStatus.is_running && (
              <button
                onClick={() => void handleRestartBridge()}
                disabled={bridgeActionLoading}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 dark:bg-white/5 dark:border-white/10 dark:text-gray-300 transition-colors shadow-2xs cursor-pointer disabled:opacity-60"
              >
                <RotateCcw size={12} /> 重启
              </button>
            )}
            {/* 启动客户端 */}
            <button
              onClick={() => void handleLaunchClient()}
              disabled={restartingClient}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-black hover:bg-neutral-800 text-white dark:bg-white dark:hover:bg-neutral-200 dark:text-black shadow-xs transition-colors cursor-pointer disabled:opacity-60"
            >
              {restartingClient ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <AccioWorkIcon size={13} />
              )}
              <span>{clientRunning ? "重启客户端" : "启动客户端"}</span>
            </button>
          </div>
          <span
            className={`text-[11px] font-mono ${bridgeStatus.is_running ? "text-emerald-600 dark:text-emerald-400" : "text-rose-500 dark:text-rose-400"}`}
          >
            {bridgeStatus.is_running
              ? `http://127.0.0.1:${bridgeStatus.port || bridgePort}`
              : "⚠️ Bridge 未运行"}
          </span>
        </div>
      </div>

      <TerminalTestModal
        open={testModalOpen}
        onClose={() => setTestModalOpen(false)}
        type="acciowork"
        url={url}
        apiKey={apiKey}
        apiKeyGroup={apiKeyGroup}
        model={model}
        accioPayload={currentPayload}
        onSuccess={async () => {
          await load(true);
        }}
      />
    </div>
  );
}

export default AccioWorkPanel;
