import { useEffect, useRef, useState } from "react";
import {
  ArrowRight, Check, CircleAlert, Crown, Loader2, RefreshCw, Search,
} from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { detectAllAppPaths, getPricingData, getUserGroupOptions } from "../lib/api";
import { applyGroup, detectedTargets, PRODUCT_NAMES, type ProductResult } from "../lib/groupSetup";
import { getValidGroupRatio, groupPickerRates, useGroupPricing } from "../lib/groupPricing";
import { getGroupClientRestriction } from "../lib/groupRestrictions";
import { isSvipGroup } from "../lib/membership";
import { isAppleSiliconMacBuild } from "../lib/platform";
import { isValidGroup, QUICK_GROUP, type QuickTarget } from "../lib/quickConfig";
import { useAuth } from "../lib/useAuth";
import { cn } from "../lib/utils";

interface InitializationModalProps {
  open: boolean;
  /** Omitted for the environment page, which configures detected clients only. */
  targets?: QuickTarget[];
  onClose: () => void;
  onFinish?: (results: ProductResult[], group: string) => void;
}

type View = "loading" | "choose" | "running" | "result" | "error";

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
  const [refresh, setRefresh] = useState(0);
  const retry = useRef<{ identity: string; products: QuickTarget[] } | null>(null);
  const generation = useRef(0);
  const busy = useRef(false);
  const targetKey = targets?.join(",");
  const session = useRef("");
  const identity = JSON.stringify([open, user, authSessionGeneration, targetKey]);
  session.current = identity;

  useEffect(() => {
    const revision = ++generation.current;
    const current = () => revision === generation.current && session.current === identity;
    busy.current = false;
    setQuery("");
    setChosen("");
    setOptions([]);
    setPreviews(new Map());
    setPricing(null);
    setProducts([]);
    setResults([]);
    setProgress(null);
    setView("loading");
    setError("");
    if (retry.current?.identity !== identity) retry.current = null;
    if (!open || !user) return;
    const requested = retry.current?.products ?? targets;
    const invalidate = () => { ++generation.current; busy.current = false; };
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
        if (isAppleSiliconMacBuild) {
          const { rates, previews } = groupPickerRates(access, pricing);
          setPricing(rates);
          setPreviews(previews);
        } else {
          setPricing(pricing);
        }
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

  const close = () => {
    if (busy.current) return;
    ++generation.current;
    onClose();
  };
  const reload = () => {
    if (busy.current) return;
    ++generation.current;
    setView("loading");
    if (view === "result") {
      // 批量操作中已经核对通过的客户端不再重复写入。
      retry.current = { identity, products: results.filter(r => !r.ok).map(r => r.target) };
    }
    setRefresh(n => n + 1);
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
  const canCompare = isAppleSiliconMacBuild && user && typeof wallet?.group === "string"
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

  return (
    <Dialog open={open} onOpenChange={v => { if (!v) close(); }}>
      <DialogContent hideCloseButton={running}
        onEscapeKeyDown={e => { if (busy.current) e.preventDefault(); }}
        onInteractOutside={e => { if (busy.current) e.preventDefault(); }}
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
              {filtered.map(({name, ratio, base, offer}) => (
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
                      {!isAppleSiliconMacBuild && typeof base === "number" ? (
                        <>
                          <s>{base}×</s>
                          <span className="font-semibold text-amber-700 dark:text-amber-300">SVIP {ratio}×</span>
                        </>
                      ) : <>{ratio}×</>}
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
            {done && <div className="flex shrink-0 items-center justify-end gap-4 px-6 pb-5 pt-3">
              {success < products.length && (
                <button type="button" onClick={close} className="text-sm text-slate-600 dark:text-neutral-300">关闭</button>
              )}
              <button type="button" onClick={success < products.length ? reload : close}
                className="rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-medium text-white dark:bg-white dark:text-black">
                {success === products.length ? "完成" : success ? "为失败的软件重新选择" : "重新选择分组"}
              </button>
            </div>}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
