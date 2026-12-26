# 编辑日志

这个项目由 Claude 和 Codex 一起修改。每次改完代码、配置、脚本或文档，在这里加一条；每次 push、打标签或发布 Release，在「上传日志」加一行。开工前先读最上面几条，了解另一方刚改了什么、留下了什么没做完。

怎么写、什么时候写，见 `.agents/skills/edit-log/SKILL.md`。这个仓库是公开的：不要写密钥、令牌、账号、邮箱、本机路径或客户信息。

## 在 Claude 和 Codex 之间接手

- **共用一个工作目录**时，另一款软件能立即读到已保存的文件。先运行 `git status -sb`，再看本页最新的编辑和上传记录，确认分支、未提交改动及待办。写日志前重新读取，保留另一方刚加的条目。
- **使用不同克隆或工作树**时，先确认对方工作的分支与 PR。另一台电脑只能取得已推送的提交。运行 `git fetch origin` 后，再用 `git status -sb` 核对当前分支与上游的差距；若工作区干净且只落后上游，可用 `git pull --ff-only` 同步。若分支已分叉，先比较两边的提交和日志，再合并双方的条目。
- **交给下一位时**，在编辑记录里写明改了什么、实际验证结果和遗留事项。上传表注明远端分支或 PR 链接，并区分已推送、已合并和已发布。两份提交哈希不同但内容相同时，可用 `git rev-parse '<提交>^{tree}'` 核对整棵文件树。

新克隆中，Codex 的入口是 [.agents/skills/edit-log/SKILL.md](../.agents/skills/edit-log/SKILL.md)，Claude Code 的入口是 [.claude/rules/edit-log.md](../.claude/rules/edit-log.md)。两者都指向本页。

## 编辑日志

新的在上。时间是写日志那台电脑的本地时间。

<!-- EDIT-LOG:新条目加在这一行下面 -->

### 2026-12-27 00:23 · Codex · 六款客户端改为选择分组，连续两次核对本地配置后才显示成功

- **分支**：`main`
- **改动**：首页、批量、设备管理和六个客户端面板共用分组选择窗口。当前账号的可用分组经客户端限制过滤后显示，选中即重新检查权限，复用或创建该组密钥，从 `api.bob-api.com` 获取完整对话模型目录，自动匹配并写入。没有完整目录或兼容模型时保留原设置。WorkBuddy 先备份再替换自定义模型，DeepSeek Harness 核对落盘路由、协议、密钥引用及默认模型。最多读三轮，连续两轮一致才记录绑定。批量重试只重写失败项。
- **文件**：`src/App.tsx`、`src/components/`、`src/lib/{groupSetup,quickConfig,verifyQuickConfig,workbuddyQuick,dshQuickPayload}.ts`、`src/types.ts`、`src-tauri/src/` 下的授权、网关、模型目录与客户端配置模块、前端及中转回归脚本、`package.json`、中英文 README。
- **验证**：前端行为检查 142 项、分组配置 15 项、Rust 库测试 587 项通过，Rust 另有 10 项忽略。TypeScript、Vite、Rust 格式和 Clippy、工作流检查、Codex 两平台 20 个回环用例及差异检查通过。离线渲染验证搜索、点击、回读成功及失败。macOS 本地构建已原地安装并重启，校验了签名和安装内容。实机 WorkBuddy 显示配置成功，主文件中 7 个自定义模型均指向新网关，未见旧服务商名称。
- **遗留**：其余客户端使用模拟回读和隔离测试，未在用户环境中批量改写。自动核对不发送模型对话请求。该构建使用本地签名，覆盖后 macOS 仍可能重新请求钥匙串授权。未发布。

### 2026-12-27 00:03 · Codex · 统一一键配置分组，拦截不可用密钥和不完整列表

