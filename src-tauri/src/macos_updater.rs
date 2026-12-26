//! TF49 distributes signed disk images. Keep the verified image private until
//! the user requests installation, or has explicitly enabled automatic updates.
use crate::{
    update_trust::{current_platform_key, is_newer, normalize_version, validate_manifest},
    updater::{
        download_verified_update, DownloadedUpdate, UpdateDownloadEvent, UpdateInfo,
        CURRENT_VERSION,
    },
};
use anyhow::{ensure, Context};
use std::{
    ffi::CString,
    fs,
    io::Read,
    os::unix::{
        ffi::OsStrExt,
        fs::{MetadataExt, PermissionsExt},
    },
    path::{Path, PathBuf},
    process::Command,
};
use tempfile::{Builder, TempDir};

const APP_NAME: &str = "AI Helper.app";
const BINARY: &str = env!("CARGO_PKG_NAME");

struct Pending {
    info: UpdateInfo,
    // None means the swap already succeeded. Never install twice before restart.
    package: Option<DownloadedUpdate>,
}

impl Pending {
    fn new(package: DownloadedUpdate) -> Self {
        let manifest = &package.verified.manifest;
        Self {
            info: UpdateInfo {
                current_version: CURRENT_VERSION.into(),
                latest_version: normalize_version(&manifest.version),
                has_update: true,
                download_url: manifest.platforms[current_platform_key()].url.clone(),
                release_notes: manifest.notes.clone().unwrap_or_default(),
                published_at: manifest.pub_date.clone().unwrap_or_default(),
                source: Some("macos_prepared".into()),
                proxy_url: None,
                candidate_mirrors: Vec::new(),
                manifest_verified: true,
            },
            package: Some(package),
        }
    }

    fn mark_installed(&mut self) {
        self.package = None;
        self.info.source = Some("macos_installed".into());
    }

    fn matches(&self, version: &str) -> Result<bool, String> {
        if self.package.is_none() {
            return Err("已安装更新，请重新启动应用".into());
        }
        Ok(self.info.latest_version == version)
    }
}

static PENDING: tokio::sync::Mutex<Option<Pending>> = tokio::sync::Mutex::const_new(None);

pub async fn pending_info(refresh: bool) -> Option<UpdateInfo> {
    let mut state = PENDING.lock().await;
    if let Some(package) = state.as_ref()?.package.as_ref() {
        // A reloaded webview can recover the verified download immediately.
        // Periodic polls still check the signed feeds for a newer release.
        if refresh {
            return None;
        }
        if validate_manifest(
            &package.verified.manifest,
            current_platform_key(),
            chrono::Utc::now(),
        )
        .is_err()
            || !package.path().is_file()
        {
            *state = None;
            return None;
        }
    }
    Some(state.as_ref()?.info.clone())
}

pub async fn prepare(
    app: tauri::AppHandle,
    version: String,
    on_event: tauri::ipc::Channel<UpdateDownloadEvent>,
) -> Result<(), String> {
    let mut state = PENDING.lock().await;
    let version = normalize_version(&version);
    if let Some(pending) = state.as_ref() {
        if pending.matches(&version)? {
            let _ = on_event.send(UpdateDownloadEvent::Finished);
            return Ok(());
        }
        if !is_newer(&version, &pending.info.latest_version) {
            return Err("更新清单验证失败：已有更高版本待安装".into());
        }
    }
    if !is_newer(&version, CURRENT_VERSION) {
        return Err("更新清单验证失败：需要比当前版本更新的安装包".into());
    }
    let package = download_verified_update(version.clone(), &on_event).await?;
    *state = Some(Pending::new(package));
    drop(state);
    let _ = on_event.send(UpdateDownloadEvent::Finished);
    notify_background_download(&app, &version);
    Ok(())
}

