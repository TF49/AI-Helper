import React from "react";
import { ArrowUpRight, CheckCircle2, CircleAlert, CircleDashed, Download, Ellipsis, Layers, Loader2, RefreshCw, RotateCcw, Settings2 } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { cn } from "@/lib/utils";

import { TactileButton } from "@/components/ui/TactileButton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export type AgentStatusType = "installed" | "uninstalled" | "unconfigured";

/** 卡片上显示的模型类别。 */
export type ModelFamily = "国产" | "Claude" | "GPT";

export interface AgentCardItem {
  id: string;
  name: string;
  subtitle: string;
  category: "cli" | "desktop" | "ide";
  icon: React.ElementType;
  /**
   * installed = 已配置好模型；unconfigured = 软件已安装但未配置；
   * uninstalled = 软件未安装且没有配置。
   */
  status: AgentStatusType;
  toolKey?: "claude" | "chatgpt" | "cursor" | "workbuddy" | "acciowork" | "dsh";
  modelFamily: ModelFamily;
  /** 当前已配置的 API Key（若未配置为 null 或空） */
  configuredKey?: string | null;
  /** 当前已配置的模型名称（若未配置为 null 或空） */
  configuredModel?: string | null;
  /** 一并配置的模型总数（WorkBuddy 会写入分组下的全部模型）；只有一个时不填 */
  configuredModelCount?: number;
  /** 本机是否检测到这款软件（已卸载但留有配置时为 false） */
  appExists?: boolean;
  /** 软件当前是否正在运行 */
  running?: boolean;
  /** 「打开」按钮的文案；默认「打开 软件名」。打开方式容易误会时写明，例如「在终端里打开 …」 */
  openLabel?: string;
  /** 未安装时主按钮的文案；默认「去官网下载」，走应用内安装引导的软件用「查看安装方法」 */
  installLabel?: string;
  /** 未安装时代替默认说明的一句话（例如：装的是桌面版，而这里配置的是命令行版） */
  uninstalledNote?: string;
  /** 配置好之后，告诉用户去软件的哪里使用（可选） */
  doneHint?: string;
  /** 配置已保存、但还差一步才能用（例如本地连接服务没有就绪） */
  attention?: { text: string; actionLabel: string } | null;
  /**
   * 只做说明的卡片：这款软件装在电脑上，但 AI Helper 不能给它配置模型
   * （例如 Claude 桌面版）。卡片只显示一句说明和一个「打开」按钮，没有配置、测试、恢复
   */
  infoOnly?: { badge: string; text: string; openLabel: string };
}

/** 配置过程显示在分组窗口里，卡片只保留最近一次结果。 */
export type CardPhase = { kind: "done" | "failed"; text: string };

/**
 * 立体按压按钮尺寸：只通过参考实现定义的 CSS 变量调整（! 前缀保证覆盖默认的 48px 字号）。
 */
const tactileCompact =
  "![--button-font-size:12px] ![--button-padding-y:0.5em] ![--button-padding-x:1.25em]";
const tactilePrimary =
  "![--button-font-size:13px] ![--button-padding-y:0.7em] ![--button-padding-x:1.5em] " +
  "tall:![--button-font-size:14px] tall:![--button-padding-y:0.9em]";

interface AgentCardProps {
  agent: AgentCardItem;
  groupName?: string;
  index?: number;
  /** primary = 首屏主推的大卡；compact =「更多软件」里的小卡 */
  size?: "primary" | "compact" | "desk";
  detection?: "checking" | "unknown" | "present" | "missing";
  onRecheck?: () => void;
  phase?: CardPhase | null;
  /** 首页有其他任务在进行时禁用主操作 */
  disabled?: boolean;
  /** 正在打开或重新打开这款软件 */
  opening?: boolean;
  /** 正在恢复为官方 */
  restoring?: boolean;
  onConfigure: (agent: AgentCardItem) => void;
  onOpenApp: (agent: AgentCardItem) => void;
  onInstall: (agent: AgentCardItem) => void;
  onRestore: (agent: AgentCardItem) => void;
  onResolveAttention: (agent: AgentCardItem) => void;
  /** 打开这款软件的本地管理面板 */
  onOpenAdvanced?: (agent: AgentCardItem) => void;
}

interface CardView {
  badge: string;
  badgeDot: string;
  sentence: string;
  tone: "normal" | "good" | "warn";
  mainLabel: string;
  mainAction: "configure" | "open" | "install" | "attention";
  busy?: boolean;
}

