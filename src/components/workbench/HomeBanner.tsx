import { useEffect, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { ArrowUpRight, ChevronDown, Crown, RefreshCw, X } from "lucide-react";
import { getPricingData, getUserAvailableGroups } from "../../lib/api";
import { getValidGroupRatio, useGroupPricing } from "../../lib/groupPricing";
import { isValidGroup } from "../../lib/quickConfig";
import { useAuth } from "../../lib/useAuth";
import { HolographicBrandLogo } from "../react-bits/HolographicBrandLogo";
import { useTheme } from "../theme-provider";

// Only show savings for groups the account can actually select. The picker still
// checks each client's restrictions and reads its own prices before configuration.
function MemberRates() {
  const { wallet } = useAuth();
  const { pricingInfo, setPricing } = useGroupPricing(wallet?.group);
  const [groups, setGroups] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let current = true;
    setLoading(true);
    setPricing(null);
    void Promise.all([getUserAvailableGroups(), getPricingData()])
      .then(([available, rates]) => {
        if (!current) return;
        setGroups([...new Set(available.filter(isValidGroup))]);
        setPricing(rates);
      })
      .catch(() => { if (current) setGroups([]); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [revision, setPricing]);

  const offers = groups.flatMap(group => {
    const rate = getValidGroupRatio(pricingInfo, group);
    const base = pricingInfo.baseBeforeDiscount[group];
    return rate !== null && base > rate ? [{ group, rate, base }] : [];
  });
  const first = offers[0];
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button type="button" className="desk-stat desk-offer" aria-label="查看会员分组优惠">
          <span>分组优惠{first && <span className="desk-offer-name"> · {first.group}</span>}<ChevronDown size={13} /></span>
          {first ? (
            <strong><s>{first.base}×</s> {first.rate}×</strong>
          ) : (
            <span className="desk-no-offer">{loading ? "查询中…" : pricingInfo.loadedAt ? "暂无专属倍率" : "查看分组费率"}</span>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="desk-popover desk-rates" align="start" sideOffset={8} collisionPadding={12} aria-label="会员分组优惠">
          <div className="desk-pop-title">
            <strong>会员分组优惠</strong>
            <button type="button" aria-label="刷新分组费率" disabled={loading} onClick={() => setRevision(v => v + 1)}>
              <RefreshCw size={15} className={loading ? "animate-spin" : ""} />
            </button>
            <Popover.Close aria-label="关闭优惠列表"><X size={16} /></Popover.Close>
          </div>
          <div className="desk-rate-list" role="status">
            {offers.map(({ group, rate, base }) => (
              <div key={group}><span>{group}</span><s>{base}×</s><b>{rate}×</b></div>
            ))}
            {!offers.length && (loading ? "正在读取费率…" : !pricingInfo.loadedAt
              ? "费率未确认，请刷新后重试。" : "暂无比普通倍率更低的可选分组。")}
          </div>
          <p>不同软件可用的分组可能不同。选择分组时可查看适用倍率，实际扣费以使用日志为准。</p>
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
