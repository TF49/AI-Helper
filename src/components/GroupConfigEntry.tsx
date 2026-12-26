import { Layers } from "lucide-react";

export interface GroupPanelProps {
  onSelectGroup?: () => void;
}

/** 所有新配置都交给工作区统一选择分组，维护页不接收也不传递旧密钥。 */
export function GroupConfigEntry({ onSelectGroup, empty = false }: GroupPanelProps & { empty?: boolean }) {
  const action = onSelectGroup ? (
    <button
      type="button"
      onClick={() => onSelectGroup()}
      className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-black px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200"
    >
      <Layers size={14} />
      选择分组
    </button>
  ) : (
    <span className="text-xs text-slate-500 dark:text-gray-400">请前往首页选择分组</span>
  );

  if (!empty) return action;
  return (
    <section className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-2xl border border-slate-200 bg-white/80 px-5 py-8 text-center dark:border-white/10 dark:bg-white/5">
      <h2 className="text-sm font-semibold text-slate-900 dark:text-white">选择分组开始配置</h2>
      <p className="text-xs leading-relaxed text-slate-500 dark:text-gray-400">
        登录 Bob API 后选择已开通的分组。AI Helper 会自动复用或创建该组的密钥，并获取可用模型。
      </p>
      {action}
    </section>
  );
}
