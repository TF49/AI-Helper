// Only the account's own group identifies membership. Token and channel names can also contain "SVIP".
export function isSvipGroup(group?: string | null): boolean {
  return typeof group === "string" && group.trim().toLowerCase() === "svip";
}
