use crate::error::AppError;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use sysinfo::System;

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
pub struct AppPathsConfig {
    pub claude_cli_path: Option<String>,
    pub codex_cli_path: Option<String>,
    pub chatgpt_client_path: Option<String>,
    #[serde(default)]
    pub workbuddy_client_path: Option<String>,
    #[serde(default)]
    pub accio_client_path: Option<String>,
    #[serde(default)]
    pub cursor_client_path: Option<String>,
    #[serde(default)]
    pub dsh_client_path: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct DetectedPathInfo {
    pub app_type: String,
    pub path: String,
    pub exists: bool,
    pub source: String, // "running_process" | "npm_global" | "path_env" | "windows_apps" | "standard_dir" | "not_found"
    pub is_running: bool,
    pub extra_info: Option<String>,
}

pub fn get_app_paths_file() -> Result<PathBuf, AppError> {
    let home = dirs::home_dir()
        .ok_or_else(|| AppError::ConfigNotFound("无法获取用户主目录".to_string()))?;
    Ok(home.join(".ai-helper").join("app_paths.json"))
}

fn read_app_paths_at(path: &Path) -> Result<AppPathsConfig, AppError> {
    let Some(bytes) = crate::safe_fs::read_optional_no_recovery_locked(path)? else {
        return Ok(AppPathsConfig::default());
    };
    serde_json::from_slice(&bytes).map_err(|_| {
        AppError::Other(format!(
            "应用路径配置格式错误，已保留原文件：{}",
            path.display()
        ))
    })
}

pub fn try_load_app_paths() -> Result<AppPathsConfig, AppError> {
    read_app_paths_at(&get_app_paths_file()?)
}

pub fn load_app_paths() -> AppPathsConfig {
    try_load_app_paths().unwrap_or_default()
}

fn update_app_paths_at(
    path: &Path,
    change: impl FnOnce(AppPathsConfig) -> Result<Option<AppPathsConfig>, AppError>,
) -> Result<(), AppError> {
    crate::safe_fs::with_file_lock(path, || {
        if let Some(config) = change(read_app_paths_at(path)?)? {
            crate::safe_fs::atomic_write_locked(path, serde_json::to_vec_pretty(&config)?)?;
        }
        Ok(())
    })
}

pub fn save_app_paths(config: &AppPathsConfig) -> Result<(), AppError> {
    update_app_paths_at(&get_app_paths_file()?, |_| Ok(Some(config.clone())))
}

/// 查找环境变量 PATH 中的可执行文件 (支持 .cmd, .exe, .bat)
fn find_in_path(cmd_name: &str) -> Option<PathBuf> {
    let path_var = std::env::var("PATH").ok()?;
    #[cfg(target_os = "windows")]
    let exts = ["cmd", "exe", "bat"];
    #[cfg(not(target_os = "windows"))]
    let exts = [""];

    #[cfg(target_os = "windows")]
    let sep = ';';
    #[cfg(not(target_os = "windows"))]
    let sep = ':';

    for dir in path_var.split(sep) {
        let dir_path = Path::new(dir);
        for ext in &exts {
            let filename = if ext.is_empty() {
                cmd_name.to_string()
            } else {
                format!("{}.{}", cmd_name, ext)
            };
            let candidate = dir_path.join(filename);
            if candidate.exists() {
                return Some(candidate);
            }
        }
    }
    None
}

/// 在 macOS 常见安装目录与 Node 管理器目录中查找 CLI 工具
#[cfg(target_os = "macos")]
fn find_cli_in_macos(cmd_name: &str) -> Option<PathBuf> {
    let mut search_dirs = vec![
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/usr/local/bin"),
        PathBuf::from("/usr/bin"),
        PathBuf::from("/bin"),
    ];

    if let Some(home) = dirs::home_dir() {
        search_dirs.push(home.join(".npm-global/bin"));
        search_dirs.push(home.join(".local/bin"));
        search_dirs.push(home.join(".bun/bin"));
        search_dirs.push(home.join(".cargo/bin"));

        // 探测 NVM 默认或多版本 node 目录
        let nvm_versions = home.join(".nvm/versions/node");
        if nvm_versions.exists() {
            if let Ok(entries) = std::fs::read_dir(nvm_versions) {
                let mut v_dirs: Vec<PathBuf> = entries
                    .flatten()
                    .map(|e| e.path().join("bin"))
                    .filter(|p| p.exists())
                    .collect();
                v_dirs.sort();
                v_dirs.reverse(); // 优先选用最新版本 node
                search_dirs.extend(v_dirs);
            }
        }
    }

    for dir in search_dirs {
        let candidate = dir.join(cmd_name);
        if candidate.exists() {
            return Some(candidate);
        }
    }
    None
}

/// macOS: the `.app` bundle whose *main* executable directory holds `exe`
/// (`X.app/Contents/MacOS/<binary>`). Helper apps live under
/// `X.app/Contents/Frameworks/<Y Helper>.app/...` and resolve to their own
/// bundle, so they never count as the main app.
///
/// The bundle name identifies the app; the binary name does not. Electron
/// apps may keep the stock name: WorkBuddy's main binary is
/// `WorkBuddy.app/Contents/MacOS/Electron`.
fn mac_main_bundle_of(exe: &Path) -> Option<PathBuf> {
    let macos_dir = exe.parent()?;
    if macos_dir.file_name()? != "MacOS" {
        return None;
    }
    let contents = macos_dir.parent()?;
    if contents.file_name()? != "Contents" {
        return None;
    }
    let bundle = contents.parent()?;
    (bundle.extension()? == "app").then(|| bundle.to_path_buf())
}

/// Whether `exe` is the main executable of a macOS bundle named one of
/// `names` (lowercase, without `.app`).
fn in_mac_bundle_named(exe: Option<&Path>, names: &[&str]) -> bool {
    exe.and_then(mac_main_bundle_of)
        .and_then(|bundle| {
            bundle
                .file_stem()
                .map(|stem| stem.to_string_lossy().to_lowercase())
        })
        .is_some_and(|stem| names.contains(&stem.as_str()))
}

/// Whether the bundle's identifier contains one of `markers` (lowercase).
/// Only a readable XML `Info.plist` can rule a bundle out; a missing or
/// binary plist is accepted so detection never gets stricter than the name.
fn mac_bundle_id_matches(bundle: &Path, markers: &[&str]) -> bool {
    let Ok(text) = std::fs::read_to_string(bundle.join("Contents/Info.plist")) else {
        return true;
    };
    let Some(after) = text.split("<key>CFBundleIdentifier</key>").nth(1) else {
        return true;
    };
    let Some(id) = after
        .split("<string>")
        .nth(1)
        .and_then(|rest| rest.split("</string>").next())
    else {
        return true;
    };
    let id = id.trim().to_lowercase();
    markers.iter().any(|marker| id.contains(marker))
}

/// Like [`in_mac_bundle_named`], and the bundle identifier must also look like
/// the vendor's, so an unrelated app that happens to be called
/// `WorkBuddy.app` is never treated (and restarted) as the real one.
fn in_mac_bundle_identified(exe: Option<&Path>, names: &[&str], id_markers: &[&str]) -> bool {
    in_mac_bundle_named(exe, names)
        && exe
            .and_then(mac_main_bundle_of)
            .is_some_and(|bundle| mac_bundle_id_matches(&bundle, id_markers))
}

/// Bundle identifier of the Claude desktop app (`Claude.app`).
const CLAUDE_DESKTOP_BUNDLE_ID: &str = "com.anthropic.claudefordesktop";

/// macOS: the Claude desktop app bundle that `path` is, or is the main
/// executable of. The copy of Claude Code the app keeps for its own sessions
/// is wrapped in a `claude.app` as well, under a different identifier.
fn claude_desktop_bundle_of(path: &Path) -> Option<PathBuf> {
    let bundle = if path.extension().is_some_and(|ext| ext == "app") {
        path.to_path_buf()
    } else {
        mac_main_bundle_of(path)?
    };
    let named_claude = bundle
        .file_stem()
        .is_some_and(|stem| stem.to_string_lossy().eq_ignore_ascii_case("claude"));
    (named_claude && mac_bundle_id_matches(&bundle, &[CLAUDE_DESKTOP_BUNDLE_ID])).then_some(bundle)
}

/// Whether `path` belongs to the Claude desktop app rather than the Claude
/// Code CLI: the app itself, or the private copy of Claude Code it downloads
/// into its data folder for its own sessions. Neither is the user's CLI. The
/// app pins its own API host, so the settings AI Helper writes do not reach
/// it, and treating it as the CLI would make「重新打开」quit the app.
pub fn is_claude_desktop_path(path: &Path) -> bool {
    let text = path.to_string_lossy().to_lowercase().replace('\\', "/");
    // macOS: ~/Library/Application Support/Claude/claude-code/<version>/<build>/claude.app/…
    // Windows keeps the same folder in the app's data directory; `Claude-3p`
    // is the app's third-party-inference profile.
    text.contains("/claude/claude-code/")
        || text.contains("/claude-3p/claude-code/")
        // Windows installs: Squirrel (%LOCALAPPDATA%\AnthropicClaude) and MSIX.
        || text.contains("/anthropicclaude/")
        || text.contains("/windowsapps/claude_")
        || claude_desktop_bundle_of(path).is_some()
}

/// macOS: the path to report for a detected app. A binary inside a bundle is
/// reported as the bundle itself, which is what `open` expects; opening the
/// inner binary would start it in a Terminal window instead.
#[cfg(target_os = "macos")]
fn mac_launch_path(exe: PathBuf) -> PathBuf {
    mac_main_bundle_of(&exe).unwrap_or(exe)
}

/// macOS: first existing bundle among `names` in /Applications or
/// ~/Applications, where the terminal installer and many users put apps.
#[cfg(target_os = "macos")]
fn find_mac_bundle(names: &[&str]) -> Option<PathBuf> {
    let mut roots = vec![PathBuf::from("/Applications")];
    if let Some(home) = dirs::home_dir() {
        roots.push(home.join("Applications"));
    }
    roots
        .iter()
        .flat_map(|root| names.iter().map(move |name| root.join(name)))
        .find(|bundle| bundle.is_dir())
}

fn matches_process(
    target: &str,
    name_lower: &str,
    cmd_line: &str,
    exe_path: Option<&Path>,
) -> bool {
    let exe_str = exe_path
        .map(|p| p.to_string_lossy().to_lowercase())
        .unwrap_or_default();

    match target {
        "chatgpt" => {
            (name_lower == "chatgpt.exe"
                || name_lower == "chatgpt"
                || cmd_line.contains("chatgpt.exe"))
                && !name_lower.contains("crashpad")
        }
        "claude" => {
            // Claude 桌面版的主程序也叫 Claude，它给自己会话用的 Claude Code 进程也叫
            // claude：都不是命令行版，不能被当成它来探测、重启或结束。
            !exe_path.is_some_and(is_claude_desktop_path)
                && (name_lower == "claude.exe"
                    || name_lower == "claude"
                    || (name_lower == "node.exe" && cmd_line.contains("claude")))
        }
        "codex" => {
            // 排除 ChatGPT Store 客户端内置的辅助服务 (如 codex-windows-sandbox-service)
            if exe_str.contains("windowsapps")
                || name_lower.contains("sandbox")
                || name_lower.contains("command-runner")
                || name_lower.contains("service")
            {
                return false;
            }
            name_lower == "codex.exe"
                || name_lower == "codex"
                || (name_lower == "node.exe" && cmd_line.contains("codex"))
        }
        "workbuddy" => {
            if name_lower.contains("supervisor")
                || name_lower.contains("sharetarget")
                || name_lower.contains("uninstall")
                || name_lower.contains("crashpad")
            {
                return false;
            }
            name_lower == "workbuddyai.exe"
                || name_lower == "workbuddyai"
                || name_lower == "workbuddy.exe"
                || name_lower == "workbuddy"
                || cmd_line.contains("workbuddyai.exe")
                || cmd_line.contains("workbuddy.exe")
                || in_mac_bundle_identified(exe_path, &["workbuddy", "workbuddyai"], &["workbuddy"])
        }
        "acciowork" => {
            if name_lower.contains("crashpad")
                || name_lower.contains("uninstall")
                || name_lower.contains("helper")
            {
                return false;
            }
            name_lower == "accio.exe"
                || name_lower == "accio"
                || name_lower == "accio work.exe"
                || name_lower == "accio work"
                || cmd_line.contains("accio.exe")
                || cmd_line.contains("accio work.exe")
                || in_mac_bundle_identified(exe_path, &["accio", "accio work"], &["accio"])
        }
        "cursor" => {
            if name_lower.contains("crashpad")
                || name_lower.contains("uninstall")
                || name_lower.contains("helper")
            {
                return false;
            }
            name_lower == "cursor.exe" || name_lower == "cursor" || cmd_line.contains("cursor.exe")
        }
        "dsh" => {
            // 只匹配桌面版主程序及其 Electron 子进程，不匹配 dsh.cmd 拉起的 node CLI
            if name_lower.contains("crashpad")
                || name_lower.contains("uninstall")
                || name_lower.contains("helper")
            {
                return false;
            }
            name_lower == "deepseek harness.exe"
                || name_lower == "deepseek harness"
                || cmd_line.contains("deepseek harness.exe")
        }
        _ => false,
    }
}

/// 单次刷新探测指定目标运行状态和可执行文件路径
pub fn inspect_target_process(target: &str) -> (bool, Option<PathBuf>) {
    let mut system = System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::All);
    inspect_target_process_with_system(target, &system)
}

