import { accountGateway, type AccioConfig, type CursorConfig, type DshSavePayload } from "../types";
import {
  getAccioConfig, getCursorConfig, setAccioConfig, setClaudeConfig, setCodexConfig,
  setCursorConfig, setDshConfig, startAccioBridge, startCursorBridge, patchCursorClient,
} from "./api";
import { buildDshQuickPayload, dshBindingToolId, ModelCatalogAccessError } from "./dshQuickPayload";
import { createQuickKeyResolver, QUICK_MODELS, QuickKeyError, resolveQuickModel, type QuickTarget } from "./quickConfig";
import { resolveWorkbuddyQuickModels, syncWorkbuddyQuickModels, workbuddyQuickPayload } from "./workbuddyQuick";
import { ConfigVerificationError, verifyQuickConfig } from "./verifyQuickConfig";
import { warnEnvConflicts } from "./envConflicts";
import { isAppleSiliconMacBuild } from "./platform";
import { rememberTokenKeyFingerprint } from "./tokenKeyFingerprint";

export const PRODUCT_NAMES: Record<QuickTarget, string> = {
  workbuddy: "WorkBuddy", acciowork: "Accio Work", chatgpt: "ChatGPT / Codex",
  claude: "Claude Code", cursor: "Cursor", dsh: "DeepSeek Harness",
};

export type ProductResult = {
  target: QuickTarget;
  ok: boolean;
  message: string;
};

export function detectedTargets(paths: { app_type: string; exists: boolean }[]): QuickTarget[] {
  const installed = new Set(paths.filter(p => p.exists).map(p => p.app_type));
  return (Object.keys(PRODUCT_NAMES) as QuickTarget[]).filter(target =>
    installed.has(target) || (target === "chatgpt" && installed.has("codex")));
}

type Phase = "key" | "models" | "local" | "write" | "connect" | "verify";
const phases: Record<Phase, string> = {
  key: "正在核对分组权限", models: "正在读取分组模型", local: "正在读取本地设置",
  write: "正在写入配置", connect: "正在连接本地服务", verify: "正在复核本地配置",
};

function failureMessage(phase: Phase, error: unknown) {
  if (error instanceof QuickKeyError || error instanceof ModelCatalogAccessError || error instanceof ConfigVerificationError) return error.message;
  const raw = error instanceof Error ? error.message : String(error);
  if (/permission denied|权限不足|不可写|只读|operation not permitted|read-only/i.test(raw)) {
    return "无法访问配置文件，请检查本机文件权限后重试";
  }
  if (/钥匙串|keychain/i.test(raw)) return "无法确认钥匙串中的凭据，请检查系统授权后重试";
  const failures: Record<Phase, string> = {
    key: "无法取得分组密钥，请重新选择分组",
    models: "无法取得完整模型列表，已保留原配置",
    local: "无法读取当前设置，请检查客户端安装和文件权限",
    write: "写入配置失败，请检查文件权限或退出客户端后重试",
    connect: "本地连接服务未就绪，请检查客户端和端口后重试",
    verify: "本地配置与所选分组不一致，请检查客户端是否覆盖了配置",
  };
  return failures[phase];
}