pub async fn install(
    app: tauri::AppHandle,
    version: String,
    automatic: bool,
) -> Result<bool, String> {
    let mut state = PENDING.try_lock().map_err(|_| "已有更新正在下载或安装")?;
    let version = normalize_version(&version);
    let missing = "未找到对应版本的更新包，请重新检查更新";
    if !state.as_ref().ok_or(missing)?.matches(&version)? {
        return Err(missing.into());
    }

    EXIT_GATE.lock().unwrap().begin_install()?;
    let result = tokio::task::spawn_blocking(move || {
        let pending = state.as_mut().ok_or(missing)?;
        let package = pending.package.as_ref().ok_or(missing)?;
        if let Err(error) = package.reverify() {
            *state = None;
            return Err(error);
        }
        let replacement = tauri::utils::platform::current_exe()
            .context("无法确定当前应用路径")
            .and_then(|exe| stage_replacement(&exe, &package.path(), &version));
        match replacement {
            Ok(replacement) => {
                package.record_accepted()?;
                match replacement.swap() {
                    Ok(()) => {
                        pending.mark_installed();
                        return Ok(true);
                    }
                    Err(e) => log::warn!("macOS 原子替换未完成：{e}"),
                }
            }
            Err(e) => log::warn!("macOS 无法安全原地更新：{e}"),
        }

        // Automatic updates must not open Finder or ask for elevated privileges.
        // Explicit requests retain the existing signed-DMG installation path.
        if !automatic {
            package.reverify()?;
            package.record_accepted()?;
            let opened = Command::new("/usr/bin/open")
                .arg(package.path())
                .status()
                .map_err(|e| format!("打开安装包失败：{e}"))?;
            if !opened.success() {
                return Err("无法打开更新安装包，请稍后重试".into());
            }
        }
        Ok(false)
    })
    .await;
    let quit_code = EXIT_GATE.lock().unwrap().finish_install();
    if let Some(code) = quit_code {
        app.exit(code);
    }
    result.map_err(|e| e.to_string())?
}

// The temporary directory always lives next to the original application. There
// is never a point at which the startup path is absent, even on a failed swap.
struct Replacement {
    staging: TempDir,
    target: PathBuf,
    original: fs::Metadata,
}

impl Replacement {
    fn swap(self) -> anyhow::Result<()> {
        let current = self.target.symlink_metadata()?;
        ensure!(
            current.dev() == self.original.dev() && current.ino() == self.original.ino(),
            "应用位置已变化"
        );
        let source = CString::new(self.staging.path().join(APP_NAME).as_os_str().as_bytes())?;
        let target = CString::new(self.target.as_os_str().as_bytes())?;
        const RENAME_SWAP: u32 = 0x2;
        unsafe extern "C" {
            fn renamex_np(
                from: *const std::ffi::c_char,
                to: *const std::ffi::c_char,
                flags: u32,
            ) -> i32;
        }
        // SAFETY: both strings are NUL-terminated and live for the entire call.
        if unsafe { renamex_np(source.as_ptr(), target.as_ptr(), RENAME_SWAP) } != 0 {
            return Err(std::io::Error::last_os_error().into());
        }
        Ok(())
    }
}

fn stage_replacement(executable: &Path, dmg: &Path, version: &str) -> anyhow::Result<Replacement> {
    let target = executable.ancestors().nth(3).context("无应用目录")?;
    ensure!(
        target.extension().is_some_and(|ext| ext == "app")
            && executable == target.join("Contents/MacOS").join(BINARY)
            && !target.starts_with("/Volumes")
            && !target.iter().any(|part| part == "AppTranslocation")
            && can_replace(target),
        "请移至可写的应用程序文件夹"
    );
    let original = target.symlink_metadata()?;
    let signer = verify_bundle(target, CURRENT_VERSION)?;
    let mount = MountedImage::attach(dmg)?;
    let candidate = mount.0.path().join(APP_NAME);
    ensure!(
        verify_bundle(&candidate, version)? == signer,
        "应用签名身份不匹配"
    );
    let staging = Builder::new()
        .prefix(".ai-helper-")
        .permissions(fs::Permissions::from_mode(0o700))
        .tempdir_in(target.parent().context("无上级目录")?)?;
    let copy = staging.path().join(APP_NAME);
    ensure!(
        Command::new("/usr/bin/ditto")
            .arg(&candidate)
            .arg(&copy)
            .output()?
            .status
            .success(),
        "无法复制新应用"
    );
    ensure!(
        verify_bundle(&copy, version)? == signer,
        "应用副本签名不匹配"
    );
    Ok(Replacement {
        staging,
        target: target.to_owned(),
        original,
    })
}

