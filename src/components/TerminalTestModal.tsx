import { useEffect, useMemo, useRef, useState } from "react";
import {
  Terminal,
  Check,
  Copy,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Loader2,
  X,
  Clock,
  RotateCcw,
} from "lucide-react";
import {
  OpenAIIcon,
  ClaudeIcon,
  WorkbuddyIcon,
  AccioWorkIcon,
  CursorIcon,
  DeepSeekHarnessIcon,
} from "./BrandIcons";
import { toast } from "sonner";
import {
  getCredentialStatus,
  getPricingData,
  setCodexConfig,
  setClaudeConfig,
  setWorkbuddyConfig,
  setAccioConfig,
  setCursorConfig,
  setDshConfig,
  testCodexStream,
  testClaudeStream,
  testWorkbuddyStream,
  testAccioStream,
  testCursorStream,
  startAccioBridge,
  startCursorBridge,
  checkAppProcessStatus,
  restartTargetApp,
} from "../lib/api";
import type { WorkbuddySyncResult } from "../lib/api";
import { describeWorkbuddySync, syncWorkbuddyQuickModels } from "../lib/workbuddyQuick";
import { classifyTestFailure, type FailureFix } from "../lib/testFailure";
import type {
  ApiTestResult,
  TestStreamEvent,
  WorkbuddySavePayload,
  AccioConfig,
  CursorConfig,
  DshSavePayload,
} from "../types";
import { ButtonToLoaderToSuccess } from "./ui/ButtonToLoaderToSuccess";
import { runDshConnectivityTests } from "../lib/dshQuickPayload";
import { getGroupClientRestriction } from "../lib/groupRestrictions";
import { isMac } from "../lib/platform";
import { CLAUDE_MODEL_IN_CODEX_MESSAGE, isChatgptKeyRestoreWarning, isClaudeModel } from "../lib/utils";


export interface TerminalTestModalProps {
  open: boolean;
  onClose: () => void;
  type: "codex" | "claude" | "workbuddy" | "acciowork" | "cursor" | "dsh";
  url: string;
  apiKey: string;
  model: string;
  apiKeyGroup?: string | null;
  usableGroup?: Record<string, string> | null;
  workbuddyPayload?: WorkbuddySavePayload;
  /**
   * 弹窗做什么。"apply"（默认）：直接把配置写入软件，不发测试请求；
   * 写好后弹窗里可以再点「测试接口」。"test"：只发一次测试请求，不写任何配置
   */
  mode?: "apply" | "test";
  /**
   * 一键配置：传入时，把默认模型和这些模型一次写入 WorkBuddy
   * （不覆盖用户自己的同名模型，清掉过期的旧模型），结果交给 onWorkbuddySynced。
   */
  workbuddyExtraModels?: string[];
  workbuddyPrune?: boolean;
  workbuddyTestProtocol?: "responses" | "messages" | "chat-completions";
  onWorkbuddySynced?: (result: WorkbuddySyncResult) => void;
  accioPayload?: AccioConfig;
  cursorPayload?: CursorConfig;
  /** DeepSeek Harness：写入时一次写入全部分组路由；测试时逐个测试已启用的路由 */
  dshPayload?: DshSavePayload;
  /** mode 对应的那件事做成了：配置已写入，或接口测试通过 */
  onSuccess?: () => void | Promise<void>;
  /** mode 对应的那件事没做成：写入出错（未确认已保存），或接口测试未通过（配置没有改动） */
  onFailure?: (message: string, fix?: FailureFix) => void;
  /**
   * 安静模式：照常执行，但不渲染终端窗口，也不弹出提示。
   * 首页卡片用它在卡片内显示一句进度；切回 false 即可展开完整技术日志。
   */
  quiet?: boolean;
  isSessionCurrent?: () => boolean;
}

/** 弹窗当前在做的事：写入配置，或测试接口 */
type RunKind = "apply" | "test";

interface LogEntry {
  id: string;
  timestamp: string;
  level: "info" | "success" | "warn" | "error" | "response" | "dim";
  text: string;
}

