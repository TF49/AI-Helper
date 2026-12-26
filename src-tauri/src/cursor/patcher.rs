use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CursorPatchInfo {
    pub is_installed: bool,
    pub cursor_app_path: Option<String>,
    pub workbench_js_path: Option<String>,
    pub product_json_path: Option<String>,
    pub is_patched: bool,
    pub current_bridge_target: Option<String>,
    pub backup_exists: bool,
    pub core_files_readable: bool,
    pub message: String,
}

/// 计算 VS Code / Cursor product.json 校验和 (Sha256 + Base64 无末尾等号)
pub fn compute_file_checksum(data: &[u8]) -> String {
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(data);
    STANDARD
        .encode(hasher.finalize())
        .trim_end_matches('=')
        .to_string()
}

/// 探测 Cursor 根目录
pub fn find_cursor_root(custom_path: Option<&str>) -> Option<PathBuf> {
    checked_cursor_root(custom_path).ok().flatten()
}

fn checked_cursor_root(custom_path: Option<&str>) -> Result<Option<PathBuf>, String> {
    if let Some(custom) = custom_path.map(str::trim).filter(|s| !s.is_empty()) {
        // A missing or unreadable selection must never redirect writes to another install.
        let path = PathBuf::from(custom);
        let meta = std::fs::metadata(&path)
            .map_err(|e| format!("无法访问指定的 Cursor 路径 {custom}：{e}"))?;
        if meta.is_file() {
            return Ok(path.parent().map(Path::to_owned));
        }
        return Ok(Some(path));
    }

    #[cfg(target_os = "windows")]
    {
        // 优先检查常见安装路径 (包括用户实际工作区目录)
        let candidates = [
            PathBuf::from("E:\\Developer Tool\\Cursor"),
            dirs::data_local_dir()
                .map(|p| p.join("Programs").join("cursor"))
                .unwrap_or_default(),
            dirs::data_local_dir()
                .map(|p| p.join("Programs").join("Cursor"))
                .unwrap_or_default(),
            PathBuf::from("C:\\Program Files\\Cursor"),
            PathBuf::from("C:\\Program Files (x86)\\Cursor"),
        ];

        for c in &candidates {
            if c.try_exists()
                .map_err(|e| format!("无法检查 Cursor 路径 {}：{e}", c.display()))?
                && (c.join("Cursor.exe").exists() || c.join("cursor.exe").exists())
            {
                return Ok(Some(c.clone()));
            }
        }

        // 注册表检测
        if let Ok(reg_key) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
            .open_subkey("Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall")
        {
            for sub in reg_key.enum_keys().filter_map(|r| r.ok()) {
                if sub.to_lowercase().contains("cursor") {
                    if let Ok(k) = reg_key.open_subkey(&sub) {
                        if let Ok(loc) = k.get_value::<String, _>("InstallLocation") {
                            let p = PathBuf::from(loc.trim());
                            if p.exists() {
                                return Ok(Some(p));
                            }
                        }
                    }
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mac_candidates = [
            PathBuf::from("/Applications/Cursor.app"),
            dirs::home_dir()
                .map(|h| h.join("Applications").join("Cursor.app"))
                .unwrap_or_default(),
        ];
        for c in &mac_candidates {
            if c.try_exists()
                .map_err(|e| format!("无法检查 Cursor 路径 {}：{e}", c.display()))?
            {
                return Ok(Some(c.clone()));
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let linux_candidates = [
            PathBuf::from("/opt/Cursor"),
            PathBuf::from("/usr/share/cursor"),
            dirs::home_dir()
                .map(|h| h.join(".local/share/cursor"))
                .unwrap_or_default(),
        ];
        for c in &linux_candidates {
            if c.try_exists()
                .map_err(|e| format!("无法检查 Cursor 路径 {}：{e}", c.display()))?
            {
                return Ok(Some(c.clone()));
            }
        }
    }

    Ok(None)
}

/// 定位 workbench.desktop.main.js、workbench.glass.main.js 与 product.json
#[derive(Debug, Clone)]
pub struct CursorPatchTargets {
    pub desktop_workbench_js: PathBuf,
    pub glass_workbench_js: Option<PathBuf>,
    pub product_json: PathBuf,
}

fn resolve_cursor_patch_targets(root: &Path) -> Result<CursorPatchTargets, String> {
    #[cfg(target_os = "macos")]
    let base = root.join("Contents").join("Resources").join("app");
    #[cfg(not(target_os = "macos"))]
    let base = root.join("resources").join("app");

    let workbench_js = base
        .join("out")
        .join("vs")
        .join("workbench")
        .join("workbench.desktop.main.js");
    let glass_workbench_js = base
        .join("out")
        .join("vs")
        .join("workbench")
        .join("workbench.glass.main.js");
    let product_json = base.join("product.json");

    let available = |path: &Path| {
        path.try_exists()
            .map_err(|e| format!("无法检查 Cursor 文件 {}：{e}", path.display()))
    };
    for required in [&workbench_js, &product_json] {
        if !available(required)? {
            return Err(format!("未找到 Cursor 核心文件 {}", required.display()));
        }
    }
    Ok(CursorPatchTargets {
        desktop_workbench_js: workbench_js,
        glass_workbench_js: available(&glass_workbench_js)?.then_some(glass_workbench_js),
        product_json,
    })
}

pub fn get_backup_dir(root: &Path) -> PathBuf {
    #[cfg(target_os = "macos")]
    let base = root.join("Contents").join("Resources").join("app");
    #[cfg(not(target_os = "macos"))]
    let base = root.join("resources").join("app");

    base.join(".ai-helper-backup")
}

pub fn get_patch_status(custom_path: Option<&str>) -> CursorPatchInfo {
    let root = checked_cursor_root(custom_path);
    let Ok(Some(root)) = root else {
        return CursorPatchInfo {
            is_installed: false,
            cursor_app_path: None,
            workbench_js_path: None,
            product_json_path: None,
            is_patched: false,
            current_bridge_target: None,
            backup_exists: false,
            core_files_readable: false,
            message: root
                .err()
                .unwrap_or_else(|| "未检测到 Cursor 安装路径，请手动指定".to_string()),
        };
    };

    let cursor_app_path = root.to_string_lossy().to_string();

    let targets = match resolve_cursor_patch_targets(&root) {
        Ok(targets) => targets,
        Err(message) => {
            return CursorPatchInfo {
                is_installed: true,
                cursor_app_path: Some(cursor_app_path),
                workbench_js_path: None,
                product_json_path: None,
                is_patched: false,
                current_bridge_target: None,
                backup_exists: false,
                core_files_readable: false,
                message,
            };
        }
    };

    let backup_dir = get_backup_dir(&root);
    let backup_exists = backup_dir.join("workbench.desktop.main.js.bak").exists()
        && backup_dir.join("product.json.bak").exists();

    // 优先读取实际生效的主核心文件 (若存在 Glass 现代架构则以 Glass 为主)
    let active_wb_path = targets
        .glass_workbench_js
        .as_ref()
        .unwrap_or(&targets.desktop_workbench_js);

    match std::fs::read_to_string(active_wb_path) {
        Ok(content) => {
            let current_bridge_target = bridge_target(&content).map(str::to_owned);
            let is_patched = current_bridge_target.is_some() || content.contains(PATCH_MARKER);
            let architecture_label = if targets.glass_workbench_js.is_some() {
                "Cursor Glass 现代架构"
            } else {
                "Cursor Desktop 传统架构"
            };

            CursorPatchInfo {
                is_installed: true,
                cursor_app_path: Some(cursor_app_path),
                workbench_js_path: Some(active_wb_path.to_string_lossy().to_string()),
                product_json_path: Some(targets.product_json.to_string_lossy().to_string()),
                is_patched,
                current_bridge_target,
                backup_exists,
                core_files_readable: true,
                message: if is_patched {
                    format!("{} 已接入 AI Helper，可使用自定义模型", architecture_label)
                } else {
                    format!(
                        "{} 当前使用 Cursor 官方连接，可接入 AI Helper 使用自定义模型",
                        architecture_label
                    )
                },
            }
        }
        Err(e) => CursorPatchInfo {
            is_installed: true,
            cursor_app_path: Some(cursor_app_path),
            workbench_js_path: Some(active_wb_path.to_string_lossy().to_string()),
            product_json_path: Some(targets.product_json.to_string_lossy().to_string()),
            is_patched: false,
            current_bridge_target: None,
            backup_exists,
            core_files_readable: false,
            message: format!("读取核心 JS 文件失败: {}", e),
        },
    }
}

const PATCH_MARKER: &str = "/* [AI-Helper Patched] */";
const LOCAL_PREFIX: &str = "http://127.0.0.1:";

/// Glass ships local livePreviewUrl examples. A loopback URL by itself
/// is not evidence that AI Helper took over Cursor's service endpoints.
fn bridge_target(js: &str) -> Option<&str> {
    for (offset, _) in js.match_indices(LOCAL_PREFIX) {
        let tail = &js[offset + LOCAL_PREFIX.len()..];
        let digits = tail.bytes().take_while(u8::is_ascii_digit).count();
        if tail[..digits].parse::<u16>().is_err() {
            continue;
        }
        let before = &js[..offset];
        if before.ends_with("livePreviewUrl:\"") || before.ends_with("livePreviewUrl:'") {
            continue;
        }
        let target = &js[offset..offset + LOCAL_PREFIX.len() + digits];
        if tail[digits..].starts_with("/mcp") && before.ends_with("serverUrl:\"")
            || before.ends_with("backendUrl:\"")
            || before.ends_with("backend:\"")
            || js.contains(PATCH_MARKER)
            || (tail[digits..].starts_with(['"', '\''])
                && tail.contains(target)
                && !js.contains("https://api2.cursor.sh"))
        {
            return Some(target);
        }
    }
    None
}

fn patched(js: &str) -> bool {
    bridge_target(js).is_some() || js.contains(PATCH_MARKER)
}

pub fn has_pending_patch_restore(custom_path: Option<&str>, port: u16) -> Result<bool, String> {
    let settings = get_cursor_user_settings_path().ok_or("无法定位 Cursor 用户设置目录")?;
    if settings
        .with_extension("ai-helper-bak")
        .try_exists()
        .map_err(|e| e.to_string())?
    {
        return Ok(true);
    }
    if let Some(path) = state_db_path()? {
        if path
            .with_extension("vscdb.ai-helper-bak")
            .try_exists()
            .map_err(|e| e.to_string())?
            || state_needs_restore(&path, port)?
        {
            return Ok(true);
        }
    }
    if let Some(root) = checked_cursor_root(custom_path)? {
        let targets = resolve_cursor_patch_targets(&root)?;
        for path in [&targets.desktop_workbench_js]
            .into_iter()
            .chain(targets.glass_workbench_js.as_ref())
        {
            let content = std::fs::read_to_string(path)
                .map_err(|e| format!("无法读取 Cursor {}：{e}", path.display()))?;
            if patched(&content) {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

/// 原子方式写入文件，防止进程崩溃导致文件损坏截断
///
/// Windows 上若目标目录不可写（如 Cursor 安装在 Program Files 或权限受限路径），
/// 会自动 fallback 到同一卷的系统临时目录，再通过 MoveFileEx 跨目录原子替换。
pub fn atomic_write_file(path: &Path, content: &[u8]) -> Result<(), String> {
    use std::io::Write;
    crate::safe_fs::check_writable_target(path).map_err(|e| e.to_string())?;
    let parent = path
        .parent()
        .ok_or_else(|| format!("文件没有父目录: {:?}", path))?;

    // 尝试在目标目录内创建临时文件；若被拒绝则 fallback 到系统 temp（同卷要求由
    // MoveFileEx MOVEFILE_COPY_ALLOWED 保障，跨卷也能原子完成）
    let mut temporary = tempfile::Builder::new()
        .prefix(".ai-helper-")
        .tempfile_in(parent)
        .or_else(|_| {
            // 目标目录无写权限（os error 5），改用系统临时目录
            tempfile::Builder::new().prefix(".ai-helper-").tempfile()
        })
        .map_err(|e| format!("创建临时文件失败: {} at path {:?}", e, parent))?;

    #[cfg(unix)]
    match std::fs::metadata(path) {
        Ok(metadata) => temporary
            .as_file()
            .set_permissions(metadata.permissions())
            .map_err(|e| format!("保留原文件权限失败: {}", e))?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("读取原文件权限失败: {}", error)),
    }
    temporary
        .write_all(content)
        .and_then(|_| temporary.as_file().sync_all())
        .map_err(|e| format!("写入临时文件失败: {}", e))?;
    let tmp_path = temporary.into_temp_path();

    #[cfg(windows)]
    {
        // Windows: 使用 MoveFileEx 的 MOVEFILE_REPLACE_EXISTING 原子替换
        // 加上 MOVEFILE_COPY_ALLOWED(0x2) 以支持临时文件与目标不在同一卷的 fallback 场景
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;

        // MOVEFILE_COPY_ALLOWED = 0x2，winapi 0.3 winbase feature 中已定义；
        // 若切换到 windows-sys 也可直接使用该原始值
        const MOVEFILE_COPY_ALLOWED: u32 = 0x2;

        let tmp_wide: Vec<u16> = OsStr::new(tmp_path.as_os_str())
            .encode_wide()
            .chain(Some(0))
            .collect();
        let dst_wide: Vec<u16> = OsStr::new(path).encode_wide().chain(Some(0)).collect();

        let result = unsafe {
            winapi::um::winbase::MoveFileExW(
                tmp_wide.as_ptr(),
                dst_wide.as_ptr(),
                winapi::um::winbase::MOVEFILE_REPLACE_EXISTING
                    | winapi::um::winbase::MOVEFILE_WRITE_THROUGH
                    | MOVEFILE_COPY_ALLOWED,
            )
        };

        if result == 0 {
            let error = std::io::Error::last_os_error();
            return Err(format!("Windows 原子替换文件 {:?} 失败: {}", path, error));
        }
    }

    #[cfg(not(windows))]
    {
        if let Err(e) = std::fs::rename(&tmp_path, path) {
            return Err(format!("Unix 原子替换文件 {:?} 失败: {}", path, e));
        }
    }
    crate::safe_fs::verify_written(path, content).map_err(|e| e.to_string())
}

pub const CURSOR_BASE_DOMAINS: &[&str] = &[
    "https://api.cursor.sh",
    "https://api2.cursor.sh",
    "https://api3.cursor.sh",
    "https://api4.cursor.sh",
    "https://api5.cursor.sh",
    "https://agent.api5.cursor.sh",
    "https://agentn.api5.cursor.sh",
    "https://api.cursor.com",
    "https://api.origin.cursor.com",
    "https://api.origin-staging.cursor.com",
];

pub fn patch_js_content(content: &str, bridge_port: u16) -> String {
    let target_url = format!("http://127.0.0.1:{}", bridge_port);
    let mut current_content = match bridge_target(content) {
        Some(old) if old != target_url => {
            let mut output = String::with_capacity(content.len());
            let mut remaining = content;
            while let Some((before, after)) = remaining.split_once(old) {
                output.push_str(before);
                if before.ends_with("livePreviewUrl:\"")
                    || before.ends_with("livePreviewUrl:'")
                    || after.as_bytes().first().is_some_and(u8::is_ascii_digit)
                {
                    output.push_str(old);
                } else {
                    output.push_str(&target_url);
                }
                remaining = after;
            }
            output.push_str(remaining);
            output
        }
        _ => content.to_string(),
    };

    for domain in CURSOR_BASE_DOMAINS {
        current_content = current_content.replace(domain, &target_url);
    }

    // 匹配所有以 agent 开头、发往 cursor.sh 的域名 (包括 agentn.global.api5、地域节点 agent*-gcpp-* 等)
    if let Ok(agent_pattern) = regex_lite::Regex::new(r"https://agent[a-zA-Z0-9_.-]*\.cursor\.sh") {
        current_content = agent_pattern
            .replace_all(&current_content, target_url.as_str())
            .to_string();
    }

    current_content
}

fn state_db_path() -> Result<Option<PathBuf>, String> {
    let path = dirs::config_dir()
        .ok_or("无法定位 Cursor 数据目录")?
        .join("Cursor/User/globalStorage/state.vscdb");
    Ok(path
        .try_exists()
        .map_err(|e| format!("无法检查 Cursor 状态库：{e}"))?
        .then_some(path))
}

const PATCHED_STATE_KEYS: [&str; 2] = [
    "src.vs.platform.reactivestorage.browser.reactiveStorageServiceImpl.persistentStorage.applicationUser",
    "cursorai/serverConfig",
];

// Cursor's production cursorCreds defaults. cppBackendUrl is injected by older
// patches and has no default override. Only touch fields pointing to our port.
const CURSOR_ROUTES: [(&str, &str); 11] = [
    ("backendUrl", "https://api2.cursor.sh"),
    ("originBackendUrl", "https://api.origin.cursor.com"),
    ("repoBackendUrl", "https://repo42.cursor.sh"),
    ("telemBackendUrl", "https://api3.cursor.sh"),
    ("cmdkBackendUrl", "https://api3.cursor.sh"),
    ("geoCppBackendUrl", "https://api4.cursor.sh"),
    ("cppConfigBackendUrl", "https://api4.cursor.sh"),
    ("bcProxyUrl", "https://api2.cursor.sh"),
    ("cppBackendUrl", ""),
    ("agentBackendUrlPrivacy", "https://agent.api5.cursor.sh"),
    ("agentBackendUrlNonPrivacy", "https://agentn.api5.cursor.sh"),
];

fn state_value(
    conn: &rusqlite::Connection,
    key: &str,
) -> Result<Option<rusqlite::types::Value>, String> {
    use rusqlite::OptionalExtension;
    conn.query_row("SELECT value FROM ItemTable WHERE key = ?1", [key], |row| {
        row.get(0)
    })
    .optional()
    .map_err(|e| format!("读取 Cursor state.vscdb 路由失败：{e}"))
}

fn state_text(raw: &rusqlite::types::Value) -> Result<&str, String> {
    use rusqlite::types::Value;
    match raw {
        Value::Text(text) => Ok(text),
        Value::Blob(bytes) => {
            std::str::from_utf8(bytes).map_err(|_| "Cursor 路由不是 UTF-8".into())
        }
        _ => Err("Cursor 路由的存储格式无效".into()),
    }
}

fn read_only_db(path: &Path) -> Result<rusqlite::Connection, String> {
    rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY)
        .map_err(|e| format!("无法读取 Cursor 状态库 {}：{e}", path.display()))
}

fn points_to_bridge(value: &serde_json::Value, target: &str) -> bool {
    value.as_str().is_some_and(|url| {
        url.strip_prefix(target)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    })
}

fn update_user_routes(
    current: &str,
    original: Option<&str>,
    target: &str,
    enable: bool,
) -> Result<Option<String>, String> {
    use serde_json::{json, Value};
    let mut user: Value =
        serde_json::from_str(current).map_err(|_| "Cursor applicationUser 格式错误，未修改")?;
    let backup = original
        .map(serde_json::from_str::<Value>)
        .transpose()
        .map_err(|_| "Cursor applicationUser 备份格式错误")?;
    let Some(creds) = user.get_mut("cursorCreds") else {
        return Ok(None);
    };
    let creds = creds
        .as_object_mut()
        .ok_or("Cursor cursorCreds 格式错误，未修改")?;
    let mut changed = false;
    for (field, default) in CURSOR_ROUTES {
        let route = |url: &str| {
            if field.starts_with("agentBackend") {
                json!({"default":url})
            } else {
                json!(url)
            }
        };
        let managed = |v: &Value| points_to_bridge(v.get("default").unwrap_or(v), target);
        if enable {
            creds.insert(field.into(), route(target));
        } else if creds.get(field).is_some_and(managed) {
            let saved = backup
                .as_ref()
                .and_then(|b| b.get("cursorCreds"))
                .and_then(Value::as_object);
            let previous = saved.and_then(|c| c.get(field));
            if let Some(previous) = previous.filter(|v| !managed(v)) {
                creds.insert(field.into(), previous.clone());
            } else if default.is_empty() || (saved.is_some() && previous.is_none()) {
                creds.remove(field);
            } else {
                creds.insert(field.into(), route(default));
            }
        } else {
            continue;
        }
        changed = true;
    }
    Ok(changed.then(|| user.to_string()))
}

/// Keep live account and workspace data. Only the cached server routing row
/// can be discarded and regenerated by Cursor when no clean copy exists.
fn sync_state_at(path: &Path, port: u16, enable: bool) -> Result<bool, String> {
    use rusqlite::types::Value;
    crate::safe_fs::check_writable_target(path).map_err(|e| e.to_string())?;
    let bak = path.with_extension("vscdb.ai-helper-bak");
    let mut conn =
        rusqlite::Connection::open_with_flags(path, rusqlite::OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|e| format!("无法打开 Cursor 状态库，请检查写入权限：{e}"))?;
    if enable && !bak.try_exists().map_err(|e| e.to_string())? {
        // SQLite's own snapshot includes committed WAL pages.
        conn.execute(
            "VACUUM INTO ?1",
            [bak.to_str().ok_or("Cursor 状态库路径无效")?],
        )
        .map_err(|e| format!("无法备份 Cursor 状态库：{e}"))?;
    }
    let backup = if !enable && bak.try_exists().map_err(|e| e.to_string())? {
        Some(read_only_db(&bak)?)
    } else {
        None
    };
    let target = format!("http://127.0.0.1:{port}");
    let tx = conn
        .transaction()
        .map_err(|e| format!("无法锁定 Cursor 状态库：{e}"))?;
    let mut writes = Vec::new();
    for key in PATCHED_STATE_KEYS {
        let Some(raw) = state_value(&tx, key)? else {
            continue;
        };
        let text = state_text(&raw)?;
        if !enable && !has_route(text, &target) {
            continue;
        }
        let old = backup
            .as_ref()
            .map(|db| state_value(db, key))
            .transpose()?
            .flatten();
        let previous = old.as_ref().map(state_text).transpose()?;
        let updated = if key == PATCHED_STATE_KEYS[0] {
            let Some(updated) = update_user_routes(text, previous, &target, enable)? else {
                continue;
            };
            Some(updated)
        } else if enable {
            Some(patch_js_content(text, port))
        } else {
            previous
                .filter(|v| !has_route(v, &target))
                .map(str::to_owned)
        };
        if updated.as_deref() == Some(text) {
            continue;
        }
        let expected = updated.map(|value| match raw {
            Value::Blob(_) => Value::Blob(value.into_bytes()),
            _ => Value::Text(value),
        });
        let count = match &expected {
            Some(value) => tx.execute(
                "UPDATE ItemTable SET value = ?1 WHERE key = ?2",
                rusqlite::params![value, key],
            ),
            None => tx.execute("DELETE FROM ItemTable WHERE key = ?1", [key]),
        }
        .map_err(|e| format!("写入 Cursor state.vscdb 失败，请检查权限并关闭 Cursor：{e}"))?;
        if count != 1 || state_value(&tx, key)? != expected {
            return Err("Cursor 状态库写入校验失败，已取消本次数据库修改".into());
        }
        writes.push((key, expected));
    }
    tx.commit()
        .map_err(|e| format!("提交 Cursor 状态库失败：{e}"))?;
    let live = read_only_db(path)?;
    for (key, expected) in &writes {
        if state_value(&live, key)? != *expected {
            return Err("Cursor 状态库回读校验失败，请关闭 Cursor 后重试".into());
        }
    }
    Ok(!writes.is_empty())
}

fn has_route(text: &str, target: &str) -> bool {
    text.match_indices(target)
        .any(|(i, _)| !text[i + target.len()..].starts_with(|c: char| c.is_ascii_digit()))
}

fn state_needs_restore(path: &Path, port: u16) -> Result<bool, String> {
    let conn = read_only_db(path)?;
    let target = format!("http://127.0.0.1:{port}");
    for key in PATCHED_STATE_KEYS {
        if let Some(raw) = state_value(&conn, key)? {
            let text = state_text(&raw)?;
            if has_route(text, &target)
                && (key == PATCHED_STATE_KEYS[1]
                    || update_user_routes(text, None, &target, false)?.is_some())
            {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

pub fn apply_patch(custom_path: Option<&str>, bridge_port: u16) -> Result<String, String> {
    let root = checked_cursor_root(custom_path)?.ok_or("未找到 Cursor 安装根目录")?;
    let targets = resolve_cursor_patch_targets(&root)?;

    // 强制清理正在运行的 Cursor 进程并等待退出，防止文件锁占用
    if crate::app_paths::is_target_running("cursor") {
        log::warn!("检测到 Cursor 正在运行，正在安全清理进程树以释放文件锁...");
        crate::process_manager::kill_app_processes("cursor")
            .map_err(|e| format!("清理 Cursor 进程失败: {}", e))?;

        if !crate::process_manager::wait_for_app_exit("cursor", 5000) {
            return Err("Cursor 进程清理超时（5秒），请手动关闭所有 Cursor 窗口后重试".to_string());
        }
        // 额外等待 300ms 确保文件句柄完全释放
        std::thread::sleep(std::time::Duration::from_millis(300));
    }

    let backup_dir = get_backup_dir(&root);
    std::fs::create_dir_all(&backup_dir).map_err(|e| format!("创建备份目录失败: {}", e))?;

    let current_prod_bytes = std::fs::read(&targets.product_json)
        .map_err(|e| format!("读取 product.json 失败: {}", e))?;
    let current_content = std::fs::read_to_string(&targets.desktop_workbench_js)
        .map_err(|e| format!("读取 workbench.desktop.main.js 失败: {}", e))?;
    let is_currently_patched = patched(&current_content);
    ensure_backup(
        &backup_dir,
        &current_prod_bytes,
        current_content.as_bytes(),
        is_currently_patched,
    )?;

    // 1. 修补 workbench.desktop.main.js 与 workbench.glass.main.js
    let modified_desktop = patch_js_content(&current_content, bridge_port);
    let modified_desktop_bytes = modified_desktop.as_bytes();

    let mut prod_val: serde_json::Value = serde_json::from_slice(&current_prod_bytes)
        .map_err(|e| format!("解析 product.json 失败: {}", e))?;

    if prod_val
        .get("checksums")
        .and_then(|v| v.as_object())
        .is_none()
    {
        return Err("product.json 缺少 checksums 字段，无法安全修补 workbench.js".to_string());
    }

    let new_checksum = compute_file_checksum(modified_desktop_bytes);
    let checksums = prod_val
        .get_mut("checksums")
        .and_then(|v| v.as_object_mut())
        .unwrap();

    checksums.insert(
        "vs/workbench/workbench.desktop.main.js".to_string(),
        serde_json::Value::String(new_checksum),
    );

    // 2. 预备修补 workbench.glass.main.js 并同步 product.json 校验和（若 checksums 中存在）
    let modified_glass = if let Some(ref glass_path) = targets.glass_workbench_js {
        let current_glass_content = std::fs::read_to_string(glass_path)
            .map_err(|e| format!("读取 workbench.glass.main.js 失败: {}", e))?;
        let is_glass_patched = patched(&current_glass_content);
        let glass_bak = backup_dir.join("workbench.glass.main.js.bak");
        if !is_glass_patched {
            atomic_write_file(&glass_bak, current_glass_content.as_bytes())
                .map_err(|e| format!("备份 workbench.glass.main.js 失败，已停止修补: {e}"))?;
        }

        let modified = patch_js_content(&current_glass_content, bridge_port);
        if checksums.contains_key("vs/workbench/workbench.glass.main.js") {
            let glass_checksum = compute_file_checksum(modified.as_bytes());
            checksums.insert(
                "vs/workbench/workbench.glass.main.js".to_string(),
                serde_json::Value::String(glass_checksum),
            );
        }
        Some((glass_path.clone(), current_glass_content, modified))
    } else {
        None
    };

    let updated_prod = serde_json::to_string_pretty(&prod_val)
        .map_err(|e| format!("序列化 product.json 失败: {}", e))?;

    let target_url = format!("http://127.0.0.1:{bridge_port}");
    let mut changes = vec![FileChange {
        path: targets.desktop_workbench_js,
        before: current_content.into_bytes(),
        after: modified_desktop.into_bytes(),
    }];
    if let Some((path, before, after)) = modified_glass {
        changes.push(FileChange {
            path,
            before: before.into_bytes(),
            after: after.into_bytes(),
        });
    }
    for change in &changes {
        if bridge_target(std::str::from_utf8(&change.after).unwrap()) != Some(target_url.as_str()) {
            return Err(format!(
                "未在 {} 中识别到 Cursor 接入地址，已停止修改",
                change.path.display()
            ));
        }
    }
    changes.push(FileChange {
        path: targets.product_json,
        before: current_prod_bytes,
        after: updated_prod.into_bytes(),
    });
    write_core(&changes)?;
    let configure = || -> Result<(), String> {
        configure_cursor_user_settings(true)?;
        if let Some(db) = state_db_path()? {
            sync_state_at(&db, bridge_port, true)?;
        }
        Ok(())
    };
    if let Err(error) = configure() {
        let mut errors = vec![error];
        for change in changes.iter().rev() {
            if let Err(e) = atomic_write_file(&change.path, &change.before) {
                errors.push(format!("回滚 {} 失败：{e}", change.path.display()));
            }
        }
        return Err(format!(
            "Cursor 接入失败，已保留备份供恢复：{}",
            errors.join("；")
        ));
    }
    Ok(format!(
        "Cursor 已接入 AI Helper，本地连接地址：{}",
        target_url
    ))
}

pub fn get_cursor_user_settings_path() -> Option<PathBuf> {
    let home = dirs::home_dir()?;
    #[cfg(target_os = "windows")]
    {
        let appdata = std::env::var_os("APPDATA")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData").join("Roaming"));
        Some(appdata.join("Cursor").join("User").join("settings.json"))
    }
    #[cfg(target_os = "macos")]
    {
        Some(
            home.join("Library")
                .join("Application Support")
                .join("Cursor")
                .join("User")
                .join("settings.json"),
        )
    }
    #[cfg(target_os = "linux")]
    {
        let config = std::env::var_os("XDG_CONFIG_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".config"));
        Some(config.join("Cursor").join("User").join("settings.json"))
    }
}

pub fn configure_cursor_user_settings(disable_http2: bool) -> Result<(), String> {
    let path = get_cursor_user_settings_path().ok_or("无法定位 Cursor 用户设置目录")?;
    configure_settings_at(&path, disable_http2)
}

fn read_settings(path: &Path) -> Result<serde_json::Map<String, serde_json::Value>, String> {
    let content = std::fs::read_to_string(path)
        .map_err(|e| format!("读取 Cursor 设置 {:?} 失败: {}", path, e))?;
    json5::from_str(&content).map_err(|e| format!("解析 Cursor 设置 {:?} 失败: {}", path, e))
}

fn configure_settings_at(path: &Path, enable: bool) -> Result<(), String> {
    let bak_path = path.with_extension("ai-helper-bak");
    const KEYS: [&str; 2] = ["cursor.general.disableHttp2", "http.proxySupport"];
    let has_backup = bak_path
        .try_exists()
        .map_err(|e| format!("无法检查 Cursor 设置备份：{e}"))?;
    let (mut current, original_bytes) = match std::fs::read_to_string(path) {
        Ok(content) => {
            let map = json5::from_str::<serde_json::Map<String, serde_json::Value>>(&content)
                .map_err(|e| format!("解析 Cursor settings.json 失败，已保留备份: {}", e))?;
            (map, content.into_bytes())
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            (serde_json::Map::new(), b"{}".to_vec())
        }
        Err(error) => {
            return Err(format!(
                "读取 Cursor settings.json 失败，已保留备份: {}",
                error
            ))
        }
    };
    if enable {
        if has_backup {
            read_settings(&bak_path)?;
        } else {
            let parent = path.parent().ok_or("无法定位设置父目录")?;
            std::fs::create_dir_all(parent).map_err(|e| format!("创建设置目录失败: {}", e))?;
            // Store an empty original map even if settings.json did not exist.
            atomic_write_file(&bak_path, &original_bytes)
                .map_err(|e| format!("备份 Cursor 设置失败，已停止修改: {}", e))?;
        }
        current.insert(KEYS[0].into(), serde_json::Value::Bool(true));
        current.insert(KEYS[1].into(), serde_json::Value::String("on".into()));
    } else if !has_backup {
        // Only remove the exact pair this patch injects. A different proxy
        // preference, or a missing settings file, belongs to the user.
        if current.get(KEYS[0]).and_then(serde_json::Value::as_bool) != Some(true)
            || current.get(KEYS[1]).and_then(serde_json::Value::as_str) != Some("on")
        {
            return Ok(());
        }
        for key in KEYS {
            current.remove(key);
        }
    } else {
        let original = read_settings(&bak_path)?;
        for key in KEYS {
            if let Some(value) = original.get(key) {
                current.insert(key.into(), value.clone());
            } else {
                current.remove(key);
            }
        }
    }
    let updated = serde_json::to_vec_pretty(&current)
        .map_err(|e| format!("序列化 Cursor 设置失败: {}", e))?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建设置目录失败: {}", e))?;
    }
    atomic_write_file(path, &updated)
        .map_err(|e| format!("写入 Cursor 设置失败，已保留备份: {}", e))?;
    if !enable && has_backup {
        crate::safe_fs::remove_file_locked(&bak_path)
            .map_err(|e| format!("清理 Cursor 设置备份失败：{e}"))?;
    }
    Ok(())
}

fn required_commit(value: &serde_json::Value) -> Result<&str, String> {
    value
        .get("commit")
        .and_then(|v| v.as_str())
        .filter(|s| {
            !s.is_empty()
                && s.len() <= 256
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        })
        .ok_or_else(|| "缺少有效的非空 Cursor commit，无法确认版本安全性".to_string())
}

fn validate_workbench_checksum(
    product: &serde_json::Value,
    workbench: &[u8],
) -> Result<(), String> {
    let expected = product
        .get("checksums")
        .and_then(|v| v.get("vs/workbench/workbench.desktop.main.js"))
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or("product.json 缺少 workbench checksum，无法验证备份完整性")?;
    if expected.trim_end_matches('=') != compute_file_checksum(workbench) {
        return Err("workbench 备份与 product.json checksum 不匹配".into());
    }
    Ok(())
}

fn ensure_backup(
    directory: &Path,
    product: &[u8],
    workbench: &[u8],
    is_patched: bool,
) -> Result<(), String> {
    let product_value: serde_json::Value =
        serde_json::from_slice(product).map_err(|e| format!("解析 product.json 失败: {}", e))?;
    let current_commit = required_commit(&product_value)?;
    let wb_bak = directory.join("workbench.desktop.main.js.bak");
    let prod_bak = directory.join("product.json.bak");
    let meta_file = directory.join("backup_meta.json");
    if let Err(error) = validated_backup(directory, current_commit) {
        if is_patched {
            return Err(format!("原始备份不完整或版本不匹配，拒绝覆盖已修补文件: {}。请先恢复或重新安装当前版本 Cursor", error));
        }
        // An unpatched installation is the only safe source for rebuilding an
        // incomplete/stale backup set. Validate before touching either target.
        validate_workbench_checksum(&product_value, workbench)?;
        let meta_json = serde_json::json!({
            "commit": current_commit,
            "version": product_value.get("version").and_then(|v| v.as_str()).unwrap_or(""),
            "workbench_checksum": compute_file_checksum(workbench),
            "product_checksum": compute_file_checksum(product),
            "backed_up_at": std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
        });
        let metadata = serde_json::to_vec_pretty(&meta_json)
            .map_err(|e| format!("序列化备份元数据失败: {}", e))?;
        atomic_write_file(&wb_bak, workbench)?;
        atomic_write_file(&prod_bak, product)?;
        atomic_write_file(&meta_file, &metadata)
            .map_err(|e| format!("写入备份元数据失败: {}", e))?;
        validated_backup(directory, current_commit)?;
    }

    Ok(())
}

fn validated_backup(directory: &Path, current_commit: &str) -> Result<(Vec<u8>, Vec<u8>), String> {
    let meta_file = directory.join("backup_meta.json");
    let metadata: Option<serde_json::Value> = match std::fs::read(&meta_file) {
        Ok(raw) => {
            let val: serde_json::Value =
                serde_json::from_slice(&raw).map_err(|e| format!("解析备份元数据失败: {}", e))?;
            Some(val)
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
        Err(err) => return Err(format!("读取备份元数据失败: {}", err)),
    };

    if let Some(ref meta) = metadata {
        if required_commit(meta)? != current_commit {
            return Err("当前 Cursor 与备份元数据的 commit 不匹配".into());
        }
    }

    let workbench = std::fs::read(directory.join("workbench.desktop.main.js.bak"))
        .map_err(|e| format!("读取备份 workbench 失败: {}", e))?;
    let product = std::fs::read(directory.join("product.json.bak"))
        .map_err(|e| format!("读取备份 product.json 失败: {}", e))?;
    let product_value: serde_json::Value = serde_json::from_slice(&product)
        .map_err(|e| format!("解析备份 product.json 失败: {}", e))?;
    if required_commit(&product_value)? != current_commit {
        return Err("备份 product.json 的 commit 与当前版本不匹配".into());
    }
    validate_workbench_checksum(&product_value, &workbench)?;

    if let Some(ref meta) = metadata {
        for (field, bytes) in [
            ("workbench_checksum", &workbench),
            ("product_checksum", &product),
        ] {
            // Older complete backups only recorded commit; their actual product
            // version and workbench checksum are still mandatory above.
            if let Some(checksum) = meta.get(field) {
                if checksum.as_str() != Some(compute_file_checksum(bytes).as_str()) {
                    return Err(format!("备份元数据 {} 校验失败", field));
                }
            }
        }
    } else {
        // 兼容老版本备份（缺少 backup_meta.json）：自动修复补齐元数据
        let meta_json = serde_json::json!({
            "commit": current_commit,
            "version": product_value.get("version").and_then(|v| v.as_str()).unwrap_or(""),
            "workbench_checksum": compute_file_checksum(&workbench),
            "product_checksum": compute_file_checksum(&product),
            "backed_up_at": std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
        });
        if let Ok(meta_bytes) = serde_json::to_vec_pretty(&meta_json) {
            let _ = atomic_write_file(&meta_file, &meta_bytes);
        }
    }

    Ok((workbench, product))
}

const DESKTOP: &str = "out/vs/workbench/workbench.desktop.main.js";
const GLASS: &str = "out/vs/workbench/workbench.glass.main.js";
const PRODUCT: &str = "product.json";

/// Legacy Glass lost its backup when its own preview examples were mistaken
/// for a patch. The service constants are shared by both 3.27 bundles. Only
/// accept this offline repair if the vendor resource checksum matches.
fn restore_glass_from_desktop(js: &str, desktop: &str, expected: &str) -> Option<Vec<u8>> {
    let target = bridge_target(js)?;
    let pattern = regex_lite::Regex::new(r"https://(?:api[0-9]?\.cursor\.sh|agent[a-zA-Z0-9_.-]*\.cursor\.sh|api(?:\.origin(?:-staging)?)?\.cursor\.com)").ok()?;
    let mut routes = pattern.find_iter(desktop).map(|m| m.as_str());
    let mut restored = String::with_capacity(js.len());
    let mut remaining = js;
    while let Some((before, after)) = remaining.split_once(target) {
        restored.push_str(before);
        if before.ends_with("livePreviewUrl:\"") {
            restored.push_str("http://127.0.0.1:5173");
        } else {
            restored.push_str(routes.next()?);
        }
        remaining = after;
    }
    restored.push_str(remaining);
    (compute_file_checksum(restored.as_bytes()) == expected).then(|| restored.into_bytes())
}

struct FileChange {
    path: PathBuf,
    before: Vec<u8>,
    after: Vec<u8>,
}

fn write_core(changes: &[FileChange]) -> Result<(), String> {
    for change in changes {
        crate::safe_fs::check_writable_target(&change.path).map_err(|e| e.to_string())?;
    }
    for (index, change) in changes.iter().enumerate() {
        let result = crate::safe_fs::verify_written(&change.path, &change.before)
            .map_err(|e| format!("Cursor 文件在操作期间发生变化：{e}"))
            .and_then(|_| atomic_write_file(&change.path, &change.after));
        if let Err(error) = result {
            let mut errors = vec![error];
            for prior in changes[..index].iter().rev() {
                if let Err(e) = atomic_write_file(&prior.path, &prior.before) {
                    errors.push(format!("回滚 {} 失败：{e}", prior.path.display()));
                }
            }
            return Err(errors.join("；"));
        }
    }
    Ok(())
}

fn core_restore_plan(root: &Path, targets: &CursorPatchTargets) -> Result<Vec<FileChange>, String> {
    let directory = get_backup_dir(root);
    let product = std::fs::read(&targets.product_json)
        .map_err(|e| format!("无法读取 Cursor product.json：{e}"))?;
    let info: serde_json::Value =
        serde_json::from_slice(&product).map_err(|_| "Cursor product.json 格式无效")?;
    let commit = required_commit(&info)?;
    let mut current = std::collections::HashMap::new();
    let mut paths = vec![(DESKTOP, &targets.desktop_workbench_js)];
    if let Some(glass) = &targets.glass_workbench_js {
        paths.push((GLASS, glass));
    }
    for &(name, path) in &paths {
        current.insert(
            name,
            std::fs::read_to_string(path).map_err(|e| format!("读取 Cursor {name} 失败：{e}"))?,
        );
    }
    if current.values().all(|js| !patched(js)) {
        // An automatic update may have installed a clean, newer build. Never
        // replace its code with backups belonging to the previous commit.
        return Ok(Vec::new());
    }
    let mut originals = std::collections::HashMap::<String, Vec<u8>>::new();
    // The installed resource manifest can validate each file independently,
    // even after an update or when only part of a legacy backup survives.
    #[cfg(target_os = "macos")]
    let signed = root
        .join("Contents/_CodeSignature/CodeResources")
        .try_exists()
        .map_err(|e| format!("无法检查 Cursor 签名资源清单：{e}"))?;
    #[cfg(not(target_os = "macos"))]
    let signed = false;
    #[cfg(target_os = "macos")]
    if signed {
        for (name, file) in [
            (PRODUCT, "product.json.bak"),
            (DESKTOP, "workbench.desktop.main.js.bak"),
            (GLASS, "workbench.glass.main.js.bak"),
        ] {
            if name == GLASS && !current.contains_key(GLASS) {
                continue;
            }
            match std::fs::read(directory.join(file)) {
                Ok(bytes) => {
                    if compute_file_checksum(&bytes) == super::official::checksum(root, name)? {
                        originals.insert(name.into(), bytes);
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("读取 Cursor 备份 {file} 失败：{e}")),
            }
        }
    }
    if !signed
        && directory
            .join("product.json.bak")
            .try_exists()
            .map_err(|e| e.to_string())?
        && directory
            .join("workbench.desktop.main.js.bak")
            .try_exists()
            .map_err(|e| e.to_string())?
    {
        let (wb, prod) = validated_backup(&directory, commit)?;
        originals.insert(DESKTOP.into(), wb);
        originals.insert(PRODUCT.into(), prod);
    }
    if current.get(GLASS).is_some_and(|js| patched(js)) && !originals.contains_key(GLASS) {
        let expected = originals
            .get(PRODUCT)
            .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(bytes).ok())
            .and_then(|v| {
                v["checksums"]["vs/workbench/workbench.glass.main.js"]
                    .as_str()
                    .map(String::from)
            });
        #[cfg(target_os = "macos")]
        let expected = if signed {
            Some(super::official::checksum(root, GLASS)?)
        } else {
            expected
        };
        let glass_backup = directory.join("workbench.glass.main.js.bak");
        if !signed && glass_backup.try_exists().map_err(|e| e.to_string())? {
            let bytes =
                std::fs::read(&glass_backup).map_err(|e| format!("读取 Glass 备份失败：{e}"))?;
            if expected
                .as_ref()
                .is_none_or(|hash| *hash == compute_file_checksum(&bytes))
            {
                originals.insert(GLASS.into(), bytes);
            }
        }
        if !originals.contains_key(GLASS) {
            if let (Some(expected), Some(desktop)) = (expected, originals.get(DESKTOP)) {
                if let Some(bytes) = restore_glass_from_desktop(
                    &current[GLASS],
                    std::str::from_utf8(desktop).map_err(|_| "Cursor 备份不是 UTF-8")?,
                    &expected,
                ) {
                    originals.insert(GLASS.into(), bytes);
                }
            }
        }
    }
    let mut needed: Vec<_> = paths
        .iter()
        .filter_map(|(name, _)| patched(&current[name]).then_some(*name))
        .collect();
    needed.push(PRODUCT);
    #[cfg(target_os = "macos")]
    {
        let missing: Vec<_> = needed
            .iter()
            .copied()
            .filter(|name| !originals.contains_key(*name))
            .collect();
        if !missing.is_empty() {
            originals.extend(super::official::download(root, &info, &missing)?);
        }
    }
    let mut changes = Vec::new();
    paths.push((PRODUCT, &targets.product_json));
    for (name, path) in paths {
        if !needed.contains(&name) {
            continue;
        }
        let after = originals.remove(name).ok_or_else(|| {
            format!("无法验证 {name} 的官方内容，请用同版本官方安装程序修复 Cursor 后重试")
        })?;
        #[cfg(target_os = "macos")]
        if signed && super::official::checksum(root, name)? != compute_file_checksum(&after) {
            return Err(format!(
                "Cursor {name} 与当前版本的官方校验值不一致，已停止恢复"
            ));
        }
        let before = if name == PRODUCT {
            product.clone()
        } else {
            let js = std::str::from_utf8(&after).map_err(|_| "Cursor 备份不是 UTF-8")?;
            if patched(js) {
                return Err(format!("Cursor {name} 的原始文件仍包含本地接入配置"));
            }
            current.remove(name).unwrap().into_bytes()
        };
        if before != after {
            changes.push(FileChange {
                path: path.to_owned(),
                before,
                after,
            });
        }
    }
    Ok(changes)
}

pub fn restore_patch(custom_path: Option<&str>) -> Result<String, String> {
    let root = checked_cursor_root(custom_path)?.ok_or("未找到 Cursor 安装根目录")?;
    let targets = resolve_cursor_patch_targets(&root)?;

    // 强制清理正在运行的 Cursor 进程并等待退出，防止文件锁占用
    if crate::app_paths::is_target_running("cursor") {
        log::warn!("检测到 Cursor 正在运行，正在安全清理进程树以释放文件锁...");
        crate::process_manager::kill_app_processes("cursor")
            .map_err(|e| format!("清理 Cursor 进程失败: {}", e))?;

        if !crate::process_manager::wait_for_app_exit("cursor", 5000) {
            return Err("Cursor 进程清理超时（5秒），请手动关闭所有 Cursor 窗口后重试".to_string());
        }
        std::thread::sleep(std::time::Duration::from_millis(300));
    }

    let backup_dir = get_backup_dir(&root);

    let changes = core_restore_plan(&root, &targets)?;
    let configured = super::config::try_load_cursor_config()
        .map_err(|e| e.to_string())?
        .bridge_port;
    let port = changes
        .iter()
        .find_map(|c| {
            bridge_target(std::str::from_utf8(&c.before).ok()?)?
                .strip_prefix(LOCAL_PREFIX)?
                .parse::<u16>()
                .ok()
        })
        .unwrap_or(configured);
    write_core(&changes)?;
    let db = state_db_path()?;
    if let Some(path) = &db {
        sync_state_at(path, port, false)?;
        if state_needs_restore(path, port)? {
            return Err("Cursor 状态库仍指向本地连接，已保留恢复记录".into());
        }
    }
    configure_cursor_user_settings(false)?;
    for change in &changes {
        crate::safe_fs::verify_written(&change.path, &change.after).map_err(|e| e.to_string())?;
    }
    if let Some(path) = db {
        crate::safe_fs::remove_file_locked(&path.with_extension("vscdb.ai-helper-bak"))
            .map_err(|e| e.to_string())?;
    }
    for name in [
        "workbench.glass.main.js.bak",
        "workbench.desktop.main.js.bak",
        "product.json.bak",
        "backup_meta.json",
    ] {
        crate::safe_fs::remove_file_locked(&backup_dir.join(name)).map_err(|e| e.to_string())?;
    }
    Ok("Cursor 已恢复使用官方连接".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(unix)]
    #[test]
    fn atomic_replace_preserves_existing_unix_file_mode() {
        use std::os::unix::fs::PermissionsExt;
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("workbench.js");
        std::fs::write(&path, b"original").unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o644)).unwrap();
        atomic_write_file(&path, b"updated").unwrap();
        assert_eq!(
            std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o644
        );
    }

    fn test_product(commit: &str, workbench: &[u8]) -> Vec<u8> {
        serde_json::to_vec(&serde_json::json!({
            "commit": commit,
            "checksums": {"vs/workbench/workbench.desktop.main.js": compute_file_checksum(workbench)}
        })).unwrap()
    }

    #[test]
    fn backup_rejects_empty_versions_mismatched_actual_product_and_corruption() {
        let directory = tempfile::tempdir().unwrap();
        let wb = b"const url='https://api2.cursor.sh';";
        let product = test_product("A", wb);
        ensure_backup(directory.path(), &product, wb, false).unwrap();
        assert!(validated_backup(directory.path(), "A").is_ok());
        assert!(required_commit(&serde_json::json!({"commit":""})).is_err());
        assert!(required_commit(&serde_json::json!({"commit":"  "})).is_err());
        assert!(required_commit(&serde_json::json!({})).is_err());
        assert!(validated_backup(directory.path(), "B").is_err());
        // A forged matching metadata version must not hide a stale product.
        atomic_write_file(
            &directory.path().join("backup_meta.json"),
            br#"{"commit":"B"}"#,
        )
        .unwrap();
        assert!(validated_backup(directory.path(), "B").is_err());
        atomic_write_file(
            &directory.path().join("backup_meta.json"),
            br#"{"commit":"A"}"#,
        )
        .unwrap();
        assert!(validated_backup(directory.path(), "A").is_ok()); // legacy metadata compatibility
        atomic_write_file(
            &directory.path().join("workbench.desktop.main.js.bak"),
            b"corrupted",
        )
        .unwrap();
        assert!(validated_backup(directory.path(), "A").is_err());
        let no_checksum = serde_json::json!({"commit":"A","checksums":{}});
        assert!(validate_workbench_checksum(&no_checksum, wb).is_err());
    }

    #[test]
    fn missing_or_invalid_metadata_rebuilds_only_from_unpatched_installation() {
        let directory = tempfile::tempdir().unwrap();
        let wb = b"const url='https://api2.cursor.sh';";
        let old = test_product("A", b"old");
        ensure_backup(directory.path(), &old, b"old", false).unwrap();
        let product = test_product("B", wb);
        let metadata = directory.path().join("backup_meta.json");
        std::fs::remove_file(&metadata).unwrap();
        assert!(ensure_backup(directory.path(), &product, wb, true).is_err());
        assert_eq!(
            std::fs::read(directory.path().join("product.json.bak")).unwrap(),
            old
        );
        ensure_backup(directory.path(), &product, wb, false).unwrap();
        let (backup_wb, backup_product) = validated_backup(directory.path(), "B").unwrap();
        assert_eq!(backup_wb, wb);
        assert_eq!(backup_product, product);
        atomic_write_file(&metadata, b"{invalid").unwrap();
        ensure_backup(directory.path(), &product, wb, false).unwrap();
        assert!(validated_backup(directory.path(), "B").is_ok());
        std::fs::remove_file(&metadata).unwrap();
        std::fs::create_dir(&metadata).unwrap();
        assert!(ensure_backup(directory.path(), &product, wb, false).is_err());
    }

    #[test]
    fn legacy_backup_without_metadata_file_is_accepted_and_repaired() {
        let directory = tempfile::tempdir().unwrap();
        let wb = b"const url='https://api2.cursor.sh';";
        let product = test_product("A", wb);
        ensure_backup(directory.path(), &product, wb, false).unwrap();
        let meta_file = directory.path().join("backup_meta.json");
        assert!(meta_file.exists());
        // 模拟旧版本 AI Helper 创建的备份（仅有 .bak 文件，无 backup_meta.json）
        std::fs::remove_file(&meta_file).unwrap();
        assert!(!meta_file.exists());

        // validated_backup 应当平滑兼容并读取 product.json.bak 进行校验
        let (backup_wb, backup_product) = validated_backup(directory.path(), "A").unwrap();
        assert_eq!(backup_wb, wb);
        assert_eq!(backup_product, product);

        // 验证自动修复补齐了 backup_meta.json
        assert!(meta_file.exists());
        assert!(validated_backup(directory.path(), "A").is_ok());

        // 若 commit 不匹配，老备份依然必须被拒绝
        std::fs::remove_file(&meta_file).unwrap();
        assert!(validated_backup(directory.path(), "B").is_err());

        // 若 workbench 损坏，老备份依然必须被拒绝
        atomic_write_file(
            &directory.path().join("workbench.desktop.main.js.bak"),
            b"corrupted",
        )
        .unwrap();
        assert!(validated_backup(directory.path(), "A").is_err());
    }

    #[test]
    fn settings_parse_and_write_failures_preserve_only_backup() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let backup = path.with_extension("ai-helper-bak");
        atomic_write_file(&path, b"{invalid").unwrap();
        atomic_write_file(&backup, br#"{"cursor.general.disableHttp2":false}"#).unwrap();
        assert!(configure_settings_at(&path, false).is_err());
        assert!(backup.is_file());
        assert_eq!(std::fs::read(&path).unwrap(), b"{invalid");
        atomic_write_file(&path, b"{}").unwrap();
        atomic_write_file(&backup, b"{invalid").unwrap();
        assert!(configure_settings_at(&path, false).is_err());
        assert!(configure_settings_at(&path, true).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"{}");
        std::fs::remove_file(&backup).unwrap();
        std::fs::create_dir(&backup).unwrap();
        assert!(configure_settings_at(&path, true).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), b"{}");
    }

    #[test]
    fn settings_restore_merges_owned_keys_and_supports_missing_current_file() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        let backup = path.with_extension("ai-helper-bak");
        atomic_write_file(
            &path,
            br#"{
            // JSONC comments and trailing commas
            "cursor.general.disableHttp2": false,
            "http.proxySupport": "override",
            "original": 1,
        }"#,
        )
        .unwrap();
        configure_settings_at(&path, true).unwrap();
        let mut current = read_settings(&path).unwrap();
        current.insert("user-added".into(), serde_json::json!(123));
        atomic_write_file(&path, &serde_json::to_vec(&current).unwrap()).unwrap();
        configure_settings_at(&path, false).unwrap();
        let restored = read_settings(&path).unwrap();
        assert_eq!(restored["cursor.general.disableHttp2"], false);
        assert_eq!(restored["http.proxySupport"], "override");
        assert_eq!(restored["user-added"], 123);
        assert!(!backup.exists());
        // Missing provenance must never delete an existing user's setting.
        configure_settings_at(&path, false).unwrap();
        assert_eq!(read_settings(&path).unwrap(), restored);
        configure_settings_at(&path, true).unwrap();
        std::fs::remove_file(&path).unwrap();
        configure_settings_at(&path, false).unwrap();
        assert_eq!(
            read_settings(&path).unwrap()["http.proxySupport"],
            "override"
        );
        // Creating settings from scratch still leaves recoverable provenance.
        let new_path = directory.path().join("new/settings.json");
        configure_settings_at(&new_path, true).unwrap();
        assert!(new_path.with_extension("ai-helper-bak").exists());
        configure_settings_at(&new_path, false).unwrap();
        assert!(read_settings(&new_path).unwrap().is_empty());
    }

    #[cfg(windows)]
    #[test]
    #[allow(clippy::permissions_set_readonly_false)]
    fn settings_replace_failure_preserves_backup_and_current_bytes() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("settings.json");
        atomic_write_file(&path, b"{}").unwrap();
        configure_settings_at(&path, true).unwrap();
        let before = std::fs::read(&path).unwrap();
        let mut permissions = std::fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&path, permissions).unwrap();
        let result = configure_settings_at(&path, false);
        let mut permissions = std::fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(false);
        std::fs::set_permissions(&path, permissions).unwrap();
        assert!(result.is_err());
        assert!(path.with_extension("ai-helper-bak").exists());
        assert_eq!(std::fs::read(&path).unwrap(), before);
        configure_settings_at(&path, false).unwrap();
    }

    #[test]
    fn concurrent_atomic_writes_never_mix_contents_or_share_temporary_names() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("file");
        let mut tasks = Vec::new();
        for byte in 0u8..8 {
            let path = path.clone();
            tasks.push(std::thread::spawn(move || {
                atomic_write_file(&path, &vec![byte; 32_000])
            }));
        }
        // Windows may reject simultaneous replacements with access denied;
        // either success or a clean error must preserve a complete file.
        let successes = tasks
            .into_iter()
            .map(|task| task.join().unwrap())
            .filter(Result::is_ok)
            .count();
        assert!(successes > 0);
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(bytes.len(), 32_000);
        assert!(bytes.iter().all(|byte| *byte == bytes[0]));
        assert_eq!(std::fs::read_dir(directory.path()).unwrap().count(), 1);
    }

    #[test]
    fn test_compute_file_checksum_not_empty() {
        let dummy = b"console.log('hello cursor');";
        let hash = compute_file_checksum(dummy);
        assert!(!hash.is_empty());
        assert!(!hash.ends_with('=')); // stripped trailing base64 padding
    }

    #[test]
    fn missing_custom_path_never_falls_back_to_another_installation() {
        let dir = tempfile::tempdir().unwrap();
        let missing = dir.path().join("missing");
        assert!(checked_cursor_root(missing.to_str())
            .unwrap_err()
            .contains("指定"));
        assert!(find_cursor_root(missing.to_str()).is_none());
    }

    #[test]
    fn patch_and_port_change_preserve_native_preview_and_unrelated_servers() {
        let js = r#"{backendUrl:"https://api2.cursor.sh",livePreviewUrl:"http://127.0.0.1:5173/",other:"http://127.0.0.1:3000"}"#;
        assert!(!patched(js));
        let first = patch_js_content(js, 8969);
        let second = patch_js_content(&first, 9876);
        assert_eq!(bridge_target(&second), Some("http://127.0.0.1:9876"));
        assert!(second.contains("http://127.0.0.1:5173/"));
        assert!(second.contains("http://127.0.0.1:3000"));
        let same_port = patch_js_content(&js.replace("3000", "51730"), 5173);
        let moved = patch_js_content(&same_port, 9000);
        assert!(moved.contains("http://127.0.0.1:5173/"));
        assert!(moved.contains("http://127.0.0.1:51730"));
        assert_eq!(bridge_target(&moved), Some("http://127.0.0.1:9000"));
    }

    #[test]
    fn glass_repair_must_match_vendor_checksum() {
        let desktop =
            r#"serverUrl:"https://api.origin.cursor.com/mcp",backendUrl:"https://api2.cursor.sh""#;
        let clean = format!(r#"{desktop},livePreviewUrl:"http://127.0.0.1:5173/""#);
        let patched = patch_js_content(&clean, 8969).replace("5173", "8969");
        let checksum = compute_file_checksum(clean.as_bytes());
        assert_eq!(
            restore_glass_from_desktop(&patched, desktop, &checksum).unwrap(),
            clean.as_bytes()
        );
        assert!(restore_glass_from_desktop(&patched, desktop, "wrong").is_none());
    }

    #[test]
    fn test_agent_region_regex_matches_various_formats() {
        let pattern = regex_lite::Regex::new(
            r"https://agent[a-zA-Z0-9_-]*-gcpp-[a-zA-Z0-9_-]+\.api[0-9]*\.cursor\.sh",
        )
        .unwrap();
        assert!(pattern.is_match("https://agent1-gcpp-us-west.api5.cursor.sh"));
        assert!(pattern.is_match("https://agent-gcpp-asia-east-1.api5.cursor.sh"));
        assert!(pattern.is_match("https://agent123-gcpp-europe-west-3.api2.cursor.sh"));

        let generic_pattern =
            regex_lite::Regex::new(r"https://agent[a-zA-Z0-9_.-]*\.api[0-9]*\.cursor\.sh").unwrap();
        assert!(generic_pattern.is_match("https://agent.api5.cursor.sh"));
        assert!(generic_pattern.is_match("https://agentn.api5.cursor.sh"));
        assert!(generic_pattern.is_match("https://agent-custom.api1.cursor.sh"));
    }

    #[test]
    fn test_atomic_write_file_basic() {
        let tmp_dir = std::env::temp_dir().join(format!("ai_helper_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp_dir);
        let test_file = tmp_dir.join("test_write.js");

        let content = b"console.log('atomic write test');";
        assert!(atomic_write_file(&test_file, content).is_ok());
        assert_eq!(std::fs::read(&test_file).unwrap(), content);

        let new_content = b"console.log('overwritten');";
        assert!(atomic_write_file(&test_file, new_content).is_ok());
        assert_eq!(std::fs::read(&test_file).unwrap(), new_content);

        let _ = std::fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn test_patch_js_content_includes_origin_and_glass_domains() {
        let content = r#"
            backend: "https://api2.cursor.sh",
            agent: "https://agentn.api5.cursor.sh",
            origin: "https://api.origin.cursor.com",
            origin_staging: "https://api.origin-staging.cursor.com",
            region: "https://agent-gcpp-uswest.api5.cursor.sh"
        "#;
        let patched = patch_js_content(content, 8969);
        assert!(!patched.contains("https://api2.cursor.sh"));
        assert!(!patched.contains("https://agentn.api5.cursor.sh"));
        assert!(!patched.contains("https://api.origin.cursor.com"));
        assert!(!patched.contains("https://api.origin-staging.cursor.com"));
        assert!(!patched.contains("https://agent-gcpp-uswest.api5.cursor.sh"));
        assert_eq!(patched.matches("http://127.0.0.1:8969").count(), 5);
    }

    #[test]
    fn sqlite_settings_and_cache_restore_without_any_backup() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("state.vscdb");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch("CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value BLOB)")
            .unwrap();
        let user = serde_json::json!({
            "account":"keep",
            "cursorCreds": {"backendUrl":"https://api2.cursor.sh", "login":"keep"},
            "customPreview":"http://127.0.0.1:8969"
        });
        conn.execute(
            "INSERT INTO ItemTable VALUES (?1, ?2)",
            rusqlite::params![PATCHED_STATE_KEYS[0], user.to_string().into_bytes()],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO ItemTable VALUES (?1, ?2)",
            rusqlite::params![
                PATCHED_STATE_KEYS[1],
                r#"{"backend":"https://api2.cursor.sh"}"#
            ],
        )
        .unwrap();
        assert!(sync_state_at(&db, 8969, true).unwrap());
        assert!(state_needs_restore(&db, 8969).unwrap());
        std::fs::remove_file(db.with_extension("vscdb.ai-helper-bak")).unwrap();
        assert!(sync_state_at(&db, 8969, false).unwrap());
        assert!(!state_needs_restore(&db, 8969).unwrap());
        let (kind, bytes) = state_item(&conn, PATCHED_STATE_KEYS[0]);
        assert_eq!(kind, "blob");
        let restored: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(restored["account"], "keep");
        assert_eq!(restored["customPreview"], user["customPreview"]);
        let creds = &restored["cursorCreds"];
        assert_eq!(creds["login"], "keep");
        assert_eq!(creds["backendUrl"], "https://api2.cursor.sh");
        assert_eq!(
            creds["agentBackendUrlPrivacy"]["default"],
            "https://agent.api5.cursor.sh"
        );
        assert!(creds.get("cppBackendUrl").is_none());
        assert!(state_value(&conn, PATCHED_STATE_KEYS[1]).unwrap().is_none());

        let path = dir.path().join("settings.json");
        std::fs::write(
            &path,
            br#"{"cursor.general.disableHttp2":true,"http.proxySupport":"on","theme":"keep"}"#,
        )
        .unwrap();
        configure_settings_at(&path, false).unwrap();
        assert_eq!(
            serde_json::Value::Object(read_settings(&path).unwrap()),
            serde_json::json!({"theme":"keep"})
        );
    }

    #[test]
    fn sqlite_trigger_that_ignores_a_write_is_reported_as_failure() {
        let dir = tempfile::tempdir().unwrap();
        let db = dir.path().join("state.vscdb");
        let conn = rusqlite::Connection::open(&db).unwrap();
        conn.execute_batch("CREATE TABLE ItemTable (key TEXT PRIMARY KEY, value TEXT);
            CREATE TRIGGER ignore_update BEFORE UPDATE ON ItemTable BEGIN SELECT RAISE(IGNORE); END;").unwrap();
        conn.execute(
            "INSERT INTO ItemTable VALUES (?1, ?2)",
            rusqlite::params![
                PATCHED_STATE_KEYS[0],
                r#"{"cursorCreds":{"backendUrl":"http://127.0.0.1:8969"}}"#
            ],
        )
        .unwrap();
        assert!(sync_state_at(&db, 8969, false)
            .unwrap_err()
            .contains("校验失败"));
        assert!(state_needs_restore(&db, 8969).unwrap());
    }

    #[test]
    fn core_write_denied_or_changed_after_preflight_is_never_reported_as_success() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("workbench.glass.main.js");
        std::fs::write(&path, b"modified").unwrap();
        let mut changes = [FileChange {
            path: path.clone(),
            before: b"old".to_vec(),
            after: b"new".to_vec(),
        }];
        assert!(write_core(&changes).is_err());
        changes[0].before = b"modified".to_vec();
        let permissions = std::fs::metadata(&path).unwrap().permissions();
        let mut readonly = permissions.clone();
        readonly.set_readonly(true);
        std::fs::set_permissions(&path, readonly).unwrap();
        assert!(write_core(&changes).unwrap_err().contains("只读"));
        std::fs::set_permissions(&path, permissions).unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"modified");
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires an explicitly supplied patched Cursor fixture and official ZIP"]
    fn restore_legacy_glass_matches_the_complete_official_distribution() {
        use std::io::Read;
        let fixture = PathBuf::from(std::env::var_os("AI_HELPER_CURSOR_APP_FIXTURE").unwrap());
        let zip =
            std::fs::File::open(std::env::var_os("AI_HELPER_CURSOR_ZIP_FIXTURE").unwrap()).unwrap();
        let mut archive = zip::ZipArchive::new(zip).unwrap();
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let resources = "Contents/Resources/app";
        let manifest = "Contents/_CodeSignature/CodeResources";
        let copy = |relative: &str| {
            let target = root.join(relative);
            std::fs::create_dir_all(target.parent().unwrap()).unwrap();
            std::fs::copy(fixture.join(relative), target).unwrap();
        };
        copy(manifest);
        for name in [DESKTOP, GLASS, PRODUCT] {
            copy(&format!("{resources}/{name}"));
        }
        for name in [
            "workbench.desktop.main.js.bak",
            "product.json.bak",
            "backup_meta.json",
        ] {
            copy(&format!("{resources}/.ai-helper-backup/{name}"));
        }
        let targets = resolve_cursor_patch_targets(root).unwrap();
        assert!(get_patch_status(root.to_str()).is_patched);
        let changes = core_restore_plan(root, &targets).unwrap();
        assert_eq!(changes.len(), 3);
        if std::env::var_os("AI_HELPER_VERIFY_CURSOR_DOWNLOAD").is_some() {
            // Remove only the copies in the temporary fixture.
            std::fs::rename(get_backup_dir(root), root.join("old-backups")).unwrap();
            let downloaded = core_restore_plan(root, &targets).unwrap();
            assert_eq!(downloaded.len(), changes.len());
            for (local, online) in changes.iter().zip(downloaded) {
                assert!(local.path == online.path && local.after == online.after);
            }
        }
        write_core(&changes).unwrap();
        for name in [DESKTOP, GLASS, PRODUCT] {
            let mut original = Vec::new();
            archive
                .by_name(&format!("Cursor.app/{resources}/{name}"))
                .unwrap()
                .read_to_end(&mut original)
                .unwrap();
            assert!(
                std::fs::read(root.join(resources).join(name)).unwrap() == original,
                "{name}"
            );
        }
        assert!(!get_patch_status(root.to_str()).is_patched);
        assert!(core_restore_plan(root, &targets).unwrap().is_empty());
    }

    fn state_item(connection: &rusqlite::Connection, key: &str) -> (String, Vec<u8>) {
        connection
            .query_row(
                "SELECT typeof(value), CAST(value AS BLOB) FROM ItemTable WHERE key = ?1",
                [key],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .unwrap()
    }

    #[test]
    fn state_restore_writes_back_only_patched_keys_and_keeps_other_data() {
        let directory = tempfile::tempdir().unwrap();
        let db_path = directory.path().join("state.vscdb");
        let backup_path = db_path.with_extension("vscdb.ai-helper-bak");
        let [app_user_key, server_config_key] = PATCHED_STATE_KEYS;

        let live = rusqlite::Connection::open(&db_path).unwrap();
        live.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);",
        )
        .unwrap();
        live.execute(
            "INSERT INTO ItemTable (key, value) VALUES (?1, ?2)",
            rusqlite::params![
                app_user_key,
                r#"{"cursorCreds":{"backendUrl":"https://api2.cursor.sh"}}"#
            ],
        )
        .unwrap();
        live.execute(
            "INSERT INTO ItemTable (key, value) VALUES (?1, ?2)",
            rusqlite::params![
                server_config_key,
                br#"{"backend":"https://api2.cursor.sh"}"#.to_vec()
            ],
        )
        .unwrap();
        live.execute(
            "INSERT INTO ItemTable (key, value) VALUES ('workbench.other', 'before patch')",
            [],
        )
        .unwrap();
        live.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
            .unwrap();
        std::fs::copy(&db_path, &backup_path).unwrap();

        // The patch rewrites both keys; Cursor keeps writing other state
        // afterwards, which stays in the WAL while this connection is open.
        live.execute(
            "UPDATE ItemTable SET value = ?1 WHERE key = ?2",
            rusqlite::params![
                r#"{"cursorCreds":{"backendUrl":"http://127.0.0.1:3000"}}"#,
                app_user_key
            ],
        )
        .unwrap();
        live.execute(
            "UPDATE ItemTable SET value = ?1 WHERE key = ?2",
            rusqlite::params![
                br#"{"backend":"http://127.0.0.1:3000"}"#.to_vec(),
                server_config_key
            ],
        )
        .unwrap();
        live.execute(
            "UPDATE ItemTable SET value = 'newer data' WHERE key = 'workbench.other'",
            [],
        )
        .unwrap();
        live.execute(
            "INSERT INTO ItemTable (key, value) VALUES ('workbench.added', 'kept')",
            [],
        )
        .unwrap();

        sync_state_at(&db_path, 3000, false).unwrap();

        let check = rusqlite::Connection::open(&db_path).unwrap();
        assert_eq!(
            state_item(&check, app_user_key),
            (
                "text".to_string(),
                br#"{"cursorCreds":{"backendUrl":"https://api2.cursor.sh"}}"#.to_vec()
            )
        );
        assert_eq!(
            state_item(&check, server_config_key),
            (
                "blob".to_string(),
                br#"{"backend":"https://api2.cursor.sh"}"#.to_vec()
            )
        );
        assert_eq!(
            state_item(&check, "workbench.other").1,
            b"newer data".to_vec()
        );
        assert_eq!(state_item(&check, "workbench.added").1, b"kept".to_vec());
        assert!(directory.path().join("state.vscdb-wal").exists());
        drop(live);
    }

    #[test]
    fn state_restore_without_backup_clears_blob_bridge_cache() {
        let directory = tempfile::tempdir().unwrap();
        let db_path = directory.path().join("state.vscdb");
        let connection = rusqlite::Connection::open(&db_path).unwrap();
        connection
            .execute_batch(
                "CREATE TABLE ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB);",
            )
            .unwrap();
        connection
            .execute(
                "INSERT INTO ItemTable (key, value) VALUES (?1, ?2)",
                rusqlite::params![
                    PATCHED_STATE_KEYS[1],
                    br#"{"backend":"http://127.0.0.1:3000"}"#.to_vec()
                ],
            )
            .unwrap();

        assert!(sync_state_at(&db_path, 3000, false).unwrap());
        assert!(state_value(&connection, PATCHED_STATE_KEYS[1])
            .unwrap()
            .is_none());
    }
}
