English | [简体中文](./README_ZH.md)

<p align="center">
  <img src="./public/brand-logo.png" alt="Bob AI Helper logo" width="200" />
</p>

<h1 align="center">Bob AI Helper</h1>

<p align="center">
  <b>Open-source desktop config manager and local bridge for AI coding clients.</b><br />
  Group-based Bob API setup for Cursor, Claude Code, OpenAI Codex CLI, ChatGPT Desktop, WorkBuddy, Accio Work and DeepSeek Harness.
</p>

<p align="center">
  <a href="https://github.com/TF49/AI-Helper/releases/latest"><img src="https://img.shields.io/github/v/release/TF49/AI-Helper?style=flat-square&label=release" alt="Latest release"></a>
  <a href="https://github.com/TF49/AI-Helper/releases"><img src="https://img.shields.io/github/downloads/TF49/AI-Helper/total?style=flat-square&label=downloads" alt="Total downloads"></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-22c55e?style=flat-square" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-0078D4?style=flat-square" alt="Platform: Windows | macOS">
  <a href="https://github.com/TF49/AI-Helper/stargazers"><img src="https://img.shields.io/github/stars/TF49/AI-Helper?style=flat-square" alt="GitHub stars"></a>
</p>

<p align="center">
  <a href="https://github.com/TF49/AI-Helper/releases/latest">Download</a> ·
  <a href="https://helper.bob-api.com/en/">Website</a> ·
  <a href="https://helper.bob-api.com/en/guides/">Guides</a> ·
  <a href="./docs/releases/">Changelog</a> ·
  <a href="https://github.com/TF49/AI-Helper/issues">Issues</a>
</p>

**Bob AI Helper** (shown in the app as "AI Helper") is a free, MIT-licensed desktop app for Windows and macOS. Sign in to Bob API and choose a group for your installed clients. AI Helper selects compatible models, saves each client’s settings and verifies them locally. Cursor and Accio Work use a built-in local bridge. DeepSeek Harness routes the models available to your key by protocol.

- **Current version:** <!--ver-->v1.0.98<!--/ver--> (<!--date-->2026-12-29<!--/date-->)
- **Platforms:** Windows 10/11 x64 (requires Microsoft Edge WebView2 Runtime); macOS 11+ on Apple Silicon and Intel
- **License:** MIT. The app is free; model usage is billed by Bob API.
- **Built with:** Tauri 2, Rust, React, TypeScript

