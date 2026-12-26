import React, { useState, useEffect, useRef } from "react";
import { MousePointerClick, ShieldCheck, ChevronDown, Loader2, Users, RefreshCw, Layers, ScanLine } from "lucide-react";
import { toast } from "sonner";
import { hasManagedCodexConfig } from "../../types";
import { isValidGroup, type QuickTarget as ApplyTarget } from "../../lib/quickConfig";
import { readCardGroup } from "../../lib/useBoundTokenGroup";
import { detectedTargets, type ProductResult } from "../../lib/groupSetup";
import { CURSOR_RESTORE_NOTICE, isChatgptKeyRestoreWarning, isResetApplied, requireSavedConfig } from "../../lib/utils";
import { BrandHero } from "./BrandHero";
import { HomeBanner } from "./HomeBanner";
import { isAppleSiliconMacBuild } from "../../lib/platform";
import { isSvipGroup } from "../../lib/membership";
import "./desk-home.css";
import { AgentCard, type AgentCardItem, type CardPhase } from "./AgentCard";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { InitializationModal } from "../InitializationModal";
import {
  ClaudeIcon,
  ClaudeCliIcon,
  CodexCliIcon,
  CursorIcon,
  WorkbuddyIcon,
  AccioWorkIcon,
  DeepSeekHarnessIcon,
} from "../BrandIcons";
import {
  detectAllAppPaths,
  getClaudeConfig,
  getCodexConfig,
  getCursorConfig,
  getWorkbuddyConfig,
  getAccioConfig,
  getDshConfig,
  getUserTokens,
  startAccioBridge,
  startCursorBridge,
  getAccioBridgeStatus,
  checkAppProcessStatus,
  getCursorBridgeStatus,
  getCursorPatchStatus,
  patchCursorClient,
  restartTargetApp,
  openClaudeDesktop,
  openUrl,
  previewClientRestore,
  restoreClientToOfficial,
  updateTray,
  type ResetClient,
} from "../../lib/api";
import { useAuth } from "../../lib/useAuth";
import type { AgentTool } from "../../types";
import { dshBindingToolId, dshSavedTestModel } from "../../lib/dshQuickPayload";

/** 窗口重新聚焦后重新检测各软件状态的最短间隔 */
const FOCUS_REFRESH_MIN_INTERVAL_MS = 3000;

interface AgentMatrixLobbyProps {
  onSelectTool: (tool: AgentTool) => void;
  onOpenAccount: () => void;
  onOpenEnvironmentCheck: () => void;
  onOpenAppInstaller?: (appName: string) => void;
  /** 打开「加入社群」弹窗（QQ 群 / 微信群 / 抖音） */
  onOpenCommunity?: () => void;
}

// 缓存已探测到的客户端状态与配置，跨页面切换时直接复用，消除由于初始态不一致导致的异步闪烁
let cachedAgentsStatusMap: Record<string, AgentCardItem["status"]> | null = null;
let cachedAgentsConfigMap: Record<
  string,
  { key: string | null; model: string | null }
> | null = null;

let cachedClaudeDesktopInstalled = false;

// 首屏主推的两款软件；其余收在「更多软件」里
const PRIMARY_CARD_IDS = ["workbuddy-app", "accio-work"];

/**
 * Claude 桌面版（Claude App，里面带 Code 标签页）的说明卡，装了才显示，紧跟在命令行版后面。
 * 它和命令行版 Claude Code 是两款软件：这里仅配置命令行版，
 * 所以这张卡只说明这一点并提供「打开」，不配置、不测试、不恢复，也不放进 agents
 * （不计入已配置数量、托盘状态和「批量选择分组」）。
 */
const CLAUDE_DESKTOP_CARD: AgentCardItem = {
  id: "claude-desktop",
  name: "Claude App",
  subtitle: "桌面版 · 里面带 Code 标签页",
  category: "desktop",
  icon: ClaudeIcon,
  status: "unconfigured",
  modelFamily: "Claude",
  infoOnly: {
    badge: "桌面版",
    text: "这里保存的模型设置用于命令行版 Claude Code。你可以打开 Claude App 继续使用它现有的设置。",
    openLabel: "打开 Claude App",
  },
};

/** 配置成功或测试通过的结果在卡片上停留多久 */
const DONE_PHASE_MS = 60_000;
const MORE_EXPANDED_KEY = "ai_helper_more_apps_expanded";
const LAST_CONFIGURED_KEY = "ai_helper_last_configured_card";

// 卡片 → 后端恢复模块的客户端名称
const RESET_CLIENT_BY_CARD: Record<string, ResetClient> = {
  "claude-cli": "Claude Code",
  "codex-cli": "Codex / ChatGPT",
  "cursor-ide": "Cursor",
  "workbuddy-app": "WorkBuddy",
  "accio-work": "Accio Work",
  "dsh-app": "DeepSeek Harness",
};

// 未安装时在默认浏览器里打开的官网下载页（Claude Code 是命令行工具，打开官方安装指南）
const OFFICIAL_DOWNLOAD_URL: Record<string, string> = {
  "workbuddy-app": "https://www.workbuddy.cn/",
  "accio-work": "https://www.accio.com/work",
  "cursor-ide": "https://cursor.com/download",
  "codex-cli": "https://chatgpt.com/download/",
  "dsh-app": "https://www.deepseek.com/zh/download/",
  "claude-cli": "https://code.claude.com/docs/zh-CN/quickstart",
};

// 恢复为官方时，确认框里用一句话说清楚会清理什么、保留什么
const RESTORE_SUMMARY: Record<string, string> = {
  "workbuddy-app": "会优先恢复首次配置前的备份，之前的自定义模型也可能恢复。没有备份时只移除 AI Helper 管理的模型。",
  "accio-work":
    "会停止本地连接服务，并删除 AI Helper 为它保存的设置。Accio Work 的账号、会话和技能不受影响。",
  "cursor-ide":
    `会停止本地连接服务，并删除 AI Helper 为 Cursor 保存的设置。${CURSOR_RESTORE_NOTICE}`,
  "claude-cli": "会还原服务地址、认证和模型，保留其他偏好。如需重新登录，请使用 /login。",
  "codex-cli":
    "会还原服务商、密钥和模型，保留账号、会话和项目。如需重新登录，请使用 ChatGPT 账号。",
  "dsh-app": "会移除 AI Helper 管理的模型路由和密钥，官方账号和你自建的路由会保留。",
};

function readLastConfiguredCard(): string | null {
  try {
    return localStorage.getItem(LAST_CONFIGURED_KEY);
  } catch {
    return null;
  }
}