/** 选组才执行。单项与批量共用同一条写入和核验路径，任何结果均不带密钥。 */
export async function applyGroup(
  targets: QuickTarget[],
  group: string,
  userId: number,
  active: () => boolean,
  progress: (target: QuickTarget, message: string) => void,
  onResult: (result: ProductResult) => void,
): Promise<ProductResult[]> {
  const resolve = createQuickKeyResolver(userId, active, group);
  const results: ProductResult[] = [];
  for (const target of new Set(targets)) {
    let phase: Phase = "key";
    const advance = (next: Phase) => {
      if (!active()) throw new Error("已取消");
      phase = next;
      progress(target, phases[next]);
    };
    let result: ProductResult;
    try {
      advance("key");
      const { key, token } = await resolve(target);
      advance("models");
      const url = accountGateway(target);
      const preferred = QUICK_MODELS[target];
      let model: string;
      let workbuddyExtraModels: string[] | undefined;
      let cursorPayload: CursorConfig | undefined;
      let accioPayload: AccioConfig | undefined;
      let dshPayload: DshSavePayload | undefined;
      let dshKeptDefault: string | undefined;
      if (target === "workbuddy") {
        const list = await resolveWorkbuddyQuickModels(url, key, preferred);
        model = list.defaultModel;
        workbuddyExtraModels = list.extraModels;
        advance("write");
        await syncWorkbuddyQuickModels(workbuddyQuickPayload(url, key, model), list.extraModels, true);
      } else if (target === "dsh") {
        const built = await buildDshQuickPayload(key, preferred, active);
        if (!built.payload.models.length) {
          throw new QuickKeyError("未取得完整对话模型列表，已保留 DeepSeek Harness 原配置");
        }
        dshPayload = built.payload;
        dshKeptDefault = built.keptDefault ?? undefined;
        model = built.defaultModel ?? dshPayload.models[0];
        advance("write");
        const saved = await setDshConfig(dshPayload);
        if (saved?.profile) dshPayload = { ...dshPayload, profile: saved.profile };
      } else {
        model = await resolveQuickModel(target, key, preferred, active);
        if (target === "cursor") {
          advance("local");
          const current = await getCursorConfig();
          cursorPayload = {
            base_url: url, api_key: key, model, bridge_port: current.bridge_port || 8969,
            auto_start_bridge: true, cursor_path: current.cursor_path || null,
          };
          advance("write");
          await setCursorConfig(cursorPayload);
          advance("connect");
          const port = await startCursorBridge(cursorPayload.bridge_port);
          if (!active()) break;
          cursorPayload = { ...cursorPayload, bridge_port: port };
          await patchCursorClient(cursorPayload.cursor_path || undefined, port);
        } else if (target === "acciowork") {
          advance("local");
          const current = await getAccioConfig();
          accioPayload = {
            base_url: url, api_key: key, model, bridge_port: current.bridge_port || 8787,
            official_gateway: current.official_gateway || "https://phoenix-gw.alibaba.com",
            fallback_official: current.fallback_official ?? false,
            prevent_official_leak: current.prevent_official_leak ?? true,
          };
          advance("write");
          await setAccioConfig(accioPayload);
          advance("connect");
          const port = await startAccioBridge(accioPayload.bridge_port);
          accioPayload = { ...accioPayload, bridge_port: port };
        } else {
          advance("write");
          await (target === "claude" ? setClaudeConfig : setCodexConfig)(url, key, model);
        }
      }
      advance("verify");
      await verifyQuickConfig({
        target, key, url, model, workbuddyExtraModels, cursorPayload, accioPayload, dshPayload, dshKeptDefault,
      }, active);
      if (!active()) break;
      if (isAppleSiliconMacBuild) {
        await rememberTokenKeyFingerprint(token.id, key, active);
        if (!active()) break;
      }
      const id = dshBindingToolId(target);
      try {
        localStorage.setItem(`bound_token_${id}`, JSON.stringify({ id: token.id, name: token.name, group }));
        localStorage.setItem("ai_helper_init_completed", "true");
      } catch { /* UI history is optional. The local client was already verified. */ }
      if (target === "claude" || target === "chatgpt") {
        void warnEnvConflicts(target === "chatgpt" ? "codex" : target);
      }
      const count = workbuddyExtraModels ? workbuddyExtraModels.length + 1 : dshPayload?.models.length;
      const label = count ? `已同步 ${count} 个模型` : model;
      result = { target, ok: true, message: `${label} · 本地配置已核对` };
    } catch (error) {
      if (!active()) break;
      result = { target, ok: false, message: failureMessage(phase, error) };
    }
    results.push(result);
    onResult(result);
  }
  const toolIds = results.filter(item => item.ok).map(item => dshBindingToolId(item.target));
  if (active() && toolIds.length) {
    window.dispatchEvent(new CustomEvent("ai_helper_sync_all_tokens", { detail: { toolIds } }));
  }
  return results;
}
