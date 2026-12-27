[English](./README.md) | 简体中文

<p align="center">
  <img src="./public/brand-logo.png" alt="Bob AI Helper logo" width="220" />
</p>

<h1 align="center">Bob AI Helper — 按 Bob API 分组配置 Cursor、Claude Code、ChatGPT 等客户端</h1>

<p align="center">
  开源免费的 AI 编程客户端配置管理工具 · Windows / macOS
</p>

<p align="center">
  <a href="https://github.com/TF49/AI-Helper/releases/latest"><img src="https://img.shields.io/github/v/release/TF49/AI-Helper?style=flat-square&label=release" alt="AI Helper latest release"></a>
  <a href="https://github.com/TF49/AI-Helper/releases"><img src="https://img.shields.io/github/downloads/TF49/AI-Helper/total?style=flat-square&label=downloads" alt="AI Helper GitHub downloads"></a>
  <a href="https://tauri.app/"><img src="https://img.shields.io/badge/Tauri-2-24C8D8?style=flat-square&logo=tauri&logoColor=white" alt="Built with Tauri 2"></a>
  <a href="https://www.rust-lang.org/"><img src="https://img.shields.io/badge/Rust-2024-000000?style=flat-square&logo=rust&logoColor=white" alt="Rust 2024"></a>
  <img src="https://img.shields.io/badge/Windows-10%20%2F%2011-0078D4?style=flat-square&logo=windows11&logoColor=white" alt="Windows 10 and Windows 11">
  <img src="https://img.shields.io/badge/macOS-11%2B-000000?style=flat-square&logo=apple&logoColor=white" alt="macOS 11 or later">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-22c55e?style=flat-square" alt="MIT license"></a>
</p>

<p align="center">
  <a href="https://helper.bob-api.com">🌐 官方网站</a> ·
  <a href="https://helper.bob-api.com/guides/">📖 使用教程</a> ·
  <a href="./README.md">🇬🇧 English</a> ·
  <a href="https://github.com/TF49/AI-Helper/releases/latest">📥 下载最新版</a> ·
  <a href="./docs/releases/">📋 更新日志</a> ·
  <a href="https://github.com/TF49/AI-Helper/issues">🐞 问题反馈</a>
</p>

**Bob AI Helper（应用内显示为 AI Helper）是一款 MIT 开源的免费桌面工具。** 登录 Bob API 后，为已安装的客户端选一个分组，AI Helper 会读取可用模型、写入设置并复核本地配置。Cursor 和 Accio Work 使用内置的本地 Bridge。DeepSeek Harness 按协议自动分配 Claude、GPT 和国产模型。

