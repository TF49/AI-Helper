import { useCallback, useEffect, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowUpRight, ChevronDown, Crown, RefreshCw, X } from "lucide-react";
import { getPricingData, getUserAvailableGroups, getUserGroupOptions } from "../../lib/api";
import { getValidGroupRatio, groupPickerRates, GROUP_PRICING_MAX_AGE_MS, useGroupPricing } from "../../lib/groupPricing";
import { isSvipGroup } from "../../lib/membership";
import { isAppleSiliconMacBuild } from "../../lib/platform";
import { isValidGroup } from "../../lib/quickConfig";
import { useAuth } from "../../lib/useAuth";
import { HolographicBrandLogo } from "../react-bits/HolographicBrandLogo";
import { useTheme } from "../theme-provider";

async function loadMemberRates() {
  if (!isAppleSiliconMacBuild) {
    const [groups, rates] = await Promise.all([getUserAvailableGroups(), getPricingData()]);
    return { groups, rates };
  }

  // /self/groups 同时给出权限和当前账号的生效倍率。会员价无需再与普通价配对。
  const options = (await getUserGroupOptions()).filter(({ name }) => isValidGroup(name));
  const groups = options.map(({ name }) => name);
  const { rates } = groupPickerRates(options, null);
  if (!groups.length || Object.keys(rates.group_ratio).length) return { groups, rates };

  // 兼容只返回名称的旧接口。升级会员前缓存的普通倍率不能当作会员价。
  const fallback = await getPricingData();
  return { groups, rates: {
    success: fallback.success,
    group_ratio: isSvipGroup(fallback.user_group) ? fallback.group_ratio : {},
    svip_group_ratio: fallback.svip_group_ratio,
    usable_group: {},
  } };
}

function MemberRates() {
  const { wallet } = useAuth();
  const { pricingInfo, setPricing } = useGroupPricing(wallet?.group);
  const [groups, setGroups] = useState<string[]>([]);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const loading = state === "loading";
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(v => v + 1), []);

  useEffect(() => {
    let current = true;
    setState("loading");
    setPricing(null);
    void loadMemberRates()
      .then(({ groups: available, rates }) => {
        if (!current) return;
        setGroups([...new Set(available.filter(isValidGroup))]);
        setPricing(rates);
        setState("ready");
      })
      .catch(() => { if (current) setState("error"); });
    return () => { current = false; };
  }, [revision, setPricing]);

  // 费率快照过期后，前台自动更新。后台窗口回到前台时再请求。
  useEffect(() => {
    if (!isAppleSiliconMacBuild || state !== "ready" || !groups.length) return;
    const timer = window.setTimeout(() => {
      if (document.hidden) window.addEventListener("focus", refresh, { once: true });
      else refresh();
    }, GROUP_PRICING_MAX_AGE_MS);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [state, groups, refresh]);

  const offers = groups.flatMap(group => {
    const rate = getValidGroupRatio(pricingInfo, group);
    const base = pricingInfo.baseBeforeDiscount[group];
    return rate !== null && (isAppleSiliconMacBuild || base > rate) ? [{ group, rate, base }] : [];
  });
  if (isAppleSiliconMacBuild) offers.sort((a, b) => a.rate - b.rate);
  const first = offers[0];
  const noGroups = isAppleSiliconMacBuild && state === "ready" && !groups.length;
  const ratesTitle = isAppleSiliconMacBuild ? "会员分组倍率" : "会员分组优惠";
  return (
    <Popover.Root onOpenChange={open => {
      if (isAppleSiliconMacBuild && open && !first && !noGroups && !loading) refresh();
    }}>
      <Popover.Trigger asChild>
        <button type="button" className="desk-stat desk-offer" aria-label="查看会员分组优惠">
          <span>分组优惠{first && <span className="desk-offer-name"> · {first.group}</span>}<ChevronDown size={13} /></span>
          {first ? (
            <strong>{!isAppleSiliconMacBuild && <><s>{first.base}×</s>{" "}</>}{first.rate}×</strong>
          ) : (
            <span className="desk-no-offer">{loading ? "查询中…" : noGroups ? "暂无可用分组"
              : isAppleSiliconMacBuild ? "点击刷新倍率" : pricingInfo.loadedAt ? "暂无专属倍率" : "查看分组费率"}</span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="desk-popover desk-rates" data-mac={isAppleSiliconMacBuild || undefined}
          align="start" sideOffset={8} collisionPadding={12} aria-label={ratesTitle}>
          <div className="desk-pop-title">
            <strong>{ratesTitle}{isAppleSiliconMacBuild && first && `（${offers.length}）`}</strong>
            <button type="button" aria-label="刷新分组费率" disabled={loading} onClick={refresh}>
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            </button>
            <Popover.Close aria-label="关闭优惠列表"><X size={16} /></Popover.Close>
          </div>
          <div className="desk-rate-list" role="status">
            {offers.map(({ group, rate, base }) => (
              <div key={group}><span>{group}</span>{!isAppleSiliconMacBuild && <s>{base}×</s>}<b>{rate}×</b></div>
            ))}
            {!offers.length && (loading ? "正在读取费率…" : noGroups ? "当前账号暂无可用分组。"
              : state === "error" && isAppleSiliconMacBuild ? "分组读取失败，请刷新重试。"
              : isAppleSiliconMacBuild || !pricingInfo.loadedAt ? "费率未确认，请刷新后重试。" : "暂无比普通倍率更低的可选分组。")}
          </div>
          <p>{isAppleSiliconMacBuild ? "按当前账号的生效倍率从低到高排列。不同软件支持的分组可能不同，实际扣费以使用日志为准。"
            : "不同软件可用的分组可能不同。选择分组时可查看适用倍率，实际扣费以使用日志为准。"}</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function HomeBanner({ onOpenAccount }: { onOpenAccount: () => void }) {
  const { authState, wallet } = useAuth();
  const { isSvip, skin } = useTheme();
  const name = authState.user?.display_name || authState.user?.username || "个人中心";
  return (
    <header className="desk-banner" data-standard={isSvip ? undefined : ""}>
      <div className="desk-brand">
        <HolographicBrandLogo size={76} className="desk-logo" />
        <div className="desk-identity">
          <h1>Bob AI{isSvip && <span><Crown size={14} />SVIP</span>}</h1>
          <button type="button" title="个人中心与钱包" onClick={onOpenAccount}>
            <span>{name}</span>{skin && <span> · {skin.name}</span>}
          </button>
        </div>
      </div>
      <button className="desk-stat" type="button" onClick={onOpenAccount} title="查看个人中心与钱包">
        <span>可用额度 · USD<ArrowUpRight size={14} /></span>
        <strong>{wallet && Number.isFinite(wallet.quota_usd) ? `$${wallet.quota_usd.toFixed(4)}` : "—"}</strong>
      </button>
      {isSvip ? <MemberRates /> : (
        <button className="desk-stat" type="button" onClick={onOpenAccount} title="查看累计用量">
          <span>累计用量 · USD<ArrowUpRight size={14} /></span>
          <strong>{wallet && Number.isFinite(wallet.used_quota_usd) ? `$${wallet.used_quota_usd.toFixed(4)}` : "—"}</strong>
        </button>
      )}
    </header>
  );
}
