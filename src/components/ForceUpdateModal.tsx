/**
 * ForceUpdateModal — 自动更新组件
 *
 * macOS 在后台检查、下载、验签，由标题栏提供安装入口。只有用户主动点击才会重启。
 * Windows 保持原有的多源下载、安装弹窗和倒计时重启。
 */

import { useState, useEffect, useRef, useCallback } from "react";
import {
  DownloadCloud,
  RefreshCw,
  AlertTriangle,
  ExternalLink,
  Power,
  Sparkles,
  CheckCircle2,
  X,
  RotateCcw,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { relaunch, exit } from "@tauri-apps/plugin-process";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import {
  openUrl,
  isTauri,
  downloadAndInstallUpdate,
  prepareMacosUpdate,
  installMacosUpdate,
  type UpdateDownloadEvent,
  type CandidateMirror,
} from "../lib/api";
import { isMac } from "../lib/platform";
import { readPreference, writePreference } from "../lib/localPreferences";

// ── 类型定义 ─────────────────────────────────────────────────────────────────

export interface BackendUpdateInfo {
  has_update: boolean;
  latest_version: string;
  current_version: string;
  download_url: string;
  release_notes: string;
  published_at: string;
  source?: string;
  proxy_url?: string;
  candidate_mirrors?: CandidateMirror[];
  manifest_verified?: boolean;
}

export type UpdatePhase =
  | "idle" // 无更新/未激活
  | "checking" // 检查版本中
  | "downloading" // 正在下载更新
  | "downloaded" // 已验签，等待用户点击安装
  | "opened" // 已打开 DMG，等待用户手动替换
  | "installing" // 下载完成，正在安装
  | "ready" // 安装就绪，等待重启
  | "error" // 更新失败
  | "manual"; // 资产未就绪，需手动前往 GitHub 下载

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
}

const GITHUB_RELEASES_URL = "https://github.com/TF49/AI-Helper/releases/latest";

const MACOS_CHECK_INTERVAL = 6 * 60 * 60 * 1000;
const MACOS_AUTO_INSTALL = "ai_helper_macos_auto_install";
const MACOS_NOTICE = "macos-update";
const MACOS_INSTALL_NOTICE = "macos-update-install";

export function releasePage(info: BackendUpdateInfo | null) {
  const version = info?.latest_version;
  return info?.has_update && version && /^\d+\.\d+\.\d+$/.test(version)
    ? `https://github.com/TF49/AI-Helper/releases/tag/v${version}`
    : GITHUB_RELEASES_URL;
}

function notifyDmgOpened(version: string) {
  toast.info(`已打开验证过的 v${version} 安装包`, {
    id: MACOS_INSTALL_NOTICE,
    duration: 20000,
    description: "请先按 ⌘Q 退出 AI Helper，再将 DMG 中的应用拖入「应用程序」文件夹，替换旧版。",
  });
}

