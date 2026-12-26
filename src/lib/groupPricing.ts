import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PricingResponse } from "../types";
import type { UserGroupOption } from "./api";
import { isSvipGroup } from "./membership";

export const GROUP_PRICING_MAX_AGE_MS = 5 * 60 * 1000;

export interface GroupPricingSnapshot {
  groupRatio: Record<string, number>;
  baseBeforeDiscount: Record<string, number>;
  usableGroup: Record<string, string>;
  loadedAt: number | null;
}

export function emptyGroupPricing(): GroupPricingSnapshot {
  return { groupRatio: {}, baseBeforeDiscount: {}, usableGroup: {}, loadedAt: null };
}

type GroupRates = Pick<PricingResponse, "success" | "group_ratio" | "svip_group_ratio" | "usable_group">;

// Keep the comparison separate from the account's effective rates. A live pair
// from /self/groups takes precedence over the potentially cached price list.
export function groupPickerRates(access: UserGroupOption[], pricing: GroupRates | null) {
  const fallback = pricing?.success ? pricing : null;
  const current = new Map<string, number>();
  const previews = new Map<string, number>();
  const memberRates = { ...fallback?.svip_group_ratio };
  for (const { name, ratio, svip_ratio } of access) {
    const live = typeof ratio === "number" && Number.isFinite(ratio) && ratio > 0;
    const rate = live ? ratio : fallback?.group_ratio?.[name];
    if (typeof rate !== "number" || !Number.isFinite(rate) || rate <= 0) continue;
    current.set(name, rate);
    // The live ratio already accounts for membership, even for an SVIP wallet.
    if (live) delete memberRates[name];
    const offer = live ? svip_ratio : fallback?.svip_group_ratio?.[name];
    if (typeof offer === "number" && Number.isFinite(offer) && offer > 0 && offer < rate) {
      previews.set(name, offer);
    }
  }
  return {
    rates: {
      success: true,
      group_ratio: Object.fromEntries(current),
      svip_group_ratio: memberRates,
      usable_group: fallback?.usable_group ?? {},
    },
    previews,
  };
}

export function createGroupPricing(
  pricing: GroupRates | null,
  now = Date.now(),
  walletGroup?: string | null,
): GroupPricingSnapshot {
  if (!pricing?.success || !Number.isFinite(now)) return emptyGroupPricing();
  const groupRatio: Record<string, number> = {};
  const baseBeforeDiscount: Record<string, number> = {};
  const ratios = isSvipGroup(walletGroup)
    ? { ...pricing.group_ratio, ...pricing.svip_group_ratio }
    : pricing.group_ratio ?? {};
  for (const [group, ratio] of Object.entries(ratios)) {
    if (typeof ratio === "number" && Number.isFinite(ratio) && ratio > 0) {
      groupRatio[group] = ratio;
      const base = pricing.group_ratio?.[group];
      if (Number.isFinite(base) && base > ratio) baseBeforeDiscount[group] = base;
    }
  }
  return {
    groupRatio,
    baseBeforeDiscount,
    usableGroup: pricing.usable_group || {},
    loadedAt: Object.keys(groupRatio).length > 0 ? now : null,
  };
}

// 钱包和价格表可能先后到达。只保留费率字段，分组变化时本地重算，不延长原有有效期。
export function useGroupPricing(walletGroup?: string | null) {
  const [source, setSource] = useState<{ rates: GroupRates; loadedAt: number } | null>(null);
  const current = useRef<GroupPricingSnapshot | null>(null);
  const pricingInfo = useMemo(() => source
    ? createGroupPricing(source.rates, source.loadedAt, walletGroup)
    : emptyGroupPricing(), [source, walletGroup]);

  const setPricing = useCallback((pricing: GroupRates | null) => {
    current.current = null;
    if (!pricing?.success) return setSource(null);
    const { success, group_ratio, svip_group_ratio, usable_group } = pricing;
    setSource({ rates: { success, group_ratio, svip_group_ratio, usable_group }, loadedAt: Date.now() });
  }, []);

  useLayoutEffect(() => { current.current = pricingInfo; }, [pricingInfo]);
  useEffect(() => {
    if (!source) return;
    const timer = window.setTimeout(() => setPricing(null),
      Math.max(0, source.loadedAt + GROUP_PRICING_MAX_AGE_MS - Date.now()));
    return () => window.clearTimeout(timer);
  }, [source, setPricing]);

  // 在异步权限复核前后都检查，避免用先前会员身份确认的低费率提交。
  const checkSwitch = (group: string, confirmed: boolean) => pricingInfo !== current.current
    ? "费率已变化，请确认最新费率后再提交"
    : getGroupSwitchError(pricingInfo, group, confirmed);

  return { pricingInfo, setPricing, checkSwitch };
}

export function getValidGroupRatio(
  pricing: GroupPricingSnapshot,
  group: string,
  now = Date.now(),
): number | null {
  const ratio = pricing.groupRatio[group];
  const age = pricing.loadedAt === null ? NaN : now - pricing.loadedAt;
  if (
    !Number.isFinite(age) || age < 0 || age >= GROUP_PRICING_MAX_AGE_MS ||
    typeof ratio !== "number" || !Number.isFinite(ratio) || ratio <= 0
  ) return null;
  return ratio;
}

export function getGroupSwitchError(
  pricing: GroupPricingSnapshot,
  group: string,
  highRateConfirmed: boolean,
  now = Date.now(),
): string | null {
  const ratio = getValidGroupRatio(pricing, group, now);
  if (ratio === null) return "目标分组费率未知、正在刷新或已过期，请刷新费率后再提交";
  if (ratio >= 2 && !highRateConfirmed) return "高倍率通道需要显式确认后才能切换";
  return null;
}
