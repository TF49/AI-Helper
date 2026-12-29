import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, Check, CircleAlert, Crown, Loader2, RefreshCw, RotateCcw, Search,
} from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import {
  checkAppProcessStatus, detectAllAppPaths, getCursorConfig, getPricingData,
  getUserGroupOptions, restartTargetApp,
} from "../lib/api";
import { applyGroup, detectedTargets, PRODUCT_NAMES, type ProductResult } from "../lib/groupSetup";
import { getValidGroupRatio, groupPickerRates, useGroupPricing } from "../lib/groupPricing";
import { getGroupClientRestriction } from "../lib/groupRestrictions";
import { isSvipGroup } from "../lib/membership";
import { isValidGroup, QUICK_GROUP, type QuickTarget } from "../lib/quickConfig";
import { useAuth } from "../lib/useAuth";
import { cn, isChatgptKeyRestoreWarning } from "../lib/utils";

interface InitializationModalProps {
  open: boolean;
  /** Omitted for the environment page, which configures detected clients only. */
  targets?: QuickTarget[];
  onClose: () => void;
  onFinish?: (results: ProductResult[], group: string) => void;
}

type View = "loading" | "choose" | "running" | "result" | "error";
type RestartTarget = "claude" | "chatgpt" | "codex" | "workbuddy" | "acciowork" | "cursor" | "dsh";
type RestartStatus = "idle" | "restarting" | "done" | "warn" | "error";

const RESTART_LABELS: Record<RestartTarget, string> = {
  claude: "Claude Code",
  chatgpt: "ChatGPT",
  codex: "Codex CLI",
  workbuddy: "WorkBuddy",
  acciowork: "Accio Work",
  cursor: "Cursor",
  dsh: "DeepSeek Harness",
};

function expandRestartTargets(targets: QuickTarget[]): RestartTarget[] {
  const expanded: RestartTarget[] = [];
  for (const target of targets) {
    if (target === "chatgpt") {
      expanded.push("chatgpt", "codex");
    } else {
      expanded.push(target);
    }
  }
  return Array.from(new Set(expanded));
}

const comparisonColumns = "grid grid-cols-[minmax(0,1fr)_52px_88px_15px] sm:grid-cols-[minmax(0,1fr)_70px_132px_15px] items-center gap-2 px-3";

function discountLabel(current: number, offer: number) {
  const discount = (offer / current) * 10;
  const rounded = Math.round(discount * 10) / 10;
  if (rounded === 10) return "低于原价";
  if (rounded === 0) return "低于 0.1 折";
  return `${Math.abs(rounded - discount) < 1e-8 ? "" : "约"}${rounded} 折`;
}