// ChatGPT 桌面端与 Codex CLI 共用 ~/.codex/config.toml。

type RestartTarget =
  | "claude"
  | "codex"
  | "chatgpt"
  | "cursor"
  | "workbuddy"
  | "acciowork"
  | "dsh";

const APPLY_TARGET_BY_CARD: Record<string, ApplyTarget> = {
  "claude-cli": "claude",
  "codex-cli": "chatgpt",
  "cursor-ide": "cursor",
  "workbuddy-app": "workbuddy",
  "accio-work": "acciowork",
  "dsh-app": "dsh",
};

const RESTART_TARGET_BY_CARD: Record<string, RestartTarget> = {
  "claude-cli": "claude",
  // ChatGPT 桌面端与 Codex 合为一张卡：装了桌面端就打开桌面端，否则打开命令行
  "codex-cli": "codex",
  "cursor-ide": "cursor",
  "workbuddy-app": "workbuddy",
  "accio-work": "acciowork",
  "dsh-app": "dsh",
};

export const AgentMatrixLobby: React.FC<AgentMatrixLobbyProps> = ({
  onSelectTool,
  onOpenAccount,
  onOpenEnvironmentCheck,
  onOpenAppInstaller,
  onOpenCommunity,
}) => {
  const [openingAgentId, setOpeningAgentId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  // 每张卡片当前任务（分组配置）的进度：进行中 / 失败待处理 / 刚成功
  const [cardPhase, setCardPhase] = useState<Record<string, CardPhase | undefined>>({});
  const chatgptAppExistsRef = useRef(false);
  const [confirm, setConfirm] = useState<{
    title: string;
    body: string;
    note?: string;
    confirmLabel: string;
    run: () => void;
  } | null>(null);
  // null = 用户没有手动展开或收起过，按是否已有配置决定
  const [moreExpanded, setMoreExpanded] = useState<boolean | null>(() => {
    try {
      const saved = localStorage.getItem(MORE_EXPANDED_KEY);
      return saved === null ? null : saved === "true";
    } catch {
      return null;
    }
  });

  // 电脑上是否装了 Claude 桌面版：装了就在命令行版后面多显示一张说明卡
  const [claudeDesktopInstalled, setClaudeDesktopInstalled] = useState(
    cachedClaudeDesktopInstalled,
  );

  const [installedTargets, setInstalledTargets] = useState<ApplyTarget[]>([]);
  const [setupTargets, setSetupTargets] = useState<ApplyTarget[]>([]);
  const { authState, authSessionGeneration, wallet } = useAuth();
  const showDashboard = isAppleSiliconMacBuild ||
    (authState.is_logged_in && !!authState.user && isSvipGroup(wallet?.group));
  // 区分「没有安装」和「检测未完成」。本地残留的模型配置不能证明仍然安装着客户端。
  const [unchecked, setUnchecked] = useState<ApplyTarget[] | null>(null);
  const [scanning, setScanning] = useState(true);
  // 防止重复点击并发写入；会话切换或卸载后不再写入本地绑定记录
  const actionInFlight = useRef(false);
  const mountedRef = useRef(true);
  const refreshIdRef = useRef(0);
  const observedSessionRef = useRef(authSessionGeneration);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (observedSessionRef.current === authSessionGeneration) return;
    observedSessionRef.current = authSessionGeneration;
    setCardPhase({});
  }, [authSessionGeneration]);

  // 首页软件卡片：WorkBuddy 与 Accio Work 是首屏主卡，其余收在「更多软件」
  const [agents, setAgents] = useState<AgentCardItem[]>(() => [
    {
      id: "workbuddy-app",
      name: "WorkBuddy",
      subtitle: "腾讯的办公 AI 助手",
      category: "desktop",
      icon: WorkbuddyIcon,
      status: cachedAgentsStatusMap?.["workbuddy-app"] ?? "unconfigured",
      toolKey: "workbuddy",
      modelFamily: "国产",
      doneHint: "在输入框的模型列表里，从自定义模型分组选它",
      configuredKey: cachedAgentsConfigMap?.["workbuddy-app"]?.key ?? null,
      configuredModel: cachedAgentsConfigMap?.["workbuddy-app"]?.model ?? null,
    },
    {
      id: "accio-work",
      name: "Accio Work",
      subtitle: "阿里国际站的跨境生意助手",
      category: "desktop",
      icon: AccioWorkIcon,
      status: cachedAgentsStatusMap?.["accio-work"] ?? "unconfigured",
      toolKey: "acciowork",
      modelFamily: "国产",
      doneHint: "要用国产模型，请从这里打开 Accio Work",
      configuredKey: cachedAgentsConfigMap?.["accio-work"]?.key ?? null,
      configuredModel: cachedAgentsConfigMap?.["accio-work"]?.model ?? null,
    },
    {
      id: "claude-cli",
      installLabel: "查看安装指南",
      // 这张卡是命令行版，和 Claude 桌面版（Claude App）是两款软件。卡片标题很窄、
      // 长名字会被截断，所以把「命令行版」放在副标题开头，并让按钮写明「在终端里打开」
      name: "Claude Code",
      subtitle: "命令行版 · 在「终端」里运行",
      openLabel: "在终端里打开 Claude Code",
      category: "cli",
      icon: ClaudeCliIcon,
      status: cachedAgentsStatusMap?.["claude-cli"] ?? "unconfigured",
      toolKey: "claude",
      modelFamily: "Claude",
      configuredKey: cachedAgentsConfigMap?.["claude-cli"]?.key ?? null,
      configuredModel: cachedAgentsConfigMap?.["claude-cli"]?.model ?? null,
    },
    {
      id: "codex-cli",
      name: "ChatGPT",
      subtitle: "桌面端与 Codex CLI",
      category: "desktop",
      icon: CodexCliIcon,
      status: cachedAgentsStatusMap?.["codex-cli"] ?? "unconfigured",
      toolKey: "chatgpt",
      modelFamily: "GPT",
      configuredKey: cachedAgentsConfigMap?.["codex-cli"]?.key ?? null,
      configuredModel: cachedAgentsConfigMap?.["codex-cli"]?.model ?? null,
    },
    {
      id: "cursor-ide",
      name: "Cursor",
      subtitle: "AI 代码编辑器",
      category: "ide",
      icon: CursorIcon,
      status: cachedAgentsStatusMap?.["cursor-ide"] ?? "unconfigured",
      toolKey: "cursor",
      modelFamily: "Claude",
      configuredKey: cachedAgentsConfigMap?.["cursor-ide"]?.key ?? null,
      configuredModel: cachedAgentsConfigMap?.["cursor-ide"]?.model ?? null,
    },
    {
      id: "dsh-app",
      name: "DeepSeek Harness",
      subtitle: "DeepSeek 的桌面工作台",
      category: "desktop",
      icon: DeepSeekHarnessIcon,
      status: cachedAgentsStatusMap?.["dsh-app"] ?? "unconfigured",
      toolKey: "dsh",
      modelFamily: "国产",
      configuredKey: cachedAgentsConfigMap?.["dsh-app"]?.key ?? null,
      configuredModel: cachedAgentsConfigMap?.["dsh-app"]?.model ?? null,
    },
  ]);

  const userId = authState.is_logged_in ? authState.user?.id : undefined;
  const [cardGroups, setCardGroups] = useState<{
    userId: number;
    session: number;
    names: Map<string, string>;
  }>();
  useEffect(() => {
    if (!isAppleSiliconMacBuild) return;
    const configured = agents.flatMap(agent => {
      const target = APPLY_TARGET_BY_CARD[agent.id];
      return agent.status === "installed" && agent.configuredKey && unchecked &&
        installedTargets.includes(target) && !unchecked.includes(target)
        ? [{ key: agent.configuredKey, toolId: dshBindingToolId(target) }] : [];
    });
    if (!userId || !configured.length) {
      setCardGroups(undefined);
      return;
    }
    let current = true;
    // 使用账号缓存，分组跟随实际配置。同一个密钥可能被多款软件共用。
    void getUserTokens(true).catch(() => null).then(async list => {
      if (!current) return;
      const tokens = list?.filter(token => token.user_id == null || token.user_id === userId) ?? null;
      const names = new Map<string, string>();
      await Promise.all(configured.map(async ({ key, toolId }) => {
        const group = await readCardGroup(userId, toolId, key, tokens).catch(() => null);
        if (isValidGroup(group)) names.set(key, group);
      }));
      if (current) setCardGroups({ userId, session: authSessionGeneration, names });
    });
    return () => { current = false; };
  }, [agents, installedTargets, unchecked, userId, authSessionGeneration]);

  // 把已配置软件的状态同步到系统托盘菜单；登录状态变化时托盘也会重新读一次余额。
  // 用拼好的字符串做依赖，状态没变就不重复调用
  const trayKey = JSON.stringify([
    authState.is_logged_in,
    agents
      .filter((agent) => agent.status === "installed")
      .map((agent) => [
        agent.name,
        agent.attention
          ? "差一步，打开窗口处理"
          : agent.appExists === false
            ? "已配置，软件未安装"
            : "已配置",
      ]),
  ]);
  useEffect(() => {
    const [, rows] = JSON.parse(trayKey) as [boolean, [string, string][]];
    void updateTray(rows.map(([name, status]) => ({ name, status }))).catch(() => {});
  }, [trayKey]);

  // 初始化探测各个真实本地 AI 工具的安装与配置状态
  // 手动修复连接后检查桥接状态。配置写入后的两轮复核由 applyGroup 负责。
  const refreshAgentStatuses = async (savedTarget?: "cursor" | "acciowork"): Promise<string[]> => {
    const refreshId = ++refreshIdRef.current;
    setScanning(true);
    try {
      const [
        allPathsRes,
        claudeCfgRes,
        codexCfgRes,
        cursorCfgRes,
        workbuddyCfgRes,
        accioCfgRes,
        dshCfgRes,
      ] = await Promise.allSettled([
        detectAllAppPaths(),
        getClaudeConfig(),
        getCodexConfig(),
        getCursorConfig(),
        getWorkbuddyConfig(),
        getAccioConfig(),
        getDshConfig(),
      ]);

      const pathMap: Record<string, { exists: boolean; path: string; running: boolean }> = {};
      if (allPathsRes.status === "fulfilled" && Array.isArray(allPathsRes.value)) {
        for (const p of allPathsRes.value) {
          pathMap[p.app_type] = { exists: p.exists, path: p.path, running: Boolean(p.is_running) };
        }
      }
      const isRunning = (appType: string) => Boolean(pathMap[appType]?.running);
      const claudeCfg = claudeCfgRes.status === "fulfilled" ? claudeCfgRes.value : null;
      const codexCfg = codexCfgRes.status === "fulfilled" ? codexCfgRes.value : null;
      const cursorCfg = cursorCfgRes.status === "fulfilled" ? cursorCfgRes.value : null;
      const workbuddyCfg = workbuddyCfgRes.status === "fulfilled" ? workbuddyCfgRes.value : null;
      const accioCfg = accioCfgRes.status === "fulfilled" ? accioCfgRes.value : null;
      const dshCfg = dshCfgRes.status === "fulfilled" ? dshCfgRes.value : null;
      if (savedTarget) {
        const config = savedTarget === "cursor" ? cursorCfgRes : accioCfgRes;
        if (config.status === "rejected") throw config.reason;
        requireSavedConfig(config.value);
      }

      // 配置已保存、但本地连接没有就绪时，卡片如实提示并给出重试入口，
      // 不能只显示「已配置」。读不到状态时不下结论。
      let cursorAttention: AgentCardItem["attention"] = null;
      if (cursorCfg?.api_key?.trim()) {
        const [bridge, patch] = await Promise.all([
          getCursorBridgeStatus().catch((error) => {
            if (savedTarget === "cursor") throw error;
            return null;
          }),
          getCursorPatchStatus(cursorCfg.cursor_path || undefined).catch((error) => {
            if (savedTarget === "cursor") throw error;
            return null;
          }),
        ]);
        if (savedTarget === "cursor" && (!bridge || !patch?.is_installed || !patch.core_files_readable)) {
          throw new Error(patch?.message || "无法确认 Cursor 的连接状态");
        }
        if (bridge && patch?.is_installed && (
          !bridge.is_running || !patch.is_patched ||
          (bridge.port && patch.current_bridge_target !== `http://127.0.0.1:${bridge.port}`)
        )) {
          cursorAttention = {
            text: "模型已保存，但 Cursor 的连接还没有就绪",
            actionLabel: "重试连接",
          };
        }
      }
      let accioAttention: AgentCardItem["attention"] = null;
      if (accioCfg?.api_key?.trim() && (savedTarget === "acciowork" || pathMap["acciowork"]?.exists)) {
        const bridge = savedTarget === "acciowork"
          ? await getAccioBridgeStatus()
          : await getAccioBridgeStatus().catch(() => null);
        if (savedTarget === "acciowork" && !bridge) throw new Error("无法确认 Accio Work 的连接状态");
        if (bridge && !bridge.is_running) {
          accioAttention = {
            text: "连接服务没有开着，Accio Work 暂时用不了国产模型",
            actionLabel: "重试连接",
          };
        }
      }

      const attention = [
        ...(cursorAttention ? ["cursor-ide"] : []),
        ...(accioAttention ? ["accio-work"] : []),
      ];
      if (!mountedRef.current || refreshId !== refreshIdRef.current) return attention;
      const detected = allPathsRes.status === "fulfilled" && Array.isArray(allPathsRes.value)
        ? detectedTargets(allPathsRes.value) : [];
      const configs = { workbuddy: workbuddyCfgRes, acciowork: accioCfgRes, claude: claudeCfgRes,
        chatgpt: codexCfgRes, cursor: cursorCfgRes, dsh: dshCfgRes };
      setUnchecked(Object.values(APPLY_TARGET_BY_CARD).filter(target => {
        if (detected.includes(target)) return configs[target].status === "rejected";
        return !pathMap[target] || (target === "chatgpt" && !pathMap.codex);
      }));
      setInstalledTargets(detected);
      if (allPathsRes.status === "fulfilled") {
        cachedClaudeDesktopInstalled = Boolean(pathMap["claude_desktop"]?.exists);
        setClaudeDesktopInstalled(cachedClaudeDesktopInstalled);
      }
      chatgptAppExistsRef.current = Boolean(pathMap["chatgpt"]?.exists);
      setAgents((prev) => {
        const next = prev.map((item) => {
          if (item.id === "claude-cli") {
            const hasKey = Boolean(claudeCfg?.api_key && claudeCfg.api_key.trim());
            // 能不能打开只看命令行版本身：留有配置文件不代表装了软件
            const canOpen = Boolean(pathMap["claude"]?.exists || claudeCfg?.app_path);
            // 只装了 Claude 桌面版：这里写入的设置对它不生效，命令行版要另外安装，
            // 所以既不显示「打开」，也不引导去配置
            const desktopOnly = !canOpen && Boolean(pathMap["claude_desktop"]?.exists);
            const exists = canOpen || (!desktopOnly && Boolean(claudeCfg?.is_installed));
            return {
              ...item,
              status: (hasKey ? "installed" : exists ? "unconfigured" : "uninstalled") as AgentCardItem["status"],
              appExists: canOpen,
              uninstalledNote: desktopOnly
                ? hasKey
                  ? "模型已配置好，但 Claude 桌面版用不上，需要另外安装命令行版"
                  : "你装的是 Claude 桌面版，这里配置的是命令行版，需要另外安装"
                : undefined,
              running: isRunning("claude"),
              configuredKey: claudeCfg?.api_key?.trim() || null,
              configuredModel: claudeCfg?.model?.trim() || null,
            };
          }
          if (item.id === "codex-cli") {
            // ChatGPT 桌面端与 Codex 命令行共用同一份 Codex 配置，合为一张卡
            const configured = hasManagedCodexConfig(codexCfg);
            const canOpen = Boolean(
              pathMap["chatgpt"]?.exists || pathMap["codex"]?.exists || codexCfg?.app_path,
            );
            const exists = canOpen || Boolean(codexCfg?.is_installed);
            const cliOnly = !pathMap["chatgpt"]?.exists && Boolean(pathMap["codex"]?.exists);
            return {
              ...item,
              name: cliOnly ? "Codex CLI" : "ChatGPT",
              subtitle: cliOnly ? "与 ChatGPT 共用配置" : "桌面端与 Codex CLI",
              status: (configured ? "installed" : exists ? "unconfigured" : "uninstalled") as AgentCardItem["status"],
              appExists: canOpen,
              running: isRunning(pathMap["chatgpt"]?.exists ? "chatgpt" : "codex"),
              configuredKey: configured ? codexCfg!.api_key.trim() : null,
              configuredModel: configured ? codexCfg!.model.trim() : null,
            };
          }
          if (item.id === "cursor-ide") {
            const hasKey = Boolean(cursorCfg?.api_key && cursorCfg.api_key.trim());
            const exists = Boolean(pathMap["cursor"]?.exists || cursorCfg?.is_installed);
            return {
              ...item,
              status: (hasKey ? "installed" : exists ? "unconfigured" : "uninstalled") as AgentCardItem["status"],
              appExists: exists,
              running: isRunning("cursor"),
              attention: cursorAttention,
              configuredKey: cursorCfg?.api_key?.trim() || null,
              configuredModel: cursorCfg?.model?.trim() || null,
            };
          }
          if (item.id === "workbuddy-app") {
            const hasKey = Boolean(workbuddyCfg?.api_key && workbuddyCfg.api_key.trim());
            const canOpen = Boolean(pathMap["workbuddy"]?.exists || workbuddyCfg?.app_path);
            const exists = canOpen || Boolean(workbuddyCfg?.config_exists);
            const wbModel =
              workbuddyCfg?.model?.trim() ||
              workbuddyCfg?.configured_models?.[0]?.name ||
              workbuddyCfg?.configured_models?.[0]?.id ||
              null;
            return {
              ...item,
              status: (hasKey ? "installed" : exists ? "unconfigured" : "uninstalled") as AgentCardItem["status"],
              appExists: canOpen,
              running: isRunning("workbuddy"),
              // 与当前模型同一服务地址的条目数，即 AI Helper 一并写入的模型数
              configuredModelCount: (() => {
                const models = workbuddyCfg?.configured_models ?? [];
                const current = models.find((m) => m.id === wbModel || m.name === wbModel);
                if (!current?.url) return undefined;
                return models.filter((m) => m.url === current.url).length;
              })(),
              configuredKey: workbuddyCfg?.api_key?.trim() || null,
              configuredModel: wbModel,
            };
          }
          if (item.id === "accio-work") {
            const hasKey = Boolean(accioCfg?.api_key && accioCfg.api_key.trim());
            const exists = Boolean(pathMap["acciowork"]?.exists);
            return {
              ...item,
              status: (hasKey ? "installed" : exists ? "unconfigured" : "uninstalled") as AgentCardItem["status"],
              appExists: exists,
              running: isRunning("acciowork"),
              attention: accioAttention,
              configuredKey: accioCfg?.api_key?.trim() || null,
              configuredModel: accioCfg?.model?.trim() || null,
            };
          }
          if (item.id === "dsh-app") {
            const selected = dshSavedTestModel(dshCfg);
            const canOpen = Boolean(pathMap["dsh"]?.exists || dshCfg?.app_path);
            const exists = canOpen || Boolean(dshCfg?.is_installed);
            return {
              ...item,
              status: (selected
                ? "installed"
                : exists
                  ? "unconfigured"
                  : "uninstalled") as AgentCardItem["status"],
              appExists: canOpen,
              running: isRunning("dsh"),
              configuredKey: selected?.route.api_key.trim() || null,
              configuredModel: selected?.model || null,
            };
          }
          return item;
        });

        // 写入缓存供跨视图切页秒级无感复用
        const map: Record<string, AgentCardItem["status"]> = {};
        const configMap: Record<string, { key: string | null; model: string | null }> = {};
        for (const it of next) {
          map[it.id] = it.status;
          configMap[it.id] = {
            key: it.configuredKey ?? null,
            model: it.configuredModel ?? null,
          };
        }
        cachedAgentsStatusMap = map;
        cachedAgentsConfigMap = configMap;

        return next;
      });
      return attention;
    } catch (e) {
      if (savedTarget) throw e;
      if (mountedRef.current && refreshId === refreshIdRef.current) {
        setUnchecked(Object.values(APPLY_TARGET_BY_CARD));
        setInstalledTargets([]);
      }
      console.warn("探测软件状态异常:", e);
      return [];
    } finally {
      if (mountedRef.current && refreshId === refreshIdRef.current) setScanning(false);
    }
  };

  useEffect(() => {
    void refreshAgentStatuses();

    // 监听窗口聚焦与外部 Token 同步事件，实时对齐已配置参数。
    // 来回切换窗口时 focus 会连续触发：上一轮还没结束或刚结束不久就不再重扫。
    let focusRefreshRunning = false;
    let lastFocusRefreshAt = 0;
    const handleFocus = () => {
      const now = Date.now();
      if (focusRefreshRunning || now - lastFocusRefreshAt < FOCUS_REFRESH_MIN_INTERVAL_MS) return;
      focusRefreshRunning = true;
      lastFocusRefreshAt = now;
      void refreshAgentStatuses().finally(() => {
        focusRefreshRunning = false;
      });
    };
    const handleSync = () => {
      void refreshAgentStatuses();
    };
    window.addEventListener("focus", handleFocus);
    window.addEventListener("ai_helper_sync_all_tokens", handleSync);
    if (isAppleSiliconMacBuild) window.addEventListener("ai_helper_group_updated", handleSync);

    return () => {
      window.removeEventListener("focus", handleFocus);
      window.removeEventListener("ai_helper_sync_all_tokens", handleSync);
      if (isAppleSiliconMacBuild) window.removeEventListener("ai_helper_group_updated", handleSync);
    };
  }, []);

  const handleCardAction = (agent: AgentCardItem) => {
    if (actionInFlight.current || setupTargets.length) return;
    const target = APPLY_TARGET_BY_CARD[agent.id];
    if (target) setSetupTargets([target]);
  };

  const handleFinished = (results: ProductResult[], group: string) => {
    if (!mountedRef.current) return;
    const updates: Record<string, CardPhase> = {};
    for (const result of results) {
      const card = agents.find(agent => APPLY_TARGET_BY_CARD[agent.id] === result.target);
      if (!card) continue;
      updates[card.id] = result.ok
        ? { kind: "done", text: isAppleSiliconMacBuild ? result.message : `${group} · ${result.message}` }
        : { kind: "failed", text: result.message };
      if (result.ok && results.length === 1) {
        try { localStorage.setItem(LAST_CONFIGURED_KEY, card.id); } catch { /* optional */ }
      }
    }
    setCardPhase(prev => ({ ...prev, ...updates }));
    // 成功项会触发凭据同步事件，全失败时也刷新可能已写入的本地文件。
    if (!results.some(item => item.ok)) void refreshAgentStatuses();
    window.setTimeout(() => {
      if (!mountedRef.current) return;
      setCardPhase(prev => {
        const next = { ...prev };
        for (const [id, phase] of Object.entries(updates)) {
          if (phase.kind === "done" && next[id] === phase) delete next[id];
        }
        return next;
      });
    }, DONE_PHASE_MS);
  };

  /** 这张卡片实际会打开的程序：合并卡装了桌面端就开桌面端，否则开命令行。 */
  const restartTargetFor = (agent: AgentCardItem): RestartTarget | undefined =>
    agent.id === "codex-cli"
      ? chatgptAppExistsRef.current
        ? "chatgpt"
        : "codex"
      : RESTART_TARGET_BY_CARD[agent.id];

  /** 打开（或重新打开）这款软件，不影响其他软件。 */
  const openApp = async (agent: AgentCardItem, appType: RestartTarget) => {
    if (openingAgentId || actionInFlight.current) return;

    actionInFlight.current = true;
    setOpeningAgentId(agent.id);
    try {
      let customPath: string | undefined;
      if (agent.id === "cursor-ide") {
        const cfg = await getCursorConfig();
        // cfg.app_path 是安装根目录，并非可执行文件；未手动指定时交给后端解析
        customPath = cfg.cursor_path || undefined;
        if (cfg.api_key.trim()) {
          const port = await startCursorBridge(cfg.bridge_port);
          // 连接服务若曾自动换端口，打开前同步实际地址
          const patch = await getCursorPatchStatus(customPath);
          if (patch.is_patched && patch.current_bridge_target !== `http://127.0.0.1:${port}`) {
            await patchCursorClient(customPath, port);
          }
        }
      } else if (agent.id === "accio-work") {
        const cfg = await getAccioConfig();
        if (cfg.api_key.trim()) await startAccioBridge(cfg.bridge_port);
      }

      const result = await restartTargetApp(appType, customPath);
      if (isChatgptKeyRestoreWarning(result)) toast.warning(result);
      else toast.success(`已打开 ${agent.name}`);
    } catch (error) {
      console.warn(`打开 ${agent.name} 失败`, error);
      toast.error(`${agent.name} 没能打开`, { description: String(error) });
    } finally {
      actionInFlight.current = false;
      if (mountedRef.current) {
        setOpeningAgentId(null);
        void refreshAgentStatuses();
      }
    }
  };

  /** 打开 Claude 桌面版：只打开或调到前台，从不关闭它，所以不需要确认。 */
  const openClaudeDesktopApp = async (agent: AgentCardItem) => {
    if (openingAgentId || actionInFlight.current) return;
    actionInFlight.current = true;
    setOpeningAgentId(agent.id);
    try {
      await openClaudeDesktop();
      toast.success(`已打开 ${agent.name}`);
    } catch (error) {
      console.warn(`打开 ${agent.name} 失败`, error);
      toast.error(`${agent.name} 没能打开`, { description: String(error) });
    } finally {
      actionInFlight.current = false;
      if (mountedRef.current) {
        setOpeningAgentId(null);
        void refreshAgentStatuses();
      }
    }
  };

  /** 软件正开着时，重新打开会先关闭它：先让用户确认，避免丢失手头的工作。 */
  const handleOpenApp = async (agent: AgentCardItem) => {
    if (agent.id === CLAUDE_DESKTOP_CARD.id) {
      void openClaudeDesktopApp(agent);
      return;
    }
    const appType = restartTargetFor(agent);
    if (!appType || openingAgentId || actionInFlight.current) return;
    // 卡片上的运行状态可能已过期（只在窗口聚焦后刷新），点击时现查一次；
    // 查的是实际会被重启的那个程序（合并卡可能是桌面端，也可能是命令行）
    const running = await checkAppProcessStatus(appType).catch(() => Boolean(agent.running));
    if (!mountedRef.current) return;
    if (!running) {
      void openApp(agent, appType);
      return;
    }
    const label =
      agent.id === "codex-cli" ? (appType === "chatgpt" ? "ChatGPT 桌面端" : "Codex") : agent.name;
    setConfirm({
      title: `重新打开 ${label}？`,
      body: `会先关闭正在运行的 ${label}，再重新打开。请先保存手头的工作。`,
      confirmLabel: "重新打开",
      run: () => void openApp(agent, appType),
    });
  };

  /** 未安装：主推软件直接去官网下载，其余沿用应用内的安装引导。 */
  const handleInstall = async (agent: AgentCardItem) => {
    const url = OFFICIAL_DOWNLOAD_URL[agent.id];
    if (url) {
      const opened = await openUrl(url).catch(() => false);
      if (!opened) {
        toast.error("没能打开浏览器", { description: `请手动访问 ${url}` });
      }
      return;
    }
    if (agent.id === "codex-cli" && onOpenAppInstaller) {
      onOpenAppInstaller("chatgpt");
    } else if (agent.toolKey) {
      onSelectTool(agent.toolKey);
    } else {
      onOpenEnvironmentCheck();
    }
  };

  /** 配置已保存、但本地连接没有就绪：重新启动连接服务并接入。 */
  const handleResolveAttention = async (agent: AgentCardItem) => {
    if (actionInFlight.current) return;
    actionInFlight.current = true;
    setOpeningAgentId(agent.id);
    try {
      if (agent.id === "cursor-ide") {
        const cfg = await getCursorConfig();
        const port = await startCursorBridge(cfg.bridge_port);
        await patchCursorClient(cfg.cursor_path || undefined, port);
      } else if (agent.id === "accio-work") {
        const cfg = await getAccioConfig();
        await startAccioBridge(cfg.bridge_port);
      }
      const attention = await refreshAgentStatuses(agent.id === "cursor-ide" ? "cursor" : "acciowork");
      if (attention.includes(agent.id)) throw new Error("重新检查后，客户端仍未连接到本地服务");
      toast.success(`${agent.name} 的连接已就绪`);
    } catch (error) {
      toast.error(`${agent.name} 还是没连上`, { description: String(error) });
      if (mountedRef.current) void refreshAgentStatuses();
    } finally {
      actionInFlight.current = false;
      if (mountedRef.current) setOpeningAgentId(null);
    }
  };

  /** 只把这一款软件恢复为官方。先预览，再让用户确认一次。 */
  const restoreToOfficial = async (agent: AgentCardItem, client: ResetClient) => {
    // 恢复与配置不能并发：两者都会改同一款软件的设置
    if (restoringId || actionInFlight.current || setupTargets.length) return;
    actionInFlight.current = true;
    setRestoringId(agent.id);
    try {
      const result = await restoreClientToOfficial(client);
      const outcome = result.clients.find((item) => item.client === client);
      if (outcome?.status === "skipped") {
        toast.info(`${agent.name} 未执行恢复`, { description: outcome.message });
      } else if (!outcome || !isResetApplied(outcome.status)) {
        toast.error(`${agent.name} 没能恢复为官方`, {
          description: outcome?.message || "没有收到有效的恢复结果，请重新检查配置。",
        });
      } else {
        if (!result.warnings.length) {
          toast.success(`${agent.name} 配置已恢复并核对`, { description: outcome.message });
        }
        // 失败或跳过时，保留本地记录的密钥绑定，方便检查和重试。
        try {
          localStorage.removeItem(
            `bound_token_${dshBindingToolId(APPLY_TARGET_BY_CARD[agent.id])}`,
          );
        } catch {}
      }
      for (const warning of result.warnings.slice(0, 2)) {
        toast.warning(warning);
      }
    } catch (error) {
      toast.error(`${agent.name} 没能恢复为官方`, { description: String(error) });
    } finally {
      actionInFlight.current = false;
      if (mountedRef.current) {
        setRestoringId(null);
        setCardPhase((prev) => ({ ...prev, [agent.id]: undefined }));
        void refreshAgentStatuses();
      }
    }
  };

  const handleRestore = async (agent: AgentCardItem) => {
    const client = RESET_CLIENT_BY_CARD[agent.id];
    if (!client || restoringId || actionInFlight.current || setupTargets.length) return;
    let note: string | undefined;
    // 预览期间占住操作标记，避免此时又点了「选择分组」
    actionInFlight.current = true;
    try {
      const preview = await previewClientRestore(client);
      const plan = preview.clients.find((item) => item.client === client);
      note = plan?.reason;
    } catch (error) {
      toast.error("没能检查要恢复的内容", { description: String(error) });
      return;
    } finally {
      actionInFlight.current = false;
    }
    if (!mountedRef.current) return;
    setConfirm({
      title: `把 ${agent.name} 恢复为官方？`,
      body: RESTORE_SUMMARY[agent.id] ?? "会移除 AI Helper 为它写入的设置。",
      note,
      confirmLabel: "恢复为官方",
      run: () => void restoreToOfficial(agent, client),
    });
  };


  const handleConfigureAll = () => {
    if (actionInFlight.current || setupTargets.length) return;
    if (!installedTargets.length) {
      toast.warning("没有检测到已安装的软件，已打开电脑环境检查");
      onOpenEnvironmentCheck();
      return;
    }
    setSetupTargets(installedTargets);
  };

  const configuredCount = agents.filter((a) => a.status === "installed").length;
  const isBusy = setupTargets.length > 0 || openingAgentId !== null || restoringId !== null;

  // 主卡排序：本机已安装的在前；都已安装时，最近配置过的在前
  const lastConfigured = readLastConfiguredCard();
  const rank = (agent: AgentCardItem) =>
    (agent.appExists ? 0 : 2) + (agent.id === lastConfigured ? 0 : 1);
  const primaryAgents = agents
    .filter((agent) => PRIMARY_CARD_IDS.includes(agent.id))
    .sort((a, b) => rank(a) - rank(b));
  const moreAgents = agents
    .filter((agent) => !PRIMARY_CARD_IDS.includes(agent.id))
    // 装了 Claude 桌面版时，把它的说明卡放在命令行版旁边，两者一眼就能分清
    .flatMap((agent) =>
      agent.id === "claude-cli" && claudeDesktopInstalled ? [agent, CLAUDE_DESKTOP_CARD] : [agent],
    );
  // 「更多软件」默认全部展开；用户手动收起后记住这个选择
  const moreOpen = moreExpanded ?? true;

  const openAdvanced = (target: AgentCardItem) => {
    if (target.toolKey) onSelectTool(target.toolKey);
  };

  const renderCard = (agent: AgentCardItem, idx: number, size: "primary" | "compact" | "desk") => (
    <AgentCard
      key={agent.id}
      agent={agent}
      groupName={cardGroups && cardGroups.userId === userId && cardGroups.session === authSessionGeneration
        && agent.configuredKey ? cardGroups.names.get(agent.configuredKey) : undefined}
      index={idx}
      size={size}
      detection={size !== "desk" ? undefined : !unchecked ? "checking"
        : unchecked.includes(APPLY_TARGET_BY_CARD[agent.id]) ? "unknown"
        : installedTargets.includes(APPLY_TARGET_BY_CARD[agent.id]) ? "present" : "missing"}
      onRecheck={() => void refreshAgentStatuses()}
      phase={cardPhase[agent.id] ?? null}
      disabled={isBusy || (size === "desk" && scanning)}
      opening={openingAgentId === agent.id}
      restoring={restoringId === agent.id}
      onConfigure={(target) => void handleCardAction(target)}
      onOpenApp={(target) => void handleOpenApp(target)}
      onInstall={(target) => void handleInstall(target)}
      onRestore={(target) => void handleRestore(target)}
      onResolveAttention={(target) => void handleResolveAttention(target)}
      onOpenAdvanced={agent.status === "installed" && !isBusy ? openAdvanced : undefined}
    />
  );

  const readyCount = agents.filter(agent => agent.status === "installed" &&
    installedTargets.includes(APPLY_TARGET_BY_CARD[agent.id]) &&
    !unchecked?.includes(APPLY_TARGET_BY_CARD[agent.id]) && !agent.attention &&
    cardPhase[agent.id]?.kind !== "failed").length;
  const needsCheck = !!unchecked?.length;

  return (
    <div className={showDashboard ? "agent-lobby desk-home" : "agent-lobby w-full h-full flex items-start [@media(min-width:900px)]:items-center justify-center min-h-0 select-none py-1 lg:py-2 px-1 sm:px-2 overflow-x-hidden overflow-y-auto"}>
      {showDashboard ? (
        <div className="desk-content" data-mac={isAppleSiliconMacBuild || undefined}>
          <HomeBanner key={authSessionGeneration} onOpenAccount={onOpenAccount} />
          <div className="desk-tools">
            <h2>软件接入</h2>
            <span className="desk-count" role="status">
              {scanning ? "检测中…" : needsCheck ? `${unchecked?.length} 款待检测`
                : `已安装 ${installedTargets.length} 款 · 已配置 ${readyCount} 款`}
            </span>
            <button type="button" className="desk-refresh" onClick={() => void refreshAgentStatuses()}
              title="重新检测软件" aria-label="重新检测软件" disabled={scanning || isBusy}>
              <RefreshCw size={15} className={scanning ? "animate-spin" : ""} />
            </button>
            <div className="desk-actions">
              <button type="button" className="desk-env" onClick={onOpenEnvironmentCheck}>
                <ScanLine size={16} />检查环境
              </button>
              <button type="button" className="desk-batch" onClick={handleConfigureAll}
                disabled={isBusy || scanning || needsCheck || !installedTargets.length}
                title={installedTargets.includes("workbuddy")
                  ? "仅配置已安装的软件。WorkBuddy 会先备份，再替换全部自定义模型。"
                  : "选择一个分组，配置所有已安装的软件"}>
                <Layers size={16} />一键配置所有软件
              </button>
            </div>
          </div>
          <div className="desk-grid">
            {agents.map((agent, idx) => renderCard(agent, idx, "desk"))}
          </div>
          <div className="desk-note">
            <ShieldCheck size={16} />
            <span>{needsCheck ? "部分软件状态未确认，请重新检测后再批量配置。"
              : !scanning && !installedTargets.length ? "未检测到已安装的软件。请先安装软件，或在「检查环境」中指定路径。"
              : "一键配置仅应用于已安装的软件。选择分组后自动写入并核对配置。"}</span>
            {claudeDesktopInstalled && (
              <button type="button" onClick={() => void handleOpenApp(CLAUDE_DESKTOP_CARD)}
                title={CLAUDE_DESKTOP_CARD.infoOnly?.text} disabled={isBusy}>打开 Claude App</button>
            )}
            {onOpenCommunity && <button type="button" onClick={onOpenCommunity}><Users size={14} />加入社群</button>}
          </div>
        </div>
      ) : (
      <div className="w-full [@media(min-width:900px)]:h-full max-w-[1360px] 2xl:max-w-[1480px] [@media(min-width:900px)]:max-h-[860px] flex flex-col [@media(min-width:900px)]:flex-row items-stretch gap-5 [@media(min-width:900px)_and_(max-width:1023px)]:gap-4 lg:gap-6 xl:gap-8 min-h-0 mx-auto">
        {/* ──── 左侧：一句话说明这款工具做什么 ──── */}
        <div className="w-full [@media(min-width:900px)_and_(max-width:1023px)]:w-[300px] lg:w-[380px] xl:w-[410px] 2xl:w-[440px] flex-shrink-0 flex flex-col justify-between gap-4 [@media(min-width:900px)]:h-full py-1.5 lg:py-2.5 select-none">
          <div className="flex flex-col space-y-3.5 xl:space-y-4">
            <BrandHero />

            <div className="space-y-1 xl:space-y-1.5">
              <h1 className="text-2xl lg:text-[27px] xl:text-[29px] font-extrabold text-slate-900 dark:text-white tracking-tight leading-snug">
                你想在哪个软件里用模型？
              </h1>
              <p className="text-xs xl:text-[13px] text-slate-500 dark:text-slate-400 leading-relaxed">
                选好分组，AI Helper 会自动匹配模型、写入设置，并复核本地配置。
              </p>
            </div>

            {/* 窗口高度 ≤ 640px 时隐藏这两张说明卡片，把空间让给卡片区 */}
            <div className="space-y-2.5 xl:space-y-3 pt-1 [@media(max-height:640px)]:hidden">
              <div className="flex items-center gap-3 p-3 xl:p-3.5 rounded-2xl bg-white/75 dark:bg-slate-900/60 backdrop-blur-md border border-white/90 dark:border-white/10 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
                <div className="w-8 h-8 xl:w-9 xl:h-9 rounded-xl bg-sky-50 dark:bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center flex-shrink-0">
                  <MousePointerClick size={17} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs xl:text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                    只需选择分组
                  </div>
                  <div className="text-[11px] xl:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    登录后自动读取你的 Bob API 可用分组
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 p-3 xl:p-3.5 rounded-2xl bg-white/75 dark:bg-slate-900/60 backdrop-blur-md border border-white/90 dark:border-white/10 shadow-[0_2px_12px_rgba(0,0,0,0.02)]">
                <div className="w-8 h-8 xl:w-9 xl:h-9 rounded-xl bg-purple-50 dark:bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center flex-shrink-0">
                  <ShieldCheck size={17} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-xs xl:text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                    随时可以恢复为官方
                  </div>
                  <div className="text-[11px] xl:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    修改前会先备份，每款软件都能单独恢复
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 社群入口：遇到问题时能直接找到人 */}
          {onOpenCommunity && (
            <button
              type="button"
              onClick={onOpenCommunity}
              className="flex items-center gap-3 p-3 xl:p-3.5 rounded-2xl bg-white/75 dark:bg-slate-900/60 backdrop-blur-md border border-white/90 dark:border-white/10 shadow-[0_2px_12px_rgba(0,0,0,0.02)] hover:border-emerald-300/70 dark:hover:border-emerald-400/30 text-left cursor-pointer transition-colors"
            >
              <span className="w-8 h-8 xl:w-9 xl:h-9 rounded-xl bg-emerald-50 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center flex-shrink-0">
                <Users size={17} />
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-xs xl:text-[13px] font-semibold text-slate-800 dark:text-slate-200">
                  加入社群
                </span>
                <span className="block text-[11px] xl:text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  找到我们的群，遇到问题来这里问
                </span>
              </span>
            </button>
          )}

          {/* 高级入口：批量配置与环境检查不再占据首页主操作 */}
          <div className="flex items-center justify-between gap-3 text-[11px] xl:text-xs text-slate-500 dark:text-slate-400 px-1 pt-3">
            <span>已配置 {configuredCount} 款软件</span>
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={handleConfigureAll}
                disabled={isBusy}
                title={installedTargets.includes("workbuddy")
                  ? "获取完整列表后会先备份，再替换 WorkBuddy 的全部自定义模型"
                  : undefined}
                className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                批量选择分组
              </button>
              <button
                type="button"
                onClick={onOpenEnvironmentCheck}
                className="hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-2 cursor-pointer"
              >
                检查电脑环境
              </button>
            </div>
          </div>
        </div>

        {/* ──── 右侧：两张主卡 + 「更多软件」 ──── */}
        {/* p-2/-m-2 为卡片阴影预留空间；放不下时卡片区自身纵向滚动，按钮不会被裁切 */}
        <div className="flex-1 min-w-0 min-h-0 p-2 -m-2 [@media(min-width:900px)]:overflow-y-auto flex flex-col gap-3.5 xl:gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 xl:gap-4 w-full">
            {primaryAgents.map((agent, idx) => renderCard(agent, idx, "primary"))}
          </div>

          <button
            type="button"
            aria-expanded={moreOpen}
            onClick={() => {
              const next = !moreOpen;
              setMoreExpanded(next);
              try {
                localStorage.setItem(MORE_EXPANDED_KEY, String(next));
              } catch {}
            }}
            className="flex items-center gap-1.5 self-start px-1 text-xs xl:text-[13px] font-semibold text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white cursor-pointer transition-colors"
          >
            <ChevronDown
              size={14}
              className={moreOpen ? "transition-transform" : "-rotate-90 transition-transform"}
            />
            <span>更多软件（{moreAgents.length}）</span>
          </button>

          {moreOpen && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 xl:gap-4 w-full">
              {moreAgents.map((agent, idx) =>
                renderCard(agent, idx + primaryAgents.length, "compact"),
              )}
            </div>
          )}
        </div>
      </div>

      )}

      {setupTargets.length > 0 && (
        <InitializationModal
          open
          targets={setupTargets}
          onClose={() => setSetupTargets([])}
          onFinish={handleFinished}
        />
      )}

      {/* ── 需要用户确认的两种操作：恢复为官方、重新打开正在运行的软件 ── */}
      <Dialog open={confirm !== null} onOpenChange={(open) => !open && setConfirm(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{confirm?.title}</DialogTitle>
            <DialogDescription className="pt-1 leading-relaxed">{confirm?.body}</DialogDescription>
          </DialogHeader>
          {confirm?.note && (
            <p className="text-xs text-amber-700 dark:text-amber-400 leading-relaxed">
              {confirm.note}
            </p>
          )}
          <DialogFooter className="gap-2">
            <button
              type="button"
              onClick={() => setConfirm(null)}
              className="px-4 py-2 rounded-full text-xs font-semibold border border-slate-200 dark:border-white/10 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer"
            >
              取消
            </button>
            <button
              type="button"
              onClick={() => {
                const run = confirm?.run;
                setConfirm(null);
                run?.();
              }}
              className="px-4 py-2 rounded-full text-xs font-semibold bg-[#111827] hover:bg-black text-white dark:bg-white dark:hover:bg-slate-100 dark:text-black cursor-pointer"
            >
              {confirm?.confirmLabel}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {openingAgentId && (
        <div className="sr-only" role="status">
          <Loader2 className="animate-spin" /> 正在打开软件
        </div>
      )}
    </div>
  );
};