struct MountedImage(TempDir);

impl MountedImage {
    fn attach(dmg: &Path) -> anyhow::Result<Self> {
        let dir = Builder::new()
            .permissions(fs::Permissions::from_mode(0o700))
            .tempdir()?;
        let result = Command::new("/usr/bin/hdiutil")
            .arg("attach")
            .arg(dmg)
            .args(["-readonly", "-nobrowse", "-noautoopen", "-mountpoint"])
            .arg(dir.path())
            .output()?;
        ensure!(result.status.success(), "无法只读挂载安装包");
        Ok(Self(dir))
    }
}

impl Drop for MountedImage {
    fn drop(&mut self) {
        if !Command::new("/usr/bin/hdiutil")
            .arg("detach")
            .arg(self.0.path())
            .output()
            .is_ok_and(|result| result.status.success())
        {
            // Never recursively delete the contents of a still-mounted volume.
            self.0.disable_cleanup(true);
            log::warn!("无法卸载更新镜像：{}", self.0.path().display());
        }
    }
}

// Require the same code signing identity on both sides. Ad-hoc bundles have
// no Apple team, so their authenticity comes from the TF49-signed DMG.
fn verify_bundle(bundle: &Path, version: &str) -> anyhow::Result<String> {
    let contents = bundle.join("Contents");
    let macos = contents.join("MacOS");
    let plist = contents.join("Info.plist");
    let binary = macos.join(BINARY);
    for dir in [bundle, &contents, &macos] {
        ensure!(dir.symlink_metadata()?.is_dir(), "应用路径包含链接");
    }
    let executable = binary.symlink_metadata()?;
    ensure!(
        plist.symlink_metadata()?.is_file()
            && executable.is_file()
            && executable.mode() & 0o111 != 0,
        "应用文件不可执行或包含链接"
    );
    let info = plist::Value::from_file(plist)?;
    let info = info.as_dictionary().context("无效的 Info.plist")?;
    for (key, value) in [
        ("CFBundleIdentifier", "com.aihelper.app"),
        ("CFBundleDisplayName", "AI Helper"),
        ("CFBundleExecutable", BINARY),
        ("CFBundleShortVersionString", version),
    ] {
        ensure!(
            info.get(key).and_then(plist::Value::as_string) == Some(value),
            "应用信息不符：{key}"
        );
    }
    // The release workflow produces single-architecture 64-bit Mach-O binaries.
    let mut header = [0; 8];
    fs::File::open(binary)?.read_exact(&mut header)?;
    let cpu: u32 = if cfg!(target_arch = "aarch64") {
        0x0100000c
    } else {
        0x01000007
    };
    ensure!(
        header[..4] == 0xfeedfacfu32.to_le_bytes() && header[4..] == cpu.to_le_bytes(),
        "应用架构不符"
    );

    ensure!(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(bundle)
            .output()?
            .status
            .success(),
        "应用签名无效"
    );
    let details = Command::new("/usr/bin/codesign")
        .args(["--display", "--verbose=4"])
        .arg(bundle)
        .output()?;
    ensure!(details.status.success(), "无法读取应用签名");
    let text = String::from_utf8_lossy(&details.stderr);
    if text.lines().any(|line| line == "Signature=adhoc") {
        return Ok("adhoc".into());
    }
    let team = text
        .lines()
        .find_map(|line| line.strip_prefix("TeamIdentifier="))
        .filter(|id| id.len() == 10 && id.bytes().all(|b| b.is_ascii_alphanumeric()))
        .context("无法核对签名团队")?;
    ensure!(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "-R=anchor apple generic"])
            .arg(bundle)
            .output()?
            .status
            .success(),
        "开发者证书不受信任"
    );
    Ok(team.to_owned())
}