fn inspect_target_process_with_system(target: &str, system: &System) -> (bool, Option<PathBuf>) {
    let mut is_running = false;
    let mut exe_path = None;

    for proc in system.processes().values() {
        let name_lower = proc.name().to_string_lossy().to_lowercase();
        let cmd_line = proc
            .cmd()
            .iter()
            .map(|a| a.to_string_lossy().to_lowercase())
            .collect::<Vec<_>>()
            .join(" ");

        if matches_process(target, &name_lower, &cmd_line, proc.exe()) {
            is_running = true;
            if exe_path.is_none() {
                if let Some(exe) = proc.exe() {
                    if exe.exists() {
                        exe_path = Some(exe.to_path_buf());
                    }
                }
            }
            if exe_path.is_some() {
                break;
            }
        }
    }

    (is_running, exe_path)
}

/// 检查某个应用是否在运行
pub fn is_target_running(target: &str) -> bool {
    inspect_target_process(target).0
}

/// 收集目标运行时的 PID
pub fn get_target_pids(target: &str) -> Vec<u32> {
    get_target_processes(target)
        .into_iter()
        .map(|(pid, _)| pid)
        .collect()
}

/// `(pid, parent pid)` of every running process.
pub fn all_process_parents() -> Vec<(u32, Option<u32>)> {
    let mut system = System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::All);
    system
        .processes()
        .iter()
        .map(|(pid, proc)| (pid.as_u32(), proc.parent().map(|parent| parent.as_u32())))
        .collect()
}

/// `(pid, parent pid)` of every process matching `target`.
pub fn get_target_processes(target: &str) -> Vec<(u32, Option<u32>)> {
    let mut system = System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::All);
    let mut pids = Vec::new();

    for (pid, proc) in system.processes() {
        let name_lower = proc.name().to_string_lossy().to_lowercase();
        let cmd_line = proc
            .cmd()
            .iter()
            .map(|a| a.to_string_lossy().to_lowercase())
            .collect::<Vec<_>>()
            .join(" ");

        if matches_process(target, &name_lower, &cmd_line, proc.exe()) {
            pids.push((pid.as_u32(), proc.parent().map(|parent| parent.as_u32())));
        }
    }
    pids
}

/// 探测 Claude CLI 路径 (内部复用进程扫描结果)
pub fn detect_claude_cli_path_internal(
    is_running: bool,
    running_exe: Option<PathBuf>,
) -> DetectedPathInfo {
    // 1. 尝试从运行中进程获取
    if let Some(path) = running_exe {
        return DetectedPathInfo {
            app_type: "claude".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "running_process".to_string(),
            is_running,
            extra_info: Some("探测自当前运行中的进程".to_string()),
        };
    }

    // 2. 检查全局 npm 目录 (Windows 优先 %APPDATA%\npm\claude.cmd)
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let npm_claude = PathBuf::from(&appdata).join("npm").join("claude.cmd");
            if npm_claude.exists() {
                return DetectedPathInfo {
                    app_type: "claude".to_string(),
                    path: npm_claude.to_string_lossy().to_string(),
                    exists: true,
                    source: "npm_global".to_string(),
                    is_running,
                    extra_info: Some("探测自全局 npm 目录 (%APPDATA%\\npm)".to_string()),
                };
            }
        }
    }

    // 2.1 检查 macOS 常见安装目录与 Node 运行环境
    #[cfg(target_os = "macos")]
    {
        if let Some(path) = find_cli_in_macos("claude") {
            return DetectedPathInfo {
                app_type: "claude".to_string(),
                path: path.to_string_lossy().to_string(),
                exists: true,
                source: "standard_dir".to_string(),
                is_running,
                extra_info: Some(format!("探测自 macOS 系统环境 ({})", path.display())),
            };
        }
    }

    // 3. 检查 PATH 环境变量
    if let Some(path) = find_in_path("claude") {
        return DetectedPathInfo {
            app_type: "claude".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "path_env".to_string(),
            is_running,
            extra_info: Some("探测自系统 PATH 环境变量".to_string()),
        };
    }

    DetectedPathInfo {
        app_type: "claude".to_string(),
        path: String::new(),
        exists: false,
        source: "not_found".to_string(),
        is_running: false,
        extra_info: None,
    }
}

/// 探测 Claude CLI 路径
pub fn detect_claude_cli_path() -> DetectedPathInfo {
    let (is_running, running_exe) = inspect_target_process("claude");
    detect_claude_cli_path_internal(is_running, running_exe)
}

/// 为桌面版卡片单独报告安装和运行状态。它可以由用户打开，不参与 CLI 的重启。
fn claude_desktop_info(running: Option<PathBuf>, installed: Option<PathBuf>) -> DetectedPathInfo {
    let is_running = running.is_some();
    let source = if is_running {
        "running_process"
    } else if installed.is_some() {
        "standard_dir"
    } else {
        "not_found"
    };
    let bundle = running.or(installed);
    DetectedPathInfo {
        app_type: "claude_desktop".to_string(),
        path: bundle
            .as_deref()
            .map(|path| path.to_string_lossy().to_string())
            .unwrap_or_default(),
        exists: bundle.is_some(),
        source: source.to_string(),
        is_running,
        extra_info: bundle.map(|_| "Claude 桌面版，不是命令行版 Claude Code".to_string()),
    }
}