- **分支**：`main`
- **改动**：首页单项、重新配置和批量配置统一核对当前账号的实时授权，默认用 `auto`，按客户端优先复用同组有效密钥。授权不足、密钥停用或过期、额度耗尽、读取失败和列表未收齐时停止自动创建，界面提示具体原因。核对缓存里的绑定、账号和分组，切组前重新确认权限。WorkBuddy 选中无密钥模型或删除最后一项时清空旧凭据，保存后按目标模型回读。WorkBuddy 和 DeepSeek Harness 获取模型时遇到明确的授权拒绝会停止写入。
- **文件**：`src-tauri/src/{auth,workbuddy}.rs`、`src/lib/{quickConfig,tokenStatus,api,dshQuickPayload,workbuddyQuick}.ts`、`src/components/` 的首页、批量配置、密钥选择、分组监控、初始化和 WorkBuddy 面板、`scripts/test-frontend-security.mjs`、中英文 README。
- **验证**：Rust 库测试 582 项通过、10 项忽略，前端行为检查 144 项通过。Rust 格式、Clippy、类型检查、构建与差异检查通过。离线检查两种窗口尺寸。macOS 本地构建已原地安装并启动，核对了签名、进程路径和前端产物。首次覆盖后两次手动刷新余额均成功，登录完成后观察超过 10 分钟未发现额外的钥匙串访问。
- **遗留**：使用本地临时签名，重新构建后系统仍可能要求授权读取已有凭据。分组和创建流程使用模拟数据验证，未用真实账号创建密钥或调用模型，未发布。

### 2026-12-26 23:46 · Codex · WorkBuddy 不再回填已删除的模型，减少账号刷新时的钥匙串访问

- **分支**：`main`
- **改动**：读取 WorkBuddy 时以主配置为准，不从兼容目录或备份补回删除项。明确保存时分别处理各目录并备份、回读和校验。一键配置在取得完整清单后替换旧的自定义模型，保留内置项。清单缺失、分页未完或单项设置时只更新目标模型。刷新账号资料和切换所选密钥时沿用已保护的凭据引用，保留登录、会话恢复和凭据轮换时的安全校验。
- **文件**：`src-tauri/src/{workbuddy,lib,model_fetch,auth,secret_storage}.rs`、`src/lib/{api,workbuddyQuick}.ts`、`src/components/` 下的配置面板、批量入口及测试对话框、`scripts/test-frontend-security.mjs`、`README.md`、`README_ZH.md`。
- **验证**：Rust 库测试 573 项通过、10 项忽略，前端安全检查 137 项通过，格式、Clippy、类型检查和前端构建通过。模拟钥匙串不可用时连续刷新资料 20 次，凭据引用未改变。离线检查两种窗口尺寸的配置提示。本地 macOS 测试包通过签名校验。
- **遗留**：未启动测试包或调用真实模型，未用正式签名版本实测 macOS 钥匙串弹窗次数。未发布。

### 2026-12-26 22:41 · Codex · 恢复优先使用原始备份，缺失时回到默认连接，保存后回读核对

- **分支**：`main`
- **改动**：参考 CC Switch 的 Codex 与 Claude 官方预设，缺少首次接管快照时只移除可识别的接入设置，保留用户的模型、MCP 和其他自定义项。WorkBuddy 与 DeepSeek Harness 同步处理无备份恢复和多文件写入。修正 Cursor 把原生预览地址误判为接入补丁的问题，缺少 Glass 备份时先尝试本地还原，macOS 上必要时从同版本官方安装包读取文件并核对签名清单。保存、删除和恢复后重新读取目标文件，另核对状态库、凭据及连接服务。单项和批量操作区分成功、跳过和失败，显示具体错误，浏览器预览不再模拟保存成功。
- **文件**：`src-tauri/src/` 下的 `safe_fs.rs`、`reset.rs`、各客户端、凭据和应用路径模块，新增 `cursor/official.rs`，更新 Cargo 依赖、`src/components/`、`src/lib/`、`src/types.ts`、前端测试及中英文 README。
- **验证**：Rust 564 项通过、10 项默认跳过。另单独验证两项 Cursor 安装包测试，macOS 3.27.14 临时副本分别缺少 Glass 备份和全无备份时，恢复的三个文件均与官方包逐字节一致。前端 133 项、类型检查、渲染端构建、工作流检查、Rust 格式、Clippy 和差异检查均通过。本地桌面开发版已启动。
- **遗留**：未在真实账号或钥匙串上执行恢复，未验证 Windows 与 Linux 原生环境。非 macOS 上若无法从本地可靠还原 Cursor 核心文件，会提示使用同版本官方安装程序修复。