function getAcceleratedDownloadUrls(version?: string) {
  if (!version) return [];
  const cleanVer = version.replace(/^v/, "");
  const setupName = isMac()
    ? `AI-Helper-v${cleanVer}-macOS.dmg`
    : `AI-Helper-v${cleanVer}-Windows-x64-Setup.exe`;
  return [
    {
      name: "阿里云 OSS 高速通道",
      url: `https://bobdong.oss-cn-beijing.aliyuncs.com/desktop/${setupName}`,
    },
    {
      name: "国内高速通道 1 (ghfast)",
      url: `https://ghfast.top/https://github.com/TF49/AI-Helper/releases/download/v${cleanVer}/${setupName}`,
    },
    {
      name: "国内高速通道 2 (gh-proxy)",
      url: `https://gh-proxy.com/https://github.com/TF49/AI-Helper/releases/download/v${cleanVer}/${setupName}`,
    },
    {
      name: "国内稳定通道 3 (ghproxy.net)",
      url: `https://ghproxy.net/https://github.com/TF49/AI-Helper/releases/download/v${cleanVer}/${setupName}`,
    },
    {
      name: "GitHub 官方直链 (推荐带 VPN)",
      url: `https://github.com/TF49/AI-Helper/releases/download/v${cleanVer}/${setupName}`,
    },
  ];
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useAppUpdater() {
  const [phase, setPhase] = useState<UpdatePhase>("idle");
  const [backendInfo, setBackendInfo] = useState<BackendUpdateInfo | null>(
    null,
  );
  const [currentSource, setCurrentSource] = useState<string>("");
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [progressBytes, setProgressBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState(0);
  const [errorMessage, setErrorMessage] = useState("");
  const [isManualChecking, setIsManualChecking] = useState(false);
  const [isBootCheckComplete, setIsBootCheckComplete] = useState(!isTauri || isMac());
  const [autoInstall, setAutoInstallState] = useState(
    () => isMac() && readPreference(MACOS_AUTO_INSTALL) === "true",
  );
  const autoInstallRef = useRef(autoInstall);
  // Keep the transaction synchronous across double-clicks, stale toasts and timer callbacks.
  const macUpdate = useRef<{
    version: string;
    state: "downloaded" | "opened" | "installing" | "ready";
  } | null>(null);
  const restarting = useRef(false);

  const downloadStarted = useRef(false);
  const hasBootChecked = useRef(false);
  const activeCheck = useRef<Promise<void> | null>(null);
  const manualRequested = useRef(false);

  const handleRestart = useCallback(async () => {
    if (restarting.current) return;
    restarting.current = true;
    try {
      await relaunch();
    } catch {
      if (isMac()) {
        toast.error("新版已安装，请退出 AI Helper 后重新打开", {
          id: "macos-restart-failed",
          description: "按 ⌘Q 完全退出，关闭窗口可能只会隐藏到菜单栏。",
        });
      } else {
        await exit(0);
      }
    } finally {
      restarting.current = false;
    }
  }, []);

  const installPrepared = useCallback(async (automatic: boolean, version: string) => {
    const update = macUpdate.current;
    if (!update || update.version !== version) return;
    if (update.state !== "downloaded" && (automatic || update.state !== "opened")) return;
    update.state = "installing";
    setPhase("installing");
    toast.dismiss(MACOS_NOTICE);
    try {
      const installed = await installMacosUpdate(version, automatic);
      if (!installed) {
        update.state = automatic ? "downloaded" : "opened";
        setPhase(update.state);
        if (automatic) {
          toast.info(`v${version} 需要手动安装`, {
            id: MACOS_INSTALL_NOTICE,
            description: "请先保存工作，再点击标题栏的「安装更新」。",
          });
        } else {
          notifyDmgOpened(version);
        }
        return;
      }
      update.state = "ready";
      setPhase("ready");
      if (automatic) {
        toast.success(`v${version} 已自动安装`, {
          id: MACOS_INSTALL_NOTICE,
          description: "可继续工作，下次启动生效。",
          action: { label: "立即重启", onClick: () => void handleRestart() },
        });
      } else {
        await handleRestart();
      }
    } catch (err) {
      macUpdate.current = null;
      const message = err instanceof Error ? err.message : String(err);
      setErrorMessage(message);
      setPhase("error");
      toast.error("更新安装失败", {
        id: MACOS_INSTALL_NOTICE,
        description: message,
        action: { label: "查看发布页", onClick: () => void openUrl(releasePage(null)) },
      });
    }
  }, [handleRestart]);

  const handleInstall = useCallback(() => {
    const update = macUpdate.current;
    if (update) return installPrepared(false, update.version);
  }, [installPrepared]);

  const setAutoInstall = useCallback((enabled: boolean) => {
    if (!isMac()) return;
    autoInstallRef.current = enabled;
    setAutoInstallState(enabled);
    writePreference(MACOS_AUTO_INSTALL, String(enabled));
    if (readPreference(MACOS_AUTO_INSTALL) !== String(enabled)) {
      toast.warning("设置未能保存，仅在本次运行中生效");
    }
    const update = macUpdate.current;
    if (enabled && update?.state === "downloaded") {
      void installPrepared(true, update.version);
    }
  }, [installPrepared]);

  const notifyDownloaded = useCallback((version: string) => {
    toast.success(`v${version} 已下载并验证`, {
      id: MACOS_NOTICE,
      duration: 10000,
      description: "安装成功后会重启 AI Helper，请先保存工作。",
      action: { label: "安装更新", onClick: () => void installPrepared(false, version) },
    });
  }, [installPrepared]);

  const markDownloaded = useCallback(async (version: string) => {
    macUpdate.current = { version, state: "downloaded" };
    setPhase("downloaded");
    if (autoInstallRef.current) await installPrepared(true, version);
    else notifyDownloaded(version);
  }, [installPrepared, notifyDownloaded]);

  const runCheck = useCallback(async () => {
    const staged = macUpdate.current;
    if (!staged) {
      setErrorMessage("");
      setBackendInfo(null);
    }
    let foundUpdate = false;

    try {
      // 首次检查可恢复已验证的安装包，后续轮询需越过缓存查找更高版本。
      const info = staged
        ? await invoke<BackendUpdateInfo>("check_for_updates", { refresh: true })
        : await invoke<BackendUpdateInfo>("check_for_updates");
      setIsBootCheckComplete(true);
      const manual = manualRequested.current;

      if (isMac() && info.has_update && info.manifest_verified && info.source === "macos_installed") {
        macUpdate.current = { version: info.latest_version, state: "ready" };
        setBackendInfo(info);
        setPhase("ready");
        return;
      }

      // A long-running Mac may see a newer release while the previous one waits.
      // Ignore stale responses while installation is pending.
      if (staged) {
        if (staged.state !== "downloaded" || staged !== macUpdate.current ||
          !info.has_update || !info.manifest_verified ||
          info.latest_version.localeCompare(staged.version, "en", { numeric: true }) <= 0) return;
        macUpdate.current = null;
      }

      if (!info.has_update) {
        setPhase("idle");
        if (manual) toast.success(`当前已是最新版本 (v${info.current_version})，无需更新`);
        return;
      }

      // 发现新版本！
      foundUpdate = true;
      setBackendInfo(info);
      if (isMac() ? info.manifest_verified !== true : info.manifest_verified === false) {
        throw new Error("更新清单未通过签名校验，已拒绝自动安装");
      }

      if (isMac() && info.source === "macos_prepared") {
        // WebView 重新加载后复用 Rust 持有的已验证安装包。
        await markDownloaded(info.latest_version);
        return;
      }
      setPhase("downloading");
      setDownloadProgress(0);
      setProgressBytes(0);
      setTotalBytes(0);

      const mac = isMac();
      if (mac) {
        toast.info(`发现新版本 v${info.latest_version}`, {
          id: MACOS_NOTICE, description: "正在后台下载，完成后会通知你。",
        });
      } else {
        downloadStarted.current = true;
      }
      const download = mac ? prepareMacosUpdate : downloadAndInstallUpdate;
      await download(
        info.latest_version,
        (event: UpdateDownloadEvent) => {
          switch (event.event) {
            case "Started":
              if (event.data.source) {
                setCurrentSource(event.data.source);
              }
              setTotalBytes(event.data.contentLength ?? 0);
              break;
            case "Progress":
              setProgressBytes(event.data.downloaded);
              if (event.data.totalBytes > 0) {
                setTotalBytes(event.data.totalBytes);
                setDownloadProgress(
                  Math.round(
                    (event.data.downloaded / event.data.totalBytes) * 100,
                  ),
                );
              }
              break;
            case "SwitchSource":
              toast.info(
                `通道 [${event.data.fromSource}] 波动，已自动无缝切换至 [${event.data.toSource}]`,
              );
              setCurrentSource(event.data.toSource);
              break;
            case "Finished":
              // Only the successful Rust response confirms a verified, staged Mac package.
              if (!mac) setPhase("installing");
              break;
          }
        },
      );

      if (mac) {
        await markDownloaded(info.latest_version);
        return;
      }
      setPhase("ready");
    } catch (err: unknown) {
      downloadStarted.current = false;
      const msg = err instanceof Error ? err.message : String(err);

      const trustFailure = isMac() && msg.includes("更新清单验证失败");
      if (staged && !foundUpdate) {
        if (trustFailure) toast.error("新版本未通过验证", { description: msg });
        return;
      }
      // 启动时离线不打断用户。清单验证失败则必须明确报告。
      if (!foundUpdate && !manualRequested.current && !trustFailure) {
        console.warn("Silent update check skipped:", msg);
        setPhase("idle");
        setIsBootCheckComplete(true);
        return;
      }

      setErrorMessage(msg || "更新下载失败，请检查网络或配置代理");
      setPhase("error");
      if (isMac()) {
        toast.error(foundUpdate ? "无法下载更新" : "无法检查更新", {
          id: MACOS_NOTICE,
          description: msg,
          action: { label: "查看发布页", onClick: () => void openUrl(releasePage(null)) },
        });
      }
    }
  }, [markDownloaded]);

  const checkForUpdates = useCallback((manual = false): Promise<void> => {
    if (!isTauri) {
      if (manual) toast.info("当前运行于 Web 浏览器预览环境");
      return Promise.resolve();
    }
    const update = macUpdate.current;
    if (update && (manual || update.state !== "downloaded")) {
      if (manual) {
        if (update.state === "downloaded") notifyDownloaded(update.version);
        else if (update.state === "opened") notifyDmgOpened(update.version);
        else if (update.state === "installing") toast.info("正在安装更新");
        else toast.success(`v${update.version} 已安装，下次启动生效`, {
          id: MACOS_INSTALL_NOTICE,
          action: { label: "立即重启", onClick: () => void handleRestart() },
        });
      }
      return Promise.resolve();
    }
    if (downloadStarted.current) {
      if (manual && !activeCheck.current) setPhase("ready");
      return activeCheck.current ?? Promise.resolve();
    }
    if (manual) {
      manualRequested.current = true;
      setIsManualChecking(true);
    }
    if (!activeCheck.current) {
      activeCheck.current = runCheck().finally(() => {
        activeCheck.current = null;
        manualRequested.current = false;
        setIsManualChecking(false);
        setIsBootCheckComplete(true);
      });
    }
    return activeCheck.current;
  }, [runCheck, notifyDownloaded, handleRestart]);

  // macOS 从首帧起即可登录或工作，定时检查不占用主界面。
  useEffect(() => {
    if (!isTauri) {
      setIsBootCheckComplete(true);
      return;
    }

    if (hasBootChecked.current) return;
    hasBootChecked.current = true;

    // 100ms 轻微延时，等待首帧挂载后立即开始检测
    const timer = setTimeout(() => {
      void checkForUpdates(false);
    }, 100);
    const interval = isMac()
      ? setInterval(() => void checkForUpdates(false), MACOS_CHECK_INTERVAL)
      : undefined;

    // 2.5秒超时兜底：即使极端网络环境卡住检测请求，也确保超时后放行进入主界面/初始化
    const safetyTimer = setTimeout(() => {
      setIsBootCheckComplete((prev) => {
        if (!prev) {
          console.warn(
            "Boot update check safety timeout reached, unlocking init/dashboard.",
          );
          return true;
        }
        return prev;
      });
    }, 2500);

    return () => {
      // 兼容 React 18 StrictMode 模拟挂载-卸载-重挂载
      hasBootChecked.current = false;
      clearTimeout(timer);
      clearTimeout(safetyTimer);
      clearInterval(interval);
    };
  }, [checkForUpdates]);

  const handleRetry = useCallback(() => {
    void checkForUpdates(true);
  }, [checkForUpdates]);

  const handleClose = useCallback(() => {
    if (!isMac()) setPhase("idle");
    setIsBootCheckComplete(true);
  }, []);

  const handleExit = useCallback(async () => {
    try {
      await exit(0);
    } catch {
      window.close();
    }
  }, []);

  return {
    phase,
    backendInfo,
    currentSource,
    downloadProgress,
    progressBytes,
    totalBytes,
    errorMessage,
    isManualChecking,
    isBootCheckComplete,
    autoInstall,
    setAutoInstall,
    handleInstall,
    checkForUpdates,
    handleRetry,
    handleRestart,
    handleClose,
    handleExit,
  };
}

// ── UI 模态框组件 ─────────────────────────────────────────────────────────────

interface ForceUpdateModalProps {
  phase: UpdatePhase;
  backendInfo: BackendUpdateInfo | null;
  currentSource?: string;
  downloadProgress: number;
  progressBytes: number;
  totalBytes: number;
  errorMessage: string;
  onRetry: () => void;
  onRestart: () => void;
  onClose: () => void;
  onExit: () => void;
}

export function ForceUpdateModal({
  phase,
  backendInfo,
  currentSource = "",
  downloadProgress,
  progressBytes,
  totalBytes,
  errorMessage,
  onRetry,
  onRestart,
  onClose,
  onExit,
}: ForceUpdateModalProps) {
  const [restartCountdown, setRestartCountdown] = useState<number | null>(null);

  // 当更新安装完毕就绪时，启动 2 秒倒计时自动重启应用生效（亦可点击立即重启或选择稍后）
  useEffect(() => {
    if (phase === "ready") {
      setRestartCountdown(2);
      const interval = setInterval(() => {
        setRestartCountdown((prev) => {
          if (prev === null || prev <= 1) {
            clearInterval(interval);
            onRestart();
            return 0;
          }
          return prev - 1;
        });
      }, 1000);
      return () => clearInterval(interval);
    } else {
      setRestartCountdown(null);
    }
  }, [phase, onRestart]);

  const visible =
    phase === "downloading" ||
    phase === "installing" ||
    phase === "ready" ||
    phase === "error" ||
    phase === "manual";

  if (!visible) return null;

  const pct = totalBytes > 0 ? Math.min(100, downloadProgress) : 0;
  const downloadMirrors =
    backendInfo?.candidate_mirrors && backendInfo.candidate_mirrors.length > 0
      ? backendInfo.candidate_mirrors
      : getAcceleratedDownloadUrls(backendInfo?.latest_version);

  return (
    <AnimatePresence>
      <motion.div
        key="update-overlay"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 top-11 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-xl"
      >
        <motion.div
          initial={{ scale: 0.92, opacity: 0, y: 15 }}
          animate={{ scale: 1, opacity: 1, y: 0 }}
          transition={{ type: "spring", stiffness: 350, damping: 28 }}
          className="relative w-full max-w-lg rounded-2xl border border-blue-500/30 bg-[#0f1322] text-slate-100 shadow-[0_20px_60px_-15px_rgba(30,58,138,0.5)] overflow-hidden"
        >
          {/* 顶部流光色条 */}
          <div className="absolute top-0 left-0 right-0 h-1 bg-gradient-to-r from-blue-500 via-indigo-500 to-purple-500" />

          {/* 右上角关闭按钮 */}
          <button
            onClick={onClose}
            className="absolute top-3 right-3 p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors z-20 cursor-pointer"
            title="稍后处理"
          >
            <X size={15} />
          </button>

          {/* 头部图标与版本展示 */}
          <div className="p-6 pb-4 flex flex-col items-center text-center">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600/30 to-purple-600/30 border border-blue-500/40 flex items-center justify-center shadow-lg shadow-blue-500/20 mb-3">
              {phase === "ready" ? (
                <CheckCircle2 className="w-7 h-7 text-emerald-400 animate-bounce" />
              ) : phase === "error" ? (
                <AlertTriangle className="w-7 h-7 text-amber-400" />
              ) : (
                <DownloadCloud className="w-7 h-7 text-blue-400 animate-pulse" />
              )}
            </div>

            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide bg-blue-500/10 border border-blue-500/30 text-blue-400 mb-2">
              <Sparkles size={12} />
              {phase === "ready" ? "更新已就绪" : "发现新版本"}
            </div>

            <h2 className="text-lg font-bold text-white tracking-tight">
              {phase === "ready"
                ? "新版本已安装完成"
                : phase === "manual"
                  ? "发现新版本（需手动下载）"
                  : "正在自动下载新版本"}
            </h2>
            <p className="text-xs text-slate-400 mt-1 max-w-sm">
              {phase === "ready"
                ? restartCountdown !== null && restartCountdown > 0
                  ? `客户端将在 ${restartCountdown} 秒后自动重启生效...`
                  : "正在重启客户端生效..."
                : "系统已开启多源竞速与死代理自愈模式，正在自动获取更新资源。"}
            </p>

            {/* 版本号对比 */}
            {backendInfo && (
              <div className="flex items-center justify-center gap-2 mt-3 font-mono text-xs bg-white/5 border border-white/10 px-3 py-1.5 rounded-xl">
                <span className="text-slate-400">
                  v{backendInfo.current_version}
                </span>
                <span className="text-slate-600">→</span>
                <span className="text-emerald-400 font-bold">
                  v{backendInfo.latest_version}
                </span>
              </div>
            )}
          </div>

          {/* 更新日志 */}
          {backendInfo?.release_notes && (
            <div className="px-6 py-2">
              <div className="text-[11px] text-slate-400 max-h-24 overflow-y-auto bg-black/40 border border-white/5 p-2.5 rounded-xl whitespace-pre-wrap leading-relaxed">
                <span className="font-semibold text-slate-300 block mb-0.5">
                  更新内容：
                </span>
                {backendInfo.release_notes}
              </div>
            </div>
          )}

          {/* 进度 / 操作按钮区 */}
          <div className="p-6 pt-3 space-y-4">
            {/* 下载中进度条 */}
            {phase === "downloading" && (
              <div className="space-y-2">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-300 flex items-center gap-1.5 truncate mr-2">
                    <RefreshCw
                      size={13}
                      className="animate-spin text-blue-400 flex-shrink-0"
                    />
                    <span className="truncate">
                      {currentSource
                        ? `通道: ${currentSource}`
                        : "正在连接最优高速通道..."}
                    </span>
                  </span>
                  <span className="font-mono text-blue-400 font-semibold flex-shrink-0">
                    {pct > 0 ? `${pct}%` : "连接中..."}
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
                  <motion.div
                    className="h-full bg-gradient-to-r from-blue-500 to-indigo-500 rounded-full"
                    style={{ width: `${Math.max(pct, 5)}%` }}
                    transition={{ ease: "easeOut", duration: 0.2 }}
                  />
                </div>
                <div className="flex justify-between items-center text-[11px] text-slate-500 font-mono">
                  <span>已下载: {formatBytes(progressBytes)}</span>
                  <span>总大小: {formatBytes(totalBytes)}</span>
                </div>
                <div className="flex justify-end pt-0.5">
                  <button
                    onClick={onClose}
                    className="text-[11px] text-slate-400 hover:text-slate-200 transition-colors cursor-pointer py-1 px-2.5 rounded-lg hover:bg-white/5"
                  >
                    稍后更新（后台放行）
                  </button>
                </div>
              </div>
            )}

            {/* 校验与安装中 */}
            {phase === "installing" && (
              <div className="flex items-center justify-center gap-2 py-3 text-xs text-indigo-300 font-medium bg-indigo-500/10 border border-indigo-500/20 rounded-xl">
                <RefreshCw size={14} className="animate-spin text-indigo-400" />
                更新包下载完成，正在校验并安装...
              </div>
            )}

            {/* 安装就绪，提供重启按钮 */}
            {phase === "ready" && (
              <div className="flex gap-2">
                <button
                  onClick={onRestart}
                  className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 text-white font-medium text-xs shadow-lg shadow-green-500/25 transition-all active:scale-95 cursor-pointer"
                >
                  <RotateCcw size={14} />
                  <span>
                    立即重启生效
                    {restartCountdown !== null && restartCountdown > 0
                      ? ` (${restartCountdown}s)`
                      : ""}
                  </span>
                </button>
                <button
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl text-slate-400 hover:text-white bg-white/5 hover:bg-white/10 text-xs transition-colors cursor-pointer"
                >
                  稍后
                </button>
              </div>
            )}

            {/* 手动下载或失败分支 */}
            {(phase === "manual" || phase === "error") && (
              <div className="space-y-3">
                <div
                  className={`p-3 rounded-xl text-left border ${
                    phase === "error"
                      ? "bg-red-500/10 border-red-500/20"
                      : "bg-amber-500/10 border-amber-500/20"
                  }`}
                >
                  <div
                    className={`flex items-center gap-1.5 text-xs font-semibold mb-1 ${
                      phase === "error" ? "text-red-400" : "text-amber-400"
                    }`}
                  >
                    <AlertTriangle size={14} />
                    {phase === "error"
                      ? "更新下载遇到障碍"
                      : "自动安装包暂未就绪"}
                  </div>
                  <p
                    className={`text-[11px] leading-relaxed break-words ${
                      phase === "error"
                        ? "text-red-300/80"
                        : "text-amber-300/80"
                    }`}
                  >
                    {errorMessage ||
                      "多源镜像连接受限。系统已检测到国内与海外网络差异，请尝试点击下方备用通道直接下载。"}
                  </p>
                </div>

                {/* 候选多通道高速下载入口 */}
                <div className="space-y-1.5">
                  <div className="text-[11px] font-medium text-slate-400 text-left">
                    备选下载通道（点击在浏览器中打开）：
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    {downloadMirrors.map((m, i) => (
                      <a
                        key={i}
                        href={m.url}
                        onClick={(e) => {
                          e.preventDefault();
                          void openUrl(m.url);
                        }}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between py-2 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white text-xs transition-colors cursor-pointer group"
                        title={m.url}
                      >
                        <span className="truncate mr-1 text-[11px]">
                          {m.name}
                        </span>
                        <ExternalLink
                          size={11}
                          className="flex-shrink-0 text-slate-400 group-hover:text-blue-400 transition-colors"
                        />
                      </a>
                    ))}
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={onRetry}
                    className="flex-1 flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold shadow-lg shadow-blue-600/30 transition-all active:scale-95 cursor-pointer"
                  >
                    <RefreshCw size={13} />
                    智能重新探测
                  </button>
                  <a
                    href={backendInfo?.download_url ?? GITHUB_RELEASES_URL}
                    onClick={(e) => {
                      e.preventDefault();
                      void openUrl(
                        backendInfo?.download_url ?? GITHUB_RELEASES_URL,
                      );
                    }}
                    target="_blank"
                    rel="noreferrer"
                    className="flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300 hover:text-white text-xs transition-colors cursor-pointer"
                    title="在 GitHub Releases 页面查看"
                  >
                    <ExternalLink size={13} />
                    GitHub
                  </a>
                  <button
                    onClick={onClose}
                    className="px-3.5 py-2.5 rounded-xl text-slate-400 hover:text-white bg-white/5 hover:bg-white/10 text-xs transition-colors cursor-pointer"
                  >
                    稍后
                  </button>
                  {phase === "error" && (
                    <button
                      onClick={onExit}
                      className="flex items-center justify-center p-2.5 rounded-xl bg-white/5 hover:bg-red-500/20 hover:text-red-300 border border-white/10 text-slate-400 transition-colors cursor-pointer"
                      title="退出软件"
                    >
                      <Power size={14} />
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
}
