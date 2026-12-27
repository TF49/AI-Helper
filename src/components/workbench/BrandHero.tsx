import React from "react";
import { HolographicBrandLogo } from "../react-bits/HolographicBrandLogo";
import { cn } from "@/lib/utils";

interface BrandHeroProps {
  className?: string;
}

/** 首页左上的品牌区：3D 全息交互 AI Helper 品牌图标。 */
export const BrandHero: React.FC<BrandHeroProps> = ({ className = "" }) => {
  return (
    <div
      className={cn(
        "relative flex flex-col items-start select-none w-full",
        className,
      )}
    >
      <div className="brand-stage relative w-full h-[215px] sm:h-[235px] xl:h-[255px] [@media(max-height:640px)]:h-[150px] pb-4 flex items-center justify-center">
        <HolographicBrandLogo
          size={156}
          className="brand-emblem [@media(max-height:640px)]:scale-[0.68] origin-center"
        />
      </div>

      <div className="brand-status flex items-center gap-2 pt-1 z-20">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-sky-50 dark:bg-sky-500/10 border border-sky-200/60 dark:border-sky-400/20 text-[10px] font-semibold text-sky-700 dark:text-sky-300">
          <span className="w-1.5 h-1.5 rounded-full bg-sky-500" />
          <span>AI Helper 已就绪</span>
        </div>
        <span className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
          · Bob API
        </span>
      </div>
    </div>
  );
};
