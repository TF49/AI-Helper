import React from "react";

// 打包时由 vite.config.ts 写入；单独转译组件（如安全测试）时没有定义
declare const __APP_BUILD_TIME__: string | undefined;
declare const __APP_RELEASE_TAG__: string | undefined;

const buildTime = typeof __APP_BUILD_TIME__ === "string" ? __APP_BUILD_TIME__ : "";
const releaseTag = typeof __APP_RELEASE_TAG__ === "string" ? __APP_RELEASE_TAG__ : "";

/** 构建时间按本机时区显示，例如 2026-11-29 01:20 */
export function formatBuildTime(iso: string): string {
  const date = new Date(iso);
  if (!iso || Number.isNaN(date.getTime())) return "";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

/** 使用标题栏的空白区域，鼠标事件穿透到原生拖拽区。 */
export const BuildBadge: React.FC<{ appVersion: string }> = ({ appVersion }) => {
  const version = releaseTag || (appVersion && appVersion !== "..." ? `v${appVersion}` : "");
  const time = formatBuildTime(buildTime);
  if (!version && !time) return null;
  const label = [version, time && `${import.meta.env.DEV ? "开发版" : "构建于"} ${time}`]
    .filter(Boolean)
    .join(" · ");
  return (
    <div
      className="min-w-0 truncate pointer-events-none select-none font-mono text-[10px] text-slate-500 dark:text-gray-400"
      aria-label={`版本 ${label}`}
    >
      {label}
    </div>
  );
};
