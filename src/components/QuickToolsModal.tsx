import { useEffect, useState } from "react";
import {
  X,
  Terminal,
  BookOpen,
  Key,
  Copy,
  ExternalLink,
} from "lucide-react";
import { toast } from "sonner";
import { openUrl } from "../lib/api";
import { QUICK_MODELS } from "../lib/quickConfig";
import { isClaudeModel } from "../lib/utils";
import { accountGateway, type AgentTool } from "../types";
import { OpenAIIcon, ClaudeIcon, WorkbuddyIcon, AccioWorkIcon } from "./BrandIcons";
import { ButtonToLoaderToSuccess } from "./ui/ButtonToLoaderToSuccess";

interface QuickToolsModalProps {
  open: boolean;
  onClose: () => void;
  activeTab: AgentTool;
  currentUrl: string;
  currentModel: string;
}

export function QuickToolsModal({
  open,
  onClose,
  activeTab,
  currentUrl,
  currentModel,
}: QuickToolsModalProps) {
  const [selectedProtocol, setSelectedProtocol] = useState(activeTab);

  useEffect(() => {
    setSelectedProtocol(activeTab);
  }, [activeTab, open]);

  if (!open) return null;

  // 工具箱只展示示例，不读取或复制账号的实际凭据。
  const model = selectedProtocol === activeTab ? currentModel : QUICK_MODELS[selectedProtocol];
  const gateway = selectedProtocol === activeTab ? currentUrl : accountGateway(selectedProtocol);
  const base = gateway.replace(/\/+$/, "").replace(/\/v1$/, "");
  const messages = selectedProtocol === "claude" || (selectedProtocol === "cursor" && isClaudeModel(model));
  const responses = selectedProtocol === "chatgpt" || selectedProtocol === "workbuddy";
  const path = messages ? "messages" : responses ? "responses" : "chat/completions";
  const headers = messages
    ? ['-H "x-api-key: YOUR_API_KEY"', '-H "anthropic-version: 2023-06-01"']
    : ['-H "Authorization: Bearer YOUR_API_KEY"'];
  const body = responses
    ? { model, input: "Hi!", max_output_tokens: 16 }
    : { model, ...(messages ? { max_tokens: 16 } : {}), messages: [{ role: "user", content: "Hi!" }] };
  const command = [
    `curl ${base}/v1/${path}`,
    '-H "Content-Type: application/json"',
    ...headers,
    `-d '${JSON.stringify(body, null, 2)}'`,
  ].join(" \\\n  ");
  const curlCommand = selectedProtocol === "acciowork"
    ? `${command}\n\n# 检查本地连接服务（示例使用默认端口）\ncurl http://127.0.0.1:8787/api/llm/config/v2`
    : command;

  return (
    <div className="fixed inset-0 top-11 z-50 flex items-center justify-center p-4 bg-black/50 dark:bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="relative w-full max-w-lg rounded-2xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#121420] text-slate-800 dark:text-gray-200 shadow-2xl overflow-hidden animate-slide-up">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#161927]">
          <div className="flex items-center gap-2">
            <Terminal size={17} className="text-blue-600 dark:text-blue-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
              工具箱与系统设置
            </h3>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 dark:text-gray-400 dark:hover:text-white dark:hover:bg-white/10 transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Content */}
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Section 1: cURL Test snippet */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700 dark:text-gray-300 flex items-center gap-1.5">
                <Terminal
                  size={13}
                  className="text-emerald-600 dark:text-emerald-400"
                />
                终端测试命令 (cURL)
              </span>
              <div className="flex items-center gap-1.5">
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-white/5 border border-slate-200 dark:border-white/10 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setSelectedProtocol("chatgpt")}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                      selectedProtocol === "chatgpt"
                        ? "bg-blue-600 text-white shadow-2xs"
                        : "text-slate-600 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <OpenAIIcon size={11} />
                    OpenAI
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedProtocol("claude")}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                      selectedProtocol === "claude"
                        ? "bg-purple-600 text-white shadow-2xs"
                        : "text-slate-600 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <ClaudeIcon size={11} />
                    Claude
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedProtocol("workbuddy")}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                      selectedProtocol === "workbuddy"
                        ? "bg-emerald-600 text-white shadow-2xs"
                        : "text-slate-600 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <WorkbuddyIcon size={11} />
                    WorkBuddy
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedProtocol("acciowork")}
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                      selectedProtocol === "acciowork"
                        ? "bg-orange-600 text-white shadow-2xs"
                        : "text-slate-600 dark:text-gray-400 hover:text-slate-900 dark:hover:text-white"
                    }`}
                  >
                    <AccioWorkIcon size={11} />
                    Accio Work
                  </button>
                </div>
                <ButtonToLoaderToSuccess
                  accent="blue"
                  className="px-2 py-1 min-w-[75px] rounded text-[11px] font-medium"
                  idleLabel={
                    <>
                      <Copy size={12} />
                      <span>复制命令</span>
                    </>
                  }
                  successLabel="已复制"
                  resetAfterMs={1800}
                  holdMs={500}
                  onAction={async () => {
                    try {
                      await navigator.clipboard.writeText(curlCommand);
                      toast.success("已复制 cURL 测试脚本");
                    } catch (err) {
                      toast.error("复制失败，请手动选取复制");
                      throw err;
                    }
                  }}
                />
              </div>
            </div>
            <pre className="p-3 rounded-xl bg-slate-100 dark:bg-black/60 border border-slate-200 dark:border-white/5 font-mono text-[11px] text-slate-800 dark:text-gray-300 overflow-x-auto leading-relaxed">
              {curlCommand}
            </pre>
          </div>

          {/* Section 2: Environment Variables Reference */}
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-white/5">
            <span className="text-xs font-semibold text-slate-700 dark:text-gray-300 flex items-center gap-1.5">
              <Key size={13} className="text-amber-600 dark:text-amber-400" />
              环境变量与配置说明
            </span>
            <div className="text-xs text-slate-600 dark:text-gray-400 space-y-2 bg-slate-50 dark:bg-[#161928]/60 p-3 rounded-xl border border-slate-200 dark:border-white/5">
              <p>
                •{" "}
                <strong className="text-slate-800 dark:text-gray-200">
                  ChatGPT / Codex
                </strong>
                的网关地址和模型写入{" "}
                <code className="text-blue-600 dark:text-blue-300 font-mono font-medium">
                  ~/.codex/config.toml
                </code>
                。macOS 在登录钥匙串保存密钥，Windows 使用用户环境变量 CUSTOM_OPENAI_API_KEY。
              </p>
              <p>
                •{" "}
                <strong className="text-slate-800 dark:text-gray-200">
                  Claude Code
                </strong>
                : API Key 会保存在用户目录下的{" "}
                <code className="text-amber-600 dark:text-amber-300 font-mono font-medium">
                  ~/.claude/settings.json
                </code>{" "}
                中的 <code className="font-mono">env.ANTHROPIC_AUTH_TOKEN</code>
                。
              </p>
              <p>
                •{" "}
                <strong className="text-slate-800 dark:text-gray-200">
                  WorkBuddy
                </strong>{" "}
                默认读取{" "}
                <code className="text-emerald-600 dark:text-emerald-300 font-mono font-medium">
                  ~/.workbuddy/models.json
                </code>
                。只有旧版目录时，读取{" "}
                <code className="text-emerald-600 dark:text-emerald-300 font-mono font-medium">
                  ~/.workbuddy-ai/models.json
                </code>
                。刷新时不会合并两个列表。配置文件中包含明文 API Key，请勿分享。
              </p>
              <p className="text-slate-400 dark:text-gray-500 text-[11px]">
                提示：修改配置后，可通过应用与路径管理或主界面一键重启对应的客户端或
                CLI 重新加载新配置。
              </p>
            </div>
          </div>

          {/* Section 3: Official Links */}
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-white/5">
            <span className="text-xs font-semibold text-slate-700 dark:text-gray-300 flex items-center gap-1.5">
              <BookOpen
                size={13}
                className="text-purple-600 dark:text-purple-400"
              />
              快速入口
            </span>
            <div className="grid grid-cols-2 gap-2">
              <a
                href="https://bob-api.com"
                onClick={(e) => {
                  e.preventDefault();
                  void openUrl("https://bob-api.com");
                }}
                target="_blank"
                rel="noreferrer"
                title="在默认浏览器中打开 BobAPI 官方网站 (https://bob-api.com)"
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-white/[0.03] dark:hover:bg-white/[0.07] border border-slate-200 dark:border-white/5 text-xs text-slate-700 dark:text-gray-300 hover:text-slate-900 dark:hover:text-white transition-all active:scale-[0.98] cursor-pointer"
              >
                <span>BobAPI 官方网站</span>
                <ExternalLink
                  size={12}
                  className="text-slate-400 dark:text-gray-500"
                />
              </a>
              <a
                href="https://taijiai.online"
                onClick={(e) => {
                  e.preventDefault();
                  void openUrl("https://taijiai.online");
                }}
                target="_blank"
                rel="noreferrer"
                title="在默认浏览器中打开 TaijiAI 备用专线 (https://taijiai.online)"
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 dark:bg-white/[0.03] dark:hover:bg-white/[0.07] border border-slate-200 dark:border-white/5 text-xs text-slate-700 dark:text-gray-300 hover:text-slate-900 dark:hover:text-white transition-all active:scale-[0.98] cursor-pointer"
              >
                <span>TaijiAI 备用专线</span>
                <ExternalLink
                  size={12}
                  className="text-slate-400 dark:text-gray-500"
                />
              </a>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-slate-200 dark:border-white/10 bg-slate-50 dark:bg-[#141724] flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-medium text-white transition-colors shadow-sm"
          >
            完成
          </button>
        </div>
      </div>
    </div>
  );
}

export default QuickToolsModal;
