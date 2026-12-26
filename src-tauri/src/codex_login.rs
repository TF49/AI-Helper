//! macOS GUI environment. All changes are serialized by the Codex config lock.
//! The LaunchAgent contains only the executable and flag. The Keychain holds
//! the credential, destination and pre-existing session value together.
use crate::{
    codex::matches_login_target,
    error::AppError,
    safe_fs,
    secret_storage::{self, CredentialPurpose::CodexLogin},
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

#[cfg(not(test))]
use crate::codex::LEGACY_ENV_KEY;

pub const LOGIN_ARG: &str = "--restore-chatgpt-environment";
const LABEL: &str = "com.aihelper.app.chatgpt-environment";
const FALLBACK_LABEL: &str = "com.aihelper.app.chatgpt-environment.managed";
const OWNER: &str = "<!-- AI Helper ChatGPT login v1 -->";

#[derive(Serialize, Deserialize, PartialEq, Eq)]
struct Credential {
    url: String,
    key: String,
    original: String,
}

struct Paths {
    agents: PathBuf,
    reference: PathBuf,
}

struct Agent {
    path: PathBuf,
    label: &'static str,
    previous: Option<Vec<u8>>,
}

impl Paths {
    fn new(home: &Path) -> Self {
        Self {
            agents: home.join("Library/LaunchAgents"),
            reference: home.join(".ai-helper/chatgpt-login.ref"),
        }
    }

    // Keep using our fallback even if the original filename becomes free.
    // Foreign files must never enter the rollback or removal snapshot.
    fn agent(&self) -> Result<Option<Agent>, AppError> {
        let mut free = None;
        for label in [LABEL, FALLBACK_LABEL] {
            let path = self.agents.join(format!("{label}.plist"));
            let previous = safe_fs::read_optional_no_recovery_locked(&path)?;
            let agent = Agent {
                path,
                label,
                previous,
            };
            match &agent.previous {
                Some(raw) if String::from_utf8_lossy(raw).contains(OWNER) => {
                    return Ok(Some(agent))
                }
                None if free.is_none() => free = Some(agent),
                _ => {}
            }
        }
        Ok(free)
    }

    fn load(&self) -> Result<Option<(String, Credential)>, AppError> {
        let Some(bytes) = safe_fs::read_optional_no_recovery_locked(&self.reference)? else {
            return Ok(None);
        };
        let Some(value) = previous_login(&bytes)? else {
            return Ok(None);
        };
        Ok(Some((
            String::from_utf8(bytes).map_err(|_| invalid())?,
            value,
        )))
    }
}

fn invalid() -> AppError {
    AppError::Other("ChatGPT 登录凭据无效，请重新配置".into())
}

fn previous_login(bytes: &[u8]) -> Result<Option<Credential>, AppError> {
    let Ok(reference) = std::str::from_utf8(bytes) else {
        return Ok(None);
    };
    match read_secret(reference) {
        Ok(value) => Ok(Some(value)),
        Err(AppError::InvalidCredential) => Ok(None),
        Err(error) => Err(error),
    }
}

fn read_secret(reference: &str) -> Result<Credential, AppError> {
    if !reference.starts_with(secret_storage::ENCRYPTED_PREFIX) {
        return Err(AppError::InvalidCredential);
    }
    let (json, legacy) = secret_storage::unprotect_secret_for(CodexLogin, reference)?;
    let value: Credential = serde_json::from_str(&json).map_err(|_| AppError::InvalidCredential)?;
    if legacy
        || value.key.trim().is_empty()
        || value.url.trim().is_empty()
        || value.key.contains('\0')
        || value.original.contains('\0')
    {
        return Err(AppError::InvalidCredential);
    }
    Ok(value)
}

fn agent_xml(exe: &Path, label: &str) -> Result<String, AppError> {
    let path = exe
        .to_str()
        .filter(|p| p.starts_with('/') && !p.chars().any(char::is_control))
        .ok_or_else(|| AppError::Other("AI Helper 路径无效".into()))?;
    if path.starts_with("/Volumes/") || path.contains("/AppTranslocation/") {
        return Err(AppError::Other(
            "请先将 AI Helper 拖入应用程序文件夹，再打开并配置 ChatGPT".into(),
        ));
    }
    let path = path
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    Ok(format!(
        r#"<?xml version="1.0" encoding="UTF-8"?>
{OWNER}
<plist version="1.0"><dict>
<key>Label</key><string>{label}</string>
<key>ProgramArguments</key><array><string>{path}</string><string>{LOGIN_ARG}</string></array>
<key>LimitLoadToSessionType</key><string>Aqua</string>
<key>RunAtLoad</key><true/>
</dict></plist>
"#
    ))
}

fn failed() -> AppError {
    AppError::Other("无法更新 macOS 图形会话环境变量，请检查登录项权限后重试".into())
}

#[cfg(not(test))]
pub fn current() -> Result<String, AppError> {
    launchctl_read(LEGACY_ENV_KEY)
}

#[cfg(target_os = "macos")]
fn launchctl_read(name: &str) -> Result<String, AppError> {
    let output = std::process::Command::new("/bin/launchctl")
        .args(["getenv", name])
        .output()?;
    if !output.status.success() {
        // launchctl returns 1 or ESRCH for a missing variable.
        if matches!(output.status.code(), Some(1 | 3)) && output.stderr.is_empty() {
            return Ok(String::new());
        }
        return Err(failed());
    }
    Ok(String::from_utf8(output.stdout)
        .map_err(|_| failed())?
        .trim_end_matches('\n')
        .to_owned())
}

#[cfg(not(test))]
fn publish(value: &str) -> Result<(), AppError> {
    launchctl_write(LEGACY_ENV_KEY, value)
}

#[cfg(target_os = "macos")]
fn launchctl_write(name: &str, value: &str) -> Result<(), AppError> {
    let mut command = std::process::Command::new("/bin/launchctl");
    if value.is_empty() {
        command.args(["unsetenv", name]);
    } else {
        command.args(["setenv", name, value]);
    }
    if !command.output()?.status.success() || launchctl_read(name)? != value {
        return Err(failed());
    }
    Ok(())
}

#[cfg(test)]
thread_local! {
    static SESSION: std::cell::RefCell<String> = const { std::cell::RefCell::new(String::new()) };
}

#[cfg(test)]
pub fn current() -> Result<String, AppError> {
    Ok(SESSION.with(|s| s.borrow().clone()))
}

#[cfg(test)]
fn publish(value: &str) -> Result<(), AppError> {
    if value == "simulate-failure" {
        return Err(failed());
    }
    SESSION.with(|s| *s.borrow_mut() = value.into());
    Ok(())
}

pub struct Change {
    paths: Paths,
    old_ref: Option<Vec<u8>>,
    agent: Option<Agent>,
    old_session: String,
    new_ref: Option<String>,
}

impl Change {
    pub fn install(home: &Path, exe: &Path, url: &str, key: &str) -> Result<Self, AppError> {
        let paths = Paths::new(home);
        let agent = paths.agent()?;
        let old_ref = safe_fs::read_optional_no_recovery_locked(&paths.reference)?;
        let previous = old_ref
            .as_deref()
            .map(previous_login)
            .transpose()?
            .flatten();
        let old_session = current()?;
        let mut change = Self {
            paths,
            old_ref,
            agent,
            old_session,
            new_ref: None,
        };
        let result = (|| {
            if key.is_empty() {
                change.remove(previous)?;
                return Ok(());
            }
            let agent = change
                .agent
                .as_ref()
                .ok_or_else(|| AppError::Other("登录任务名称均被占用，已保留原文件".into()))?;
            let xml = agent_xml(exe, agent.label)?;
            let credential = Credential {
                url: url.into(),
                key: key.into(),
                original: previous
                    .map(|value| value.original)
                    .unwrap_or_else(|| change.old_session.clone()),
            };
            let json = serde_json::to_string(&credential)?;
            let reference = secret_storage::protect_secret_for(CodexLogin, &json)?;
            change.new_ref = Some(reference.clone());
            if read_secret(&reference)? != credential {
                return Err(invalid());
            }
            safe_fs::atomic_write_locked(&change.paths.reference, reference.as_bytes())?;
            safe_fs::atomic_write_locked(&agent.path, xml.as_bytes())?;
            if change
                .paths
                .load()?
                .is_none_or(|(r, saved)| r != reference || saved != credential)
            {
                return Err(AppError::Other(
                    "ChatGPT 登录凭据回读校验失败，请检查钥匙串权限后重试".into(),
                ));
            }
            publish(key)
        })();
        match result {
            Ok(()) => Ok(change),
            Err(primary) => match change.rollback() {
                Ok(()) => Err(primary),
                Err(error) => Err(AppError::Transaction {
                    primary: Box::new(primary),
                    file_rollback: None,
                    environment_rollback: Some(Box::new(error)),
                }),
            },
        }
    }

    fn remove(&self, previous: Option<Credential>) -> Result<(), AppError> {
        if let Some(value) = previous {
            if self.old_session == value.key {
                publish(&value.original)?;
            }
        }
        if let Some(agent) = self.agent.as_ref().filter(|a| a.previous.is_some()) {
            safe_fs::remove_file_locked(&agent.path)?;
        }
        safe_fs::remove_file_locked(&self.paths.reference)
    }

    pub fn rollback(self) -> Result<(), AppError> {
        let session = if current().is_ok_and(|value| value == self.old_session) {
            Ok(())
        } else {
            publish(&self.old_session)
        };
        let agent = self.agent.map_or(Ok(()), |agent| {
            safe_fs::restore_optional_locked(&agent.path, agent.previous.as_deref())
        });
        safe_fs::restore_optional_locked(&self.paths.reference, self.old_ref.as_deref())?;
        if let Some(reference) = self.new_ref {
            secret_storage::delete_secret_for(CodexLogin, &reference)?;
        }
        agent.and(session)
    }

    pub fn commit(self) {
        if let Some(Ok(reference)) = self.old_ref.as_deref().map(std::str::from_utf8) {
            if secret_storage::delete_secret_for(CodexLogin, reference).is_err() {
                log::warn!("旧 ChatGPT 钥匙串条目清理失败");
            }
        }
    }
}

// Only a successful restore may opt an already-running terminal into the GUI key.
fn restore_from(home: &Path, config: &Path) -> Result<bool, AppError> {
    let paths = Paths::new(home);
    let Some(raw) = safe_fs::read_optional_no_recovery_locked(config)? else {
        return Ok(false);
    };
    if paths.agent()?.and_then(|agent| agent.previous).is_none() {
        return Ok(false);
    }
    if let Some((_, value)) = paths.load()? {
        if matches_login_target(&raw, &value.url) {
            publish(&value.key)?;
            return Ok(true);
        }
    }
    Ok(false)
}

#[cfg(not(test))]
pub fn home() -> Result<PathBuf, AppError> {
    dirs::home_dir().ok_or_else(|| AppError::ConfigNotFound("无法获取用户主目录".into()))
}

#[cfg(not(test))]
pub fn read_for_config(content: &str) -> Result<(String, bool), AppError> {
    read_for_config_at(content, &home()?, &std::env::current_exe()?)
}

fn read_for_config_at(content: &str, home: &Path, exe: &Path) -> Result<(String, bool), AppError> {
    let paths = Paths::new(home);
    let mut requires_login_repair = false;
    let key = crate::codex::legacy_key_for_content(content, |_| {
        let read_login = || -> Result<(String, bool), AppError> {
            let Some((_, value)) = paths.load()? else {
                return Ok((String::new(), false));
            };
            if !matches_login_target(content.as_bytes(), &value.url) {
                return Ok((String::new(), false));
            }
            let active = current()? == value.key
                && match paths.agent()? {
                    Some(agent) => {
                        agent.previous.as_deref() == Some(agent_xml(exe, agent.label)?.as_bytes())
                    }
                    None => false,
                };
            Ok((value.key, active))
        };
        // Only degrade login reads. Configuration validation and all writes stay strict.
        let (key, active) = read_login().unwrap_or_else(|_| {
            log::warn!("无法读取 ChatGPT 登录凭据或登录项，请检查钥匙串和登录项权限");
            (String::new(), false)
        });
        requires_login_repair = !key.is_empty() && !active;
        Ok(key)
    })?;
    Ok((key, requires_login_repair))
}

#[cfg(not(test))]
pub fn restore_session() -> Result<bool, AppError> {
    let path = crate::codex::codex_config_path()?;
    safe_fs::with_file_lock(&path, || restore_from(&home()?, &path))
}

pub fn reset_locked<T>(
    home: &Path,
    restore: impl FnOnce() -> Result<T, AppError>,
) -> Result<T, AppError> {
    let paths = Paths::new(home);
    if safe_fs::read_optional_no_recovery_locked(&paths.reference)?.is_none()
        && paths.agent()?.and_then(|agent| agent.previous).is_none()
    {
        return restore();
    }
    let change = Change::install(home, &std::env::current_exe()?, "", "")?;
    match restore() {
        Ok(result) => {
            change.commit();
            Ok(result)
        }
        Err(primary) => match change.rollback() {
            Ok(()) => Err(primary),
            Err(error) => Err(AppError::Transaction {
                primary: Box::new(primary),
                file_rollback: None,
                environment_rollback: Some(Box::new(error)),
            }),
        },
    }
}

#[cfg(test)]
pub fn simulate_login(home: &Path, config: &Path, url: &str, key: &str) {
    let exe = Path::new("/Applications/AI Helper.app/Contents/MacOS/ai-helper");
    publish("old-session").unwrap();
    Change::install(home, exe, url, key).unwrap().commit();
    let paths = Paths::new(home);
    for file in [&paths.agent().unwrap().unwrap().path, &paths.reference] {
        assert!(!std::fs::read_to_string(file).unwrap().contains(key));
    }
    publish("").unwrap();
    restore_from(home, config).unwrap();
    assert_eq!(current().unwrap(), key);
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    #[cfg(unix)]
    fn missing_login_target_behind_a_symlink_is_not_an_absent_reference() {
        let dir = tempfile::tempdir().unwrap();
        let paths = Paths::new(dir.path());
        std::fs::create_dir_all(paths.reference.parent().unwrap()).unwrap();
        std::os::unix::fs::symlink(dir.path().join("missing"), &paths.reference).unwrap();
        assert!(reset_locked::<()>(dir.path(), || panic!("must not reset")).is_err());
        assert!(paths.reference.is_symlink());
    }

    #[test]
    fn login_rotation_rollback_and_cleanup() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let config = home.join("config.toml");
        let exe = Path::new("/Applications/A & B.app/Contents/MacOS/ai-helper");
        assert!(agent_xml(exe, LABEL).unwrap().contains("A &amp; B"));
        assert!(agent_xml(Path::new("/Volumes/AI Helper/test"), LABEL).is_err());
        let url = "https://bob-api.com/v1";
        let raw = format!("model_provider='custom'\n[model_providers.custom]\nbase_url='{url}'\nenv_key='CUSTOM_OPENAI_API_KEY'\n");
        std::fs::write(&config, &raw).unwrap();
        simulate_login(home, &config, url, "first-key");
        let paths = Paths::new(home);
        let first = paths.load().unwrap().unwrap().0;
        assert!(Change::install(home, exe, url, "simulate-failure").is_err());
        assert_eq!(current().unwrap(), "first-key");
        Change::install(home, exe, url, "rolled-back")
            .unwrap()
            .rollback()
            .unwrap();
        assert_eq!(current().unwrap(), "first-key");
        Change::install(home, exe, url, "rotated").unwrap().commit();
        assert!(read_secret(&first).is_err());
        publish("").unwrap();
        for foreign in [
            raw.replace(url, "https://other.example/v1"),
            raw.replace("CUSTOM_OPENAI_API_KEY", "OTHER"),
            format!("{raw}query_params={{group='old'}}"),
            format!("{raw}http_headers={{X='old'}}"),
            format!("{raw}env_http_headers={{X='OLD_GROUP'}}"),
            format!("{raw}api='openai-responses'"),
            format!("{raw}env_key_instructions='other'"),
            String::new(),
        ] {
            std::fs::write(&config, foreign).unwrap();
            assert!(!restore_from(home, &config).unwrap());
            assert_eq!(current().unwrap(), "");
        }
        std::fs::write(&config, &raw).unwrap();
        assert!(restore_from(home, &config).unwrap());
        assert_eq!(current().unwrap(), "rotated");
        assert!(reset_locked(home, || Err::<(), _>(invalid())).is_err());
        assert_eq!(current().unwrap(), "rotated");
        let agent = paths.agent().unwrap().unwrap().path;
        assert!(agent.exists());
        assert_eq!(paths.load().unwrap().unwrap().1.key, "rotated");
        reset_locked(home, || Ok(())).unwrap();
        assert_eq!(current().unwrap(), "old-session");
        assert!(!paths.reference.exists() && !agent.exists());
        Change::install(home, exe, url, "managed").unwrap().commit();
        publish("manual").unwrap();
        Change::install(home, exe, "", "").unwrap().commit();
        assert_eq!(current().unwrap(), "manual");
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires isolated macOS CI login session and temporary keychain"]
    fn native_keychain_chatgpt_login() {
        let scope = secret_storage::test_support::NativeTestScope::enter();
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let exe = std::env::current_exe().unwrap();
        let url = "https://bob-api.com/v1";
        let key = "fake-macos-session";
        let paths = Paths::new(home);
        let name = format!("AI_HELPER_TEST_{}", std::process::id());
        assert_eq!(launchctl_read(&name).unwrap(), "");
        Change::install(home, &exe, url, key).unwrap().commit();
        let (reference, value) = paths.load().unwrap().unwrap();
        assert!(std::process::Command::new("/usr/bin/plutil")
            .arg("-lint")
            .arg(&paths.agent().unwrap().unwrap().path)
            .status()
            .unwrap()
            .success());
        launchctl_write(&name, &value.key).unwrap();
        let result = launchctl_read(&name);
        launchctl_write(&name, "").unwrap();
        assert_eq!(result.unwrap(), key);
        secret_storage::delete_secret_for(CodexLogin, &reference).unwrap();
        assert!(paths.load().unwrap().is_none());
        Change::install(home, &exe, url, key).unwrap().commit();
        let (replacement, _) = paths.load().unwrap().unwrap();
        assert_ne!(replacement, reference);
        reset_locked(home, || Ok(())).unwrap();
        assert!(scope.entry_is_missing(CodexLogin, &replacement).unwrap());
        assert!(scope.entry_is_missing(CodexLogin, &reference).unwrap());
    }

    #[test]
    fn login_read_errors_keep_the_config_available_without_a_key() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let exe = Path::new("/Applications/AI Helper.app/Contents/MacOS/ai-helper");
        let url = "https://bob-api.com/v1";
        let raw = format!("model_provider='custom'\n[model_providers.custom]\nbase_url='{url}'\nenv_key='CUSTOM_OPENAI_API_KEY'\n");
        let paths = Paths::new(home);
        Change::install(home, exe, url, "test-key")
            .unwrap()
            .commit();
        let read = || read_for_config_at(&raw, home, exe).unwrap();
        assert_eq!(read(), ("test-key".into(), false));
        {
            let scope = secret_storage::test_support::TestScope::unavailable();
            let _guard = scope.enter();
            assert_eq!(read(), (String::new(), false));
        }
        assert_eq!(
            read_for_config_at("model_provider='openai'", home, exe).unwrap(),
            (String::new(), false)
        );
        publish("manual").unwrap();
        assert_eq!(read(), ("test-key".into(), true));
        publish("test-key").unwrap();
        let agent = paths.agent().unwrap().unwrap().path;
        std::fs::remove_file(&agent).unwrap();
        assert_eq!(read(), ("test-key".into(), true));
        std::fs::write(&paths.reference, "invalid").unwrap();
        assert_eq!(read(), (String::new(), false));
        assert_eq!(current().unwrap(), "test-key");
        Change::install(home, exe, url, "new-key").unwrap().commit();
        assert_eq!(read(), ("new-key".into(), false));
    }

    #[test]
    fn stale_references_allow_save_and_reset_and_rollback_preserves_bytes() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let paths = Paths::new(home);
        let exe = Path::new("/Applications/AI Helper.app/Contents/MacOS/ai-helper");
        let url = "https://bob-api.com/v1";
        let agent = paths.agent().unwrap().unwrap().path;
        let missing = secret_storage::protect_secret_for(CodexLogin, "deleted").unwrap();
        secret_storage::delete_secret_for(CodexLogin, &missing).unwrap();
        let foreign = secret_storage::protect_secret_for(
            secret_storage::CredentialPurpose::SessionId,
            "unrelated",
        )
        .unwrap();
        for stale in [
            vec![0xff, 0xfe],
            b"invalid".to_vec(),
            b"enc:v2:keyring:codex-login:bad".to_vec(),
            missing.into_bytes(),
            foreign.as_bytes().to_vec(),
            secret_storage::protect_secret_for(CodexLogin, "invalid json")
                .unwrap()
                .into_bytes(),
            secret_storage::protect_secret_for(
                CodexLogin,
                r#"{"key":"","url":"test","original":""}"#,
            )
            .unwrap()
            .into_bytes(),
        ] {
            publish("manual").unwrap();
            safe_fs::atomic_write_locked(&paths.reference, &stale).unwrap();
            safe_fs::atomic_write_locked(&agent, agent_xml(exe, LABEL).unwrap()).unwrap();
            assert!(paths.load().unwrap().is_none());
            assert!(Change::install(home, exe, url, "simulate-failure").is_err());
            assert_eq!(std::fs::read(&paths.reference).unwrap(), stale);
            assert!(reset_locked(home, || Err::<(), _>(invalid())).is_err());
            assert_eq!(std::fs::read(&paths.reference).unwrap(), stale);
            assert!(agent.exists());
            reset_locked(home, || Ok(())).unwrap();
            assert!(!paths.reference.exists() && !agent.exists());
            assert_eq!(current().unwrap(), "manual");

            safe_fs::atomic_write_locked(&paths.reference, &stale).unwrap();
            Change::install(home, exe, url, "replacement")
                .unwrap()
                .commit();
            assert_eq!(paths.load().unwrap().unwrap().1.key, "replacement");
            assert_eq!(current().unwrap(), "replacement");
            reset_locked(home, || Ok(())).unwrap();
            assert_eq!(current().unwrap(), "manual");
        }
        assert_eq!(
            secret_storage::unprotect_secret_for(
                secret_storage::CredentialPurpose::SessionId,
                &foreign
            )
            .unwrap()
            .0,
            "unrelated"
        );
    }

    #[test]
    fn foreign_plist_survives_install_rollback_and_reset() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let paths = Paths::new(home);
        let exe = Path::new("/Applications/AI Helper.app/Contents/MacOS/ai-helper");
        let url = "https://bob-api.com/v1";
        let foreign = paths.agent().unwrap().unwrap().path;
        safe_fs::atomic_write_locked(&foreign, b"unrelated").unwrap();
        reset_locked(home, || Ok(())).unwrap();
        Change::install(home, exe, url, "test-key")
            .unwrap()
            .commit();
        let fallback = paths.agent().unwrap().unwrap();
        assert_eq!(fallback.label, FALLBACK_LABEL);
        assert_eq!(
            fallback.previous.unwrap(),
            agent_xml(exe, FALLBACK_LABEL).unwrap().as_bytes()
        );
        assert!(Change::install(home, exe, url, "simulate-failure").is_err());
        assert_eq!(std::fs::read(&foreign).unwrap(), b"unrelated");
        assert!(fallback.path.exists());
        reset_locked(home, || Ok(())).unwrap();
        assert!(!paths.reference.exists() && !fallback.path.exists());
        assert_eq!(std::fs::read(&foreign).unwrap(), b"unrelated");
    }

    #[test]
    fn locked_keychain_does_not_install_or_replace_login_files() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let exe = Path::new("/Applications/AI Helper.app/Contents/MacOS/ai-helper");
        let scope = secret_storage::test_support::TestScope::unavailable();
        let _guard = scope.enter();
        publish("manual").unwrap();
        assert!(Change::install(home, exe, "https://bob-api.com/v1", "fake").is_err());
        assert_eq!(current().unwrap(), "manual");
        assert!(Paths::new(home)
            .agent()
            .unwrap()
            .unwrap()
            .previous
            .is_none());
        scope.set_available(true);
        Change::install(home, exe, "https://bob-api.com/v1", "saved")
            .unwrap()
            .commit();
        let paths = Paths::new(home);
        let reference = std::fs::read(&paths.reference).unwrap();
        let agent = paths.agent().unwrap().unwrap();
        scope.set_available(false);
        assert!(Change::install(home, exe, "https://bob-api.com/v1", "replacement").is_err());
        assert!(reset_locked::<()>(home, || panic!("must not reset while locked")).is_err());
        assert_eq!(current().unwrap(), "saved");
        assert_eq!(std::fs::read(&paths.reference).unwrap(), reference);
        assert_eq!(std::fs::read(agent.path).unwrap(), agent.previous.unwrap());
    }
}