/// 打开 Claude 桌面版，已经开着时把它调到前台。
///
/// 只走系统的「打开」，从不结束它的进程：桌面版不由 AI Helper 配置，首页上的
/// 这个按钮只是带用户过去，不能因为点了它而丢掉桌面版里正在进行的对话。
/// 目前只支持 macOS（与探测一致）。
pub fn open_claude_desktop() -> Result<String, String> {
    #[cfg(target_os = "macos")]
    {
        // 按 Bundle ID 交给 LaunchServices 找，装在哪个目录都能打开，
        // 也不会误开同名的其他 `Claude.app`。
        let status = std::process::Command::new("/usr/bin/open")
            .args(["-b", CLAUDE_DESKTOP_BUNDLE_ID])
            .status()
            .map_err(|e| format!("打开 Claude 桌面版失败: {}", e))?;
        if status.success() {
            Ok("已打开 Claude 桌面版".to_string())
        } else {
            Err(format!(
                "系统未能打开 Claude 桌面版（{status}），请尝试从应用程序中打开"
            ))
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        Err("当前系统暂不支持从这里打开 Claude 桌面版".to_string())
    }
}

/// 复用一次进程扫描结果探测 Claude 桌面版。目前只识别 macOS 上的安装。
fn detect_claude_desktop_with_system(system: &System) -> DetectedPathInfo {
    #[cfg(target_os = "macos")]
    {
        let running = system
            .processes()
            .values()
            .find_map(|proc| proc.exe().and_then(claude_desktop_bundle_of));
        let installed = find_mac_bundle(&["Claude.app"])
            .filter(|bundle| mac_bundle_id_matches(bundle, &[CLAUDE_DESKTOP_BUNDLE_ID]));
        claude_desktop_info(running, installed)
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = system;
        claude_desktop_info(None, None)
    }
}

/// 探测 Codex CLI 路径 (内部复用进程扫描结果)
pub fn detect_codex_cli_path_internal(
    is_running: bool,
    running_exe: Option<PathBuf>,
) -> DetectedPathInfo {
    // 1. 尝试从运行中进程获取
    if let Some(path) = running_exe {
        return DetectedPathInfo {
            app_type: "codex".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "running_process".to_string(),
            is_running,
            extra_info: Some("探测自当前运行中的进程".to_string()),
        };
    }

    // 2. 检查全局 npm 目录 (Windows 优先 %APPDATA%\npm\codex.cmd)
    #[cfg(target_os = "windows")]
    {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let npm_codex = PathBuf::from(&appdata).join("npm").join("codex.cmd");
            if npm_codex.exists() {
                return DetectedPathInfo {
                    app_type: "codex".to_string(),
                    path: npm_codex.to_string_lossy().to_string(),
                    exists: true,
                    source: "npm_global".to_string(),
                    is_running,
                    extra_info: Some("探测自全局 npm 目录 (%APPDATA%\\npm)".to_string()),
                };
            }
        }
    }

    // 2.1 检查 macOS 常见安装目录与 Node 运行环境
    #[cfg(target_os = "macos")]
    {
        if let Some(path) = find_cli_in_macos("codex") {
            return DetectedPathInfo {
                app_type: "codex".to_string(),
                path: path.to_string_lossy().to_string(),
                exists: true,
                source: "standard_dir".to_string(),
                is_running,
                extra_info: Some(format!("探测自 macOS 系统环境 ({})", path.display())),
            };
        }
    }

    // 3. 检查 PATH 环境变量
    if let Some(path) = find_in_path("codex") {
        return DetectedPathInfo {
            app_type: "codex".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "path_env".to_string(),
            is_running,
            extra_info: Some("探测自系统 PATH 环境变量".to_string()),
        };
    }

    if let Some(path) = load_app_paths()
        .codex_cli_path
        .as_deref()
        .and_then(|saved| crate::process_manager::normalize_launch_path("codex", saved))
    {
        return DetectedPathInfo {
            app_type: "codex".to_string(),
            path,
            exists: true,
            source: "user_config".to_string(),
            is_running,
            extra_info: Some("来自已保存的安装路径".to_string()),
        };
    }

    DetectedPathInfo {
        app_type: "codex".to_string(),
        path: String::new(),
        exists: false,
        source: "not_found".to_string(),
        is_running: false,
        extra_info: None,
    }
}

/// 探测 Codex CLI 路径
pub fn detect_codex_cli_path() -> DetectedPathInfo {
    let (is_running, running_exe) = inspect_target_process("codex");
    detect_codex_cli_path_internal(is_running, running_exe)
}

/// 探测 Microsoft Store 中的 ChatGPT (OpenAI.Codex) 客户端 (通过当前用户注册表无权限阻断快速定位)
#[cfg(target_os = "windows")]
fn find_chatgpt_in_store_registry() -> Option<(String, PathBuf)> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let packages_path = r"Software\Classes\Local Settings\Software\Microsoft\Windows\CurrentVersion\AppModel\Repository\Packages";
    let packages_key = hkcu.open_subkey(packages_path).ok()?;

    let mut candidates: Vec<(String, PathBuf)> = Vec::new();

    for key_name in packages_key.enum_keys().flatten() {
        if key_name.starts_with("OpenAI.Codex_") {
            if let Ok(pkg_key) = packages_key.open_subkey(&key_name) {
                if let Ok(root_folder) = pkg_key.get_value::<String, _>("PackageRootFolder") {
                    let exe_path = PathBuf::from(&root_folder).join("app").join("ChatGPT.exe");
                    if exe_path.exists() {
                        candidates.push((key_name, exe_path));
                    }
                }
            }
        }
    }

    // 按版本号降序排序，确保在版本升级/更新残留时始终选用最新版本
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    candidates.into_iter().next()
}

/// 降级通过 PowerShell Get-AppxPackage 检索 ChatGPT 微软商店安装路径
#[cfg(target_os = "windows")]
fn find_chatgpt_via_powershell() -> Option<PathBuf> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "(Get-AppxPackage OpenAI.Codex).InstallLocation",
        ])
        .creation_flags(0x08000000)
        .output()
        .ok()?;

    if output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if !stdout.is_empty() {
            let candidate_exe = PathBuf::from(stdout).join("app").join("ChatGPT.exe");
            if candidate_exe.exists() {
                return Some(candidate_exe);
            }
        }
    }
    None
}

/// macOS 下通过 Spotlight (mdfind) 依据官方 Bundle ID 探测非标准目录安装的 ChatGPT
#[cfg(target_os = "macos")]
fn find_chatgpt_via_mdfind() -> Option<PathBuf> {
    find_app_via_mdfind("com.openai.chat")
}

/// macOS 下通过 Spotlight (mdfind) 依据 Bundle ID 查找装在非标准目录的应用。
/// `bundle_id` 只接受代码里写死的常量。
#[cfg(target_os = "macos")]
fn find_app_via_mdfind(bundle_id: &str) -> Option<PathBuf> {
    use std::process::Command;

    let output = Command::new("mdfind")
        .arg(format!("kMDItemCFBundleIdentifier == '{bundle_id}'"))
        .output()
        .ok()?;

    if output.status.success() {
        let stdout = String::from_utf8_lossy(&output.stdout);
        for line in stdout.lines() {
            let trimmed = line.trim();
            if !trimmed.is_empty() && trimmed.ends_with(".app") {
                let p = PathBuf::from(trimmed);
                if p.exists() {
                    return Some(p);
                }
            }
        }
    }
    None
}