### 2026-12-26 22:06 · Codex · 合并上游 1.0.94 的公告、令牌切组和 macOS 登录恢复功能

- **分支**：`main`
- **改动**：对齐 TF49 主线至 `8ef0172e`，补充公告中心与发布后台、令牌切组回读校验、模型和分组限制、订阅错误提示、账号密钥节点约束、ChatGPT 旧配置迁移及 macOS 钥匙串登录恢复。公告按产品版本匹配，Mac 更新仍按本仓库的完整构建号验签。保留本地免登录手动配置、保存与测试分离、Claude 桌面版和 Codex CLI 入口。同步中英文官网、教程和版本记录，Apple 芯片下载仍使用本仓库。
- **文件**：`src/App.tsx`、`src/components/`、`src/lib/`、`src-tauri/src/`、`server/`、`scripts/`、`website/`、版本配置、README 与公告发布指南。
- **验证**：TypeScript、前端构建、原生开发构建、Rust 格式和 Clippy、发布工作流检查均通过。前端 119 项通过，Rust 常规测试 541 项通过、8 项按标记跳过。另用临时应用通过签名更新安装测试，验证两种架构 DMG、错误签名和篡改拒绝。20 个 Codex CLI 本地请求场景、临时数据库与浏览器的公告发布/已读/离线/重连、两种登录状态首页、中英文下载页与镜像校验均通过。
- **遗留**：未改动真实钥匙串或登录项，未在真实账号上切组，未跑 Windows 原生环境和云端签名公证。未部署网站或公告服务，未发布新安装包。

### 2026-12-07 14:23 +07:00 · Codex · 审查首页的保存与测试流程