- **当前版本**：<!--ver-->v1.0.97<!--/ver-->（<!--date-->2026-12-27<!--/date-->）
- **支持平台**：Windows 10 / 11 x64（需要 Microsoft Edge WebView2 Runtime）；macOS 11+，Apple Silicon 与 Intel 分别构建
- **许可与费用**：MIT 开源，客户端免费；模型调用按 Bob API 的用量计费
- **技术栈**：Tauri 2、Rust、React、TypeScript
- **官网**：[helper.bob-api.com](https://helper.bob-api.com) · **源码**：[github.com/TF49/AI-Helper](https://github.com/TF49/AI-Helper) · **AI 摘要**：[llms.txt](https://helper.bob-api.com/llms.txt)

> 名称说明：本项目与 Discourse 的 “AI Helper” 插件以及同名浏览器扩展无关。这里的 Bob AI Helper（简称 AI Helper）指发布在 helper.bob-api.com 与 github.com/TF49/AI-Helper 的桌面配置工具。维护者、与 Bob API 的关系以及分组名称说明见 [关于页](https://helper.bob-api.com/about.html)。

<p align="center">
  <img src="./README.png" alt="AI Helper v1.0.95 主界面：全新品牌徽标、Agent 矩阵与分组配置，支持 WorkBuddy、Accio Work、Claude Code、ChatGPT/Codex CLI、Cursor 和 DeepSeek Harness，含技能广场与公告中心" width="1040" />
</p>

<p align="center"><sub>AI Helper v1.0.95 工作台：Agent 矩阵、分组配置、技能广场与远程公告中心</sub></p>

## 目录

- [适用场景](#适用场景)
- [支持的客户端与配置文件](#支持的客户端与配置文件)
- [下载与安装](#下载与安装)
- [快速开始](#快速开始)
- [使用教程](#使用教程)
- [核心功能](#核心功能)
- [配置与安全](#配置与安全)
- [近期更新](#近期更新)
- [常见问题](#常见问题)
- [本地开发](#本地开发)
- [文档、贡献与许可](#文档贡献与许可-)

## 适用场景

- 🖱️ 想让 **Cursor 使用 glm-5.3 等第三方模型**，但 Cursor 只改 OpenAI Base URL 接不上。
- 🟠 需要给 **Claude Code 切换 API 地址和模型**（`ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_MODEL`），不想手动编辑 `~/.claude/settings.json`。
- 🐳 想让 **DeepSeek Harness 桌面版接入 Claude、GPT 和国产模型**，不想手动编辑 `~/.dsh` 下的 YAML 配置。
- 🔄 同时使用多个 AI 编程客户端，希望选择一次分组就能逐款配置和核对。
- 🧪 担心软件覆盖已写入的设置，希望自动检查本地文件里的地址、密钥和模型。

## 支持的客户端与配置文件

| 客户端              | AI Helper 提供的能力                                                                                      | 配置位置                                |
| ------------------- | --------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| 🟠 Claude Code      | 探测 CLI，写入 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN`、`ANTHROPIC_MODEL`，自动复核，启动与重启      | `~/.claude/settings.json`（`env` 字段） |
| 🖱️ Cursor           | 通过本地 Connect-RPC / HTTP2 Bridge（默认 `127.0.0.1:8969`）接入自定义模型，客户端修补可还原              | `~/.ai-helper/cursor_config.json`       |
| 🧩 WorkBuddy        | 选定分组后先备份再替换自定义模型列表，也可单独编辑已有模型的高级参数                                            | `~/.workbuddy/models.json`              |
| ⚡ Accio Work       | 通过本地 Bridge（默认 `127.0.0.1:8787`）接入自定义模型，注入模型列表                                      | `~/.ai-helper/accio_config.json`        |
| 🐳 DeepSeek Harness | 拉取 Key 下全部可对话模型，按协议写入 `aihelper-claude`（Anthropic Messages）、`aihelper-codex`（OpenAI Responses）、`aihelper-cn`（Chat Completions）三条路由；多个 Key 可并存；启动与重启 | `~/.dsh/profiles/desktop/cordis.patch.yml` 与 `.credentials.yaml`（设置了 `DSH_HOME` 时以其为准） |
| ⌨️ OpenAI Codex CLI | 探测、配置、自动复核和启动，与 ChatGPT 桌面端共用配置 | `~/.codex/config.toml` |
| 💬 ChatGPT Desktop  | 探测安装，写入自定义 `model_provider` 的 `base_url`、API Key 与模型，自动复核，启动与重启                 | `~/.codex/config.toml`                  |

> AI Helper 默认读取 `~/.workbuddy/models.json`。如果本机只有旧版目录，就使用 `~/.workbuddy-ai/models.json`。即使清空整个模型列表，刷新或重启时也不会自动合并两个目录，或从 `.bak` 备份补回已删除的模型。

## 下载与安装

当前稳定版本：**<!--ver-->v1.0.97<!--/ver-->**

| 平台                       | 安装包                  | 官网直链                                                                                                 | GitHub                                                                                                                  |
| -------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| 🪟 Windows 10 / 11 x64     | 安装版 `Setup.exe`      | [下载](https://helper.bob-api.com/downloads/AI-Helper-v1.0.97-Windows-x64-Setup.exe)                    | [下载](https://github.com/TF49/AI-Helper/releases/download/v1.0.97/AI-Helper-v1.0.97-Windows-x64-Setup.exe)             |
| 🪟 Windows 10 / 11 x64     | 便携版 `Standalone.zip` | [下载](https://helper.bob-api.com/downloads/AI-Helper-v1.0.97-Windows-x64-Standalone.zip)               | [下载](https://github.com/TF49/AI-Helper/releases/download/v1.0.97/AI-Helper-v1.0.97-Windows-x64-Standalone.zip)        |
| 🍎 macOS 11+ Apple Silicon | `aarch64.dmg`（已签名公证 · `v1.0.94-macos.8`） | [下载](https://helper.bob-api.com/downloads/AI-Helper-v1.0.94-macos.8-macOS-aarch64.dmg) | [下载](https://github.com/d100000/AI-Helper/releases/download/v1.0.94-macos.8/AI-Helper-v1.0.94-macos.8-macOS-aarch64.dmg) |
| 🍎 macOS 11+ Intel         | 暂未提供独立公证包                            | —                                                                                         | [发布页](https://github.com/d100000/AI-Helper/releases)                                                                |

国内用户也可以在 [官网下载页](https://helper.bob-api.com/#downloads) 选择阿里云 OSS 等加速镜像。Windows 版本（以及用于兼容旧版/Intel 的未公证 macOS 构建）见 [TF49/AI-Helper Releases](https://github.com/TF49/AI-Helper/releases)；Apple Silicon 首次安装推荐下载 [d100000/AI-Helper Releases](https://github.com/d100000/AI-Helper/releases) 独立维护的签名公证版（版本号可能与 Windows 版不同步）。

- Windows 版依赖 Microsoft Edge WebView2 Runtime，Windows 11 通常已预装。
- `d100000/AI-Helper` 提供的 macOS Apple Silicon 版已使用 Apple Developer ID 签名并通过 Apple 公证，可直接打开。若安装的是主仓库 `TF49/AI-Helper` 发布的未公证构建（例如 Intel 版或旧版），首次打开如提示“已损坏，无法打开”，在终端执行 `xattr -cr /Applications/AI\ Helper.app`，或在访达中右键应用选择“打开”。详见 [macOS 提示“已损坏”怎么办](https://helper.bob-api.com/guides/macos-app-damaged.html)。
- 请只从官网或 GitHub Releases 下载，不要运行来源不明的二次打包版本。

## 快速开始

1. 📥 下载并安装适合当前系统架构的 AI Helper。
2. 🔍 启动客户端，等待环境检测识别已安装的 Agent。
3. 登录 Bob API，在软件卡片上点「选择分组」。已配置的软件可点「切换分组」。要一次配置多款软件，点「批量选择分组」。
4. 点击可用分组即开始配置。等待结果显示「配置成功」或「配置失败」。批量配置会逐款显示结果。
5. 如果目标软件已在运行，重新打开它以载入新设置。

## 使用教程

| 问题                                                    | 教程                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| 如何给 Cursor 配置 glm-5.3 等第三方模型？               | [Cursor 本地 Bridge 方案](https://helper.bob-api.com/guides/cursor-custom-model.html)                        |
| Claude Code 如何切换 API 地址与模型？                   | [ANTHROPIC_BASE_URL 配置](https://helper.bob-api.com/guides/claude-code-custom-api.html)                     |
| DeepSeek Harness 怎么接入 Claude、GPT 和国产模型？      | [按协议自动分流路由](https://helper.bob-api.com/guides/deepseek-harness-custom-api.html)                     |
| macOS 打开 AI Helper 提示“已损坏，无法打开”怎么办？     | [清除隔离标记](https://helper.bob-api.com/guides/macos-app-damaged.html)                                     |

全部教程：[helper.bob-api.com/guides](https://helper.bob-api.com/guides/)

## 核心功能

### Agent 矩阵与分组配置 🎛️

AI Helper 从当前账号读取可用分组，过滤不支持目标软件的分组。批量配置只显示所有目标软件都能使用的分组。只有账号开通了 `auto`，它才会出现在列表中。详见 [分组说明](https://helper.bob-api.com/about.html#groups)。

点击分组后，AI Helper 重新检查权限，优先复用这款软件在该组绑定的可用密钥，其次复用组内其他可用密钥。确认该组没有密钥时才尝试创建。组内密钥全部失效、账号权限不明、目录不完整或没有兼容模型时，停止写入并保留原配置。

新配置固定使用 `https://api.bob-api.com`，根据客户端协议补齐路径。AI Helper 自动获取密钥可用的对话模型，优先匹配下表的推荐项。推荐项不在目录中时，从该组可用的兼容模型中选择。

| Agent | 推荐模型 |
| --- | --- |
| Claude Code / Cursor | `claude-sonnet-5-5` |
| ChatGPT / Codex CLI | `gpt-6.3-astra` |
| WorkBuddy / Accio Work | `glm-5.3` |
| DeepSeek Harness | 写入该密钥下的可对话模型，优先选择 `deepseek-v4.1-flash` |

**WorkBuddy 会先备份再替换全部自定义模型**，其中包含其他服务商的自定义条目。要调整单个已有模型的高级参数，可在「本地管理」中编辑。DeepSeek Harness 会按协议同步分组目录，保留官方账号和用户自建路由。

### 自动核对本地设置

写入后最多回读三轮。只有连续两轮读到的地址、密钥、模型和对应的路由或桥接设置都符合预期，软件才会显示「配置成功」。失败时显示原因。批量操作中重新选择分组只重试失败的软件。

自动核对不发送计费的对话请求。配置成功表示本地设置与预期一致，实际调用还取决于上游服务、账号额度和客户端是否已重新载入配置。

### Cursor 本地 Bridge 🌉

Cursor 使用 Connect-RPC / HTTP2 和内部消息格式，只修改 OpenAI Base URL 无法接入所有第三方模型。AI Helper 的本地 Bridge 和可还原的客户端修补流程负责：

- 在 Cursor 请求与 OpenAI Chat Completions / Responses、Anthropic Messages 之间转换协议；
- 支持文本、图片输入、流式响应、推理摘要（思考区块）和 Claude 工具调用；
- 让 Cursor Agent 读取、搜索当前工作区文件并查看图片，修改文件前需要授权该工作区；
- 自动避让端口、刷新可用模型，并检查 Bridge 状态与客户端完整性；
- 备份并还原被修改的客户端文件与本地状态。

关闭主窗口后，AI Helper 可以留在系统托盘中继续维持 Bridge 运行。

### Accio Work 本地 Bridge 🛠️

Accio Work Bridge 负责模型列表、聊天、图像生成、Responses API 和 MCP 代理等协议适配，并带有实例凭据、来源校验、请求限流和请求体大小限制。

### 设备管理与环境检测 🖥️

- 自动探测 Claude Code、ChatGPT、Cursor、WorkBuddy、Accio Work 与 DeepSeek Harness；
- 兼容 Windows 常规安装、Microsoft Store 应用和 macOS 常见安装位置；
- 识别 Homebrew、NVM 等环境中的 CLI；
- 启动或重启客户端、下载官方安装包、打开或定位配置文件。

### 技能广场 ✨

侧边栏的「技能广场」提供现成的技能：周报 / 日报整理、会议纪要、代码审查、提交说明。点卡片上的「添加」后选择要添加到哪些软件（默认全选），也可以用右上角的「全部添加」一次装好。支持 WorkBuddy、ChatGPT、Claude Code 和 DeepSeek Harness。

添加技能只是把一个带 `SKILL.md` 的文件夹复制到对应软件的 `skills/` 目录（`~/.workbuddy`、`~/.codex`、`~/.claude`、`~/.dsh`），不改任何配置文件。你自己的同名技能不会被覆盖；你修改过的技能不会被更新覆盖，移除时会先备份到 `~/.ai-helper/skill-backups`；「恢复为官方」只移除没有改动过的技能。添加后在软件里新开一个对话即可使用。

### 远程公告中心 🔔

窗口顶栏的小铃铛会显示未读数量，支持「全部 / 未读 / 重要」筛选与已读状态持久化。重要和紧急公告支持弹窗提醒与「1 小时后提醒」，离线可查看本地缓存，并支持按系统平台和客户端版本定向接收，与软件更新通道相互独立。

### 账号、分组、统一额度与 SVIP 皮肤 💎

登录 Bob API 账号后，可以在客户端内查看余额与消耗、API Key 及所属分组、各通道在 1 / 3 / 6 小时窗口内的成功率与平均 TTFT，以及调用日志。令牌列表和价格表优先使用本地缓存，减少重复请求。

- **统一额度换算**：钱包余额、卡片与用量日志统一按基础充值比例 `¥1 = $1`（`500,000` 积分 / USD）折算显示；分组与模型优惠由服务端实际结算，避免前端重复打折，且未确认的余额不会误显示为 `$0` 或满额。
- **全平台新版首页与 SVIP 皮肤**：Windows 与 macOS 统一使用新版接入首页与完整侧边导航，展示可用额度/累计用量、各软件配置状态、分组名称、生效倍率与 SVIP 折扣对比；确认账号属于 `svip` 分组后可解锁 6 款专属皮肤（曜石鎏金、墨玉山水、午夜星轨、绯红剧院、紫曜晶棱、碳黑熔金）。

### 更新与故障反馈 🔄

更新器依次检查官网、国内镜像和 GitHub Release，并验证签名、版本序列和 SHA-256；失败时可以切换来源重试。macOS 端将官方签名 DMG 的后台下载验证与安装步骤解耦，跨平台复验实际待安装路径并保留手动替换安装兜底；Windows 端精简了更新错误提示。客户端内置反馈入口，可附带诊断信息。

<details>
<summary>配置流程图</summary>

```mermaid
flowchart LR
    A[选择软件或批量配置] --> B[获取账号可用分组]
    B --> C[选择分组]
    C --> D[检查权限并准备分组密钥]
    D --> E{完整目录中有兼容模型}
    E -->|否| F[停止写入并显示原因]
    E -->|是| G[匹配模型并写入本机]
    G --> H[按需连接本地 Bridge]
    H --> I{连续两次核对一致}
    I -->|是| J[配置成功]
    I -->|否| K[配置失败]
```

</details>

## 配置与安全

AI Helper 会修改本地 Agent 配置，因此写入和凭据流向是项目的重点保护范围。

- 🔐 **系统级凭据保护**：Windows 使用 DPAPI，macOS 和 Linux 使用 Keychain / Secret Service 保护会话信息与缓存的明文 Key，不在应用目录维护自有明文密钥文件。macOS 在恢复登录、读取缓存与清理旧会话期间复用已验证引用并避免重复弹出钥匙串密码请求，同时保留完整系统访问控制。
- 🛡️ **凭据出口策略**：所有请求仅走 HTTPS；从 Bob API 账号获取的 Key 只能发往 Bob API 官方域名，携带凭据的请求不跟随重定向，本地回环地址按 Bridge 场景单独处理。
- 💾 **写入后校验**。每次修改配置后，AI Helper 都会重新打开本地文件核对内容，删除时会确认文件已不存在。权限不足、写入失败或回读不一致时，界面会提示受影响的客户端和原因。
- 🧩 **保留用户配置**。ChatGPT 和 Claude Code 采用合并写入，只更新 API 地址、Key 和模型相关字段。WorkBuddy 替换自定义模型列表时会保留内置模型、会话和其他设置。DeepSeek Harness 只管理 `aihelper-*` 路由和 `AIHELPER_*` 密钥引用，你的自建路由、`records`、注释、`!!js` 标签以及 DeepSeek 官方账号和官方 API Key 路由都原样保留，且只改动 `desktop` 配置档。
- ♻️ **恢复为官方**。Codex / ChatGPT、Claude Code、WorkBuddy 和 DeepSeek Harness 优先使用首次修改前的快照（`~/.ai-helper/reset_state.json`）。没有快照时，移除能识别的 AI Helper 接入配置，让客户端使用内置默认值。原先就有的自定义服务地址可能随快照恢复，其他个人设置会保留。
- 🌉 **本地 Bridge 防护**：Accio Work Bridge 使用实例令牌、Host / Origin 校验、速率限制与载荷上限。Cursor Bridge 在每条连接的第一个请求上根据对端端口找到发起进程，只接受与 AI Helper 属于同一系统用户的进程（Windows 比较进程令牌 SID，Linux 读取 `/proc/net/tcp`，macOS 使用 libproc），无法确认时一律拒绝，并叠加 Host / Origin 与 Content-Type 校验。
- 📂 **Cursor Agent 工作区授权**：Agent 只以 Cursor 提供的工作区目录为根，拒绝磁盘根目录、用户主目录本身和 `~/.ai-helper`。读取无需授权；写入、替换、新建目录和删除必须先在 Cursor 面板的「Agent 工作区授权」中允许对应工作区（保存在 `~/.ai-helper/agent_workspaces.json`，可随时撤销）。删除只会移入系统回收站，任何 `.git` 目录都禁止修改。
- 📡 **遥测加密传输**：客户端诊断与故障上报经 `https://monitor.bob-api.com` 以 HTTPS 发送。
- ✅ **可信更新**：更新清单和安装包经过签名、SHA-256 与防回滚检查后才会进入安装流程。

安全审查与修复记录见 [docs/security](./docs/security/)，漏洞报告方式见 [SECURITY.md](./SECURITY.md)。

## 近期更新

| 版本                                     | 日期       | 重点                                                                         |
| ---------------------------------------- | ---------- | ---------------------------------------------------------------------------- |
| [v1.0.97](./docs/releases/v1.0.97.md)    | 2026-12-27 | 智能默认选模上线并升级 `gpt-6.3-astra`（Cursor 兜底统一 `claude-sonnet-5-5`）、接入 `d100000/AI-Helper` macOS 签名公证版分发、加固镜像同步脚本、官网焕新 BobAIDesign v2.0 |
| [v1.0.96](./docs/releases/v1.0.96.md)    | 2026-12-27 | 全平台统一上线新版 `desk-home` 接入首页与完整侧边导航，全端开放实时分组倍率、SVIP 折扣对比、卡片分组同步与矮窗口自适应排版 |
| [v1.0.95](./docs/releases/v1.0.95.md)    | 2026-12-27 | 分组一键接入与双次回读复核、Apple 芯片 Mac 新版首页与 6 款 SVIP 皮肤、统一额度换算（`¥1 = $1`）、macOS 后台更新与减少钥匙串弹窗 |

<details>
<summary>更早的版本</summary>

| 版本                                     | 日期       | 重点                                                                         |
| ---------------------------------------- | ---------- | ---------------------------------------------------------------------------- |
| [v1.0.94](./docs/releases/v1.0.94.md)    | 2026-12-22 | 远程公告中心：未读角标铃铛、筛选、重要弹窗与 1 小时稍后提醒、离线缓存、按平台/版本接收 |
| [v1.0.93](./docs/releases/v1.0.93.md)    | 2026-12-22 | 账号密钥固定 BobAPI 官方节点、macOS 钥匙串 + 登录任务护航 `CUSTOM_OPENAI_API_KEY`、订阅错误精准提示 |
| [v1.0.92](./docs/releases/v1.0.92.md)    | 2026-12-19 | 专属分组前置检查防踩坑、3D 全息品牌徽标、macOS 托盘模板图标                     |
| [v1.0.91](./docs/releases/v1.0.91.md)    | 2026-12-14 | 令牌分组切换修复、HTTP 404 兼容回退与 Fail-Closed 安全保护                     |
| [v1.0.90](./docs/releases/v1.0.90.md)    | 2026-11-29 | 专注 ChatGPT 桌面端、模型防误配拦截、强制登录与教程更新                        |
| [v1.0.89](./docs/releases/v1.0.89.md)    | 2026-11-29 | 新手首页、技能广场、托盘余额提醒、WorkBuddy 全量模型与真实上下文识别           |
| [v1.0.88](./docs/releases/v1.0.88.md)    | 2026-11-22 | WorkBuddy 默认上下文 `maxInputTokens` 从 32K 提升到 256K，一键配置也明确写入 |
| [v1.0.87](./docs/releases/v1.0.87.md)    | 2026-11-21 | 接入 DeepSeek Harness：一个 Key 按协议分流三条路由、多 Key 并存、无损写入 YAML |
| [v1.0.86](./docs/releases/v1.0.86.md)    | 2026-11-20 | 遥测迁移到 `monitor.bob-api.com`，全程 HTTPS                                 |
| [v1.0.85](./docs/releases/v1.0.85.md)    | 2026-11-18 | 修复高 DPI / 系统缩放下 3D 展台错位溢出                                      |
| [v1.0.84](./docs/releases/v1.0.84.md)    | 2026-11-15 | Cursor 中 Claude 工具调用：Anthropic Messages、`tool_use.id`、`tool_choice` 兼容 |
| [v1.0.83](./docs/releases/v1.0.83.md)    | 2026-11-14 | 像素风明暗主题开关、跟随系统外观                                             |
| [v1.0.81](./docs/releases/v1.0.81.md)    | 2026-11-11 | 自定义头像（v1.0.82 修复上传失败）                                           |
| [v1.0.80](./docs/releases/v1.0.80.md)    | 2026-11-11 | Cursor 思考区块显示推理摘要，兼容 DeepSeek / OpenRouter 风格推理字段         |
| [v1.0.79](./docs/releases/v1.0.79.md)    | 2026-11-09 | 本地账号缓存、明文 Key 加密落盘，减少 API 请求                               |
| [v1.0.78](./docs/releases/v1.0.78.md)    | 2026-11-09 | Cursor Agent 本地文件工具与工作区授权、一键恢复原生配置                      |
| [v1.0.77](./docs/releases/v1.0.77.md)    | 2026-11-06 | 批量部署终端、Cursor Bridge 端口自愈、后台任务不阻塞界面                     |

</details>

完整历史见 [docs/releases](./docs/releases/) 与 [GitHub Releases](https://github.com/TF49/AI-Helper/releases)。

## 常见问题

### Bob AI Helper 是什么？

Bob AI Helper（应用内显示为 AI Helper）是一款 MIT 开源的桌面工具，在 Windows 和 macOS 上统一配置 Cursor、Claude Code、OpenAI Codex CLI、ChatGPT Desktop、WorkBuddy、Accio Work 与 DeepSeek Harness 的 API 地址、API Key 和模型，并负责本地配置复核、本地 Bridge 和客户端启动。

### AI Helper 免费吗？

免费。客户端以 MIT 协议开源；模型调用按 Bob API 的用量计费。

### 可以连接哪些 API 节点？

分组配置固定使用 `https://api.bob-api.com`，登录和账号管理仍使用 Bob API 账号服务。

### API Key 会被上传吗？

密钥保存在本机。账号密钥只发送到 Bob API，系统使用 Windows DPAPI 或 macOS 钥匙串保护会话凭据。

### 如何让 Cursor 使用 glm-5.3 等第三方模型？

在 Cursor 卡片点「选择分组」，选取包含目标模型的分组。AI Helper 会自动匹配模型、启动本地 Bridge（默认 `127.0.0.1:8969`）并接入 Cursor。配置成功后重新打开 Cursor。详见 [Cursor 配置教程](https://helper.bob-api.com/guides/cursor-custom-model.html)。

<details>
<summary>更多问题：Cursor Bridge、Claude Code、ChatGPT 桌面端、DeepSeek Harness、配置覆盖、托盘运行、macOS 提示“已损坏”</summary>

### Cursor 为什么需要本地 Bridge？

Cursor 的部分通信使用 Connect-RPC / HTTP2 和内部消息格式，只修改 OpenAI Base URL 不能完整接入所有第三方模型。Bridge 负责请求、模型列表和流式响应之间的协议转换。

### Claude Code 的配置写在哪里？

Claude Code 从 `~/.claude/settings.json` 的 `env` 字段读取 `ANTHROPIC_BASE_URL`、`ANTHROPIC_AUTH_TOKEN` 和 `ANTHROPIC_MODEL`。AI Helper 会合并写入这三个字段并保留其他设置。详见 [Claude Code 配置教程](https://helper.bob-api.com/guides/claude-code-custom-api.html)。

### ChatGPT 桌面端和 Codex CLI 共用哪些设置？

ChatGPT 桌面端和 Codex CLI 共用 `~/.codex/config.toml`，读取其中的 `[model_providers.custom]`，并由顶层 `model_provider` 指向它。AI Helper 会自动写入服务地址和模型。Windows 上 Key 放进 `CUSTOM_OPENAI_API_KEY` 用户环境变量（`env_key`）。macOS 将密钥存入登录钥匙串，并通过用户登录任务恢复图形会话环境变量 `CUSTOM_OPENAI_API_KEY`。请先把 AI Helper 安装到应用程序文件夹，允许后台运行并保持安装位置不变。首次保存后按 ⌘Q 退出 ChatGPT，再从程序坞打开。

每次覆盖已有配置时，`config.toml.bak` 只保留本次写入前的版本，可能含旧密钥，请勿分享。一键恢复优先使用首次修改前单独保存的快照，避免把上一次的中转地址当作官方配置。

### 配置 DeepSeek Harness 会影响我的 DeepSeek 官方账号吗？

不会。AI Helper 只配置 DeepSeek Harness 桌面版（`~/.dsh/profiles/desktop/cordis.patch.yml`，设置了 `DSH_HOME` 时以其为准），只写入 `aihelper-*` 路由和 `AIHELPER_*` 密钥引用。DeepSeek 官方账号登录、官方 API Key 路由（`api.deepseek.com`）和你自建的路由都原样保留。首次使用前请先启动一次 DeepSeek Harness 完成初始化，保存后重启即可看到新路由。详见 [DeepSeek Harness 配置教程](https://helper.bob-api.com/guides/deepseek-harness-custom-api.html)。

### 选择分组会覆盖原有配置吗？

AI Helper 会修改 API 地址、Key 和模型相关设置。WorkBuddy 获取到完整列表后会替换全部自定义模型。若要保留其他模型，请在 WorkBuddy 面板中单独编辑已有模型的高级参数。需要还原时，可在设置页点击「恢复为官方」，使用 AI Helper 首次修改前保存的快照。

### 关闭 AI Helper 后 Bridge 会中断吗？

点击窗口关闭按钮时，AI Helper 转入系统托盘继续运行，Bridge 不会停止；从托盘彻底退出后，Bridge 随进程结束。

### macOS 提示“已损坏，无法打开”怎么办？

这是 Gatekeeper 的隔离标记导致的。在终端执行 `xattr -cr /Applications/AI\ Helper.app`，或在访达中右键应用选择“打开”。

</details>

## 本地开发

贡献指南见 [CONTRIBUTING.md](./CONTRIBUTING.md)。

<details>
<summary>环境要求、开发命令、检查与构建、技术架构</summary>

### 环境要求

- Node.js 18 或更高版本
- pnpm 9 或更高版本（项目当前锁定 pnpm 10）
- Rust stable 工具链
- Windows：Visual Studio C++ Build Tools 与 WebView2
- macOS：Xcode Command Line Tools

### 启动开发环境

```bash
git clone https://github.com/TF49/AI-Helper.git
cd AI-Helper
pnpm install
pnpm dev
```

仅启动浏览器中的前端调试页面：

```bash
pnpm dev:renderer
```

### 检查与测试

```bash
pnpm typecheck
pnpm test:security
pnpm test:workflows
pnpm lint:rs
cargo test --manifest-path src-tauri/Cargo.toml
```

### 生产构建

```bash
pnpm build
```

正式桌面产物应通过 Tauri CLI 构建。不要把裸 `cargo build --release` 生成的可执行文件当作最终发布包，因为它不会自动完成前端生产资源的构建与嵌入。

### 技术架构

| 层级     | 技术与职责                                                |
| -------- | --------------------------------------------------------- |
| 桌面壳   | Tauri 2，窗口、托盘、更新与系统集成                       |
| 前端     | React 18、TypeScript、Vite、Tailwind CSS、Radix UI        |
| 本地核心 | Rust 2024、Tokio、Reqwest，负责配置、网络、进程与凭据策略 |
| Bridge   | Axum / Tokio，本地协议转译与流式代理                      |
| 配置格式 | TOML、JSON、SQLite 状态库及各客户端原生文件               |

```text
AI-Helper/
├─ src/                  React 客户端与 Agent 配置界面
├─ src-tauri/            Rust 本地核心、Bridge、更新器与系统集成
├─ website/              官网、使用教程、下载配置与在线诊断页
├─ docs/releases/        版本发布记录
├─ docs/security/        安全审查与修复记录
├─ docs/deploy/          服务器部署说明
├─ scripts/              构建、发版、版本同步与校验脚本
└─ README.png            README 客户端截图
```

</details>

## 文档、贡献与许可 📚

- [更新日志](./docs/releases/) · [安全文档](./docs/security/) · [使用教程](https://helper.bob-api.com/guides/)
- [问题与功能建议](https://github.com/TF49/AI-Helper/issues) · [版本发布页](https://github.com/TF49/AI-Helper/releases)
- [贡献指南](./CONTRIBUTING.md) · [安全策略](./SECURITY.md) · [行为准则](./CODE_OF_CONDUCT.md)

欢迎提交 Issue 或 Pull Request。涉及配置写入、凭据处理、Bridge 和更新链路的改动，请同时补充对应测试和升级说明。

AI Helper 使用 [MIT License](./LICENSE) 发布。第三方依赖许可见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
