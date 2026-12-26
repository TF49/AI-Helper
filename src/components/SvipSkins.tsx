import { useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import {
  Check,
  ChevronDown,
  Crown,
  Monitor,
  Moon,
  Palette,
  Sun,
  X,
} from "lucide-react";
import { SVIP_SKINS, type SvipSkin } from "../lib/svipSkins";
import { BrandLogo } from "./BrandIcons";
import { useTheme } from "./theme-provider";

const standardModes = [
  { id: "light", label: "浅色", icon: Sun },
  { id: "dark", label: "深色", icon: Moon },
  { id: "system", label: "跟随系统", icon: Monitor },
] as const;

function SkinCard({ skin }: { skin: SvipSkin }) {
  return (
    <span className="skin-card" data-svip-skin={skin.id} aria-hidden="true">
      <span className="skin-brand">
        <BrandLogo size={20} alt="" /> BOB AI
      </span>
      <span className="skin-lettering">SVIP</span>
      <span className="skin-name">{skin.name}</span>
    </span>
  );
}

export function SkinGallery({ onSelect }: { onSelect?: () => void }) {
  const { skin, setSkin, isSvip, theme, setTheme } = useTheme();
  if (!isSvip) return null;
  return (
    <section className="skin-gallery" aria-label="会员外观">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Crown size={16} /> SVIP 会员皮肤
      </h2>
      <div className="skin-grid">
        {SVIP_SKINS.map((item) => (
          <button
            type="button"
            className="skin-option"
            key={item.id}
            aria-label={item.name}
            aria-pressed={skin === item}
            onClick={() => {
              setSkin(item);
              onSelect?.();
            }}
          >
            <SkinCard skin={item} />
            {skin === item && (
              <span className="skin-check">
                <Check size={13} strokeWidth={3} />
              </span>
            )}
          </button>
        ))}
      </div>
      <div className="skin-standard">
        <span>普通主题</span>
        {standardModes.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            aria-pressed={!skin && theme === id}
            onClick={() => {
              setTheme(id);
              onSelect?.();
            }}
          >
            <Icon size={13} />
            {label}
          </button>
        ))}
      </div>
      <p className="text-[11px] leading-relaxed text-slate-500 dark:text-gray-400">
        下次登录将自动使用上次选择的会员皮肤。
      </p>
    </section>
  );
}

export function SkinMenu({ hero = false }: { hero?: boolean }) {
  const [open, setOpen] = useState(false);
  const { skin, isSvip } = useTheme();
  if (!isSvip || (hero && !skin)) return null;
  const label = skin
    ? `当前皮肤为${skin.name}，切换 SVIP 皮肤`
    : "选择 SVIP 皮肤";
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={hero ? "skin-hero" : "skin-trigger"}
          aria-label={label}
          title={label}
        >
          {hero && skin ? (
            <>
              <SkinCard skin={skin} />
              <span className="skin-change">
                <Palette size={13} /> 换肤
              </span>
            </>
          ) : (
            <>
              <Crown size={14} />
              <span>SVIP</span>
              <ChevronDown size={12} />
            </>
          )}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="skin-popover"
          side={hero ? "left" : "bottom"}
          align={hero ? "start" : "end"}
          sideOffset={10}
          collisionPadding={12}
          aria-label="切换会员皮肤"
        >
          <Popover.Close className="skin-close" aria-label="关闭">
            <X size={16} />
          </Popover.Close>
          <SkinGallery onSelect={() => setOpen(false)} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