- **分支**：`feat/home-apply-and-test` → `main`，见 [PR #4](https://github.com/d100000/AI-Helper/pull/4)。
- **改动**：修复批量窗口关闭或账号切换后仍可能写入旧密钥的问题。首页用实际保存的模型、地址和协议测试；WorkBuddy 测试采用只读入口，模型列表获取失败时保留已有模型。批量部分成功时只提示重启已保存的客户端。中英文 README 补充了新旧版本的操作差异。
- **文件**：首页卡片及单项、批量配置弹窗，`src/lib/` 的测试与模型选择逻辑，Rust 的路径检测、WorkBuddy 配置与只读文件访问，以及前端和 Rust 回归用例。
- **验证**：本机前端行为测试 105 项通过，TypeScript、工作流检查、渲染器构建、Rust 格式检查和全目标 Clippy 均通过。Rust 库测试 518 项通过，7 项按标记跳过。合并前 GitHub 的 6 项检查全部通过，覆盖 Windows、macOS 和 Linux，以及 macOS 签名更新和 DMG 回归测试。[查看 CI 结果](https://github.com/d100000/AI-Helper/actions/runs/47771921663)
- **遗留**：本轮使用模拟 IPC 和临时配置验证，未用真实账号调用付费模型，未在打包应用中操作 Claude 桌面版。

### 2026-12-05 15:25 · Claude · 配置不再等测试通过；首页卡片加「测试接口」；Claude 桌面版单独一张卡

- **分支**：`feat/home-apply-and-test`（从 `main` 的 `1e10a5fc` 拉出），未提交、未推送。
- **改动**：
  - **保存和测试拆开。** 之前一键配置、高级面板保存、「全部配置」都要先发一次真实请求，通过了才写配置。有些模型只接受软件本身发来的请求（服务器回 403「只接受 Claude Code 这类客户端」），在这里永远测不通，配置就写不进去，卡片还会误报「登录失效」。现在 `TerminalTestModal` 多了 `mode`：`apply`（默认，高级面板也走这个）只写配置、不发请求；`test` 只发一次请求、不写任何东西。`apply` 写完后弹窗里有一个可选的「测试接口」按钮，它的结果只显示在弹窗里，失败也不影响已写入的配置。`BatchTerminalModal` 同样只写不测。保存命令本来就不要求测试凭证，所以后端没有改动。
  - **首页卡片加「测试接口」。** 已配置的卡片多一个链接，用已保存的地址、密钥和模型测一次（不需要当前登录着账号；Claude Code 模型名末尾的 `[1m]` 发请求前去掉）。测试没通过时卡片主按钮保持「打开」不变，只把那句话换成原因，旁边给「重新测试」；有更合适的下一步时主按钮才换成它。
  - **失败原因分类。** `classifyTestFailure` 多收一个 `detail`（后端只把服务器的错误正文放在「错误详情:」那行日志里，弹窗把它截下来传进去），先识别「只接受自家客户端」这种 403，告诉用户直接在软件里试。其余 401 / 403 的下一步从「重新登录」改成「重新配置」：测试用的是已保存的密钥，重新配置会从账号换上可用的，没登录时它会先引导登录。
  - **区分命令行版和桌面版。** 首页那张 Claude Code 卡一直是命令行版，「打开」启动的是终端里的 `claude`。现在副标题以「命令行版」开头，按钮写成「在终端里打开 Claude Code」；装了 Claude 桌面版时旁边多一张「Claude App」说明卡，写明它只用官方账号、这里配置的模型对它不生效，只有一个「打开 Claude App」按钮。新增后端命令 `open_claude_desktop`（macOS 上按 Bundle ID 调系统的「打开」，从不结束进程）。这张卡不在 `agents` 里，不计入已配置数量、托盘和「全部配置」。卡片标题很窄，长名字会被截断，所以区分词放在副标题开头和按钮上，没有放进标题。
- **文件**：`src/components/TerminalTestModal.tsx`、`src/components/workbench/AgentMatrixLobby.tsx`、`AgentCard.tsx`、`BatchTerminalModal.tsx`；`src/lib/testFailure.ts`、`api.ts`、`dshQuickPayload.ts`、`workbuddyQuick.ts`；`src/components/DshPanel.tsx`、`ConfigConfirmStep.tsx`、`AppPathsPanel.tsx`（文案）；`src-tauri/src/app_paths.rs`、`lib.rs`；`scripts/test-frontend-security.mjs`
- **验证**：类型检查通过；前端行为测试 92 项通过（新增 7 项：保存不发请求、测试不写配置、批量配置不测、首页两种模式、桌面版卡片只会被打开、卡片的测试状态、说明卡）；工作流检查通过；`cargo fmt --check`、clippy（`-D warnings`）通过，Rust 单元测试 517 项通过。在浏览器预览（模拟数据，窗口 1040×680）里点过：测试通过、测试 403 失败、失败后重新配置成功、高级面板保存后再测。**没有**在真实桌面应用里对着真实服务验证，也没有在真实应用里点「打开 Claude App」（只确认了本机能按 Bundle ID 找到它）。
- **遗留**：
  - 这台电脑 3000 端口被别的项目占用，浏览器预览用的是 3100。
  - `website/` 下的教程和 `llms-full.txt` 还写着「先做连通性测试再写入」，没有改。下一个 macOS 版本的发布说明（`docs/releases/`）也还没写。
  - DeepSeek Harness 面板以前靠保存前的测试拦住「模型不在 Key 当前分组」的情况，现在只剩面板上的黄色提示，不再拦截。
  - 让 Claude 桌面版本身用上配置的模型（它的第三方推理配置）没有做，需要先调研。
- **仅本机**：`CLAUDE.md` 里两句关于「先测试再保存」的说明已改成现在的做法；`AGENTS.md` 里同样的那句（"runs a real streaming connection test first"）没有动，Codex 接手时请自己核对。`.claude/launch.json` 加了一个 3100 端口的浏览器预览配置。

### 2026-12-05 01:34 +07:00 · Codex · 收录同类配置工具调研

- **分支**：`codex/configuration-tool-research`，合并目标和最新状态见 [PR #3](https://github.com/d100000/AI-Helper/pull/3)。
- **改动**：收录一份中文报告和五份来源笔记，便于核对产品建议与原始观察。公开版代理笔记将涉及第三方客户端拦截和凭据的操作细节概括为功能对比，原稿已在本机备份。
- **文件**：`reports/`、`research_notes/`、`docs/EDIT_LOG.md`。
- **验证**：在全新克隆中确认六份文档、两款工具的入口和共享日志齐全。已读取六份 Markdown 文件，573 处引用均为 HTTPS 链接。未逐条检查外站是否在线。

### 2026-12-05 01:32 +07:00 · Codex · 新克隆可从 Claude Code 和 Codex 接手同一份日志

- **分支**：本地 `main`，交接文档随合并请求上传。
- **改动**：给 Claude Code 增加随仓库分发的项目规则，沿用 Codex 的 `edit-log` 技能；贡献指南和两款工具都指向本页。补充同一目录、不同工作树和跨机器接手时的同步步骤。
- **文件**：`.claude/rules/edit-log.md`、`.gitignore`、`CONTRIBUTING.md`、`docs/EDIT_LOG.md`。
- **验证**：在隔离的 Git 仓库中，Codex CLI 的 `skills/list` 识别并启用了本仓库的 `edit-log`；空仓库对照为零。已检查交接链接、公开文件和七个本机私有路径的 Git 忽略规则。
- **遗留**：Claude Code 的入口已做文件与链接检查，尚未在其 CLI 中做会话验证。

### 2026-12-05 01:30 · Claude · 新增编辑日志和 edit-log Skill

- **分支**：main
- **改动**：新增本文件，补录了这个 fork 到目前为止的提交和上传记录。新增 `.agents/skills/edit-log/SKILL.md`，规定每次修改后加一条编辑记录、每次上传后加一行上传记录。
- **文件**：`docs/EDIT_LOG.md`、`.agents/skills/edit-log/SKILL.md`
- **仅本机**：`CLAUDE.md` 和 `AGENTS.md` 各加了一条指向本日志的规则；`.claude/skills/edit-log` 和 `.codex/skills/edit-log` 是指向上面那个 Skill 的软链接。这四处都被 `.gitignore` 忽略，换一台电脑或换一个工作目录需要重新建。
- **验证**：软链接能读到同一份 `SKILL.md`。没有在 Codex 里实际运行确认它能发现这个 Skill。

### 2026-12-05 00:10 · Claude · 不再把 Claude 桌面版当成命令行版 Claude Code

- **分支**：`fix/claude-desktop-detection`，已快进合并到本地 main（`951ce88b`）
- **改动**：Claude 桌面版和它自带的那份 Claude Code 进程名都是 `claude`，之前会被认成正在运行的命令行版，首页卡片因此显示「打开」，点了报「未找到 Claude CLI 安装路径」，「重新打开」还会把桌面版关掉。现在桌面版的路径不参与命令行版的进程匹配、保存路径和启动，另外单独报告为 `claude_desktop`（只用于提示）。首页卡片只有在软件真的能启动时才显示「打开」，磁盘上留有配置文件不再算已安装（Claude Code、ChatGPT/Codex、WorkBuddy、DeepSeek Harness）。只装了桌面版时，Claude Code 卡片会说明需要另外安装命令行版，并给安装指南。
- **文件**：`src-tauri/src/app_paths.rs`、`process_manager.rs`、`claude.rs`；`src/components/workbench/AgentMatrixLobby.tsx`、`AgentCard.tsx`；`src/lib/api.ts`、`src/types.ts`；`scripts/test-frontend-security.mjs`
- **验证**：Rust 517 个测试通过，前端 85 项通过（新增 2 条首页回归测试），类型检查、clippy、`cargo fmt` 通过。在只装了桌面版的 Mac 上，修复前探测结果是「正在运行的 Claude Code」，修复后是「未找到」。
- **遗留**：没有在打包后的应用里点过；Windows 上桌面版的路径特征来自文档，没有实测。这个修复不在任何已发布的版本里。只装了桌面版的用户仍然不能在 Claude 桌面版里用网关，那需要另外做（在终端里启动桌面版自带的 Claude Code，或给桌面版写第三方推理配置），都还没开始。

### 2026-12-01 21:20 · Claude · GitHub API 不通时自动更新仍能工作

- **分支**：`fix/macos-update-fallback`（`afe5d71e`），没有合并
- **改动**：检查更新时 `api.github.com` 失败，改为回退到带签名的 `releases/latest/download/latest.json`；静默检查失败后 15 分钟重试，不再等 6 小时。
- **文件**：`src-tauri/src/macos_updater.rs`、`src/components/ForceUpdateModal.tsx`
- **遗留**：已推送但没有 PR，没跑过 CI。已发布的 v1.0.88-macos.7 不含这个回退，连不上 `api.github.com` 时检查更新会静默失败。

### 补录：2026-11-27 至 2026-11-29（来自 git 历史）

这些提交发生在本日志建立之前，只有提交说明，没有当时的验证记录。「未署名」表示提交里没有写是谁改的。

| 提交时间 | 谁 | 提交 | 改动 |
| --- | --- | --- | --- |
| 11-29 16:28 | 未署名 | `e779caff` | 打包测试改用真正的 Node 读取测试数据 |
| 11-29 16:19 | 未署名 | `a345c5ab` | 手动运行云端发布时，需要明确选择才共享测试产物 |
| 11-29 16:17 | 未署名 | `007f143f` | 新增云端发布流程：在 GitHub 上构建、签名、公证 macOS 版 |
| 11-29 15:51 | 未署名 | `d26701d8` | macOS 版从本仓库的 GitHub Releases 自动更新，更新清单带签名校验 |
| 11-29 13:33 | Claude | `671560cb` | 发布说明按实际发布的构建命名（v1.0.88-macos.6） |
| 11-29 13:15 | Claude | `a1548391` | 技能广场：给 WorkBuddy、Codex、Claude Code、DeepSeek Harness 一键添加技能 |
| 11-29 13:15 | Claude | `ed23324a` | 托盘显示状态和余额；配置失败时给出下一步按钮 |
| 11-29 02:30 | Claude | `4060a23d` | 首页显示版本和构建时间；配置成功后给出确认 |
| 11-29 01:09 | Claude | `980cbad4` | 每个客户端都写入模型真实的上下文窗口 |
| 11-29 01:09 | Claude | `92331c10` | WorkBuddy 模型同步、环境变量冲突检查、新版本提示、更易懂的报错 |
| 11-28 15:28 | Claude | `7ad67719` | 本仓库开始发布自己的 Apple Silicon 构建（`-macos.N` 标签） |
| 11-28 15:09 | Claude | `1414a0a2` | 社区入口（QQ、微信、抖音）改为后台可配置 |
| 11-28 15:09 | Claude | `172b3152` | 首页列出全部 WorkBuddy 模型、官方下载链接，列表默认展开 |
| 11-28 15:09 | Claude | `26d02ab6` | 配置 Claude Code 后跳过它首次启动的登录流程 |
| 11-28 15:09 | Claude | `0124f01b` | macOS 上按应用包识别 WorkBuddy |
| 11-28 13:03 | Claude | `5ffe6309` | Codex 在 macOS 上能拿到 API key；去掉被忽略的 `api` 字段 |
| 11-28 13:03 | Claude | `3dcbe75a` | 面向新手的首页；每款软件可以单独恢复为官方 |
| 11-27 22:46 | 未署名 | `3f1ef9d1` | 简化 macOS 下载和安装说明 |
| 11-27 22:40 | 未署名 | `f2ebbd6b` | 新增 macOS 命令行安装脚本 |

## 上传日志

新的在上。记录 push、标签、Release 和发布流程的运行，包括失败的。

<!-- UPLOAD-LOG:新记录作为表格的第一行，加在表头分隔行的下面 -->

| 时间 | 谁 | 动作 | 目标 | 提交 | 结果 |
| --- | --- | --- | --- | --- | --- |
| 2026-12-07 14:34 +07:00 | Codex | 合并推送 | [#4](https://github.com/d100000/AI-Helper/pull/4) → `origin/main` | 功能提交 `b4cdceb1` | 本次合并收录首页改动、审查修复及上传记录，[合并前 CI](https://github.com/d100000/AI-Helper/actions/runs/47771921663) 全部通过 |
| 2026-12-07 14:27 +07:00 | Codex | PR | [#4](https://github.com/d100000/AI-Helper/pull/4) → `main` | `b4cdceb1` | 提交首页保存与测试流程的改动及审查修复 |
| 2026-12-07 14:27 +07:00 | Codex | push | `origin/feat/home-apply-and-test` | `b4cdceb1` | 已上传，核对了全部 20 个文件，本地与远端文件树一致 |
| 2026-12-05 01:38 +07:00 | Codex | 合并 | [#3](https://github.com/d100000/AI-Helper/pull/3) → `main` | `1e10a5fc` | 调研文档已合并，[主分支 CI](https://github.com/d100000/AI-Helper/actions/runs/47399805567) 已通过 |
| 2026-12-05 01:36 +07:00 | Codex | 合并 | [#2](https://github.com/d100000/AI-Helper/pull/2) → `main` | `0685328d` | 共享日志和两款工具的交接入口已进入默认分支 |
| 2026-12-05 01:36 +07:00 | Codex | 合并 | [#1](https://github.com/d100000/AI-Helper/pull/1) → `main` | `808e0780` | Claude 检测修复已进入默认分支；[跨平台 CI](https://github.com/d100000/AI-Helper/actions/runs/47397612029) |
| 2026-12-05 01:35 +07:00 | Codex | PR | [#3](https://github.com/d100000/AI-Helper/pull/3) | `4c160808` | 六份调研文档已上传，合并结果见 PR |
| 2026-12-05 01:35 +07:00 | Codex | push | `origin/codex/configuration-tool-research` | `4c160808` | 成功，与本地 `52362e3e` 的文件树一致 |
| 2026-12-05 01:33 +07:00 | Codex | PR | [#2](https://github.com/d100000/AI-Helper/pull/2) | `e6e6d40a` | 交接文档已提交审阅，基于 #1 的修复 |
| 2026-12-05 01:33 +07:00 | Codex | push | `origin/codex/shared-edit-log` | `e6e6d40a` | 成功，包含 Claude 的日志和 Codex 的交接规则；与本地 `d77e080d` 的文件树一致 |
| 2026-12-05 01:25 +07:00 | Codex | PR | [#1](https://github.com/d100000/AI-Helper/pull/1) → `main` | `ffabab4a` | 已创建，开始跨平台 CI |
| 2026-12-05 01:25 +07:00 | Codex | push | `origin/fix/claude-desktop-detection` | `ffabab4a` | 通过 GitHub 应用上传；与本地 `951ce88b` 的文件树一致 |
| 2026-12-05 01:10 | Claude | push | `origin/main` | `951ce88b` | 未完成：这台电脑没有登录 GitHub，等登录后重试 |
| 2026-12-05 00:10 | Claude | push | `origin/fix/claude-desktop-detection` | `951ce88b` | 失败：原因同上，之后改为合并进 main 再推 |
| 2026-12-01 | 未署名 | push | `origin/fix/macos-update-fallback` | `afe5d71e` | 成功；没有开 PR |
| 2026-11-29 08:28 UTC | 未署名 | push | `origin/main` | `e779caff` | 成功，CI 通过 |
| 2026-11-29 08:18 UTC | 未署名 | 发布流程 | macOS Cloud Release，手动运行两次 | main | 两次都被取消；云端发布到现在没有成功过 |
| 2026-11-29 07:52 UTC | 未署名 | Release | `v1.0.88-macos.7` | `d26701d8` | 已发布，GitHub 标为 latest。附件：DMG、`.app.tar.gz`、`latest.json`、`latest.json.sig`、`SHA256SUMS.txt`。第一个带自动更新的版本 |
| 2026-11-29 06:38 UTC | 未署名 | Release | `v1.0.88-macos.6` | `671560cb` | 已发布。附件：DMG、PKG、`SHA256SUMS.txt`；没有自动更新包 |
| 2026-11-28 08:50 UTC | 未署名 | Release | `v1.0.88-macos.2` | `7ad67719` | 已发布。附件：DMG、PKG、`SHA256SUMS.txt` |
| 2026-11-27 16:02 UTC | 未署名 | Release | `v1.0.88-macos.1` | `3f1ef9d1` | 已发布，没有附件 |