export function InitializationModal({ open, targets, onClose, onFinish }: InitializationModalProps) {
  const { authState, wallet, authSessionGeneration, loginModalOpen, setLoginModalOpen } = useAuth();
  const user = authState.is_logged_in ? authState.user?.id : undefined;
  const { pricingInfo, setPricing } = useGroupPricing(user ? wallet?.group : null);
  const [view, setView] = useState<View>("loading");
  const [products, setProducts] = useState<QuickTarget[]>([]);
  const [options, setOptions] = useState<string[]>([]);
  const [previews, setPreviews] = useState(() => new Map<string, number>());
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [chosen, setChosen] = useState("");
  const [progress, setProgress] = useState<{target: QuickTarget; text: string} | null>(null);
  const [results, setResults] = useState<ProductResult[]>([]);
  const [checkingRunning, setCheckingRunning] = useState(false);
  const [runningTargets, setRunningTargets] = useState<RestartTarget[]>([]);
  const [restartStates, setRestartStates] = useState<Partial<Record<RestartTarget, RestartStatus>>>({});
  const [restartError, setRestartError] = useState("");
  const [isRestarting, setIsRestarting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const retry = useRef<{ identity: string; products: QuickTarget[] } | null>(null);
  const generation = useRef(0);
  const busy = useRef(false);
  const restartingRef = useRef(false);
  const targetKey = targets?.join(",");
  const session = useRef("");
  const identity = JSON.stringify([open, user, authSessionGeneration, targetKey]);
  session.current = identity;

  useEffect(() => {
    const revision = ++generation.current;
    const current = () => revision === generation.current && session.current === identity;
    busy.current = false;
    restartingRef.current = false;
    setQuery("");
    setChosen("");
    setOptions([]);
    setPreviews(new Map());
    setPricing(null);
    setProducts([]);
    setResults([]);
    setCheckingRunning(false);
    setRunningTargets([]);
    setRestartStates({});
    setRestartError("");
    setIsRestarting(false);
    setProgress(null);
    setView("loading");
    setError("");
    if (retry.current?.identity !== identity) retry.current = null;
    if (!open || !user) return;
    const requested = retry.current?.products ?? targets;
    const invalidate = () => { ++generation.current; busy.current = false; restartingRef.current = false; };
    window.addEventListener("ai_helper_auth_changed", invalidate);
    void (async () => {
      try {
        const [access, pricing, clients] = await Promise.all([
          getUserGroupOptions(),
          getPricingData().catch(() => null),
          requested ? Promise.resolve([...new Set(requested)]) : detectAllAppPaths().then(detectedTargets),
        ]);
        if (!current()) return;
        setProducts(clients);
        if (!clients.length) {
          setError("未检测到可配置的软件，请先在设备管理中检查安装路径。");
          setView("error");
          return;
        }
        const groups = Array.from(new Set(access.map(group => group.name).filter(isValidGroup)));
        const allowed = groups.filter(name => clients.every(toolId => {
          const rule = getGroupClientRestriction(name, { toolId, usableGroup: pricing?.success ? pricing.usable_group : undefined });
          return !rule || rule.isTargetCompatible;
        }));
        allowed.sort((a, b) => Number(b === QUICK_GROUP) - Number(a === QUICK_GROUP));
        const { rates, previews } = groupPickerRates(access, pricing);
        setPricing(rates);
        setPreviews(previews);
        setOptions(allowed);
        if (!allowed.length) {
          setError(groups.length ? "这些软件没有共同可用的分组，请为每款软件单独选择。" : "当前账号没有可用分组。请在 Bob API 开通分组后刷新。");
          setView("error");
        } else {
          setView("choose");
        }
      } catch (err) {
        if (!current()) return;
        setError(/未登录|重新登录|401/.test(String(err))
          ? "登录已失效，请重新登录 Bob API。"
          : "未能读取账号分组或本机软件列表，请检查网络后重试。");
        setView("error");
      }
    })();
    return () => {
      window.removeEventListener("ai_helper_auth_changed", invalidate);
      invalidate();
    };
  }, [identity, refresh, setPricing]);

  useEffect(() => {
    if (view !== "result" || !open || !user) {
      setCheckingRunning(false);
      setRunningTargets([]);
      setRestartStates({});
      setRestartError("");
      setIsRestarting(false);
      restartingRef.current = false;
      return;
    }
    const succeeded = results.filter(item => item.ok).map(item => item.target);
    const candidates = expandRestartTargets(succeeded);
    if (!candidates.length) {
      setCheckingRunning(false);
      setRunningTargets([]);
      return;
    }
    let cancelled = false;
    const revision = generation.current;
    const active = () => !cancelled && revision === generation.current && session.current === identity;
    setCheckingRunning(true);
    setRunningTargets([]);
    setRestartStates({});
    setRestartError("");
    void (async () => {
      const checks = await Promise.all(
        candidates.map(async target => {
          try {
            return (await checkAppProcessStatus(target)) ? target : null;
          } catch {
            return null;
          }
        }),
      );
      if (!active()) return;
      setRunningTargets(checks.filter((item): item is RestartTarget => item !== null));
      setCheckingRunning(false);
    })();
    return () => { cancelled = true; };
  }, [view, results, open, user, identity]);

  const close = () => {
    if (busy.current || restartingRef.current) return;
    ++generation.current;
    onClose();
  };
  const reload = () => {
    if (busy.current || restartingRef.current) return;
    ++generation.current;
    setView("loading");
    if (view === "result") {
      // 批量操作中已经核对通过的客户端不再重复写入。
      retry.current = { identity, products: results.filter(r => !r.ok).map(r => r.target) };
    }
    setRefresh(n => n + 1);
  };
  const handleRestart = async (targetsToRestart: RestartTarget[]) => {
    if (!targetsToRestart.length || busy.current || restartingRef.current || session.current !== identity) return;
    restartingRef.current = true;
    setIsRestarting(true);
    setRestartError("");
    const revision = generation.current;
    const active = () => revision === generation.current && session.current === identity;
    let succeededCount = 0;
    let warningCount = 0;
    const failedNames: string[] = [];
    let lastError = "";
    try {
      for (const target of targetsToRestart) {
        if (!active()) return;
        setRestartStates(prev => ({ ...prev, [target]: "restarting" }));
        try {
          let customPath: string | undefined;
          if (target === "cursor") {
            try {
              const cfg = await getCursorConfig();
              customPath = cfg?.cursor_path || undefined;
            } catch {
              // 忽略读取异常，交由后端自动解析路径
            }
          }
          if (!active()) return;
          const result = await restartTargetApp(target, customPath);
          if (!active()) return;
          if (isChatgptKeyRestoreWarning(result)) {
            warningCount += 1;
            setRestartStates(prev => ({ ...prev, [target]: "warn" }));
            toast.warning(result);
          } else {
            succeededCount += 1;
            setRestartStates(prev => ({ ...prev, [target]: "done" }));
          }
        } catch (err) {
          if (!active()) return;
          const msg = err instanceof Error ? err.message : String(err);
          failedNames.push(RESTART_LABELS[target]);
          lastError = msg;
          setRestartStates(prev => ({ ...prev, [target]: "error" }));
        }
      }
      if (!active()) return;
      if (failedNames.length > 0) {
        const message = `${failedNames.join("、")} 重启失败：${lastError}`;
        setRestartError(message);
        toast.error(`${failedNames.join("、")} 重启失败`, { description: lastError });
      } else if (succeededCount > 0 && warningCount === 0) {
        toast.success(
          targetsToRestart.length === 1
            ? `已重启 ${RESTART_LABELS[targetsToRestart[0]]}`
            : `已重启 ${succeededCount} 款客户端`,
        );
      }
    } finally {
      restartingRef.current = false;
      if (active()) setIsRestarting(false);
    }
  };
  const choose = async (group: string) => {
    if (view !== "choose" || !user || session.current !== identity || busy.current || !products.length || !options.includes(group)) return;
    busy.current = true;
    const revision = ++generation.current;
    const active = () => revision === generation.current && session.current === identity;
    setView("running");
    setResults([]);
    setChosen(group);
    try {
      const completed = await applyGroup(products, group, user, active,
        (target, text) => { if (active()) setProgress({ target, text }); },
        item => { if (active()) setResults(prev => [...prev, item]); });
      if (!active()) return;
      setResults(completed);
      setView("result");
      onFinish?.(completed, group);
    } catch {
      if (!active()) return;
      setError("配置未能完成，请重新读取分组后重试。");
      setView("error");
    } finally {
      if (active()) busy.current = false;
    }
  };

  if (!open || loginModalOpen) return null;
  const running = view === "running";
  const done = view === "result";
  const success = results.filter(item => item.ok).length;
  const names = products.map(t => PRODUCT_NAMES[t]).join("、");
  const title = done
    ? success === products.length ? "配置成功" : success === 0 ? "配置失败" : "部分配置成功"
    : running ? "正在配置" : "选择分组";
  const canCompare = user && typeof wallet?.group === "string"
    && wallet.group.trim() && !isSvipGroup(wallet.group);
  const rows = options.map(name => {
    const ratio = getValidGroupRatio(pricingInfo, name);
    const preview = canCompare ? previews.get(name) : undefined;
    const offer = ratio !== null && preview !== undefined && preview < ratio
      ? { ratio: preview, label: discountLabel(ratio, preview) } : undefined;
    return { name, ratio, base: pricingInfo.baseBeforeDiscount[name], offer };
  });
  const compare = view === "choose" && rows.some(row => row.offer !== undefined);
  const filtered = rows.filter(row => row.name.toLowerCase().includes(query.trim().toLowerCase()));
  const defaultBadge = <span className="rounded-md bg-blue-50 px-1.5 py-0.5 text-[11px] font-medium text-blue-700 dark:bg-blue-500/20 dark:text-blue-300">默认</span>;
  const login = !user || (view === "error" && error.includes("重新登录"));
  const pendingRestartTargets = runningTargets.filter(target => {
    const state = restartStates[target];
    return state !== "done" && state !== "warn";
  });
  const hasRunningTargets = done && success > 0 && runningTargets.length > 0;
  const allRestarted = hasRunningTargets && pendingRestartTargets.length === 0;
  const locked = running || isRestarting;

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) close(); }}>
      <DialogContent hideCloseButton={locked}
        onEscapeKeyDown={e => { if (busy.current || restartingRef.current) e.preventDefault(); }}
        onInteractOutside={e => { if (busy.current || restartingRef.current) e.preventDefault(); }}
        className={cn("flex max-h-[calc(100dvh-48px)] flex-col gap-0 overflow-hidden rounded-[22px] border-slate-200/80 bg-white p-0 dark:bg-neutral-950",
          compare ? "w-[min(504px,calc(100vw-32px))]" : "w-[min(460px,calc(100vw-32px))]")}>
        <div className="shrink-0 px-6 pb-4 pt-5">
          <DialogTitle className="flex items-center gap-2 pr-8 text-xl font-semibold tracking-tight">
            {title}
          </DialogTitle>
          <DialogDescription className="mt-2 break-words text-[13px] leading-5">
            {login ? "登录 Bob API 后即可查看可用分组。" :
              running || done ? `${chosen} · ${done ? `${success}/${products.length} 款软件核对通过` : "正在应用分组设置"}` :
              names ? `为 ${names} 选择分组。点击后自动配置并复核。` : "读取当前账号可用的分组。"}
          </DialogDescription>
        </div>

        {login ? (
          <button type="button" onClick={() => setLoginModalOpen(true)}
            className="mx-6 mb-6 rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white dark:bg-white dark:text-black">
            登录 Bob API
          </button>
        ) : view === "loading" ? (
          <div role="status" className="flex items-center justify-center gap-2 px-6 py-14 text-sm text-slate-500">
            <Loader2 size={16} className="animate-spin" />正在读取分组…
          </div>
        ) : view === "error" ? (
          <div role="alert" className="mx-6 mb-6 border-t border-slate-100 pt-5 text-sm dark:border-white/10">
            <p className="leading-6">{error}</p>
            <button type="button" onClick={reload} className="mt-4 flex items-center gap-2 font-medium text-blue-600 dark:text-blue-400">
              <RefreshCw size={14} />重新读取
            </button>
          </div>
        ) : view === "choose" ? (
          <>
            <div className="mx-6 mb-2 flex shrink-0 items-center gap-2">
              {options.length > 7 ? (
                <label className="flex flex-1 items-center gap-2 rounded-xl bg-slate-100/80 px-3 py-2 text-slate-500 dark:bg-white/10">
                  <Search size={15} />
                  <input type="search" placeholder="搜索分组" aria-label="搜索分组" value={query}
                    onChange={e => setQuery(e.target.value)} className="min-w-0 flex-1 bg-transparent text-sm text-slate-900 outline-none dark:text-white" />
                </label>
              ) : <span className="flex-1 text-xs text-slate-500">{options.length} 个可用分组</span>}
              <button type="button" title="刷新分组" aria-label="刷新分组" onClick={reload}
                className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:hover:bg-white/10 dark:hover:text-white">
                <RefreshCw size={16} />
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-4 pb-2" aria-label="可用分组">
              {compare && (
                <div className={cn(comparisonColumns, "sticky top-0 z-10 border-b border-slate-100 bg-white py-2 text-xs font-medium text-slate-500 dark:border-white/10 dark:bg-neutral-950 dark:text-neutral-400")}>
                  <span>分组</span>
                  <span className="text-right">当前倍率</span>
                  <span className="flex items-center justify-center gap-1 text-amber-800 dark:text-amber-300">
                    <Crown size={14} aria-hidden="true" />SVIP 参考
                  </span>
                </div>
              )}
              {filtered.map(({name, ratio, offer}) => (
                <button key={name} type="button" onClick={() => void choose(name)}
                  aria-label={compare ? [
                    name, name === QUICK_GROUP && "默认", ratio !== null && `当前倍率 ${ratio}×`,
                    offer && `SVIP 参考 ${offer.ratio}×，${offer.label}`,
                  ].filter(Boolean).join("，") : undefined}
                  className={cn("group w-full rounded-xl py-2.5 text-left text-sm transition-colors hover:bg-blue-50 focus-visible:bg-blue-50 focus-visible:outline-none dark:hover:bg-white/10 dark:focus-visible:bg-white/10",
                    compare ? comparisonColumns + " min-h-[45px] scroll-mt-9 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500" : "flex min-h-12 items-center gap-2 px-3")}>
                  <span className="min-w-0 flex-1 break-words font-medium text-slate-900 dark:text-white">
                    {name}{compare && name === QUICK_GROUP && <span className="ml-2">{defaultBadge}</span>}
                  </span>
                  {!compare && name === QUICK_GROUP && defaultBadge}
                  {compare ? (
                    <>
                      <span className="break-words text-right text-[13px] font-medium tabular-nums text-slate-700 dark:text-neutral-200">
                        {ratio !== null ? `${ratio}×` : "—"}
                      </span>
                      <span className="flex flex-wrap items-center justify-end gap-x-2 gap-y-0.5 text-[13px] tabular-nums">
                        {offer ? (
                          <>
                            <span className="break-words font-semibold text-amber-800 dark:text-amber-300">{offer.ratio}×</span>
                            <span className="min-w-14 rounded-md bg-amber-100/80 px-1.5 py-0.5 text-center text-[11px] font-semibold leading-4 text-amber-900 dark:bg-amber-400/15 dark:text-amber-200">
                              {offer.label}
                            </span>
                          </>
                        ) : <span className="w-full text-center text-slate-400 dark:text-neutral-500">—</span>}
                      </span>
                    </>
                  ) : ratio !== null && (
                    <span className="flex items-center gap-2 text-xs tabular-nums text-slate-500 dark:text-neutral-400" title="分组倍率">
                      {ratio}×
                    </span>
                  )}
                  <ArrowRight size={15} className="text-slate-400 group-hover:text-blue-600 group-focus-visible:text-blue-600" />
                </button>
              ))}
              {!filtered.length && <p className="py-8 text-center text-sm text-slate-500">没有匹配的分组</p>}
            </div>
            <p className="shrink-0 border-t border-slate-100 px-6 py-3.5 text-xs leading-5 text-slate-500 dark:border-white/10 dark:text-neutral-400">
              {compare ? "自动匹配模型，复用或创建密钥。" : "自动匹配模型，并复用或创建分组密钥。"}
              {products.includes("workbuddy") && "WorkBuddy 会先备份，再替换全部自定义模型。"}
              {products.includes("cursor") && "Cursor 会接入本地服务。"}
            </p>
          </>
        ) : (
          <>
            <div aria-live="polite" className="min-h-0 overflow-y-auto border-t border-slate-100 px-6 py-2 dark:border-white/10">
              {products.map(target => {
                const result = results.find(item => item.target === target);
                const active = !result && progress?.target === target;
                return (
                  <div className="flex items-start gap-3 py-3" key={target}>
                    {result ? result.ok ? <Check size={18} className="mt-0.5 shrink-0 text-emerald-600" /> :
                      <CircleAlert size={18} className="mt-0.5 shrink-0 text-amber-600" /> :
                      active ? <Loader2 size={17} className="mt-0.5 shrink-0 animate-spin text-blue-600" /> :
                        <span className="mt-1 h-3.5 w-3.5 rounded-full border border-slate-300" />}
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{PRODUCT_NAMES[target]}</p>
                      <p className={cn("mt-0.5 break-words text-xs leading-5 text-slate-500 dark:text-neutral-400",
                        result && !result.ok && "text-amber-700 dark:text-amber-400")}>
                        {result?.message ?? (active ? progress.text : "等待配置")}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
            {done && success > 0 && (checkingRunning || hasRunningTargets) && (
              <div className="shrink-0 border-t border-slate-100 bg-slate-50/70 px-6 py-3.5 dark:border-white/10 dark:bg-white/[0.03]">
                {checkingRunning ? (
                  <p className="flex items-center gap-2 text-xs text-slate-500 dark:text-neutral-400">
                    <Loader2 size={13} className="animate-spin" />正在检测运行中的客户端…
                  </p>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-neutral-200">
                        <RotateCcw size={13} className={allRestarted ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"} />
                        {allRestarted
                          ? "已重启所有检测到的客户端"
                          : `检测到 ${runningTargets.length} 款客户端正在运行，重启后应用新配置`}
                      </p>
                    </div>
                    {runningTargets.length > 1 && (
                      <div className="flex flex-wrap items-center gap-2">
                        {runningTargets.map(target => {
                          const state = restartStates[target] ?? "idle";
                          const doneItem = state === "done";
                          const warnItem = state === "warn";
                          const errItem = state === "error";
                          const busyItem = state === "restarting";
                          return (
                            <button
                              key={target}
                              type="button"
                              disabled={isRestarting || doneItem || warnItem}
                              onClick={() => void handleRestart([target])}
                              className={cn(
                                "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed",
                                doneItem
                                  ? "border-emerald-200 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300"
                                  : warnItem
                                    ? "border-amber-200 bg-amber-50 text-amber-700 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-300"
                                    : errItem
                                      ? "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100 dark:border-rose-500/30 dark:bg-rose-500/10 dark:text-rose-300"
                                      : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-100 dark:border-white/10 dark:bg-white/5 dark:text-neutral-200 dark:hover:bg-white/10",
                              )}
                            >
                              {busyItem ? <Loader2 size={12} className="animate-spin" />
                                : doneItem ? <Check size={12} />
                                : warnItem || errItem ? <CircleAlert size={12} />
                                : <RotateCcw size={12} />}
                              <span>
                                {doneItem
                                  ? `${RESTART_LABELS[target]} 已重启`
                                  : warnItem
                                    ? `${RESTART_LABELS[target]} 需检查`
                                    : errItem
                                      ? `重试 ${RESTART_LABELS[target]}`
                                      : `重启 ${RESTART_LABELS[target]}`}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                    {restartError && (
                      <p role="alert" className="break-words text-xs leading-5 text-rose-600 dark:text-rose-400">
                        {restartError}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
            {done && <div className="flex shrink-0 flex-wrap items-center justify-end gap-3 px-6 pb-5 pt-3">
              {success < products.length && (
                <button type="button" disabled={isRestarting} onClick={close}
                  className="text-sm text-slate-600 disabled:opacity-50 dark:text-neutral-300">
                  关闭
                </button>
              )}
              {pendingRestartTargets.length > 0 && success === products.length && (
                <button type="button" disabled={isRestarting} onClick={close}
                  className="rounded-xl px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50 dark:text-neutral-300 dark:hover:bg-white/10">
                  完成
                </button>
              )}
              {success < products.length ? (
                <button type="button" disabled={isRestarting} onClick={reload}
                  className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-black">
                  {success ? "为失败的软件重新选择" : "重新选择分组"}
                </button>
              ) : pendingRestartTargets.length === 0 ? (
                <button type="button" disabled={isRestarting} onClick={close}
                  className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white disabled:opacity-50 dark:bg-white dark:text-black">
                  完成
                </button>
              ) : null}
              {pendingRestartTargets.length > 0 && (
                <button type="button" disabled={isRestarting}
                  onClick={() => void handleRestart(pendingRestartTargets)}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-xl px-5 py-2.5 text-sm font-medium transition-colors disabled:opacity-60",
                    success === products.length
                      ? "bg-slate-900 text-white hover:bg-black dark:bg-white dark:text-black dark:hover:bg-neutral-200"
                      : "bg-blue-600 text-white hover:bg-blue-700",
                  )}>
                  {isRestarting ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                  <span>
                    {isRestarting
                      ? "正在重启…"
                      : pendingRestartTargets.length === 1
                        ? `重启 ${RESTART_LABELS[pendingRestartTargets[0]]}`
                        : `一键重启全部 (${pendingRestartTargets.length})`}
                  </span>
                </button>
              )}
            </div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
