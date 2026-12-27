export const SVIP_SKINS = [
  { id: "obsidian", name: "曜石鎏金" },
  { id: "jade", name: "墨玉山水" },
  { id: "orbit", name: "午夜星轨" },
  { id: "deco", name: "绯红剧院" },
  { id: "prism", name: "紫曜晶棱" },
  { id: "carbon", name: "碳黑熔金" },
] as const;

export type SvipSkin = (typeof SVIP_SKINS)[number];

export function readSkin(key: string): SvipSkin {
  try {
    const id = window.localStorage.getItem(key);
    return SVIP_SKINS.find((skin) => skin.id === id) ?? SVIP_SKINS[0];
  } catch {
    return SVIP_SKINS[0];
  }
}