> Not to be confused with the Discourse "AI Helper" plugin or browser extensions of the same name. Bob AI Helper is the desktop configuration tool published at [helper.bob-api.com](https://helper.bob-api.com) and [github.com/TF49/AI-Helper](https://github.com/TF49/AI-Helper).

<p align="center">
  <img src="./README.png" alt="AI Helper v1.0.95 main window: new brand logo, group-based setup for WorkBuddy, Accio Work, Claude Code, ChatGPT/Codex CLI, Cursor and DeepSeek Harness, Skills plaza and announcement center" width="1040" />
</p>

## Supported clients

| Client | What AI Helper does | Config location |
| --- | --- | --- |
| Claude Code | Detects the CLI, writes and verifies `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_MODEL`, and can restart the client | `~/.claude/settings.json` (`env` block) |
| Cursor | Custom models via a local Connect-RPC / HTTP2 bridge (default `127.0.0.1:8969`); reversible client patch | `~/.ai-helper/cursor_config.json` |
| WorkBuddy | Backs up and replaces the custom model list during group setup, or edits advanced settings for one existing model at a time | `~/.workbuddy/models.json` |
| Accio Work | Custom models via a local bridge (default `127.0.0.1:8787`); model list injection | `~/.ai-helper/accio_config.json` |
| DeepSeek Harness (desktop) | Fetches every chat model of a key and writes it by protocol to `aihelper-claude` (Anthropic Messages), `aihelper-codex` (OpenAI Responses) or `aihelper-cn` (Chat Completions); multiple keys side by side; launch/restart | `~/.dsh/profiles/desktop/cordis.patch.yml` and `.credentials.yaml` (`DSH_HOME` overrides `~/.dsh`) |
| OpenAI Codex CLI | Detects, configures, verifies and launches Codex CLI with the same settings as ChatGPT Desktop | `~/.codex/config.toml` |
| ChatGPT Desktop | Detects the app, writes and verifies the custom provider’s base URL, key and model, and can restart the client | `~/.codex/config.toml` |

> WorkBuddy uses `~/.workbuddy/models.json` by default. AI Helper supports `~/.workbuddy-ai/models.json` when only the older directory exists. Refreshing or restarting does not merge the two lists or restore deleted models from a `.bak` file, even if you clear the entire list.

## Manual setup vs AI Helper

| Task | By hand | With AI Helper |
| --- | --- | --- |
| Point Claude Code at a custom endpoint | Edit the `env` block of `~/.claude/settings.json` and keep the JSON valid | Merges the three `ANTHROPIC_*` fields and leaves other settings untouched |
| Add a custom provider to ChatGPT Desktop | Write `[model_providers.custom]` in `~/.codex/config.toml`, set `model_provider`, export the key variable | Writes the provider, model and key for you |
| Use a third-party model in Cursor | Overriding the OpenAI base URL does not reach every model, because Cursor talks Connect-RPC / HTTP2 | Local bridge translates the protocol; the client patch can be reverted |
| Route DeepSeek Harness to Claude, GPT and Chinese models | Hand-edit YAML under `~/.dsh`, one route per protocol | Splits a key's models into three managed routes; your own routes are kept |
| Find the right model ID | Look it up in the provider's docs | Fetches the model list from the endpoint |
| Check that it works | Restart the client and read its error | Two consecutive checks of the saved configuration |
| Change keys across several clients | Repeat each edit per client | One panel per client, or group setup for all of them |
| Undo | Keep your own backups | Snapshot before the first change; restore from Settings |

## Download

Current release: **<!--ver-->v1.0.98<!--/ver-->**

| Platform | Package | Official mirror | GitHub |
| --- | --- | --- | --- |
| Windows 10/11 x64 | Installer `Setup.exe` | [Download](https://helper.bob-api.com/downloads/AI-Helper-v1.0.98-Windows-x64-Setup.exe) | [Download](https://github.com/TF49/AI-Helper/releases/download/v1.0.98/AI-Helper-v1.0.98-Windows-x64-Setup.exe) |
| Windows 10/11 x64 | Portable `Standalone.zip` | [Download](https://helper.bob-api.com/downloads/AI-Helper-v1.0.98-Windows-x64-Standalone.zip) | [Download](https://github.com/TF49/AI-Helper/releases/download/v1.0.98/AI-Helper-v1.0.98-Windows-x64-Standalone.zip) |
| macOS 11+ Apple Silicon | `aarch64.dmg` (signed & notarized, `v1.0.97-macos.1`) | [Download](https://helper.bob-api.com/downloads/AI-Helper-v1.0.97-macos.1-macOS-aarch64.dmg) | [Download](https://github.com/d100000/AI-Helper/releases/download/v1.0.97-macos.1/AI-Helper-v1.0.97-macos.1-macOS-aarch64.dmg) |
| macOS 11+ Intel | Maintained separately (not yet published) | — | [Releases](https://github.com/d100000/AI-Helper/releases) |

Windows builds (plus unnotarized compatibility macOS builds) are on [GitHub Releases](https://github.com/TF49/AI-Helper/releases); for first-time Apple Silicon installs, use the signed and notarized macOS build published independently at [d100000/AI-Helper Releases](https://github.com/d100000/AI-Helper/releases) (its version may lag behind Windows releases). Only download from the official site or these release pages.

- Windows needs the Microsoft Edge WebView2 Runtime (preinstalled on most Windows 11 systems).
- The Apple Silicon DMG from `d100000/AI-Helper` is signed with an Apple Developer ID and notarized by Apple, so it opens without a warning. If you install an unnotarized build from `TF49/AI-Helper` (such as Intel or legacy builds) and macOS says the app "is damaged and can't be opened", run `xattr -cr /Applications/AI\ Helper.app`, or right-click the app in Finder and choose **Open**.

## Quick start

1. Download and install the build for your OS and CPU architecture.
2. Launch AI Helper and let it detect installed clients.
3. Sign in to Bob API. Choose **选择分组** on a client card, **切换分组** to change groups, or **批量选择分组** to configure all detected clients.
4. Click a group to apply it. AI Helper selects compatible models, writes the configuration and checks it locally. The results show which clients passed and why any failed.
5. Reopen clients that were already running so they can load the new settings.

## Key features

- **Group selection.** The picker shows groups available to your account and compatible with every selected client. AI Helper checks access again, tries the client’s existing key for the selected group first, then other usable keys in that group. It only creates a key if the group has none.
- **Model selection.** AI Helper reads the available chat models from `https://api.bob-api.com` and picks a compatible model for each client. It stops before writing if access is uncertain, all keys in the group are unusable, the list is incomplete or there is no suitable model. DeepSeek Harness routes the available models by protocol.
- **WorkBuddy custom models.** AI Helper backs up the current configuration and replaces the entire custom list, including entries from other providers. Use **本地管理** to edit advanced settings for one existing model.
- **Automatic verification.** Two consecutive reads must match the intended settings within three attempts. Checks include the endpoint, key, models and any needed routes or local bridges. No chat request is sent. Retrying a partial batch only updates the clients that failed. Local checks do not confirm upstream availability or remaining quota.
- **Cursor bridge.** Translates between Cursor and OpenAI Chat Completions / Responses or Anthropic Messages. Supports text, image input, streaming, reasoning summaries and Claude tool calls. Cursor Agent can read and search workspace files; writes require per-workspace approval.
- **Accio Work bridge.** Model list, chat, image generation, Responses API and MCP proxying, with an instance token, origin checks, rate limiting and payload limits.
- **Client detection and launch.** Finds Windows, Microsoft Store and macOS installs plus Homebrew / NVM CLIs; launches, restarts and opens config files.
- **Account and usage** (with a Bob API account). Balance, keys and groups, per-channel success rate and TTFT, call logs. Wallet balances, cards and usage logs convert at the unified base rate (`¥1 = $1`, `500,000` points/USD); group and model discounts are settled server-side rather than applied twice, and unconfirmed balances never display as zero or full.
- **Unified home & SVIP skins.** All platforms (Windows and macOS) share the refreshed home screen with full sidebar navigation, active group names, effective rates and SVIP discount comparisons when selecting groups. Accounts in the `svip` group unlock 6 theme skins (Obsidian, Jade, Orbit, Deco, Prism, Carbon).
- **Announcement center.** Unread bell badge in the title bar, All / Unread / Important filters, popup alerts for important and urgent notices with a 1-hour snooze option, offline caching, and targeting by OS and client version.
- **Skill plaza.** Adds ready-made skills (weekly report, meeting minutes, code review, commit message) to WorkBuddy, ChatGPT, Claude Code and DeepSeek Harness in one click, or only to the clients you tick. It copies a `SKILL.md` folder into each client's `skills/` directory and touches no config file; a same-named skill of your own is never overwritten, and one you edited is backed up before removal.
- **Tray mode.** Closing the window keeps AI Helper and its bridges running in the system tray. The tray menu shows your balance and each configured client's status, and a system notification warns once when the balance runs low.
- **Verified updates.** Checks the official site, a China mirror and GitHub Releases, and verifies signatures, SHA-256 and version order before installing. On macOS, signed DMG download/verification and installation are decoupled with cross-platform path re-verification and a manual fallback; Windows update errors are streamlined.

## Security & config

- **OS credential storage.** Session data and cached keys are protected with DPAPI on Windows and the Keychain on macOS. On macOS, session recovery and stale-session cleanup reuse validated references and avoid repeated Keychain password prompts while preserving OS access controls. No plaintext key file of its own is kept in the app directory.
- **Key egress policy.** HTTPS only. Keys taken from a signed-in Bob API account can only be sent to Bob API domains, and requests never follow redirects with credentials attached.
- **Verified writes.** AI Helper reopens configuration files to check the saved contents and confirms that deleted files are gone. The app reports permission errors, failed writes and mismatches for each affected client.
- **Your settings are kept.** For Claude Code and ChatGPT, AI Helper merges endpoint, key and model fields into the existing configuration. WorkBuddy keeps its built-in models, conversations and other settings when the custom list changes. For DeepSeek Harness only `aihelper-*` routes and `AIHELPER_*` key refs are managed in the `desktop` profile. Your routes, `records`, comments, `!!js` tags and the official DeepSeek account and API-key routes are preserved.
- **One-click restore.** Codex / ChatGPT, Claude Code, WorkBuddy and DeepSeek Harness use the original snapshot in `~/.ai-helper/reset_state.json` when available. This may restore a previous custom endpoint. Without a snapshot, AI Helper removes recognized connection overrides so the client can use its built-in defaults. Unrelated settings are preserved.
- **Bridge hardening.** The Cursor bridge only accepts connections from processes owned by the same OS user and rejects anything it cannot verify, on top of Host / Origin and Content-Type checks.
- **Encrypted telemetry.** Diagnostics and crash reports go to `https://monitor.bob-api.com` over HTTPS.

Security reviews are in [docs/security](./docs/security/). To report a vulnerability, see [SECURITY.md](./SECURITY.md).

## FAQ

**Is AI Helper free?**
Yes. The app is MIT-licensed and free. Model usage is billed by Bob API.

**Which API endpoints can I use?**
Group setup uses `https://api.bob-api.com` and adds the path required by each client.

**Is my API key uploaded anywhere?**
AI Helper stores keys locally and sends account keys only to Bob API.

**How do I use glm-5.3 or another third-party model in Cursor?**
Choose a group on the Cursor card. AI Helper picks a compatible model, starts the local bridge (default `127.0.0.1:8969`) and connects Cursor. Reopen Cursor after verification. See the [Cursor guide](https://helper.bob-api.com/en/guides/cursor-custom-model.html).

**Will it overwrite my existing settings?**
AI Helper changes endpoint, key and model settings. In WorkBuddy, group setup replaces the custom model list when it can retrieve the full list for your key. Use the WorkBuddy panel to adjust one model’s advanced settings and keep the others. In Settings, you can restore the snapshot taken before AI Helper's first change.

<details>
<summary>More questions: Cursor bridge, Claude Code, ChatGPT Desktop, DeepSeek Harness, tray mode</summary>

**Why does Cursor need a local bridge?**
Cursor uses Connect-RPC / HTTP2 and internal message formats, so changing an OpenAI base URL alone cannot connect every third-party model. The bridge translates requests, model lists and streaming responses.

**Where does Claude Code read its model settings?**
Claude Code reads `ANTHROPIC_BASE_URL`, `ANTHROPIC_AUTH_TOKEN` and `ANTHROPIC_MODEL` from the `env` block of `~/.claude/settings.json`. AI Helper merges those three fields and keeps everything else. See the [Claude Code guide](https://helper.bob-api.com/en/guides/claude-code-custom-api.html).

**Which settings do ChatGPT Desktop and Codex CLI share?**
ChatGPT Desktop and Codex CLI both read `[model_providers.custom]` from `~/.codex/config.toml`, with the top-level `model_provider` pointing at it. AI Helper writes the provider's `base_url` and model for you. On Windows the key goes into the `CUSTOM_OPENAI_API_KEY` user variable (`env_key`). AI Helper stores the key in macOS Keychain and restores CUSTOM_OPENAI_API_KEY in the GUI session at login. Keep AI Helper in Applications, allow its background login item, then quit ChatGPT with ⌘Q and reopen it from the Dock.

When AI Helper overwrites an existing file, `config.toml.bak` keeps only the previous version. It may contain an old key. Keep it private. Reset uses a separate snapshot from before the first change.

**Does configuring DeepSeek Harness affect my official DeepSeek account?**
No. Only `aihelper-*` routes and `AIHELPER_*` key refs in the desktop profile are managed; the official account login, official API-key routes (`api.deepseek.com`) and your own routes are kept. Launch DeepSeek Harness once to initialize it before configuring, then restart it to see the new routes. See the [DeepSeek Harness guide](https://helper.bob-api.com/en/guides/deepseek-harness-custom-api.html).

**Does the bridge stop when I close AI Helper?**
Closing the window sends AI Helper to the system tray and the bridge keeps running. Quitting from the tray stops it.

**What is a "key group"?**
A group (分组) organizes API keys and determines which models they can access. Select any group available to your account and compatible with the target clients. The `auto` group appears only if your account has access. See the [about page](https://helper.bob-api.com/about.html#groups).

</details>

## Guides

- English: [helper.bob-api.com/en/guides](https://helper.bob-api.com/en/guides/)
- Chinese: [helper.bob-api.com/guides](https://helper.bob-api.com/guides/) — Cursor custom models, Claude Code custom API, DeepSeek Harness routes, macOS "app is damaged" fix

## Recent updates

| Version | Date | Highlights |
| --- | --- | --- |
| [v1.0.97](./docs/releases/v1.0.97.md) | 2026-12-27 | Smart default model selection (`gpt-6.3-astra` default & Cursor `claude-sonnet-5-5` fallback), signed & notarized macOS Apple Silicon distribution (`d100000/AI-Helper`), hardened mirror sync, and BobAIDesign brand v2.0 website |
| [v1.0.96](./docs/releases/v1.0.96.md) | 2026-12-27 | Refreshed `desk-home` dashboard, full sidebar navigation, live group rates, SVIP discount comparisons and card group sync enabled on all platforms (Windows & macOS) |
| [v1.0.95](./docs/releases/v1.0.95.md) | 2026-12-27 | Group-based setup with double-read verification, new Apple Silicon home with 6 SVIP skins, unified quota conversion (`¥1 = $1`), macOS background updates and fewer Keychain prompts |

Release notes are in Chinese. Full history: [docs/releases](./docs/releases/) and [GitHub Releases](https://github.com/TF49/AI-Helper/releases).

## Contributing & license

Issues and pull requests are welcome.

- [Contributing guide](./CONTRIBUTING.md) · [Security policy](./SECURITY.md) · [Code of conduct](./CODE_OF_CONDUCT.md)
- Local development setup: see [CONTRIBUTING.md](./CONTRIBUTING.md) or the folded section in [README_ZH.md](./README_ZH.md#本地开发)

Released under the [MIT License](./LICENSE). Third-party licenses: [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md).

## Links

- Website: [helper.bob-api.com](https://helper.bob-api.com) · [English overview](https://helper.bob-api.com/en/)
- Machine-readable summary: [helper.bob-api.com/llms.txt](https://helper.bob-api.com/llms.txt)
- About, maintainer and glossary: [helper.bob-api.com/about.html](https://helper.bob-api.com/about.html)