function describe(
  agent: AgentCardItem,
  phase: CardPhase | null,
  opening: boolean,
): CardView {
  const configured = agent.status === "installed";
  const grey = "bg-slate-300 dark:bg-slate-600";
  const amber = "bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.5)]";
  const green = "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)]";

  if (agent.infoOnly) {
    return {
      badge: agent.infoOnly.badge,
      badgeDot: grey,
      sentence: agent.infoOnly.text,
      tone: "normal",
      mainLabel: opening ? "正在打开…" : agent.infoOnly.openLabel,
      mainAction: "open",
      busy: opening,
    };
  }
  if (phase?.kind === "failed") {
    return {
      badge: "配置失败",
      badgeDot: amber,
      sentence: phase.text,
      tone: "warn",
      mainLabel: "选择分组",
      mainAction: "configure",
    };
  }
  if (configured) {
    const count = agent.configuredModelCount ?? 0;
    const model = agent.configuredModel
      ? `「${agent.configuredModel}」${count > 1 ? `等 ${count} 个模型` : ""}`
      : "";
    if (agent.attention) {
      return {
        badge: "差一步",
        badgeDot: amber,
        sentence: agent.attention.text,
        tone: "warn",
        mainLabel: agent.attention.actionLabel,
        mainAction: "attention",
      };
    }
    if (agent.appExists === false) {
      return {
        badge: "未安装",
        badgeDot: grey,
        sentence: agent.uninstalledNote ?? `模型已配置好，但还没有安装 ${agent.name}`,
        tone: "normal",
        mainLabel: agent.installLabel ?? "去官网下载",
        mainAction: "install",
      };
    }
    const where = agent.doneHint ? `${agent.doneHint}` : "";
    const doneText = phase?.kind === "done" ? phase.text : null;
    return {
      badge: doneText ? "配置成功" : "已配置",
      badgeDot: green,
      sentence: doneText
        ? `${doneText}。${agent.running ? `重新打开 ${agent.name} 后生效` : where}`
        : agent.running
          ? `已配置好${model}。${where || `重新打开 ${agent.name} 后生效`}`
          : `已配置好${model}。${where}`,
      tone: "good",
      mainLabel: opening
        ? "正在打开…"
        : agent.running
          ? `重新打开 ${agent.name}`
          : (agent.openLabel ?? `打开 ${agent.name}`),
      mainAction: "open",
      busy: opening,
    };
  }
  if (agent.status === "unconfigured") {
    return {
      badge: "未配置",
      badgeDot: amber,
      sentence: `为 ${agent.name} 配置分组中的可用模型`,
      tone: "normal",
      mainLabel: "选择分组",
      mainAction: "configure",
    };
  }
  return {
    badge: "未安装",
    badgeDot: grey,
    sentence: agent.uninstalledNote ?? `还没有安装 ${agent.name}`,
    tone: "normal",
    mainLabel: agent.installLabel ?? "去官网下载",
    mainAction: "install",
  };
}