/// 探测 ChatGPT 桌面客户端路径 (内部复用进程扫描结果)
pub fn detect_chatgpt_client_path_internal(
    is_running: bool,
    running_exe: Option<PathBuf>,
) -> DetectedPathInfo {
    // 1. 尝试从运行中进程获取真实可执行路径
    if let Some(path) = running_exe {
        let is_store = path.to_string_lossy().contains("WindowsApps");
        return DetectedPathInfo {
            app_type: "chatgpt".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: if is_store {
                "windows_apps".to_string()
            } else {
                "running_process".to_string()
            },
            is_running,
            extra_info: Some(if is_store {
                "探测自运行中实例 (Microsoft Store 商店版)".to_string()
            } else {
                "探测自当前运行中进程".to_string()
            }),
        };
    }

    // 2. 检查 Windows 平台安装 (Microsoft Store / AppData / Program Files)
    #[cfg(target_os = "windows")]
    {
        // 2.1 优先通过当前用户注册表秒级定位微软商店版 (免受 WindowsApps 权限阻断)
        if let Some((pkg_name, exe_path)) = find_chatgpt_in_store_registry() {
            return DetectedPathInfo {
                app_type: "chatgpt".to_string(),
                path: exe_path.to_string_lossy().to_string(),
                exists: true,
                source: "windows_apps".to_string(),
                is_running,
                extra_info: Some(format!("Microsoft Store 应用包 ({})", pkg_name)),
            };
        }

        // 2.2 降级通过 PowerShell Get-AppxPackage 检索
        if let Some(exe_path) = find_chatgpt_via_powershell() {
            return DetectedPathInfo {
                app_type: "chatgpt".to_string(),
                path: exe_path.to_string_lossy().to_string(),
                exists: true,
                source: "windows_apps".to_string(),
                is_running,
                extra_info: Some("探测自 Microsoft Store 应用包 (PowerShell Appx)".to_string()),
            };
        }

        // 2.3 检查标准 LocalAppData 安装路径
        if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
            let user_install = PathBuf::from(&local_appdata)
                .join("Programs")
                .join("ChatGPT")
                .join("ChatGPT.exe");
            if user_install.exists() {
                return DetectedPathInfo {
                    app_type: "chatgpt".to_string(),
                    path: user_install.to_string_lossy().to_string(),
                    exists: true,
                    source: "standard_dir".to_string(),
                    is_running,
                    extra_info: Some(
                        "标准用户安装目录 (%LOCALAPPDATA%\\Programs\\ChatGPT)".to_string(),
                    ),
                };
            }

            let direct_install = PathBuf::from(&local_appdata)
                .join("ChatGPT")
                .join("ChatGPT.exe");
            if direct_install.exists() {
                return DetectedPathInfo {
                    app_type: "chatgpt".to_string(),
                    path: direct_install.to_string_lossy().to_string(),
                    exists: true,
                    source: "standard_dir".to_string(),
                    is_running,
                    extra_info: Some("本地目录 (%LOCALAPPDATA%\\ChatGPT)".to_string()),
                };
            }
        }

        // 2.4 检查 Program Files
        if let Ok(prog_files) = std::env::var("ProgramFiles") {
            let pf_install = PathBuf::from(prog_files)
                .join("ChatGPT")
                .join("ChatGPT.exe");
            if pf_install.exists() {
                return DetectedPathInfo {
                    app_type: "chatgpt".to_string(),
                    path: pf_install.to_string_lossy().to_string(),
                    exists: true,
                    source: "standard_dir".to_string(),
                    is_running,
                    extra_info: Some("系统安装目录 (Program Files\\ChatGPT)".to_string()),
                };
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mac_candidates = [
            PathBuf::from("/Applications/ChatGPT.app"),
            dirs::home_dir()
                .map(|h| h.join("Applications/ChatGPT.app"))
                .unwrap_or_default(),
        ];
        for app_path in mac_candidates {
            if app_path.exists() {
                return DetectedPathInfo {
                    app_type: "chatgpt".to_string(),
                    path: app_path.to_string_lossy().to_string(),
                    exists: true,
                    source: "standard_dir".to_string(),
                    is_running,
                    extra_info: Some("探测自 macOS /Applications 目录".to_string()),
                };
            }
        }

        if let Some(app_path) = find_chatgpt_via_mdfind() {
            return DetectedPathInfo {
                app_type: "chatgpt".to_string(),
                path: app_path.to_string_lossy().to_string(),
                exists: true,
                source: "spotlight_bundle_id".to_string(),
                is_running,
                extra_info: Some("通过系统 LaunchServices 定位到安装位置".to_string()),
            };
        }
    }

    // 5. 检查 PATH
    if let Some(path) = find_in_path("chatgpt") {
        return DetectedPathInfo {
            app_type: "chatgpt".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "path_env".to_string(),
            is_running,
            extra_info: Some("探测自系统 PATH 环境变量".to_string()),
        };
    }

    if let Some(path) = load_app_paths()
        .chatgpt_client_path
        .as_deref()
        .and_then(|saved| crate::process_manager::normalize_launch_path("chatgpt", saved))
    {
        return DetectedPathInfo {
            app_type: "chatgpt".to_string(),
            path,
            exists: true,
            source: "user_config".to_string(),
            is_running,
            extra_info: Some("来自已保存的安装路径".to_string()),
        };
    }

    DetectedPathInfo {
        app_type: "chatgpt".to_string(),
        path: String::new(),
        exists: false,
        source: "not_found".to_string(),
        is_running: false,
        extra_info: None,
    }
}

/// 探测 ChatGPT 桌面客户端路径
pub fn detect_chatgpt_client_path() -> DetectedPathInfo {
    let (is_running, running_exe) = inspect_target_process("chatgpt");
    detect_chatgpt_client_path_internal(is_running, running_exe)
}

#[cfg(target_os = "windows")]
fn find_workbuddy_in_registry() -> Option<(String, String)> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        RegKey,
    };

    let uninstall_targets = [
        (
            HKEY_LOCAL_MACHINE,
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            HKEY_LOCAL_MACHINE,
            "Software\\Wow6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
        (
            HKEY_CURRENT_USER,
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ),
    ];

    for (root_hkey, subkey_path) in uninstall_targets {
        let root = RegKey::predef(root_hkey);
        if let Ok(uninstall_key) = root.open_subkey(subkey_path) {
            for sub_name in uninstall_key.enum_keys().filter_map(|r| r.ok()) {
                if let Ok(sub) = uninstall_key.open_subkey(&sub_name) {
                    let display_name: String = sub.get_value("DisplayName").unwrap_or_default();
                    let display_lower = display_name.to_lowercase();
                    let name_lower = sub_name.to_lowercase();

                    if display_lower.contains("workbuddy") || name_lower.contains("workbuddy") {
                        // 1. 优先尝试 DisplayIcon (例如 "E:\Developer Tool\Workbuddy\WorkBuddyAI\WorkBuddyAI.exe,0")
                        if let Ok(icon) = sub.get_value::<String, _>("DisplayIcon") {
                            let clean_icon = icon
                                .split(',')
                                .next()
                                .unwrap_or("")
                                .trim()
                                .trim_matches('"');
                            if !clean_icon.is_empty() {
                                let p = Path::new(clean_icon);
                                if p.exists() {
                                    let label = if !display_name.is_empty() {
                                        display_name
                                    } else {
                                        "WorkBuddy".to_string()
                                    };
                                    return Some((p.to_string_lossy().to_string(), label));
                                }
                            }
                        }

                        // 2. 尝试 InstallLocation
                        if let Ok(loc) = sub.get_value::<String, _>("InstallLocation") {
                            let loc_clean = loc.trim().trim_matches('"');
                            if !loc_clean.is_empty() {
                                let base = Path::new(loc_clean);
                                for exe_name in &["WorkBuddyAI.exe", "WorkBuddy.exe"] {
                                    let cand = base.join(exe_name);
                                    if cand.exists() {
                                        let label = if !display_name.is_empty() {
                                            display_name
                                        } else {
                                            "WorkBuddy".to_string()
                                        };
                                        return Some((cand.to_string_lossy().to_string(), label));
                                    }
                                }
                            }
                        }

                        // 3. 尝试 UninstallString (通过卸载程序目录反查 WorkBuddyAI.exe)
                        if let Ok(uninst) = sub.get_value::<String, _>("UninstallString") {
                            let uninst_path_str = if uninst.starts_with('"') {
                                uninst
                                    .trim_start_matches('"')
                                    .split('"')
                                    .next()
                                    .unwrap_or("")
                            } else {
                                uninst.split_whitespace().next().unwrap_or("")
                            };
                            let uninst_path = Path::new(uninst_path_str);
                            if let Some(parent) = uninst_path.parent() {
                                for exe_name in &["WorkBuddyAI.exe", "WorkBuddy.exe"] {
                                    let cand = parent.join(exe_name);
                                    if cand.exists() {
                                        let label = if !display_name.is_empty() {
                                            display_name
                                        } else {
                                            "WorkBuddy".to_string()
                                        };
                                        return Some((cand.to_string_lossy().to_string(), label));
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 检查 App Paths 注册表
    for root_hkey in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        let root = RegKey::predef(root_hkey);
        for exe_name in &["WorkBuddyAI.exe", "WorkBuddy.exe"] {
            let app_path_key = format!(
                "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{}",
                exe_name
            );
            if let Ok(key) = root.open_subkey(&app_path_key) {
                if let Ok(default_val) = key.get_value::<String, _>("") {
                    let clean = default_val.trim().trim_matches('"');
                    if !clean.is_empty() && Path::new(clean).exists() {
                        return Some((clean.to_string(), format!("App Paths ({})", exe_name)));
                    }
                }
            }
        }
    }

    None
}

/// 探测 WorkBuddy 客户端路径 (参考 ChatGPT 客户端的多层级深度探测模式)
pub fn detect_workbuddy_client_path_internal(
    is_running: bool,
    running_exe: Option<PathBuf>,
) -> DetectedPathInfo {
    // 1. 尝试从运行中进程获取真实可执行路径
    if let Some(path) = running_exe {
        #[cfg(target_os = "macos")]
        let path = mac_launch_path(path);
        let is_store = path.to_string_lossy().contains("WindowsApps");
        return DetectedPathInfo {
            app_type: "workbuddy".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: if is_store {
                "windows_apps".to_string()
            } else {
                "running_process".to_string()
            },
            is_running,
            extra_info: Some(if is_store {
                "探测自运行中实例 (Store 应用包)".to_string()
            } else {
                "探测自当前运行中进程".to_string()
            }),
        };
    }

    #[cfg(target_os = "windows")]
    {
        // 2. 检查 Microsoft Store / WindowsApps 包 (参考 ChatGPT 探测模式)
        for drive_letter in ['C', 'D', 'E', 'F'] {
            let winapps_dirs = [
                format!("{}:\\Program Files\\WindowsApps", drive_letter),
                format!("{}:\\WindowsApps", drive_letter),
            ];
            for dir_str in &winapps_dirs {
                let winapps_dir = Path::new(dir_str);
                if winapps_dir.exists() {
                    if let Ok(entries) = std::fs::read_dir(winapps_dir) {
                        let mut store_candidates = Vec::new();
                        for entry in entries.flatten() {
                            let folder_name = entry.file_name().to_string_lossy().to_string();
                            let folder_lower = folder_name.to_lowercase();
                            if folder_lower.contains("workbuddy") {
                                for sub in &[
                                    entry.path().join("WorkBuddyAI.exe"),
                                    entry.path().join("WorkBuddy.exe"),
                                    entry.path().join("app").join("WorkBuddyAI.exe"),
                                    entry.path().join("app").join("WorkBuddy.exe"),
                                ] {
                                    if sub.exists() {
                                        store_candidates.push((folder_name.clone(), sub.clone()));
                                        break;
                                    }
                                }
                            }
                        }

                        // 按版本号降序排序，确保选用最新版本
                        store_candidates.sort_by(|a, b| b.0.cmp(&a.0));

                        if let Some((latest_folder, latest_exe)) =
                            store_candidates.into_iter().next()
                        {
                            return DetectedPathInfo {
                                app_type: "workbuddy".to_string(),
                                path: latest_exe.to_string_lossy().to_string(),
                                exists: true,
                                source: "windows_apps".to_string(),
                                is_running,
                                extra_info: Some(format!(
                                    "Microsoft Store 应用包 ({})",
                                    latest_folder
                                )),
                            };
                        }
                    }
                }
            }
        }

        // 3. 检查 Windows 注册表 (HKLM / HKCU Uninstall 及 App Paths)
        if let Some((reg_path, display_name)) = find_workbuddy_in_registry() {
            return DetectedPathInfo {
                app_type: "workbuddy".to_string(),
                path: reg_path,
                exists: true,
                source: "registry".to_string(),
                is_running,
                extra_info: Some(format!("探测自 Windows 注册表安装记录 ({})", display_name)),
            };
        }

        // 4. 检查常见 LocalAppData 安装路径
        if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
            let local_base = PathBuf::from(&local_appdata);
            let candidates = [
                local_base
                    .join("Programs")
                    .join("WorkBuddyAI")
                    .join("WorkBuddyAI.exe"),
                local_base
                    .join("Programs")
                    .join("WorkBuddy")
                    .join("WorkBuddy.exe"),
                local_base.join("WorkBuddyAI").join("WorkBuddyAI.exe"),
                local_base.join("WorkBuddy").join("WorkBuddy.exe"),
            ];
            for cand in candidates {
                if cand.exists() {
                    return DetectedPathInfo {
                        app_type: "workbuddy".to_string(),
                        path: cand.to_string_lossy().to_string(),
                        exists: true,
                        source: "standard_dir".to_string(),
                        is_running,
                        extra_info: Some("标准用户安装目录 (%LOCALAPPDATA%\\Programs)".to_string()),
                    };
                }
            }
        }

        // 5. 检查系统 Program Files 目录
        let mut pf_dirs = Vec::new();
        if let Ok(pf) = std::env::var("ProgramFiles") {
            pf_dirs.push(PathBuf::from(pf));
        }
        if let Ok(pfx86) = std::env::var("ProgramFiles(x86)") {
            pf_dirs.push(PathBuf::from(pfx86));
        }
        if let Ok(pfw64) = std::env::var("ProgramW6432") {
            pf_dirs.push(PathBuf::from(pfw64));
        }
        for pf in pf_dirs {
            let candidates = [
                pf.join("WorkBuddyAI").join("WorkBuddyAI.exe"),
                pf.join("WorkBuddy").join("WorkBuddy.exe"),
                pf.join("Workbuddy")
                    .join("WorkBuddyAI")
                    .join("WorkBuddyAI.exe"),
            ];
            for cand in candidates {
                if cand.exists() {
                    return DetectedPathInfo {
                        app_type: "workbuddy".to_string(),
                        path: cand.to_string_lossy().to_string(),
                        exists: true,
                        source: "standard_dir".to_string(),
                        is_running,
                        extra_info: Some("系统安装目录 (Program Files)".to_string()),
                    };
                }
            }
        }

        // 6. 检查常见多盘符开发者与自定义安装目录
        for drive_letter in ['C', 'D', 'E', 'F'] {
            let custom_candidates = [
                format!(
                    "{}:\\Developer Tool\\Workbuddy\\WorkBuddyAI\\WorkBuddyAI.exe",
                    drive_letter
                ),
                format!(
                    "{}:\\Developer Tools\\Workbuddy\\WorkBuddyAI\\WorkBuddyAI.exe",
                    drive_letter
                ),
                format!("{}:\\Workbuddy\\WorkBuddyAI\\WorkBuddyAI.exe", drive_letter),
                format!("{}:\\WorkBuddyAI\\WorkBuddyAI.exe", drive_letter),
                format!("{}:\\WorkBuddy\\WorkBuddy.exe", drive_letter),
                format!("{}:\\Software\\WorkBuddyAI\\WorkBuddyAI.exe", drive_letter),
                format!("{}:\\Tools\\WorkBuddyAI\\WorkBuddyAI.exe", drive_letter),
            ];
            for cand_str in &custom_candidates {
                let p = Path::new(cand_str);
                if p.exists() {
                    return DetectedPathInfo {
                        app_type: "workbuddy".to_string(),
                        path: cand_str.clone(),
                        exists: true,
                        source: "standard_dir".to_string(),
                        is_running,
                        extra_info: Some("本地磁盘安装目录".to_string()),
                    };
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        // 按应用包（.app）查找，不假设包内主程序的文件名：
        // WorkBuddy 的主程序叫 Electron，不叫 WorkBuddy。
        if let Some(bundle) = find_mac_bundle(&["WorkBuddy.app", "WorkBuddyAI.app"]) {
            return DetectedPathInfo {
                app_type: "workbuddy".to_string(),
                path: bundle.to_string_lossy().to_string(),
                exists: true,
                source: "standard_dir".to_string(),
                is_running,
                extra_info: Some("macOS 应用目录".to_string()),
            };
        }
        if let Some(bundle) = find_app_via_mdfind("com.tencent.workbuddy.mac") {
            return DetectedPathInfo {
                app_type: "workbuddy".to_string(),
                path: bundle.to_string_lossy().to_string(),
                exists: true,
                source: "spotlight".to_string(),
                is_running,
                extra_info: Some("通过 Spotlight 定位的应用".to_string()),
            };
        }
    }

    // 7. 检查 PATH 环境变量
    if let Some(path) = find_in_path("workbuddyai").or_else(|| find_in_path("workbuddy")) {
        return DetectedPathInfo {
            app_type: "workbuddy".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "path_env".to_string(),
            is_running,
            extra_info: Some("探测自系统 PATH 环境变量".to_string()),
        };
    }

    DetectedPathInfo {
        app_type: "workbuddy".to_string(),
        path: String::new(),
        exists: false,
        source: "not_found".to_string(),
        is_running: false,
        extra_info: None,
    }
}

/// 探测 WorkBuddy 客户端路径
pub fn detect_workbuddy_client_path() -> DetectedPathInfo {
    let (is_running, running_exe) = inspect_target_process("workbuddy");
    detect_workbuddy_client_path_internal(is_running, running_exe)
}

#[cfg(target_os = "windows")]
fn find_accio_in_registry() -> Option<(String, String)> {
    use winreg::enums::*;
    use winreg::RegKey;

    for root_hkey in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let root = RegKey::predef(root_hkey);
        for uninstall_prefix in &[
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
            "Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ] {
            if let Ok(uninstall_key) = root.open_subkey(uninstall_prefix) {
                for subkey_name in uninstall_key.enum_keys().flatten() {
                    let subkey_lower = subkey_name.to_lowercase();
                    if subkey_lower.contains("accio") {
                        if let Ok(item) = uninstall_key.open_subkey(&subkey_name) {
                            let display_name: String =
                                item.get_value("DisplayName").unwrap_or_default();
                            if let Ok(loc) = item.get_value::<String, _>("InstallLocation") {
                                let clean_loc = loc.trim().trim_matches('"');
                                if !clean_loc.is_empty() {
                                    for exe in &["Accio.exe", "Accio Work.exe", "AccioWork.exe"] {
                                        let cand = Path::new(clean_loc).join(exe);
                                        if cand.exists() {
                                            return Some((
                                                cand.to_string_lossy().to_string(),
                                                display_name,
                                            ));
                                        }
                                    }
                                }
                            }
                            if let Ok(uninst) = item.get_value::<String, _>("UninstallString") {
                                let clean_uninst = uninst.trim().trim_matches('"');
                                let p = Path::new(clean_uninst);
                                if let Some(parent) = p.parent() {
                                    for exe in &["Accio.exe", "Accio Work.exe", "AccioWork.exe"] {
                                        let cand = parent.join(exe);
                                        if cand.exists() {
                                            return Some((
                                                cand.to_string_lossy().to_string(),
                                                display_name,
                                            ));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 检查 App Paths 注册表
    for root_hkey in [HKEY_LOCAL_MACHINE, HKEY_CURRENT_USER] {
        let root = RegKey::predef(root_hkey);
        for exe_name in &["Accio.exe", "Accio Work.exe", "AccioWork.exe"] {
            let app_path_key = format!(
                "Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\{}",
                exe_name
            );
            if let Ok(key) = root.open_subkey(&app_path_key) {
                if let Ok(default_val) = key.get_value::<String, _>("") {
                    let clean = default_val.trim().trim_matches('"');
                    if !clean.is_empty() && Path::new(clean).exists() {
                        return Some((clean.to_string(), format!("App Paths ({})", exe_name)));
                    }
                }
            }
        }
    }
    None
}

pub fn detect_accio_client_path_internal(
    is_running: bool,
    running_exe: Option<PathBuf>,
) -> DetectedPathInfo {
    // 1. 尝试从运行中进程获取真实可执行路径
    if let Some(path) = running_exe {
        // 报告 .app 本身：直接打开里面的可执行文件会弹出一个终端窗口
        #[cfg(target_os = "macos")]
        let path = mac_launch_path(path);
        return DetectedPathInfo {
            app_type: "acciowork".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "running_process".to_string(),
            is_running,
            extra_info: Some("探测自当前运行中进程".to_string()),
        };
    }

    #[cfg(target_os = "windows")]
    {
        // 2. 检查注册表
        if let Some((reg_path, display_name)) = find_accio_in_registry() {
            return DetectedPathInfo {
                app_type: "acciowork".to_string(),
                path: reg_path,
                exists: true,
                source: "registry".to_string(),
                is_running,
                extra_info: Some(format!("探测自 Windows 注册表安装记录 ({})", display_name)),
            };
        }

        // 3. 检查 LocalAppData 常见安装路径
        if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
            let local_base = PathBuf::from(&local_appdata);
            let candidates = [
                local_base.join("Programs").join("Accio").join("Accio.exe"),
                local_base
                    .join("Programs")
                    .join("Accio Work")
                    .join("Accio Work.exe"),
                local_base
                    .join("Programs")
                    .join("AccioWork")
                    .join("AccioWork.exe"),
                local_base.join("Accio").join("Accio.exe"),
                local_base.join("Accio Work").join("Accio Work.exe"),
            ];
            for cand in candidates {
                if cand.exists() {
                    return DetectedPathInfo {
                        app_type: "acciowork".to_string(),
                        path: cand.to_string_lossy().to_string(),
                        exists: true,
                        source: "standard_dir".to_string(),
                        is_running,
                        extra_info: Some("标准用户安装目录 (%LOCALAPPDATA%\\Programs)".to_string()),
                    };
                }
            }
        }

        // 4. 检查 APPDATA 路径
        if let Ok(appdata) = std::env::var("APPDATA") {
            let base = PathBuf::from(&appdata);
            let candidates = [
                base.join("Accio").join("Accio.exe"),
                base.join("Accio Work").join("Accio Work.exe"),
            ];
            for cand in candidates {
                if cand.exists() {
                    return DetectedPathInfo {
                        app_type: "acciowork".to_string(),
                        path: cand.to_string_lossy().to_string(),
                        exists: true,
                        source: "standard_dir".to_string(),
                        is_running,
                        extra_info: Some("漫游应用目录 (%APPDATA%)".to_string()),
                    };
                }
            }
        }

        // 5. 检查系统 Program Files 目录
        let mut pf_dirs = Vec::new();
        if let Ok(pf) = std::env::var("ProgramFiles") {
            pf_dirs.push(PathBuf::from(pf));
        }
        if let Ok(pfx86) = std::env::var("ProgramFiles(x86)") {
            pf_dirs.push(PathBuf::from(pfx86));
        }
        if let Ok(pfw64) = std::env::var("ProgramW6432") {
            pf_dirs.push(PathBuf::from(pfw64));
        }
        for pf in pf_dirs {
            let candidates = [
                pf.join("Accio").join("Accio.exe"),
                pf.join("Accio Work").join("Accio Work.exe"),
                pf.join("Alibaba").join("Accio").join("Accio.exe"),
            ];
            for cand in candidates {
                if cand.exists() {
                    return DetectedPathInfo {
                        app_type: "acciowork".to_string(),
                        path: cand.to_string_lossy().to_string(),
                        exists: true,
                        source: "standard_dir".to_string(),
                        is_running,
                        extra_info: Some("系统安装目录 (Program Files)".to_string()),
                    };
                }
            }
        }

        // 6. 检查常见多盘符开发者与自定义安装目录
        for drive_letter in ['C', 'D', 'E', 'F'] {
            let custom_candidates = [
                format!("{}:\\Accio\\Accio.exe", drive_letter),
                format!("{}:\\Accio Work\\Accio Work.exe", drive_letter),
                format!("{}:\\AccioWork\\Accio.exe", drive_letter),
                format!("{}:\\AccioWork\\Accio Work.exe", drive_letter),
                format!("{}:\\Developer Tool\\Accio\\Accio.exe", drive_letter),
                format!("{}:\\Developer Tool\\AccioWork\\Accio.exe", drive_letter),
                format!("{}:\\Developer Tools\\Accio\\Accio.exe", drive_letter),
                format!("{}:\\Developer Tools\\AccioWork\\Accio.exe", drive_letter),
                format!("{}:\\Software\\Accio\\Accio.exe", drive_letter),
                format!("{}:\\Software\\AccioWork\\Accio.exe", drive_letter),
                format!("{}:\\Tools\\Accio\\Accio.exe", drive_letter),
                format!("{}:\\Tools\\AccioWork\\Accio.exe", drive_letter),
            ];
            for cand_str in &custom_candidates {
                let p = Path::new(cand_str);
                if p.exists() {
                    return DetectedPathInfo {
                        app_type: "acciowork".to_string(),
                        path: cand_str.clone(),
                        exists: true,
                        source: "standard_dir".to_string(),
                        is_running,
                        extra_info: Some("本地磁盘安装目录".to_string()),
                    };
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        // 同样按应用包查找，不假设包内主程序的文件名
        if let Some(bundle) = find_mac_bundle(&["Accio Work.app", "Accio.app"]) {
            return DetectedPathInfo {
                app_type: "acciowork".to_string(),
                path: bundle.to_string_lossy().to_string(),
                exists: true,
                source: "standard_dir".to_string(),
                is_running,
                extra_info: Some("macOS 应用目录".to_string()),
            };
        }
    }

    // 7. 检查 PATH 环境变量
    if let Some(path) = find_in_path("accio").or_else(|| find_in_path("accio work")) {
        return DetectedPathInfo {
            app_type: "acciowork".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "path_env".to_string(),
            is_running,
            extra_info: Some("探测自系统 PATH 环境变量".to_string()),
        };
    }

    DetectedPathInfo {
        app_type: "acciowork".to_string(),
        path: String::new(),
        exists: false,
        source: "not_found".to_string(),
        is_running: false,
        extra_info: None,
    }
}

/// 探测 Accio Work 客户端路径
pub fn detect_accio_client_path() -> DetectedPathInfo {
    let (is_running, running_exe) = inspect_target_process("acciowork");
    detect_accio_client_path_internal(is_running, running_exe)
}

/// 探测 Cursor 客户端路径
pub fn detect_cursor_client_path_internal(
    is_running: bool,
    running_exe: Option<PathBuf>,
) -> DetectedPathInfo {
    if let Some(path) = running_exe {
        return DetectedPathInfo {
            app_type: "cursor".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "running_process".to_string(),
            is_running,
            extra_info: Some("探测自当前运行中进程".to_string()),
        };
    }

    if let Some(root) = crate::cursor::patcher::find_cursor_root(None) {
        #[cfg(target_os = "windows")]
        let exe = if root.join("Cursor.exe").exists() {
            root.join("Cursor.exe")
        } else {
            root.join("cursor.exe")
        };
        #[cfg(target_os = "macos")]
        let exe = root.clone();
        #[cfg(target_os = "linux")]
        let exe = if root.join("cursor").exists() {
            root.join("cursor")
        } else {
            root.clone()
        };

        if exe.exists() {
            return DetectedPathInfo {
                app_type: "cursor".to_string(),
                path: exe.to_string_lossy().to_string(),
                exists: true,
                source: "standard_dir".to_string(),
                is_running,
                extra_info: Some("探测自 Cursor 标准安装目录".to_string()),
            };
        }
    }

    if let Some(path) = find_in_path("cursor").or_else(|| find_in_path("Cursor")) {
        return DetectedPathInfo {
            app_type: "cursor".to_string(),
            path: path.to_string_lossy().to_string(),
            exists: true,
            source: "path_env".to_string(),
            is_running,
            extra_info: Some("探测自系统 PATH 环境变量".to_string()),
        };
    }

    DetectedPathInfo {
        app_type: "cursor".to_string(),
        path: String::new(),
        exists: false,
        source: "not_found".to_string(),
        is_running: false,
        extra_info: None,
    }
}

pub fn detect_cursor_client_path() -> DetectedPathInfo {
    let (is_running, running_exe) = inspect_target_process("cursor");
    detect_cursor_client_path_internal(is_running, running_exe)
}

#[cfg(target_os = "windows")]
const DSH_EXE: &str = "DeepSeek Harness.exe";

#[cfg(target_os = "windows")]
fn find_dsh_in_registry() -> Option<String> {
    use winreg::enums::*;
    use winreg::RegKey;

    for root_hkey in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let root = RegKey::predef(root_hkey);
        for uninstall_prefix in &[
            "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
            "Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ] {
            let Ok(uninstall_key) = root.open_subkey(uninstall_prefix) else {
                continue;
            };
            for subkey_name in uninstall_key.enum_keys().flatten() {
                let Ok(item) = uninstall_key.open_subkey(&subkey_name) else {
                    continue;
                };
                let display_name: String = item.get_value("DisplayName").unwrap_or_default();
                if !display_name.trim().eq_ignore_ascii_case("DeepSeek Harness") {
                    continue;
                }
                if let Ok(location) = item.get_value::<String, _>("InstallLocation") {
                    let location = location.trim().trim_matches('"');
                    if !location.is_empty() {
                        let candidate = Path::new(location).join(DSH_EXE);
                        if candidate.exists() {
                            return Some(candidate.to_string_lossy().to_string());
                        }
                    }
                }
                if let Ok(icon) = item.get_value::<String, _>("DisplayIcon") {
                    let icon = icon.split(',').next().unwrap_or_default();
                    let icon = icon.trim().trim_matches('"');
                    if icon.to_lowercase().ends_with(".exe") && Path::new(icon).exists() {
                        return Some(icon.to_string());
                    }
                }
            }
        }
    }
    None
}

/// 探测 DeepSeek Harness 桌面版路径
pub fn detect_dsh_client_path_internal(
    is_running: bool,
    running_exe: Option<PathBuf>,
) -> DetectedPathInfo {
    let found = |path: String, source: &str, extra: &str| DetectedPathInfo {
        app_type: "dsh".to_string(),
        path,
        exists: true,
        source: source.to_string(),
        is_running,
        extra_info: Some(extra.to_string()),
    };

    if let Some(path) = running_exe {
        return found(
            path.to_string_lossy().to_string(),
            "running_process",
            "探测自当前运行中进程",
        );
    }

    #[cfg(target_os = "windows")]
    {
        if let Some(path) = find_dsh_in_registry() {
            return found(path, "registry", "探测自 Windows 注册表安装记录");
        }
        if let Ok(local_appdata) = std::env::var("LOCALAPPDATA") {
            let candidate = PathBuf::from(local_appdata)
                .join("Programs")
                .join("DeepSeek Harness")
                .join(DSH_EXE);
            if candidate.exists() {
                return found(
                    candidate.to_string_lossy().to_string(),
                    "standard_dir",
                    "标准用户安装目录 (%LOCALAPPDATA%\\Programs)",
                );
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let candidate = "/Applications/DeepSeek Harness.app";
        if Path::new(candidate).exists() {
            return found(
                candidate.to_string(),
                "standard_dir",
                "macOS 应用目录 (/Applications)",
            );
        }
    }

    if let Some(saved) = load_app_paths()
        .dsh_client_path
        .filter(|path| !path.is_empty() && Path::new(path).exists())
    {
        return found(saved, "saved_path", "来自已保存的自定义路径");
    }

    DetectedPathInfo {
        app_type: "dsh".to_string(),
        path: String::new(),
        exists: false,
        source: "not_found".to_string(),
        is_running,
        extra_info: None,
    }
}

pub fn detect_dsh_client_path() -> DetectedPathInfo {
    let (is_running, running_exe) = inspect_target_process("dsh");
    detect_dsh_client_path_internal(is_running, running_exe)
}

/// 单次扫描系统进程树，高效全量探测所有应用路径
pub fn detect_all_app_paths() -> Vec<DetectedPathInfo> {
    let mut system = System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::All);

    let (claude_run, claude_exe) = inspect_target_process_with_system("claude", &system);
    let (codex_run, codex_exe) = inspect_target_process_with_system("codex", &system);
    let (chatgpt_run, chatgpt_exe) = inspect_target_process_with_system("chatgpt", &system);
    let (workbuddy_run, workbuddy_exe) = inspect_target_process_with_system("workbuddy", &system);
    let (accio_run, accio_exe) = inspect_target_process_with_system("acciowork", &system);
    let (cursor_run, cursor_exe) = inspect_target_process_with_system("cursor", &system);
    let (dsh_run, dsh_exe) = inspect_target_process_with_system("dsh", &system);

    let results = vec![
        detect_claude_cli_path_internal(claude_run, claude_exe),
        detect_codex_cli_path_internal(codex_run, codex_exe),
        detect_chatgpt_client_path_internal(chatgpt_run, chatgpt_exe),
        detect_workbuddy_client_path_internal(workbuddy_run, workbuddy_exe),
        detect_accio_client_path_internal(accio_run, accio_exe),
        detect_cursor_client_path_internal(cursor_run, cursor_exe),
        detect_dsh_client_path_internal(dsh_run, dsh_exe),
        detect_claude_desktop_with_system(&system),
    ];

    // Automatic discovery is optional. Recheck the saved path under the same
    // lock as manual saves so a background scan cannot overwrite newer edits.
    if let Some(info) = results
        .iter()
        .find(|i| i.exists && !i.path.is_empty() && i.app_type == "chatgpt")
    {
        let refresh = || {
            update_app_paths_at(&get_app_paths_file()?, |mut config| {
                if let Some(old) = config.chatgpt_client_path.as_deref() {
                    if Path::new(old).try_exists()? {
                        return Ok(None);
                    }
                }
                config.chatgpt_client_path = Some(info.path.clone());
                Ok(Some(config))
            })
        };
        if let Err(error) = refresh() {
            log::warn!("已探测到 ChatGPT，但无法自动更新应用路径：{error}");
        }
    }

    results
}

/// 弹出系统文件选择窗口
#[cfg(target_os = "windows")]
pub fn browse_path_dialog(app_type: &str) -> Result<Option<String>, String> {
    use std::os::windows::process::CommandExt;
    use std::process::Command;

    // 白名单校验输入 app_type，防止非法传参或 PowerShell 字符串拼接注入
    let (filter_name, filter_ext, title) = match app_type {
        "chatgpt" => (
            "可执行文件 (*.exe)",
            "*.exe",
            "选择 ChatGPT 客户端路径 (ChatGPT.exe)",
        ),
        "claude" => (
            "命令与可执行文件 (*.cmd;*.exe;*.bat)",
            "*.cmd;*.exe;*.bat",
            "选择 Claude CLI 启动入口 (claude.cmd / claude.exe)",
        ),
        "codex" => (
            "命令与可执行文件 (*.cmd;*.exe;*.bat)",
            "*.cmd;*.exe;*.bat",
            "选择 Codex CLI 启动入口 (codex.cmd / codex.exe)",
        ),
        "workbuddy" => (
            "可执行文件 (*.exe)",
            "*.exe",
            "选择 WorkBuddy 客户端路径 (WorkBuddyAI.exe)",
        ),
        "acciowork" => (
            "可执行文件 (*.exe)",
            "*.exe",
            "选择 Accio Work 客户端路径 (Accio.exe / Accio Work.exe)",
        ),
        "cursor" => (
            "可执行文件 (*.exe)",
            "*.exe",
            "选择 Cursor 客户端可执行文件 (Cursor.exe)",
        ),
        "dsh" => (
            "可执行文件 (*.exe)",
            "*.exe",
            "选择 DeepSeek Harness 客户端路径 (DeepSeek Harness.exe)",
        ),
        _ => return Err(format!("不支持的应用类型选择: {}", app_type)),
    };

    let ps_script = format!(
        "[System.Reflection.Assembly]::LoadWithPartialName('System.Windows.Forms') | Out-Null; \
         $f = New-Object System.Windows.Forms.OpenFileDialog; \
         $f.Filter = '{0}|{1}|所有文件 (*.*)|*.*'; \
         $f.Title = '{2}'; \
         $f.RestoreDirectory = $true; \
         if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {{ Write-Host $f.FileName }}",
        filter_name, filter_ext, title
    );

    let output = Command::new("powershell")
        .args([
            "-NoProfile",
            "-WindowStyle",
            "Hidden",
            "-Command",
            &ps_script,
        ])
        .creation_flags(0x08000000)
        .output()
        .map_err(|e| format!("唤起文件选择对话框失败: {}", e))?;

    let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if path.is_empty() {
        Ok(None)
    } else {
        Ok(Some(path))
    }
}

#[cfg(target_os = "macos")]
pub fn browse_path_dialog(app_type: &str) -> Result<Option<String>, String> {
    let prompt = match app_type {
        "chatgpt" => "选择 ChatGPT 客户端应用 (ChatGPT.app)",
        "claude" => "选择 Claude CLI 执行文件",
        "codex" => "选择 Codex CLI 执行文件",
        "workbuddy" => "选择 WorkBuddy 客户端应用",
        "acciowork" => "选择 Accio 客户端应用",
        "cursor" => "选择 Cursor 客户端应用 (Cursor.app)",
        "dsh" => "选择 DeepSeek Harness 客户端应用 (DeepSeek Harness.app)",
        _ => "选择应用文件",
    };
    let script = format!(
        "try\nset f to choose file with prompt \"{}\"\nPOSIX path of f\non error\n\"\"\nend try",
        prompt
    );
    let output = std::process::Command::new("osascript")
        .args(["-e", &script])
        .output()
        .map_err(|e| format!("唤起文件选择对话框失败: {}", e))?;

    let path = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if path.is_empty() {
        Ok(None)
    } else {
        Ok(Some(path))
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn browse_path_dialog(_app_type: &str) -> Result<Option<String>, String> {
    Err("当前平台不支持文件选择器".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_detect_claude_cli_path_does_not_panic() {
        let detected = detect_claude_cli_path();
        assert_eq!(detected.app_type, "claude");
        println!("Detected Claude: {:?}", detected);
    }

    #[test]
    fn test_detect_codex_cli_path_does_not_panic() {
        let detected = detect_codex_cli_path();
        assert_eq!(detected.app_type, "codex");
        println!("Detected Codex: {:?}", detected);
    }

    #[test]
    fn test_detect_chatgpt_client_path_does_not_panic() {
        let detected = detect_chatgpt_client_path();
        assert_eq!(detected.app_type, "chatgpt");
        println!("Detected ChatGPT: {:?}", detected);
    }

    #[test]
    fn test_detect_workbuddy_client_path_does_not_panic() {
        let detected = detect_workbuddy_client_path();
        assert_eq!(detected.app_type, "workbuddy");
        println!("Detected WorkBuddy: {:?}", detected);
    }

    #[test]
    fn test_detect_accio_client_path_does_not_panic() {
        let detected = detect_accio_client_path();
        assert_eq!(detected.app_type, "acciowork");
        println!("Detected Accio: {:?}", detected);
    }

    #[test]
    fn test_detect_cursor_client_path_does_not_panic() {
        let detected = detect_cursor_client_path();
        assert_eq!(detected.app_type, "cursor");
        println!("Detected Cursor: {:?}", detected);
    }

    #[test]
    fn test_detect_dsh_client_path_does_not_panic() {
        let detected = detect_dsh_client_path();
        assert_eq!(detected.app_type, "dsh");
    }

    #[test]
    fn mac_bundle_with_a_foreign_identifier_is_not_the_app() {
        let root = tempfile::tempdir().unwrap();
        let plist = |id: &str| {
            format!("<?xml version=\"1.0\"?><plist><dict><key>CFBundleIdentifier</key><string>{id}</string></dict></plist>")
        };
        let real = root.path().join("WorkBuddy.app");
        let fake = root.path().join("Other/WorkBuddy.app");
        for (bundle, id) in [
            (&real, "com.tencent.workbuddy.mac"),
            (&fake, "com.example.notes"),
        ] {
            std::fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
            std::fs::write(bundle.join("Contents/Info.plist"), plist(id)).unwrap();
        }
        let real_exe = real.join("Contents/MacOS/Electron");
        let fake_exe = fake.join("Contents/MacOS/Electron");
        assert!(matches_process(
            "workbuddy",
            "electron",
            "",
            Some(&real_exe)
        ));
        assert!(!matches_process(
            "workbuddy",
            "electron",
            "",
            Some(&fake_exe)
        ));
        // 读不到 Info.plist 时不比按名字匹配更严格
        let bare = root
            .path()
            .join("Bare/WorkBuddy.app/Contents/MacOS/Electron");
        assert!(matches_process("workbuddy", "electron", "", Some(&bare)));
    }

    #[test]
    fn mac_bundle_identifies_the_app_whatever_its_binary_is_called() {
        // WorkBuddy 5.11 on macOS: the main binary keeps Electron's stock name.
        let main = Path::new("/Applications/WorkBuddy.app/Contents/MacOS/Electron");
        assert_eq!(
            mac_main_bundle_of(main),
            Some(PathBuf::from("/Applications/WorkBuddy.app"))
        );
        assert!(matches_process("workbuddy", "electron", "", Some(main)));

        // A helper resolves to its own bundle and is not the app.
        let helper = Path::new(
            "/Applications/WorkBuddy.app/Contents/Frameworks/WorkBuddy Helper (GPU).app/Contents/MacOS/WorkBuddy Helper (GPU)",
        );
        assert!(!matches_process(
            "workbuddy",
            "workbuddy helper (gpu)",
            "",
            Some(helper)
        ));

        // Some other Electron app must not be mistaken for WorkBuddy.
        let other = Path::new("/Applications/Other.app/Contents/MacOS/Electron");
        assert!(!matches_process("workbuddy", "electron", "", Some(other)));
        assert!(!matches_process("workbuddy", "electron", "", None));

        // Not inside a bundle's MacOS directory at all.
        assert_eq!(
            mac_main_bundle_of(Path::new("/usr/local/bin/electron")),
            None
        );

        let accio = Path::new("/Applications/Accio Work.app/Contents/MacOS/Electron");
        assert!(matches_process("acciowork", "electron", "", Some(accio)));
    }

    #[test]
    fn claude_desktop_app_is_never_the_claude_cli() {
        // 桌面版主程序叫 Claude，进程名转小写后和命令行版一模一样
        let desktop = Path::new("/Applications/Claude.app/Contents/MacOS/Claude");
        assert!(is_claude_desktop_path(desktop));
        assert!(!matches_process("claude", "claude", "", Some(desktop)));

        // 桌面版给自己的会话用的那份 Claude Code
        let bundled = Path::new(
            "/Users/me/Library/Application Support/Claude/claude-code/2.1.335/b86f1352acdc/claude.app/Contents/MacOS/claude",
        );
        assert!(is_claude_desktop_path(bundled));
        assert!(!matches_process("claude", "claude", "", Some(bundled)));

        for windows in [
            r"C:\Users\me\AppData\Local\AnthropicClaude\app-1.2.3\claude.exe",
            r"C:\Program Files\WindowsApps\Claude_1.2.3.0_x64__pzs8sxrjxfjjc\app\Claude.exe",
            r"C:\Users\me\AppData\Roaming\Claude\claude-code\2.1.335\claude.exe",
            r"C:\Users\me\AppData\Local\Claude-3p\claude-code\2.1.335\abc\claude.exe",
        ] {
            let exe = Path::new(windows);
            assert!(is_claude_desktop_path(exe), "{windows}");
            assert!(!matches_process("claude", "claude.exe", "", Some(exe)));
        }

        // 真正的命令行版照常识别
        for cli in [
            "/opt/homebrew/bin/claude",
            "/Users/me/.local/bin/claude",
            "/Users/me/.local/share/claude/versions/2.1.335",
            "/Users/me/.nvm/versions/node/v22.1.0/bin/claude",
            "/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/cli.js",
            r"C:\Users\me\.local\bin\claude.exe",
        ] {
            let exe = Path::new(cli);
            assert!(!is_claude_desktop_path(exe), "{cli}");
            assert!(matches_process("claude", "claude", "", Some(exe)));
        }
        assert!(matches_process("claude", "claude", "", None));

        // 本机开着 Claude 桌面版时，探测结果也不能是它
        let detected = detect_claude_cli_path();
        assert!(!is_claude_desktop_path(Path::new(&detected.path)));
    }

    #[test]
    fn claude_desktop_bundle_is_told_apart_by_its_identifier() {
        let root = tempfile::tempdir().unwrap();
        let plist = |id: &str| {
            format!("<?xml version=\"1.0\"?><plist><dict><key>CFBundleIdentifier</key><string>{id}</string></dict></plist>")
        };
        let desktop = root.path().join("Claude.app");
        // 命令行版自己的 `claude.app` 外壳（标识不同），放在桌面版数据目录之外
        let wrapper = root.path().join("cli/claude.app");
        for (bundle, id) in [
            (&desktop, "com.anthropic.claudefordesktop"),
            (&wrapper, "com.anthropic.claude-code"),
        ] {
            std::fs::create_dir_all(bundle.join("Contents/MacOS")).unwrap();
            std::fs::write(bundle.join("Contents/Info.plist"), plist(id)).unwrap();
        }

        let main = desktop.join("Contents/MacOS/Claude");
        assert_eq!(claude_desktop_bundle_of(&main), Some(desktop.clone()));
        // 保存下来的路径也可能是 .app 本身
        assert_eq!(claude_desktop_bundle_of(&desktop), Some(desktop.clone()));
        assert!(is_claude_desktop_path(&desktop));

        let wrapped_cli = wrapper.join("Contents/MacOS/claude");
        assert_eq!(claude_desktop_bundle_of(&wrapped_cli), None);
        assert!(!is_claude_desktop_path(&wrapped_cli));
        assert!(matches_process("claude", "claude", "", Some(&wrapped_cli)));

        // 桌面版的辅助进程属于它自己的 Helper.app，不算主程序
        let helper =
            desktop.join("Contents/Frameworks/Claude Helper.app/Contents/MacOS/Claude Helper");
        assert_eq!(claude_desktop_bundle_of(&helper), None);
    }

    #[test]
    fn claude_desktop_is_reported_separately_from_the_cli() {
        let missing = claude_desktop_info(None, None);
        assert_eq!(missing.app_type, "claude_desktop");
        assert!(!missing.exists && !missing.is_running && missing.path.is_empty());
        assert_eq!(missing.source, "not_found");

        let installed = claude_desktop_info(None, Some(PathBuf::from("/Applications/Claude.app")));
        assert!(installed.exists && !installed.is_running);
        assert_eq!(installed.path, "/Applications/Claude.app");
        assert_eq!(installed.source, "standard_dir");

        // 正在运行的那一份优先于标准目录里的
        let running = claude_desktop_info(
            Some(PathBuf::from("/Users/me/Applications/Claude.app")),
            Some(PathBuf::from("/Applications/Claude.app")),
        );
        assert!(running.exists && running.is_running);
        assert_eq!(running.path, "/Users/me/Applications/Claude.app");
        assert_eq!(running.source, "running_process");
    }

    #[test]
    fn dsh_process_matching_ignores_cli_and_helpers() {
        let exe = Path::new("E:\\Developer Tool\\DeepSeek Harness\\DeepSeek Harness.exe");
        assert!(matches_process(
            "dsh",
            "deepseek harness.exe",
            "",
            Some(exe)
        ));
        assert!(!matches_process(
            "dsh",
            "node.exe",
            "node c:\\npm\\node_modules\\dsh\\bin\\dsh.js",
            None
        ));
        assert!(!matches_process(
            "dsh",
            "uninstall deepseek harness.exe",
            "",
            None
        ));
    }

    #[test]
    fn verified_path_update_keeps_invalid_or_read_only_config_intact() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("app_paths.json");
        let save = || {
            update_app_paths_at(&path, |mut cfg| {
                cfg.codex_cli_path = Some("example-cli".into());
                Ok(Some(cfg))
            })
        };
        save().unwrap();
        assert_eq!(
            read_app_paths_at(&path).unwrap().codex_cli_path.as_deref(),
            Some("example-cli")
        );
        let permissions = std::fs::metadata(&path).unwrap().permissions();
        let mut readonly = permissions.clone();
        readonly.set_readonly(true);
        std::fs::set_permissions(&path, readonly).unwrap();
        assert!(save().unwrap_err().to_string().contains("只读"));
        std::fs::set_permissions(&path, permissions).unwrap();
        std::fs::write(&path, b"broken").unwrap();
        assert!(save().unwrap_err().to_string().contains("格式错误"));
        assert_eq!(std::fs::read(&path).unwrap(), b"broken");
    }

    #[test]
    fn test_app_paths_config_serde() {
        let cfg = AppPathsConfig {
            claude_cli_path: Some("C:\\bin\\claude.cmd".to_string()),
            codex_cli_path: Some("C:\\bin\\codex.cmd".to_string()),
            chatgpt_client_path: Some("C:\\Program Files\\ChatGPT\\ChatGPT.exe".to_string()),
            workbuddy_client_path: Some(
                "E:\\Developer Tool\\Workbuddy\\WorkBuddyAI\\WorkBuddyAI.exe".to_string(),
            ),
            accio_client_path: Some(
                "C:\\Users\\Administrator\\AppData\\Local\\Programs\\Accio\\Accio.exe".to_string(),
            ),
            cursor_client_path: Some("E:\\Developer Tool\\Cursor\\Cursor.exe".to_string()),
            dsh_client_path: Some(
                "E:\\Developer Tool\\DeepSeek Harness\\DeepSeek Harness.exe".to_string(),
            ),
        };

        let json = serde_json::to_string(&cfg).expect("serialize");
        let deserialized: AppPathsConfig = serde_json::from_str(&json).expect("deserialize");

        assert_eq!(deserialized.claude_cli_path, cfg.claude_cli_path);
        assert_eq!(deserialized.codex_cli_path, cfg.codex_cli_path);
        assert_eq!(deserialized.chatgpt_client_path, cfg.chatgpt_client_path);
        assert_eq!(
            deserialized.workbuddy_client_path,
            cfg.workbuddy_client_path
        );
        assert_eq!(deserialized.accio_client_path, cfg.accio_client_path);
        assert_eq!(deserialized.cursor_client_path, cfg.cursor_client_path);
        assert_eq!(deserialized.dsh_client_path, cfg.dsh_client_path);
    }
}