fn can_replace(bundle: &Path) -> bool {
    // Darwin sys/unistd.h. Account for directory ACLs as well as mode bits.
    const WRITE_SEARCH: i32 = 3; // W_OK | X_OK
    const DELETE: i32 = 1 << 12;
    const ADD_AND_REMOVE_CHILD: i32 = (1 << 13) | (1 << 14);
    unsafe extern "C" {
        fn access(path: *const std::ffi::c_char, mode: i32) -> i32;
        fn geteuid() -> u32;
    }
    fn permitted(path: &Path, mode: i32) -> bool {
        let Ok(path) = CString::new(path.as_os_str().as_bytes()) else {
            return false;
        };
        // SAFETY: the NUL-terminated path stays live for both access calls.
        unsafe { access(path.as_ptr(), WRITE_SEARCH) == 0 && access(path.as_ptr(), mode) == 0 }
    }

    let Some(parent) = bundle.parent() else {
        return false;
    };
    let (Ok(app), Ok(dir)) = (bundle.symlink_metadata(), parent.symlink_metadata()) else {
        return false;
    };
    app.is_dir()
        && dir.is_dir()
        && app.dev() == dir.dev()
        && !app.permissions().readonly()
        && !dir.permissions().readonly()
        // SAFETY: geteuid has no arguments or preconditions.
        && app.uid() == unsafe { geteuid() }
        && permitted(parent, ADD_AND_REMOVE_CHILD)
        && permitted(bundle, DELETE)
}

#[derive(Default)]
struct ExitGate {
    installing: bool,
    quit_code: Option<i32>,
}

static EXIT_GATE: std::sync::Mutex<ExitGate> = std::sync::Mutex::new(ExitGate {
    installing: false,
    quit_code: None,
});

impl ExitGate {
    fn begin_install(&mut self) -> Result<(), String> {
        if self.quit_code.is_some() {
            return Err("应用正在退出，已取消安装".into());
        }
        if self.installing {
            return Err("已有更新正在安装".into());
        }
        self.installing = true;
        Ok(())
    }

    fn request_exit(&mut self, code: Option<i32>) -> bool {
        self.quit_code.get_or_insert(code.unwrap_or_default());
        self.installing
    }

    fn finish_install(&mut self) -> Option<i32> {
        self.installing = false;
        self.quit_code
    }
}

pub fn defer_exit(code: Option<i32>) -> bool {
    let installing = EXIT_GATE.lock().unwrap().request_exit(code);
    if !installing {
        if let Ok(mut pending) = PENDING.try_lock() {
            *pending = None;
        }
    }
    installing
}