export function TerminalTestModal(props: TerminalTestModalProps) {
  const { open, onClose, onSuccess, onFailure, onWorkbuddySynced, quiet = false, isSessionCurrent } = props;
  // 保存后的测试和重试都使用本次确认的配置，即使父面板已重新加载。
  const opening = useMemo(() => ({ props, closed: false, busy: false, runId: 0 }), [open]);
  const {
    type, url, apiKey, apiKeyGroup, usableGroup, model, mode = "apply", workbuddyPayload, workbuddyExtraModels,
    workbuddyPrune = true, workbuddyTestProtocol = "responses", accioPayload, cursorPayload, dshPayload,
  } = opening.props;
  // 写入和测试都是异步流程，期间父组件可能切换安静模式或更换回调，统一读取最新值
  const quietRef = useRef(quiet);
  const onFailureRef = useRef(onFailure);
  useEffect(() => {
    quietRef.current = quiet;
    onFailureRef.current = onFailure;
  });
  const [status, setStatus] = useState<"running" | "success" | "error">(
    "running",
  );
  const [activity, setActivity] = useState<RunKind>(mode);
  // 这次打开弹窗期间配置是否已经写入：之后再测试，无论结果如何都不影响已写入的配置
  const [applied, setApplied] = useState(false);
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [latency, setLatency] = useState<number | null>(null);
  const [statusCode, setStatusCode] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(null);

  // 重启与进程检测状态
  const [chatgptRunning, setChatgptRunning] = useState(false);
  const [codexRunning, setCodexRunning] = useState(false);
  const [claudeRunning, setClaudeRunning] = useState(false);
  const [workbuddyRunning, setWorkbuddyRunning] = useState(false);
  const [accioRunning, setAccioRunning] = useState(false);
  const [cursorRunning, setCursorRunning] = useState(false);
  const [dshRunning, setDshRunning] = useState(false);
  const [restartingTarget, setRestartingTarget] = useState<string | null>(null);
  const [showRestartCard, setShowRestartCard] = useState(false);

  const terminalRef = useRef<HTMLDivElement | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const hasStartedRef = useRef(false);
  // 父组件 onSuccess 的后续同步任务（如 Cursor 补丁挂接），重启前必须等待其完成
  const successTaskRef = useRef<Promise<void> | null>(null);
  // 重试共用同一次打开的配置。关闭再打开会产生新的对象，旧请求不能更新新弹窗。
  const latestOpening = useRef(opening);
  latestOpening.current = opening;
  const mounted = useRef(false);
  const isCurrent = () =>
    open && !opening.closed && opening === latestOpening.current && (isSessionCurrent?.() ?? true);
  const isVisible = () => mounted.current && isCurrent();
  // 首页切换页面后，已经发起的保存仍须完成该账号的后续同步。
  const canFinishApply = () => isCurrent() && (mounted.current || !!isSessionCurrent);
  // 用 ref 保存最新 onClose，避免倒计时 effect 因 onClose 引用变化被频繁重触发
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    mounted.current = true;
    const closeOnAccountChange = () => {
      if (open && opening === latestOpening.current) {
        opening.closed = true;
        onCloseRef.current();
      }
    };
    window.addEventListener("ai_helper_auth_changed", closeOnAccountChange);
    return () => {
      mounted.current = false;
      window.removeEventListener("ai_helper_auth_changed", closeOnAccountChange);
    };
  }, [open, opening]);

  const close = () => {
    opening.closed = true;
    onCloseRef.current();
  };

  const getNowTime = () => {
    const now = new Date();
    return now.toTimeString().split(" ")[0];
  };

  const addLog = (
    text: string,
    level: "info" | "success" | "warn" | "error" | "response" | "dim" = "info",
  ) => {
    if (!isVisible()) return;
    setLogs((prev) => [
      ...prev,
      {
        id: Math.random().toString(36).substring(2, 9),
        timestamp: getNowTime(),
        level,
        text,
      },
    ]);
  };

  // 自动滚动到终端底部
  useEffect(() => {
    if (terminalRef.current) {
      terminalRef.current.scrollTop = terminalRef.current.scrollHeight;
    }
  }, [logs, streamingText]);

  // 倒计时自动关闭逻辑
  useEffect(() => {
    if (countdown === null) return;
    if (countdown <= 0) {
      if (isVisible()) close();
      return;
    }
    countdownTimerRef.current = window.setTimeout(() => {
      setCountdown((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);

    return () => {
      if (countdownTimerRef.current) {
        clearTimeout(countdownTimerRef.current);
      }
    };
  }, [countdown]);

  const handleRestart = async (
    target: "chatgpt" | "codex" | "claude" | "workbuddy" | "acciowork" | "cursor" | "dsh",
  ) => {
    if (!isVisible() || opening.busy) return;
    opening.busy = true;
    setRestartingTarget(target);
    const targetName =
      target === "chatgpt"
        ? "ChatGPT 桌面客户端"
        : target === "codex"
          ? "Codex CLI"
          : target === "workbuddy"
            ? "WorkBuddy 客户端"
            : target === "acciowork"
              ? "Accio Work 客户端"
              : target === "cursor"
                ? "Cursor 客户端"
                : target === "dsh"
                  ? "DeepSeek Harness"
                  : "Claude Code CLI";

    // 用户已选择立即重启：停止自动关闭倒计时，避免重启进行中弹窗被卸载
    if (countdownTimerRef.current) {
      clearTimeout(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdown(null);

    addLog(`🚀 正在执行 ${targetName} 重启/拉起流程...`, "info");
    try {
      if (successTaskRef.current) {
        addLog(`⏳ 正在等待配置同步任务完成...`, "dim");
        await successTaskRef.current;
      }
      if (!isVisible()) return;
      const customPath =
        target === "cursor" ? cursorPayload?.cursor_path || undefined : undefined;
      const result = await restartTargetApp(target, customPath);
      if (!isVisible()) return;
      const restoreWarning = isChatgptKeyRestoreWarning(result);
      addLog(result, restoreWarning ? "warn" : "success");
      addLog(
        `💡 目标应用已拉起，您可以继续测试重启其他应用或点击下方“完成”退出`,
        "dim",
      );
      if (target === "chatgpt") setChatgptRunning(true);
      if (target === "codex") setCodexRunning(true);
      if (target === "claude") setClaudeRunning(true);
      if (target === "workbuddy") setWorkbuddyRunning(true);
      if (target === "acciowork") setAccioRunning(true);
      if (target === "cursor") setCursorRunning(true);
      if (target === "dsh") setDshRunning(true);
      if (restoreWarning) {
        toast.warning(result);
      } else {
        toast.success(`${targetName} 操作成功！`);
        setCountdown(5);
      }
    } catch (err) {
      if (!isVisible()) return;
      addLog(`❌ 重启失败: ${err}`, "error");
      toast.error(`重启失败: ${err}`);
      throw err;
    } finally {
      opening.busy = false;
      if (isVisible()) setRestartingTarget(null);
    }
  };

  const platformName =
    type === "codex"
      ? "ChatGPT (Codex)"
      : type === "workbuddy"
        ? "WorkBuddy"
        : type === "acciowork"
          ? "Accio Work"
          : type === "cursor"
            ? "Cursor IDE"
            : type === "dsh"
              ? "DeepSeek Harness"
              : "Claude Code";

  const describeProtocol = (): string => {
    // Accio Work 根据模型名前缀自动检测使用的协议（与 Rust 端 detect_accio_model_protocol 保持一致）
    const detectAccioProtocol = (m: string): string => {
      const lower = m.trim().toLowerCase();
      if (lower.startsWith("claude")) return "Anthropic Messages → Accio Gemini Bridge";
      const oaiPrefixes = ["gpt-4o", "gpt-4", "gpt-3.5", "gpt-5", "o1-", "o3-", "o4-", "codex-", "chatgpt-"];
      if (oaiPrefixes.some((p) => lower.startsWith(p))) return "OpenAI Responses → Accio Gemini Bridge";
      return "OpenAI Chat Completions → Accio Gemini Bridge";
    };
    return type === "codex"
      ? "OpenAI Responses Protocol"
      : type === "workbuddy"
        ? { responses: "OpenAI Responses", messages: "Anthropic Messages", "chat-completions": "OpenAI Chat Completions" }[workbuddyTestProtocol]
        : type === "acciowork"
          ? detectAccioProtocol(model)
          : type === "cursor"
            ? "Cursor Connect-RPC / OpenAI Bridge"
            : type === "dsh"
              ? "按分组协议逐个测试 (Anthropic / OpenAI Responses / Chat Completions)"
              : "Anthropic Messages Protocol";
  };

  /**
   * 发一次真实请求测试接口。只发请求，不写任何配置。
   * detail 是服务器返回的错误正文：后端只把它放在一行日志里，失败分类要用到它
   */
  const runConnectivityTest = async (isActive: () => boolean): Promise<{
    result: ApiTestResult;
    detail: string | null;
  }> => {
    const captured: { detail: string | null } = { detail: null };
    const handleEvent = (event: TestStreamEvent) => {
      if (!isActive()) return;
      if (event.type === "log") {
        addLog(event.data.text, event.data.level);
        if (event.data.text.startsWith("错误详情")) captured.detail = event.data.text;
      } else if (event.type === "chunk") {
        setStreamingText((prev) => prev + event.data.delta);
      } else if (event.type === "finish") {
        setLatency(event.data.latency_ms);
        if (event.data.status_code) {
          setStatusCode(event.data.status_code);
        }
      }
    };

    let result: ApiTestResult;
    if (type === "dsh") {
      // DeepSeek Harness：模型按协议落到哪几条路由就各测一次
      result = dshPayload
        ? await runDshConnectivityTests(
            dshPayload,
            handleEvent,
            (text, level) => addLog(text, level),
            isActive,
          )
        : { success: false, message: "缺少 DeepSeek Harness 配置载荷" };
    } else if (type === "codex") {
      result = await testCodexStream(url, apiKey.trim(), model.trim(), handleEvent);
    } else if (type === "workbuddy") {
      if (workbuddyPayload?.use_custom_protocol) {
        return { result: { success: false, message: "请在 WorkBuddy 中验证自定义协议" }, detail: null };
      }
      const runner = { responses: testCodexStream, messages: testClaudeStream, "chat-completions": testWorkbuddyStream }[workbuddyTestProtocol];
      result = await runner(url, apiKey.trim(), model.trim(), handleEvent);
    } else if (type === "acciowork") {
      result = await testAccioStream(url, apiKey.trim(), model.trim(), handleEvent);
    } else if (type === "cursor") {
      result = await testCursorStream(url, apiKey.trim(), model.trim(), handleEvent);
    } else {
      result = await testClaudeStream(url, apiKey.trim(), model.trim(), handleEvent);
    }

    if (!isActive()) return { result, detail: null };
    if (result.latencyMs !== undefined && result.latencyMs !== null) {
      setLatency(result.latencyMs);
    }
    if (result.statusCode !== undefined && result.statusCode !== null) {
      setStatusCode(result.statusCode);
    }
    return { result, detail: captured.detail };
  };

  const describeTestFailure = async (
    result: Parameters<typeof classifyTestFailure>[0],
    restrictionMessage?: string,
  ) => {
    const failure = classifyTestFailure(result);
    // 已明确的余额或订阅错误优先于分组限制提示，即便接口同样返回 403。
    if (failure.fix === "reconfigure" && restrictionMessage) return { text: restrictionMessage };
    if (failure.fix !== "topup" && failure.fix !== "reconfigure") return failure;
    // 首页的充值和重新配置都使用 Bob 账号，自带密钥应去它所属的服务处理。
    const key = type === "dsh" ? dshPayload?.api_key ?? apiKey : apiKey;
    const destination = type === "dsh" ? dshPayload?.base_url || url : url;
    const credential = await getCredentialStatus(key, destination).catch(() => null);
    if (credential?.authorized && credential.source === "managed") return failure;
    return {
      text: failure.fix === "topup"
        ? "服务商提示余额或额度不足。请在这把密钥所属的服务中核对额度，已保存的设置不受影响"
        : "服务商拒绝了这把密钥。请在高级设置中核对服务地址、密钥和模型权限，已保存的设置不受影响",
    };
  };

  /**
   * 把配置写进目标软件的本地文件，不发任何测试请求。
   * 有些模型只接受软件本身发来的请求，在这里测不通，所以写入不能以测试通过为前提。
   * 返回 false 表示账号会话已切换，写入中止
   */
  const writeConfig = async (): Promise<boolean> => {
    if (!canFinishApply()) return false;
    if (type === "codex") {
      addLog(`💾 正在备份并更新 ~/.codex/config.toml 与环境变量...`, "info");
      await setCodexConfig(url, apiKey.trim(), model.trim());
      addLog(`✓ 配置文件 ~/.codex/config.toml 已更新 (旧配置已备份至 .bak)`, "success");
      addLog(isMac()
        ? "✓ 密钥已存入钥匙串，登录任务会在下次登录时恢复 CUSTOM_OPENAI_API_KEY。请允许 AI Helper 后台运行，按 ⌘Q 退出 ChatGPT 后重新打开。"
        : "✓ CUSTOM_OPENAI_API_KEY 已更新，请完全退出客户端或终端后重新打开。", "success");
    } else if (type === "workbuddy") {
      addLog(
        `💾 正在将配置保存至本地 models.json (多模型拼接保存)...`,
        "info",
      );
      if (workbuddyPayload && workbuddyExtraModels) {
        const result = await syncWorkbuddyQuickModels(workbuddyPayload, workbuddyExtraModels, workbuddyPrune);
        addLog(`✓ ${describeWorkbuddySync(result)}`, "success");
        if (result.skipped.length > 0) {
          addLog(`  没有改动你自己配置的：${result.skipped.join("、")}`, "dim");
        }
        if (canFinishApply()) onWorkbuddySynced?.(result);
      } else if (workbuddyPayload) {
        await setWorkbuddyConfig(workbuddyPayload);
      } else {
        await setWorkbuddyConfig({
          url,
          api_key: apiKey.trim(),
          model: model.trim(),
          supports_tool_call: true,
          supports_images: true,
          supports_reasoning: true,
          only_reasoning: false,
          can_disable_thinking: true,
          use_custom_protocol: false,
          default_effort: null,
          supported_efforts: ["medium"],
          max_input_tokens: 262144,
          max_output_tokens: 32768,
        });
      }
      addLog(
        `✓ 配置文件 ~/.workbuddy/models.json 已成功写入 (支持多模型共存，自动双向兼容 ~/.workbuddy-ai)`,
        "success",
      );
      addLog(`💡 WorkBuddy 已通过内部热重载机制自动感知新模型`, "info");
    } else if (type === "acciowork") {
      addLog(`💾 正在将配置写入本地 ~/.ai-helper/accio_config.json...`, "info");
      const payload: AccioConfig = accioPayload || {
        base_url: url,
        api_key: apiKey.trim(),
        model: model.trim(),
        bridge_port: 8787,
        official_gateway: "https://phoenix-gw.alibaba.com",
        fallback_official: false,
        prevent_official_leak: true,
      };
      await setAccioConfig(payload);
      addLog(`✓ 配置文件 ~/.ai-helper/accio_config.json 已成功写入`, "success");
      addLog(`🔌 正在唤醒/刷新本地 Bridge 中继网关服务...`, "info");
      // 写入期间账号或会话可能已切换；过期会话不再启动 Bridge
      if (!canFinishApply()) return false;
      try {
        const port = await startAccioBridge(payload.bridge_port);
        addLog(`✓ 本地中继网关已就绪，监听于 http://127.0.0.1:${port}`, "success");
      } catch (bridgeErr) {
        addLog(`⚠️ Bridge 启动告警: ${bridgeErr}`, "warn");
      }
    } else if (type === "dsh") {
      if (!dshPayload) throw new Error("缺少 DeepSeek Harness 配置载荷");
      addLog(`💾 正在写入 DeepSeek Harness 配置档案与凭据 (与 DeepSeek Harness 共用写锁)...`, "info");
      const saved = await setDshConfig(dshPayload);
      addLog(
        `✓ 已写入 ~/.dsh/profiles/${saved.profile}/cordis.patch.yml (${dshPayload.models.length} 个模型，按协议分配到 aihelper-* 路由)`,
        "success",
      );
      addLog(
        `✓ 已写入 ~/.dsh/.credentials.yaml (仅 AIHELPER_* 密钥引用；DeepSeek 官方账号登录与官方 API Key 未改动)`,
        "success",
      );
      if (!dshPayload.default_model) {
        addLog(`💡 默认模型保持不变（未覆盖您选择的 DeepSeek 官方模型）`, "dim");
      }
    } else if (type === "cursor") {
      addLog(`💾 正在将配置写入本地 ~/.ai-helper/cursor_config.json...`, "info");
      const payload: CursorConfig = cursorPayload || {
        base_url: url.trim(),
        api_key: apiKey.trim(),
        model: model.trim() || "claude-3-7-sonnet",
        bridge_port: 8969,
        auto_start_bridge: true,
        cursor_path: null,
      };
      await setCursorConfig(payload);
      addLog(`✓ 配置文件 ~/.ai-helper/cursor_config.json 已成功写入`, "success");
      addLog(`🔌 正在唤醒/刷新本地 Cursor Connect-RPC Bridge 中继服务...`, "info");
      // 写入期间账号或会话可能已切换；过期会话不再启动 Bridge
      if (!canFinishApply()) return false;
      try {
        const port = await startCursorBridge(payload.bridge_port);
        addLog(`✓ 本地中继网关已就绪，监听于 http://127.0.0.1:${port}`, "success");
      } catch (bridgeErr) {
        addLog(`⚠️ Bridge 启动告警: ${bridgeErr}`, "warn");
      }
    } else {
      addLog(`💾 正在备份旧配置并纯净写入 ~/.claude/settings.json...`, "info");
      await setClaudeConfig(url, apiKey.trim(), model.trim());
      addLog(`✓ 配置文件 ~/.claude/settings.json 已清除旧内容并纯净写入 (旧配置已备份至 .bak)`, "success");
      addLog(
        `✓ Claude 代理环境变量与 Token 已更新`,
        "success",
      );
    }
    return canFinishApply();
  };

  /** 检查目标软件是否正在运行：运行中的软件要重启才会读到新配置 */
  const detectRunning = async (): Promise<boolean> => {
    addLog(`🔍 正在检查目标应用与 CLI 运行状态...`, "dim");
    let anyRunning = false;
    if (type === "codex") {
      const [gRun, xRun] = await Promise.all([
        checkAppProcessStatus("chatgpt").catch(() => false),
        checkAppProcessStatus("codex").catch(() => false),
      ]);
      if (!isVisible()) return false;
      setChatgptRunning(gRun);
      setCodexRunning(xRun);
      anyRunning = gRun || xRun;
      if (gRun) addLog(`💡 检测到 ChatGPT 桌面客户端正在运行中`, "info");
      if (xRun) addLog(`💡 检测到 Codex CLI 正在运行中`, "info");
      if (!gRun && !xRun)
        addLog(
          `💡 当前未检测到运行中的 ChatGPT 客户端或 Codex 进程`,
          "dim",
        );
    } else if (type === "workbuddy") {
      const wbRun = await checkAppProcessStatus("workbuddy").catch(
        () => false,
      );
      if (!isVisible()) return false;
      setWorkbuddyRunning(wbRun);
      anyRunning = wbRun;
      if (wbRun)
        addLog(
          `💡 检测到 WorkBuddy 正在运行中 (新模型已实时热重载)`,
          "info",
        );
      else addLog(`💡 当前未检测到运行中的 WorkBuddy 进程`, "dim");
    } else if (type === "acciowork") {
      const aRun = await checkAppProcessStatus("acciowork").catch(() => false);
      if (!isVisible()) return false;
      setAccioRunning(aRun);
      anyRunning = aRun;
      if (aRun) addLog(`💡 检测到 Accio Work 客户端正在运行中`, "info");
      else addLog(`💡 当前未检测到运行中的 Accio Work 进程`, "dim");
    } else if (type === "dsh") {
      const dRun = await checkAppProcessStatus("dsh").catch(() => false);
      if (!isVisible()) return false;
      setDshRunning(dRun);
      anyRunning = dRun;
      if (dRun)
        addLog(`💡 检测到 DeepSeek Harness 正在运行中，需重启后加载新的分组路由`, "warn");
      else addLog(`💡 当前未检测到运行中的 DeepSeek Harness 进程`, "dim");
    } else if (type === "cursor") {
      const curRun = await checkAppProcessStatus("cursor").catch(() => false);
      if (!isVisible()) return false;
      setCursorRunning(curRun);
      anyRunning = curRun;
      if (curRun) addLog(`💡 检测到 Cursor IDE 客户端正在运行中`, "info");
      else addLog(`💡 当前未检测到运行中的 Cursor 进程`, "dim");
    } else {
      const cRun = await checkAppProcessStatus("claude").catch(() => false);
      if (!isVisible()) return false;
      setClaudeRunning(cRun);
      anyRunning = cRun;
      if (cRun) addLog(`💡 检测到 Claude Code CLI 正在运行中`, "info");
      else addLog(`💡 当前未检测到运行中的 Claude Code 进程`, "dim");
    }
    return anyRunning;
  };

  /**
   * kind = "apply" 写入配置；kind = "test" 只测试接口。
   * followUp 表示配置刚在这个弹窗里写好、用户接着点了「测试接口」：
   * 这次测试的结果只显示在弹窗里，不再通知父组件，也不影响已写入的配置
   */
  const run = async (kind: RunKind, followUp = false) => {
    if (!isVisible() || opening.busy) return;
    opening.busy = true;
    const runId = ++opening.runId;
    const isActive = () => isVisible() && opening.busy && opening.runId === runId;
    // 后台写入可以跨页面继续，账号切换时则立即停止后续动作。
    const invalidate = () => { opening.closed = true; };
    window.addEventListener("ai_helper_auth_changed", invalidate);
    hasStartedRef.current = true;
    // 重置状态
    if (countdownTimerRef.current) {
      clearTimeout(countdownTimerRef.current);
      countdownTimerRef.current = null;
    }
    setCountdown(null);
    setStatus("running");
    setActivity(kind);
    setRestartingTarget(null);
    setStreamingText("");
    setLatency(null);
    setStatusCode(null);
    if (!followUp) {
      successTaskRef.current = null;
      setApplied(false);
      setShowRestartCard(false);
      setLogs([]);
    }
    const notifySuccess = () => {
      // 在所有本地状态更新完成后再通知父组件（避免父组件立即重渲染导致倒计时 effect 冲突）
      successTaskRef.current = Promise.resolve()
        .then(async () => {
          if (kind === "apply" ? canFinishApply() : isVisible()) await onSuccess?.();
        })
        .catch((e) => {
          console.warn("完成后的同步任务异常:", e);
        });
    };

    try {
      const invalidModel = type === "codex" && isClaudeModel(model);
      const tool = { toolId: type, toolName: platformName };
      let restriction = getGroupClientRestriction(apiKeyGroup, { ...tool, usableGroup });
      // 仅为未知限制的账号分组补查官网描述，手填密钥和已保存配置的测试无需查询账号。
      if (!invalidModel && apiKeyGroup && !restriction && !usableGroup) {
        const pricing = await getPricingData().catch(() => null);
        if (!isActive()) return;
        if (pricing?.success) {
          restriction = getGroupClientRestriction(apiKeyGroup, { ...tool, usableGroup: pricing.usable_group });
        }
      }
      const blocked = invalidModel
        ? CLAUDE_MODEL_IN_CODEX_MESSAGE
        : restriction && !restriction.isTargetCompatible ? restriction.message : null;
      if (blocked) {
        setStatus("error");
        addLog(blocked, "error");
        if (!quietRef.current) toast.error(blocked);
        if (!followUp) onFailureRef.current?.(blocked, invalidModel ? "change-model" : undefined);
        return;
      }
      if (restriction) addLog(restriction.message, "warn");
      if (kind === "apply") {
        addLog(`🚀 开始写入 ${platformName} 配置（不发送测试请求）...`, "info");
        addLog(`服务端点: ${url}`, "dim");
        addLog(`指定模型: ${model}`, "dim");

        if (!(await writeConfig())) return;
        const anyRunning = isVisible() && await detectRunning();
        if (!canFinishApply()) return;
        if (!isVisible()) {
          notifySuccess();
          return;
        }

        setApplied(true);
        if (!anyRunning) {
          // 当前未在运行客户端，无需强制重启，8秒后自动关闭
          setCountdown(8);
        }

        addLog(
          type === "workbuddy" && workbuddyPayload?.use_custom_protocol
            ? "配置已写入，请在 WorkBuddy 中验证自定义协议。"
            : "配置已写入。可以点「测试接口」验证模型，或在下方启动软件。",
          "info",
        );
        setStatus("success");
        setShowRestartCard(true);
        if (!quietRef.current) {
          toast.success(`${platformName} 配置已保存`);
        }
        notifySuccess();
        return;
      }

      addLog(`🧪 开始测试 ${platformName} 接口，已保存的配置不受影响。`, "info");
      addLog(`目标协议: ${describeProtocol()}`, "dim");
      addLog(`服务端点: ${url}`, "dim");
      addLog(`指定模型: ${model}`, "dim");

      const { result, detail } = await runConnectivityTest(isActive);
      if (!isActive()) return;

      if (result.success) {
        addLog(`✓ 接口测试通过，模型可以正常使用`, "success");
        setStatus("success");
        if (!quietRef.current) toast.success(`${platformName} 接口测试通过`);
        if (!followUp) notifySuccess();
      } else {
        const failure = await describeTestFailure({ ...result, detail }, restriction?.message);
        if (!isActive()) return;
        setStatus("error");
        addLog(`✗ 接口测试未通过。${failure.text}`, "error");
        if (!quietRef.current) {
          toast.error("接口测试未通过", { description: failure.text });
        }
        if (!followUp) onFailureRef.current?.(failure.text, failure.fix);
      }
    } catch (err) {
      if (!isActive()) return;
      const msg = err instanceof Error ? err.message : String(err);
      if (kind === "apply") {
        setStatus("error");
        addLog(`❌ 写入配置时发生异常: ${msg}`, "error");
        addLog(`✗ 未确认本地配置已保存，请重新读取配置后再试。`, "error");
        if (!quietRef.current) toast.error(`配置写入失败: ${msg}`);
        onFailureRef.current?.(msg);
      } else {
        const failure = await describeTestFailure({ message: msg });
        if (!isActive()) return;
        setStatus("error");
        addLog(`❌ 测试过程发生异常: ${msg}`, "error");
        addLog(`✗ 接口测试没有完成。${failure.text}`, "error");
        if (!quietRef.current) toast.error("接口测试未完成", { description: failure.text });
        if (!followUp) onFailureRef.current?.(failure.text, failure.fix);
      }
    } finally {
      opening.busy = false;
      window.removeEventListener("ai_helper_auth_changed", invalidate);
    }
  };

  useEffect(() => {
    if (open) {
      if (!hasStartedRef.current) {
        hasStartedRef.current = true;
        void run(mode);
      }
    } else {
      hasStartedRef.current = false;
      setShowRestartCard(false);
      setApplied(false);
      setCopied(false);
      setRestartingTarget(null);
      setCountdown(null);
      setLogs([]);
      setStreamingText("");
      setLatency(null);
      setStatusCode(null);
      if (countdownTimerRef.current) {
        clearTimeout(countdownTimerRef.current);
        countdownTimerRef.current = null;
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleCopyLogs = async () => {
    if (!isVisible()) return;
    try {
      const fullText = logs
        .map((l) => `[${l.timestamp}] [${l.level.toUpperCase()}] ${l.text}`)
        .join("\n");
      await navigator.clipboard.writeText(fullText);
      if (!isVisible()) return;
      setCopied(true);
      toast.success("已复制完整终端测试日志");
      setTimeout(() => { if (isVisible()) setCopied(false); }, 2000);
    } catch {
      if (isVisible()) toast.error("复制失败");
    }
  };

  if (!open || quiet) return null;

  return (
    <div className="fixed inset-0 top-11 z-50 flex items-center justify-center p-4 bg-black/65 backdrop-blur-sm animate-fade-in">
      <div className="relative w-full max-w-2xl rounded-2xl border border-slate-700/80 dark:border-white/10 bg-[#0d1117] text-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-slide-up">
        {/* ── 顶部终端装饰标题栏 (macOS 风格) ── */}
        <div className="flex items-center justify-between px-4 py-3 bg-[#161b22] border-b border-[#30363d] flex-shrink-0">
          <div className="flex items-center gap-3">
            {/* macOS 红黄绿圆点 */}
            <div className="flex items-center gap-1.5">
              <span className="w-3 h-3 rounded-full bg-[#ff5f56] border border-[#e0443e]/60 shadow-xs inline-block" />
              <span className="w-3 h-3 rounded-full bg-[#ffbd2e] border border-[#dea123]/60 shadow-xs inline-block" />
              <span className="w-3 h-3 rounded-full bg-[#27c93f] border border-[#1aab29]/60 shadow-xs inline-block" />
            </div>
            <div className="flex items-center gap-2 text-xs font-mono text-slate-300">
              <Terminal size={14} className="text-blue-400" />
              <span className="font-semibold text-slate-200">
                {type === "codex"
                  ? "Codex"
                  : type === "workbuddy"
                    ? "WorkBuddy"
                    : type === "acciowork"
                      ? "Accio Work"
                      : type === "cursor"
                        ? "Cursor IDE"
                        : type === "dsh"
                          ? "DeepSeek Harness"
                          : "Claude Code"}{" "}
                {activity === "test" ? "接口测试终端" : "配置部署终端"}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {latency !== null && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                <Clock size={11} />
                <span>{latency}ms</span>
              </span>
            )}
            {statusCode !== null && (
              <span
                className={`text-[11px] font-mono px-2 py-0.5 rounded border ${
                  statusCode >= 200 && statusCode < 300
                    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30"
                    : "bg-rose-500/10 text-rose-400 border-rose-500/30"
                }`}
              >
                HTTP {statusCode}
              </span>
            )}
            <button
              type="button"
              onClick={close}
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-white/10 transition-colors"
              title="关闭窗口"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {/* ── 终端输出面板 ── */}
        <div className="relative flex-1 bg-[#090d13] p-4 overflow-hidden flex flex-col min-h-[260px]">
          {/* 一键复制浮动按钮 */}
          <button
            type="button"
            onClick={handleCopyLogs}
            className="absolute top-3 right-3 z-10 flex items-center gap-1 px-2.5 py-1 rounded bg-[#21262d] hover:bg-[#30363d] text-slate-300 hover:text-white text-xs font-mono border border-[#30363d] shadow-sm transition-all"
            title="一键复制终端完整输出"
          >
            {copied ? (
              <>
                <Check size={12} className="text-emerald-400" />
                <span className="text-emerald-400">已复制</span>
              </>
            ) : (
              <>
                <Copy size={12} />
                <span>复制日志</span>
              </>
            )}
          </button>

          {/* 终端滚屏区 */}
          <div
            ref={terminalRef}
            className="flex-1 overflow-y-auto pr-2 font-mono text-xs sm:text-[13px] leading-relaxed select-text space-y-1"
          >
            {logs.map((log) => {
              let colorClass = "text-slate-300";
              if (log.level === "info") colorClass = "text-[#58a6ff]";
              else if (log.level === "success")
                colorClass = "text-[#3fb950] font-medium";
              else if (log.level === "warn") colorClass = "text-[#d29922]";
              else if (log.level === "error")
                colorClass = "text-[#f85149] font-medium";
              else if (log.level === "response") colorClass = "text-[#a5d6ff]";
              else if (log.level === "dim") colorClass = "text-[#8b949e]";

              return (
                <div
                  key={log.id}
                  className="flex items-start gap-2.5 break-all"
                >
                  <span className="text-[#484f58] select-none text-[11px] shrink-0 pt-0.5">
                    [{log.timestamp}]
                  </span>
                  <span className={colorClass}>{log.text}</span>
                </div>
              );
            })}

            {/* 流式增量内容预览 */}
            {streamingText && (
              <div className="flex items-start gap-2.5 break-all text-[#3fb950] bg-emerald-950/20 p-2 rounded border border-emerald-900/40 my-1">
                <span className="text-[#484f58] select-none text-[11px] shrink-0 pt-0.5">
                  [{getNowTime()}]
                </span>
                <div className="whitespace-pre-wrap flex-1">
                  <span>{streamingText}</span>
                  {status === "running" && (
                    <span className="inline-block w-2 h-3.5 ml-1 bg-emerald-400 animate-pulse align-middle" />
                  )}
                </div>
              </div>
            )}

            {/* 运行中终端光标 */}
            {status === "running" && !streamingText && (
              <div className="flex items-center gap-2 pt-1 text-[#8b949e]">
                <span className="text-[#484f58] text-[11px]">
                  [{getNowTime()}]
                </span>
                <span className="text-yellow-400">
                  {activity === "test" ? "正在与服务节点通信中" : "正在写入本地配置"}
                </span>
                <span className="inline-block w-2 h-3.5 bg-yellow-400 animate-pulse align-middle" />
              </div>
            )}
          </div>
        </div>

        {/* ── 客户端重启确认引导面板 ── */}
        {applied && showRestartCard && status !== "running" && (
          <div className="bg-[#161b22] border-t border-[#30363d] px-5 py-3.5 flex flex-col gap-2.5 flex-shrink-0 animate-fade-in">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <RotateCcw size={14} className="text-amber-400" />
                <span className="text-xs font-semibold text-slate-200">
                  配置已部署成功，是否立即重启客户端应用新配置？
                </span>
              </div>
              <span className="text-[11px] text-slate-400">
                {type === "codex"
                  ? chatgptRunning || codexRunning
                    ? "检测到客户端/CLI 运行中"
                    : "当前未运行"
                  : type === "workbuddy"
                    ? workbuddyRunning
                      ? "检测到 WorkBuddy 运行中 (新模型已热重载生效)"
                      : "当前未运行"
                    : type === "acciowork"
                      ? accioRunning
                        ? "检测到 Accio Work 客户端运行中"
                        : "当前未运行"
                      : type === "cursor"
                        ? cursorRunning
                          ? "检测到 Cursor 客户端运行中"
                          : "当前未运行"
                        : type === "dsh"
                          ? dshRunning
                            ? "检测到 DeepSeek Harness 运行中 (重启后生效)"
                            : "当前未运行"
                        : claudeRunning
                          ? "检测到 CLI 运行中"
                          : "当前未运行"}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/5">
              <div className="flex items-center gap-2 flex-wrap">
                {type === "codex" ? (
                  <>
                    <ButtonToLoaderToSuccess
                      accent="emerald"
                      disabled={restartingTarget !== null}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium min-w-[155px]"
                      idleLabel={
                        <>
                          <OpenAIIcon size={13} />
                          <span>
                            {chatgptRunning
                              ? "重启 ChatGPT 客户端"
                              : "启动 ChatGPT 客户端"}
                          </span>
                        </>
                      }
                      successLabel="ChatGPT 已拉起"
                      resetAfterMs={3000}
                      holdMs={800}
                      onAction={() => handleRestart("chatgpt")}
                    />

                    <ButtonToLoaderToSuccess
                      accent="blue"
                      disabled={restartingTarget !== null}
                      className="px-3 py-1.5 rounded-lg text-xs font-medium min-w-[155px]"
                      idleLabel={
                        <>
                          <Terminal size={13} />
                          <span>
                            {codexRunning
                              ? "重启 Codex CLI 终端"
                              : "启动 Codex CLI 终端"}
                          </span>
                        </>
                      }
                      successLabel="Codex CLI 已拉起"
                      resetAfterMs={3000}
                      holdMs={800}
                      onAction={() => handleRestart("codex")}
                    />
                  </>
                ) : type === "workbuddy" ? (
                  <ButtonToLoaderToSuccess
                    accent="emerald"
                    disabled={restartingTarget !== null}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium min-w-[165px]"
                    idleLabel={
                      <>
                        <WorkbuddyIcon size={13} />
                        <span>
                          {workbuddyRunning
                            ? "重启 WorkBuddy 客户端"
                            : "启动 WorkBuddy 客户端"}
                        </span>
                      </>
                    }
                    successLabel="WorkBuddy 已拉起"
                    resetAfterMs={3000}
                    holdMs={800}
                    onAction={() => handleRestart("workbuddy")}
                  />
                ) : type === "acciowork" ? (
                  <ButtonToLoaderToSuccess
                    accent="orange"
                    disabled={restartingTarget !== null}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium min-w-[165px]"
                    idleLabel={
                      <>
                        <AccioWorkIcon size={13} />
                        <span>
                          {accioRunning
                            ? "重启 Accio Work 客户端"
                            : "启动 Accio Work 客户端"}
                        </span>
                      </>
                    }
                    successLabel="Accio Work 已拉起"
                    resetAfterMs={3000}
                    holdMs={800}
                    onAction={() => handleRestart("acciowork")}
                  />
                ) : type === "cursor" ? (
                  <ButtonToLoaderToSuccess
                    accent="blue"
                    disabled={restartingTarget !== null}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium min-w-[165px]"
                    idleLabel={
                      <>
                        <CursorIcon size={13} />
                        <span>
                          {cursorRunning
                            ? "重启 Cursor 客户端"
                            : "启动 Cursor 客户端"}
                        </span>
                      </>
                    }
                    successLabel="Cursor 已拉起"
                    resetAfterMs={3000}
                    holdMs={800}
                    onAction={() => handleRestart("cursor")}
                  />
                ) : type === "dsh" ? (
                  <ButtonToLoaderToSuccess
                    accent="blue"
                    disabled={restartingTarget !== null}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium min-w-[185px]"
                    idleLabel={
                      <>
                        <DeepSeekHarnessIcon size={13} />
                        <span>
                          {dshRunning
                            ? "重启 DeepSeek Harness"
                            : "启动 DeepSeek Harness"}
                        </span>
                      </>
                    }
                    successLabel="DeepSeek Harness 已拉起"
                    resetAfterMs={3000}
                    holdMs={800}
                    onAction={() => handleRestart("dsh")}
                  />
                ) : (
                  <ButtonToLoaderToSuccess
                    accent="purple"
                    disabled={restartingTarget !== null}
                    className="px-3 py-1.5 rounded-lg text-xs font-medium min-w-[165px]"
                    idleLabel={
                      <>
                        <ClaudeIcon size={13} />
                        <span>
                          {claudeRunning
                            ? "重启 Claude Code 终端"
                            : "启动 Claude Code 终端"}
                        </span>
                      </>
                    }
                    successLabel="Claude Code 已拉起"
                    resetAfterMs={3000}
                    holdMs={800}
                    onAction={() => handleRestart("claude")}
                  />
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  toast.info("已保存配置，请稍后手动重启客户端生效");
                  onClose();
                }}
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                稍后自行重启
              </button>
            </div>
          </div>
        )}

        {/* ── 底部操作与状态状态栏 ── */}
        <div className="flex items-center justify-between px-5 py-3.5 bg-[#161b22] border-t border-[#30363d] flex-shrink-0">
          <div className="flex items-center gap-2 text-xs">
            {status === "running" && (
              <>
                <Loader2 size={16} className="animate-spin text-blue-400" />
                <span className="text-slate-300">
                  {activity === "test" ? "正在发送测试请求..." : "正在写入配置..."}
                </span>
              </>
            )}
            {status === "success" && (
              <>
                <CheckCircle2 size={16} className="text-emerald-400" />
                <span className="text-emerald-400 font-medium">
                  {activity === "test" ? "接口测试通过，模型可以正常使用" : "配置已写入！"}
                </span>
              </>
            )}
            {status === "error" && (
              <>
                <XCircle size={16} className="text-rose-400" />
                <span className="text-rose-400 font-medium">
                  {activity === "test"
                    ? applied
                      ? "接口测试未通过，已写入的配置不受影响"
                      : "接口测试未通过，已保存的配置没有改动"
                    : "配置写入失败，请查看错误提示"}
                </span>
              </>
            )}
          </div>

          <div className="flex items-center gap-3">
            {status === "error" && activity === "apply" && (
              <button
                type="button"
                onClick={() => void run("apply")}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white transition-colors cursor-pointer shadow-xs"
              >
                <RefreshCw size={13} />
                <span>重试写入</span>
              </button>
            )}
            {/* 配置写好之后随时可以测一次；测试失败也可以再测。测试从不改动配置 */}
            {status !== "running" && !(type === "workbuddy" && workbuddyPayload?.use_custom_protocol) &&
              ((applied && activity === "apply") ||
                (activity === "test" && status === "error")) && (
                <button
                  type="button"
                  disabled={restartingTarget !== null}
                  onClick={() => void run("test", applied)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-700 active:bg-blue-800 text-white transition-colors cursor-pointer shadow-xs"
                >
                  <RefreshCw size={13} />
                  <span>{activity === "test" ? "重新测试" : "测试接口"}</span>
                </button>
              )}

            <button
              type="button"
              onClick={close}
              className="px-4 py-1.5 rounded-lg text-xs font-medium transition-colors bg-[#21262d] hover:bg-[#30363d] text-slate-300 hover:text-white border border-[#30363d] cursor-pointer"
            >
              {status === "success"
                ? countdown !== null
                  ? `完成 (${countdown}s)`
                  : "完成"
                : status === "running"
                  ? "取消"
                  : "关闭"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default TerminalTestModal;
