// 仅按基础充值比例折算额度。分组与模型优惠由服务端结算，不能再乘一次折扣。
export const POINTS_PER_USD = 500_000;
export const USD_PER_CNY = 1;
export const BASE_RATE_LABEL = `¥1 = $${USD_PER_CNY}`;

export function quotaAmounts(points: number) {
  const usd = points / POINTS_PER_USD;
  return { usd, cny: usd / USD_PER_CNY };
}

export function isPlatformQuota(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

export function formatPlatformQuota(value: unknown): string {
  return isPlatformQuota(value) ? value.toLocaleString("zh-CN") : "未知";
}

export function sumPlatformQuota(values: unknown[]): number | null {
  let total = 0;
  for (const value of values) {
    if (!isPlatformQuota(value)) return null;
    total += value;
    if (!Number.isSafeInteger(total)) return null;
  }
  return total;
}

export function quotaUsageRatio(remaining: unknown, used: unknown): number | null {
  if (!isPlatformQuota(remaining) || !isPlatformQuota(used) || remaining < 0 || used < 0) return null;
  const total = remaining + used;
  return Number.isSafeInteger(total) && total > 0 ? used / total * 100 : null;
}