// The in-app toast may expire while the window is hidden in the menu bar.
// Notify only after a fresh, verified download. Reusing the same package is silent.
fn notify_background_download(app: &tauri::AppHandle, version: &str) {
    use tauri::Manager;
    use tauri_plugin_notification::NotificationExt;

    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    if window.is_visible().unwrap_or(true) && !window.is_minimized().unwrap_or(false) {
        return;
    }
    if let Err(error) = app
        .notification()
        .builder()
        .title(format!("AI Helper v{version} 已下载并验证"))
        .body("打开 AI Helper 即可查看更新状态。")
        .show()
    {
        log::warn!("发送更新提醒失败: {error}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn staged_version_survives_polls_and_is_consumed_once() {
        let package = DownloadedUpdate::test_fixture("v42.0.0");
        let file = package.path();
        fs::write(&file, b"fixture").unwrap();
        let pending = Pending::new(package);
        assert!(pending.matches("42.0.0").unwrap());
        assert!(!pending.matches("42.0.1").unwrap());
        *PENDING.lock().await = Some(pending);
        assert!(pending_info(true).await.is_none());
        let info = pending_info(false).await.unwrap();
        assert!(info.manifest_verified && info.has_update);
        assert_eq!(info.source.as_deref(), Some("macos_prepared"));
        PENDING.lock().await.as_mut().unwrap().mark_installed();
        assert!(!file.exists());
        let info = pending_info(true).await.unwrap();
        assert!(info.manifest_verified && info.has_update);
        assert_eq!(info.source.as_deref(), Some("macos_installed"));
        assert!(PENDING
            .lock()
            .await
            .take()
            .unwrap()
            .matches("42.0.0")
            .is_err());
    }

    #[test]
    fn only_install_delays_quit_and_no_implicit_exit() {
        let mut gate = ExitGate::default();
        gate.begin_install().unwrap();
        assert!(gate.begin_install().is_err());
        assert_eq!(gate.finish_install(), None);
        gate.begin_install().unwrap();
        assert!(gate.request_exit(Some(5)));
        assert_eq!(gate.finish_install(), Some(5));
        assert!(gate.begin_install().is_err());
        assert!(!ExitGate::default().request_exit(None));
    }

    #[test]
    fn rejects_unwritable_paths_and_bundle_symlinks() {
        use std::os::unix::fs::symlink;
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join(APP_NAME);
        fs::create_dir(&target).unwrap();
        assert!(can_replace(&target));
        let link = root.path().join("alias.app");
        symlink(&target, &link).unwrap();
        assert!(!can_replace(&link));
        fs::set_permissions(&target, fs::Permissions::from_mode(0o555)).unwrap();
        assert!(!can_replace(&target));
    }

    #[test]
    fn changed_target_is_never_replaced() {
        let root = tempfile::tempdir().unwrap();
        let target = root.path().join(APP_NAME);
        fs::create_dir(&target).unwrap();
        let original = target.symlink_metadata().unwrap();
        let staging = tempfile::tempdir_in(root.path()).unwrap();
        fs::create_dir(staging.path().join(APP_NAME)).unwrap();
        fs::rename(&target, root.path().join("old.app")).unwrap();
        fs::create_dir(&target).unwrap();
        fs::write(target.join("marker"), b"unchanged").unwrap();
        assert!(Replacement {
            staging,
            target: target.clone(),
            original
        }
        .swap()
        .is_err());
        assert_eq!(fs::read(target.join("marker")).unwrap(), b"unchanged");
    }

    #[test]
    #[ignore = "builds and mounts a disposable local DMG with macOS developer tools"]
    fn signed_test_bundle_updates_in_place() -> anyhow::Result<()> {
        fn fixture(root: &Path, version: &str) -> anyhow::Result<PathBuf> {
            let bundle = root.join(APP_NAME);
            let contents = bundle.join("Contents");
            fs::create_dir_all(contents.join("MacOS"))?;
            let executable = contents.join("MacOS").join(BINARY);
            let arch = if cfg!(target_arch = "aarch64") {
                "arm64"
            } else {
                "x86_64"
            };
            let source = root.join("test.c");
            fs::write(&source, b"int main(void) { return 0; }")?;
            ensure!(Command::new("/usr/bin/clang")
                .arg(source)
                .args(["-arch", arch, "-o"])
                .arg(&executable)
                .status()?
                .success());
            let plist = serde_json::json!({
                "CFBundleIdentifier": "com.aihelper.app",
                "CFBundleDisplayName": "AI Helper",
                "CFBundleExecutable": BINARY,
                "CFBundleShortVersionString": version,
                "CFBundlePackageType": "APPL",
            });
            plist::to_file_xml(contents.join("Info.plist"), &plist)?;
            ensure!(Command::new("/usr/bin/codesign")
                .args(["--force", "--sign", "-"])
                .arg(&bundle)
                .status()?
                .success());
            Ok(executable)
        }

        let root = tempfile::tempdir()?;
        let executable = fixture(root.path(), CURRENT_VERSION)?;
        let source = root.path().join("source");
        let next = "42.0.0";
        fixture(&source, next)?;
        let dmg = root.path().join("test.dmg");
        ensure!(Command::new("/usr/bin/hdiutil")
            .args(["create", "-quiet", "-srcfolder"])
            .arg(&source)
            .args(["-volname", "AI Helper Test", "-format", "UDZO"])
            .arg(&dmg)
            .status()?
            .success());
        let target = root.path().join(APP_NAME);
        assert!(stage_replacement(&executable, &dmg, "42.0.1").is_err());
        verify_bundle(&target, CURRENT_VERSION)?;
        let replacement = stage_replacement(&executable, &dmg, next)?;
        verify_bundle(&target, CURRENT_VERSION)?;
        replacement.swap()?;
        verify_bundle(&target, next)?;
        assert!(stage_replacement(&executable, &dmg, next).is_err());
        Ok(())
    }
}
