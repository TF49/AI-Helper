import { DownloadCloud, ExternalLink, Loader2, RefreshCw, RotateCcw } from "lucide-react";
import { openUrl } from "../lib/api";
import { releasePage, type useAppUpdater } from "./ForceUpdateModal";

export type MacUpdater = ReturnType<typeof useAppUpdater>;

/** Stays visible after the toast expires, including when returning from the menu bar. */
export function MacUpdateStatus({ updater }: { updater: MacUpdater }) {
  const {
    phase, backendInfo, downloadProgress, totalBytes, errorMessage, isManualChecking,
    handleInstall, handleRestart, handleRetry,
  } = updater;
  const version = backendInfo?.latest_version ? `v${backendInfo.latest_version}` : "新版";
  const openRelease = () => void openUrl(releasePage(backendInfo));
  if (phase === "idle" || phase === "checking") return null;
  if (phase === "downloading" || phase === "installing" || (phase === "error" && isManualChecking)) {
    const pct = Math.min(100, Math.max(0, downloadProgress));
    const status = phase === "installing" ? "正在安装"
      : phase === "error" ? "检查更新中"
      : !totalBytes ? "正在下载更新"
      : pct === 100 ? "验证更新中" : `下载更新 ${pct}%`;
    return (
      <span className="flex h-7 items-center gap-1.5 px-2 text-xs tabular-nums text-slate-600 dark:text-gray-300" title={version}>
        <Loader2 size={13} className="motion-safe:animate-spin" aria-hidden />
        {status}
      </span>
    );
  }

  const actions = {
    downloaded: { label: "安装更新", hint: `${version} 已验证，安装成功后将重启 AI Helper，请先保存工作`, icon: DownloadCloud, run: handleInstall },
    opened: { label: "重新打开 DMG", hint: "请退出 AI Helper，再将安装包中的应用拖入「应用程序」文件夹替换旧版", icon: ExternalLink, run: handleInstall },
    ready: { label: "重启生效", hint: `${version} 已安装，也可以下次启动时生效`, icon: RefreshCw, run: handleRestart },
    manual: { label: "下载新版", hint: `前往发布页下载 ${version}`, icon: ExternalLink, run: openRelease },
    error: { label: "更新失败 · 重试", hint: errorMessage, icon: RotateCcw, run: handleRetry },
  };
  const { label, hint, icon: Icon, run } = actions[phase];
  return (
    <div className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap">
      {phase === "error" ? (
        <button type="button" title="前往 Mac 发布页手动下载" onClick={openRelease}
          className="inline-flex items-center gap-1 text-xs text-slate-600 hover:underline dark:text-gray-300">
          发布页 <ExternalLink size={12} aria-hidden />
        </button>
      ) : (
        <button type="button" title="查看版本说明" onClick={openRelease}
          className="hidden text-[11px] text-slate-600 hover:underline dark:text-gray-300 lg:inline">
          {version}
        </button>
      )}
      <button type="button" title={hint} onClick={() => void run()}
        className={`inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold hover:brightness-95 focus-visible:outline-offset-2 ${
          phase === "error"
            ? "bg-rose-100 text-rose-800 dark:bg-rose-400/15 dark:text-rose-200"
            : "bg-[var(--gold,#2563eb)] text-[color:var(--ink,#fff)]"
        }`}>
        <Icon size={13} aria-hidden />
        {label}
      </button>
    </div>
  );
}