/** 只有被省略的名称才提供悬停和键盘焦点提示。 */
function DeskGroupName({ children }: { children: string }) {
  const label = React.useRef<HTMLElement>(null);
  const [clipped, setClipped] = React.useState(false);
  React.useLayoutEffect(() => {
    const el = label.current;
    if (!el) return;
    const measure = () => setClipped(el.scrollWidth > el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [children]);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <dd ref={label} className="desk-group" dir="auto" tabIndex={clipped ? 0 : undefined}>{children}</dd>
      </TooltipTrigger>
      {clipped && (
        <TooltipContent className="desk-popover desk-group-tip" sideOffset={6} collisionPadding={12}>
          <bdi>{children}</bdi>
        </TooltipContent>
      )}
    </Tooltip>
  );
}

/**
 * 首页软件卡片：一句状态、一个主按钮、少量次要操作（恢复为官方、切换分组、本地管理）。
 * 服务地址、密钥、端口等技术细节统一收在「本地管理」里。
 */
export const AgentCard: React.FC<AgentCardProps> = ({
  agent,
  groupName,
  index = 0,
  size = "compact",
  detection,
  onRecheck,
  phase = null,
  disabled = false,
  opening = false,
  restoring = false,
  onConfigure,
  onOpenApp,
  onInstall,
  onRestore,
  onResolveAttention,
  onOpenAdvanced,
}) => {
  const Icon = agent.icon;
  const isPrimary = size === "primary";
  const view = describe(agent, phase, opening);
  const configured = agent.status === "installed" && !agent.infoOnly;
  const runMain = () => {
    if (view.mainAction === "configure") onConfigure(agent);
    else if (view.mainAction === "open") onOpenApp(agent);
    else if (view.mainAction === "install") onInstall(agent);
    else if (view.mainAction === "attention") onResolveAttention(agent);
  };

  if (size === "desk") {
    const missing = detection === "missing";
    const uncertain = detection === "unknown" || detection === "checking";
    const failed = phase?.kind === "failed" || !!agent.attention;
    const state = uncertain ? "unknown" : missing ? "missing" : failed ? "attention" : configured ? "ready" : "pending";
    const badge = uncertain ? detection === "checking" ? "检测中" : "待检测"
      : missing ? "未安装" : failed ? view.badge : configured ? view.badge : "待配置";
    const StatusIcon = state === "ready" ? CheckCircle2
      : state === "attention" ? CircleAlert : state === "missing" ? Download : CircleDashed;
    const group = state === "ready" ? groupName : undefined;
    const modelCount = agent.configuredModelCount ?? 0;
    const detail = uncertain ? detection === "checking" ? "正在检查安装路径与配置…" : "未能确认软件状态，请重新检测。"
      : missing ? agent.uninstalledNote || (configured ? "已保留配置，安装后可继续使用。" : agent.subtitle)
      : failed || (phase && !group) ? view.sentence
      : configured ? agent.configuredModel
        ? `${agent.configuredModel}${modelCount > 1 ? ` 等 ${modelCount} 个模型` : ""}`
        : "已配置可用模型"
      : agent.subtitle;
    const mainLabel = restoring ? "正在恢复…" : uncertain ? "重新检测"
      : missing ? agent.installLabel ?? "去官网下载"
      : view.mainAction !== "open" || opening ? view.mainLabel
      : agent.running ? "重新打开" : agent.toolKey === "claude" ? "在终端打开" : "打开";
    const ActionIcon = opening || restoring ? Loader2 : uncertain ? RefreshCw : missing ? Download
      : view.mainAction === "open" ? ArrowUpRight : view.mainAction === "attention" ? RefreshCw : Layers;
    return (
      <article data-agent-card={agent.id} data-size="desk" data-state={state} className="desk-card">
        <div className="desk-card-head">
          <span className="desk-app-icon" aria-hidden="true"><Icon size={24} /></span>
          <h3>{agent.name}</h3>
          <span className="desk-badge" role="status"><StatusIcon size={13} />{badge}</span>
        </div>
        {group ? (
          <dl className="desk-config">
            <dt>分组</dt>
            <DeskGroupName>{group}</DeskGroupName>
            <dt>模型</dt>
            <dd title={detail} dir="auto">{detail}</dd>
          </dl>
        ) : <p className="desk-detail" title={detail}>{detail}</p>}
        <div className="desk-card-actions">
          <button className="desk-main" type="button" disabled={disabled || opening || restoring || detection === "checking"}
            onClick={uncertain ? onRecheck : missing ? () => onInstall(agent) : runMain}
            title={uncertain || missing ? mainLabel : agent.doneHint || view.mainLabel}>
            <ActionIcon size={15} className={opening || restoring ? "animate-spin" : ""} />{mainLabel}
          </button>
          {configured && !uncertain && (
            <>
              {!missing && phase?.kind !== "failed" && (
                <button type="button" className="desk-switch" disabled={disabled || restoring}
                  onClick={() => onConfigure(agent)}>切换分组</button>
              )}
              <Popover.Root>
                <Popover.Trigger asChild>
                  <button className="desk-more" type="button" disabled={disabled || restoring}
                    aria-label={`${agent.name} 更多操作`}><Ellipsis size={19} /></button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content align="end" sideOffset={6} collisionPadding={10}
                    className="desk-popover desk-menu" aria-label={`${agent.name} 操作`}>
                    {onOpenAdvanced && agent.toolKey && (
                      <Popover.Close asChild>
                        <button type="button" onClick={() => onOpenAdvanced(agent)}><Settings2 size={15} />本地管理</button>
                      </Popover.Close>
                    )}
                    <Popover.Close asChild>
                      <button type="button" disabled={disabled || restoring} onClick={() => onRestore(agent)}>
                        <RotateCcw size={15} />恢复为官方
                      </button>
                    </Popover.Close>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </>
          )}
        </div>
      </article>
    );
  }

  const linkClass =
    "text-[11px] tall:text-xs text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white underline-offset-2 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed disabled:no-underline transition-colors";

  return (
    <div
      data-agent-card={agent.id}
      data-size={size}
      className={cn(
        "group relative flex flex-col justify-between rounded-[20px] tall:rounded-[24px] transition-all duration-250 select-none h-full min-h-0",
        isPrimary ? "gap-3 p-4 tall:p-5" : "gap-2 p-3 tall:p-4",
        "bg-white/85 dark:bg-slate-900/80 backdrop-blur-xl",
        "border border-white/90 dark:border-white/10",
        "shadow-[0_4px_20px_rgba(0,0,0,0.025)] hover:shadow-[0_12px_32px_rgba(0,0,0,0.06)]",
        "overflow-hidden",
      )}
    >
      {/* ── 顶部：Logo + 名称 + 状态 ── */}
      <div className="agent-heading flex items-center gap-2.5 relative z-10 min-w-0">
        <div
          className={cn(
            "flex-shrink-0 rounded-xl tall:rounded-2xl flex items-center justify-center bg-slate-50 dark:bg-white/5 border border-slate-100/80 dark:border-white/5",
            isPrimary ? "w-11 h-11" : "w-8 h-8 tall:w-9 tall:h-9",
          )}
        >
          <Icon size={isPrimary ? 26 : 20} />
        </div>
        <div className="flex-1 min-w-0">
          <h3
            className={cn(
              "font-bold text-slate-900 dark:text-white tracking-tight truncate",
              isPrimary ? "text-base tall:text-[17px] leading-6" : "text-sm leading-5",
            )}
            title={agent.name}
          >
            {agent.name}
          </h3>
          <p className="text-[11px] tall:text-xs leading-4 text-slate-400 dark:text-slate-400 truncate">
            {agent.subtitle}
          </p>
        </div>
        <div className="flex items-center gap-1.5 flex-shrink-0 self-start pt-1 text-slate-400 dark:text-slate-400">
          <span className={cn("w-1.5 h-1.5 rounded-full flex-shrink-0", view.badgeDot)} />
          <span className="text-[11px] leading-4 whitespace-nowrap">{view.badge}</span>
        </div>
      </div>

      {/* ── 一句状态 ── */}
      <p
        role="status"
        className={cn(
          "relative z-10 leading-relaxed",
          isPrimary ? "text-[13px] tall:text-sm min-h-[2.75rem]" : "text-xs min-h-[2.25rem]",
          view.tone === "good" && "text-emerald-700 dark:text-emerald-400",
          view.tone === "warn" && "text-amber-700 dark:text-amber-400",
          view.tone === "normal" && "text-slate-600 dark:text-slate-300",
        )}
      >
        {view.sentence}
      </p>

      {/* ── 主按钮 + 次要操作 ── */}
      <div className="flex flex-col gap-2 relative z-10">
        <div className="flex items-center flex-wrap gap-x-3 gap-y-2">
          <TactileButton
            initial={{ scale: 0.92, opacity: 0.7 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{
              type: "spring",
              stiffness: 440,
              damping: 18,
              mass: 0.6,
              delay: index * 0.035,
            }}
            disabled={disabled || view.busy || restoring}
            onClick={(e) => {
              e.stopPropagation();
              runMain();
            }}
            icon={view.busy ? <Loader2 size="1em" className="animate-spin" /> : undefined}
            className={isPrimary ? tactilePrimary : tactileCompact}
            theme="clear"
            liquidGlass
          >
            {view.mainLabel}
          </TactileButton>

          {configured && (
            <>
              <button
                type="button"
                className={linkClass}
                disabled={disabled || restoring}
                onClick={() => onRestore(agent)}
              >
                {restoring ? "正在恢复…" : "恢复为官方"}
              </button>
              {phase?.kind !== "failed" && (
                <button
                  type="button"
                  className={linkClass}
                  disabled={disabled || restoring}
                  onClick={() => onConfigure(agent)}
                >
                  切换分组
                </button>
              )}
            </>
          )}
          {onOpenAdvanced && agent.toolKey && !agent.infoOnly && (
            <button type="button" className={linkClass} onClick={() => onOpenAdvanced(agent)}>
              本地管理
            </button>
          )}
        </div>

        {agent.toolKey === "workbuddy" && agent.status !== "uninstalled" ? (
          <p className="text-[11px] leading-4 text-slate-500 dark:text-slate-400">
            选定分组后会先备份，再替换全部自定义模型。
          </p>
        ) : isPrimary && agent.status === "unconfigured" && !phase && (
          <p className="text-[11px] leading-4 text-slate-400 dark:text-slate-500">
            自动核对本地设置，不消耗模型额度。
          </p>
        )}
      </div>
    </div>
  );
};
