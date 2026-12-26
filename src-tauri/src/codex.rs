use crate::{error::AppError, reset::managed_url};
use std::path::{Path, PathBuf};
use toml_edit::{DocumentMut, Item, TableLike};

const MANAGED_PROVIDER: &str = "custom";
pub(crate) const LEGACY_ENV_KEY: &str = "CUSTOM_OPENAI_API_KEY";
/// Provider field Codex reads a bearer token from directly.
const INLINE_KEY_FIELD: &str = "experimental_bearer_token";
const AUTH_OVERRIDES: &[&str] = &[
    INLINE_KEY_FIELD,
    "env_key_instructions",
    "auth",
    "gateway_oauth",
    "requires_openai_auth",
];

// Preset saves remove these overrides. Login must not publish a key if they return.
const RELAY_OVERRIDES: &[&str] = &[
    "query_params",
    "http_headers",
    "env_http_headers",
    "supports_websockets",
    "model_catalog_url",
    "usage_url",
    "aws",
    "credential_file",
    "location",
    "project_id",
    "capabilities",
    "supports_standalone_web_search",
];

/// How the managed provider gets its API key.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum KeyBinding<'a> {
    /// User environment on Windows, GUI login session on macOS.
    Environment,
    /// Linux fallback for independently launched clients.
    Inline(&'a str),
}

impl<'a> KeyBinding<'a> {
    /// The binding this platform uses for `api_key`. An empty key keeps the
    /// environment form, which carries no secret.
    pub fn for_platform(api_key: &'a str) -> Self {
        if cfg!(any(target_os = "windows", target_os = "macos")) || api_key.is_empty() {
            Self::Environment
        } else {
            Self::Inline(api_key)
        }
    }
}

/// Message shown when a Claude model is chosen for ChatGPT (Codex).
pub const CLAUDE_MODEL_REJECTED: &str =
    "ChatGPT 不支持配置 Claude 模型，请改用 GPT 系列模型；Claude 模型请在 Claude Code 中配置";

/// Claude family names that relays also publish without the `claude` prefix
/// (`sonnet-4-5`, `opus-5-5`, ...). Matched as whole name segments so that
/// unrelated names containing these letters are not caught.
const CLAUDE_FAMILY_SEGMENTS: [&str; 5] = ["sonnet", "opus", "haiku", "fable", "mythos"];

/// Whether `model` names a Claude model, which ChatGPT (Codex) must not be
/// configured with. Keep in sync with `isClaudeModel` in `src/lib/utils.ts`.
pub fn is_claude_model(model: &str) -> bool {
    let lower = model.trim().to_lowercase();
    lower.contains("claude")
        || lower.contains("anthropic")
        || lower
            .split(|c: char| !c.is_ascii_alphanumeric())
            .any(|segment| CLAUDE_FAMILY_SEGMENTS.contains(&segment))
}

#[derive(serde::Serialize, serde::Deserialize, Clone, Debug)]
pub struct CodexConfig {
    #[serde(default)]
    pub requires_key_migration: bool,
    #[serde(default)]
    pub requires_login_repair: bool,
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    pub config_exists: bool,
    pub config_path: String,
    pub is_installed: bool,
    pub app_path: Option<String>,
}

pub fn codex_config_path() -> Result<PathBuf, AppError> {
    #[cfg(test)]
    {
        static DIRECTORY: once_cell::sync::Lazy<tempfile::TempDir> =
            once_cell::sync::Lazy::new(|| tempfile::tempdir().expect("isolated Codex tests"));
        Ok(DIRECTORY.path().join("config.toml"))
    }
    #[cfg(not(test))]
    {
        let home = dirs::home_dir()
            .ok_or_else(|| AppError::ConfigNotFound("无法获取用户主目录".into()))?;
        Ok(home.join(".codex/config.toml"))
    }
}

fn custom_provider(doc: &DocumentMut) -> Option<&dyn TableLike> {
    doc.get("model_providers")?
        .get(MANAGED_PROVIDER)?
        .as_table_like()
}

pub(crate) fn matches_login_target(raw: &[u8], url: &str) -> bool {
    let Some(doc) = std::str::from_utf8(raw)
        .ok()
        .and_then(|text| text.parse::<DocumentMut>().ok())
    else {
        return false;
    };
    doc.get("profile").is_none()
        && selected_provider(&doc).is_ok_and(|id| id == MANAGED_PROVIDER)
        && custom_provider(&doc).is_some_and(|p| {
            p.get("base_url").and_then(Item::as_str) == Some(url)
                && p.get("env_key").and_then(Item::as_str) == Some(LEGACY_ENV_KEY)
                && p.get("api").is_none()
                && !AUTH_OVERRIDES.iter().any(|field| p.get(field).is_some())
                && !RELAY_OVERRIDES.iter().any(|key| p.get(key).is_some())
                && p.get("wire_api")
                    .is_none_or(|v| v.as_str() == Some("responses"))
        })
        && doc["model_providers"]
            .as_table_like()
            .is_some_and(|providers| {
                !providers
                    .iter()
                    .any(|(id, item)| incompatible_provider(id, item))
            })
}

fn active_profile_name(doc: &DocumentMut) -> Result<Option<&str>, AppError> {
    let Some(profile) = doc.get("profile") else {
        return Ok(None);
    };
    profile
        .as_str()
        .filter(|name| !name.trim().is_empty())
        .map(Some)
        .ok_or_else(|| AppError::Toml("Codex 当前 profile 无效，请先选择有效配置后再保存".into()))
}

fn active_profile(doc: &DocumentMut) -> Result<Option<&dyn TableLike>, AppError> {
    let Some(name) = active_profile_name(doc)? else {
        return Ok(None);
    };
    doc.get("profiles")
        .and_then(|profiles| profiles.get(name))
        .and_then(Item::as_table_like)
        .map(Some)
        .ok_or_else(|| {
            AppError::Toml(
                "Codex 当前活动 profile 无法在本地配置中确认，请先修复 profile 再保存".into(),
            )
        })
}

fn selected_provider(doc: &DocumentMut) -> Result<&str, AppError> {
    let profile = active_profile(doc)?;
    let provider = profile
        .and_then(|profile| profile.get("model_provider"))
        .or_else(|| doc.get("model_provider"));
    match provider {
        Some(provider) => provider
            .as_str()
            .ok_or_else(|| AppError::Toml("Codex 当前 provider 选择无效".into())),
        None => Ok("openai"),
    }
}

// Codex 0.179 rejects the legacy top-level profile selector. Preserve
// only its effective policies. Other overrides (e.g. model_reasoning_effort
// and model_verbosity) intentionally stay in the inactive profile table, so
// they do not become global defaults for a different model or provider.
pub(crate) const PROFILE_POLICIES: &[&str] = &[
    "approval_policy",
    "approvals_reviewer",
    "sandbox_mode",
    "sandbox_workspace_write",
    "shell_environment_policy",
    "web_search",
    "permissions",
    "default_permissions",
];

fn merge_policy(table: &mut dyn TableLike, key: &str, value: Item) {
    if let (Some(existing), Some(overrides)) = (
        table.get_mut(key).and_then(Item::as_table_like_mut),
        value.as_table_like(),
    ) {
        for (field, item) in overrides.iter() {
            merge_policy(existing, field, item.clone());
        }
    } else {
        table.insert(key, value);
    }
}

pub(crate) fn migrate_legacy_profile(doc: &mut DocumentMut) -> Result<(), AppError> {
    let Some(name) = active_profile_name(doc)? else {
        return Ok(());
    };
    let overrides = match doc.get("profiles").and_then(|profiles| profiles.get(name)) {
        None => Vec::new(), // dangling selector left by a removed provider
        Some(item) => {
            let profile = item
                .as_table_like()
                .ok_or_else(|| AppError::Toml("Codex 活动 profile 不是表，已保留原配置".into()))?;
            PROFILE_POLICIES
                .iter()
                .filter_map(|&key| profile.get(key).cloned().map(|value| (key, value)))
                .collect()
        }
    };
    for (key, value) in overrides {
        merge_policy(doc.as_table_mut(), key, value);
    }
    doc.remove("profile");
    Ok(())
}

fn align_active_managed_profile(
    doc: &mut DocumentMut,
    model: Option<&str>,
) -> Result<(), AppError> {
    let Some(name) = active_profile_name(doc)?.map(ToOwned::to_owned) else {
        return Ok(());
    };
    let profile = active_profile(doc)?.expect("active profile was resolved");
    if profile
        .get("model_provider")
        .is_some_and(|p| p.as_str() != Some(MANAGED_PROVIDER))
    {
        return Err(AppError::Toml(
            "Codex 活动 profile 使用其他 provider，请先切换到 custom profile 再保存".into(),
        ));
    }
    if let (Some(model), Some(previous)) = (model, profile.get("model")) {
        let previous = previous
            .as_str()
            .ok_or_else(|| AppError::Toml("Codex 活动 profile 的 model 无效".into()))?;
        if previous != model {
            if selected_provider(doc)? != MANAGED_PROVIDER {
                return Err(AppError::Toml(
                    "Codex 活动 profile 覆盖了模型，请先切换 profile 再保存".into(),
                ));
            }
            doc["profiles"][name.as_str()]["model"] = toml_edit::value(model);
        }
    }
    Ok(())
}

// Codex validates even inactive providers before it sends the first request.
// Do not leave another relay bound to the variable that now holds the new key.
pub(crate) fn incompatible_provider(id: &str, item: &Item) -> bool {
    let uses_managed_key = |value: &Item| {
        value
            .as_str()
            .is_some_and(|name| name.eq_ignore_ascii_case(LEGACY_ENV_KEY))
    };
    id != MANAGED_PROVIDER
        && (matches!(
            id,
            "openai" | "ollama" | "lmstudio" | "amazon-bedrock" | "amazon-bedrock-runtime" | "gcp"
        ) || item
            .get("wire_api")
            .is_some_and(|v| v.as_str() != Some("responses"))
            || item.get("env_key").is_some_and(uses_managed_key)
            || item
                .get("env_http_headers")
                .and_then(Item::as_table_like)
                .is_some_and(|headers| headers.iter().any(|(_, v)| uses_managed_key(v))))
}

pub(crate) fn needs_provider_name(item: &Item) -> bool {
    item.get("name")
        .and_then(Item::as_str)
        .is_none_or(|name| name.trim().is_empty())
}

fn migrate_legacy_providers(providers: &mut dyn TableLike) {
    let mut remove = Vec::new();
    for (id, item) in providers.iter_mut() {
        let id = id.get();
        if incompatible_provider(id, item) {
            remove.push(id.to_string());
        } else if id != MANAGED_PROVIDER && needs_provider_name(item) {
            if let Some(provider) = item.as_table_like_mut() {
                provider.insert("name", toml_edit::value(id));
            }
        }
    }
    for id in remove {
        providers.remove(&id);
    }
}

fn validate_managed_binding(doc: &DocumentMut, allow_foreign_env: bool) -> Result<(), AppError> {
    if selected_provider(doc)? != MANAGED_PROVIDER {
        return Ok(());
    }
    let Some(providers) = doc.get("model_providers") else {
        return Ok(());
    };
    let Some(custom_item) = providers.get(MANAGED_PROVIDER) else {
        return Ok(());
    };
    let Some(custom) = custom_item.as_table_like() else {
        return Err(AppError::Toml("Codex custom provider 配置损坏".into()));
    };
    if let Some(key) = custom.get("env_key") {
        if !key.as_str().is_some_and(|name| {
            name == LEGACY_ENV_KEY || (allow_foreign_env && !name.trim().is_empty())
        }) {
            return Err(AppError::Toml("Codex env_key 无效，请先修复配置".into()));
        }
    }
    Ok(())
}

fn needs_legacy_environment(doc: &DocumentMut) -> bool {
    selected_provider(doc).is_ok_and(|provider| provider == MANAGED_PROVIDER)
        && custom_provider(doc).is_some_and(|provider| {
            provider.get("env_key").and_then(Item::as_str) == Some(LEGACY_ENV_KEY)
                || (provider.get("env_key").is_none() && provider.get(INLINE_KEY_FIELD).is_none())
        })
}

fn parse_codex_content(
    content: &str,
    config_path: &str,
    config_exists: bool,
    legacy_api_key: String,
    is_installed: bool,
    app_path: Option<String>,
) -> CodexConfig {
    let mut base_url = String::new();
    let mut model = String::new();
    let mut api_key = String::new();
    if config_exists {
        let trimmed = content.trim();
        if !trimmed.is_empty() {
            if let Ok(doc) = trimmed.parse::<DocumentMut>() {
                model = active_profile(&doc)
                    .ok()
                    .flatten()
                    .and_then(|profile| profile.get("model"))
                    .or_else(|| doc.get("model"))
                    .and_then(Item::as_str)
                    .or_else(|| {
                        doc.get("profiles")?
                            .get("thirdparty")?
                            .get("model")?
                            .as_str()
                    })
                    .unwrap_or_default()
                    .to_string();
                if let Some(custom) = custom_provider(&doc).filter(|_| {
                    selected_provider(&doc).is_ok_and(|provider| provider == MANAGED_PROVIDER)
                }) {
                    if let Some(url) = custom.get("base_url").and_then(Item::as_str) {
                        let trimmed = url.trim_end_matches('/');
                        let stripped = trimmed.strip_suffix("/v1").unwrap_or(trimmed);
                        if !stripped.is_empty() {
                            base_url = format!("{stripped}/");
                        }
                    }
                    // The inline key counts only in the form this helper writes:
                    // no `env_key` beside it. With `env_key` present Codex takes
                    // the key from the environment, so a leftover token is stale.
                    let inline_key = custom
                        .get(INLINE_KEY_FIELD)
                        .and_then(Item::as_str)
                        .map(str::trim)
                        .filter(|key| !key.is_empty() && custom.get("env_key").is_none());
                    if let Some(key) = inline_key {
                        api_key = key.to_string();
                    } else if custom.get("env_key").and_then(Item::as_str) == Some(LEGACY_ENV_KEY)
                        || custom.get("env_key").is_none()
                    {
                        api_key = legacy_api_key.clone();
                    }
                } else if selected_provider(&doc).is_ok_and(|provider| provider != MANAGED_PROVIDER)
                {
                    api_key = String::new();
                }
            }
        }
    }
    CodexConfig {
        requires_key_migration: false,
        requires_login_repair: false,
        base_url,
        api_key,
        model,
        config_exists,
        config_path: config_path.to_string(),
        is_installed,
        app_path,
    }
}

pub(crate) fn legacy_key_for_content(
    content: &str,
    read: impl FnOnce(&str) -> Result<String, AppError>,
) -> Result<String, AppError> {
    if content.trim().is_empty() {
        return Ok(String::new());
    }
    let Some(doc) = content.parse::<DocumentMut>().ok() else {
        return Ok(String::new());
    };
    // A foreign env_key is a valid existing configuration. Only our own
    // variable may be looked up, even when the other provider is named custom.
    if active_profile_name(&doc)?
        .is_some_and(|name| doc.get("profiles").and_then(|p| p.get(name)).is_none())
    {
        return Ok(String::new());
    }
    validate_managed_binding(&doc, true)?;
    if needs_legacy_environment(&doc) {
        read(LEGACY_ENV_KEY)
    } else {
        Ok(String::new())
    }
}

pub fn get_codex_config() -> Result<CodexConfig, AppError> {
    let path = codex_config_path()?;
    let config_exists = path.try_exists()?;
    // Match the shared card's launch order. Both detectors include saved paths.
    let desktop = crate::app_paths::detect_chatgpt_client_path();
    let app_path = if desktop.exists {
        Some(desktop.path)
    } else {
        let cli = crate::app_paths::detect_codex_cli_path();
        cli.exists.then_some(cli.path)
    };
    let is_installed = config_exists || app_path.is_some();
    let config_path = if is_installed {
        path.display().to_string()
    } else {
        String::new()
    };
    let content = if config_exists {
        std::fs::read_to_string(&path)?
    } else {
        String::new()
    };
    #[cfg(all(target_os = "macos", not(test)))]
    let (legacy_api_key, requires_login_repair) = crate::codex_login::read_for_config(&content)?;
    #[cfg(any(not(target_os = "macos"), test))]
    let (legacy_api_key, requires_login_repair) =
        (legacy_key_for_content(&content, read_registry_env)?, false);
    let mut config = parse_codex_content(
        &content,
        &config_path,
        config_exists,
        legacy_api_key,
        is_installed,
        app_path,
    );
    config.requires_login_repair = requires_login_repair;
    config.requires_key_migration = cfg!(any(target_os = "windows", target_os = "macos"))
        && managed_url(&config.base_url)
        && !config.api_key.is_empty()
        && !matches_login_target(content.as_bytes(), &format!("{}v1", config.base_url));
    Ok(config)
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn prepare_codex_doc(base_url: &str, model: Option<&str>) -> Result<DocumentMut, AppError> {
    let mut doc = DocumentMut::new();
    merge_codex_managed_fields(&mut doc, base_url, model)?;
    Ok(doc)
}

fn is_credential_header(name: &str) -> bool {
    [
        "authorization",
        "proxy-authorization",
        "cookie",
        "cookie2",
        "x-api-key",
        "api-key",
        "x-auth-token",
        "x-access-token",
        "x-auth-session",
        "x-gateway-auth",
        "x-ai-helper-instance",
    ]
    .iter()
    .any(|credential| name.eq_ignore_ascii_case(credential))
}

fn remove_credential_headers(provider: &mut dyn TableLike, field: &str) -> Result<(), AppError> {
    let Some(headers) = provider.get_mut(field) else {
        return Ok(());
    };
    let headers = headers.as_table_like_mut().ok_or_else(|| {
        AppError::Toml(format!(
            "Codex custom provider 的 {field} 不是表，已停止保存"
        ))
    })?;
    let names = headers
        .iter()
        .filter(|(name, _)| is_credential_header(name))
        .map(|(name, _)| name.to_string())
        .collect::<Vec<_>>();
    for name in names {
        headers.remove(&name);
    }
    Ok(())
}

fn clean_query_parameters(provider: &mut dyn TableLike, same_origin: bool) -> Result<(), AppError> {
    let Some(parameters) = provider.get_mut("query_params") else {
        return Ok(());
    };
    let parameters = parameters.as_table_like_mut().ok_or_else(|| {
        AppError::Toml("Codex custom provider 的 query_params 不是表，已停止保存".into())
    })?;
    let credentials = [
        "api_key",
        "apikey",
        "api-key",
        "key",
        "token",
        "access_token",
        "access-token",
        "auth",
        "authorization",
        "signature",
        "sig",
        "password",
        "secret",
        "sid",
    ];
    let names = parameters
        .iter()
        .filter(|(name, _)| {
            credentials
                .iter()
                .any(|credential| name.eq_ignore_ascii_case(credential))
        })
        .map(|(name, _)| name.to_string())
        .collect::<Vec<_>>();
    for name in names {
        parameters.remove(&name);
    }
    if !same_origin && !parameters.is_empty() {
        return Err(AppError::Toml("Codex 当前 provider 的 query_params 仍有自定义参数；更换节点前请先检查并清理这些参数，避免把旧节点参数发送到新节点".into()));
    }
    Ok(())
}

/// Top-level key with the selected model's context window; managed like `model`.
pub const CONTEXT_WINDOW_KEY: &str = "model_context_window";

/// Only edit the custom provider and the effective model selection.
pub fn merge_codex_managed_fields(
    doc: &mut DocumentMut,
    base_url: &str,
    model: Option<&str>,
) -> Result<(), AppError> {
    let managed_destination = managed_url(base_url);
    let model = model.map(str::trim).filter(|model| !model.is_empty());
    if managed_destination {
        migrate_legacy_profile(doc)?;
        // A stale or missing catalog can prevent Codex from loading any model.
        doc.remove("model_catalog_json");
    } else {
        validate_managed_binding(doc, false)?;
        align_active_managed_profile(doc, model)?;
    }
    if let Some(model) = model {
        doc["model"] = toml_edit::value(model);
        // Codex only knows the windows of OpenAI's own models; for anything
        // else it cannot tell when to compact or how full the context is.
        let limits = crate::model_limits::limits_for(model);
        doc[CONTEXT_WINDOW_KEY] = toml_edit::value(i64::from(limits.context));
    }
    doc["model_provider"] = toml_edit::value(MANAGED_PROVIDER);
    if doc.get("model_providers").is_none() {
        doc["model_providers"] = Item::Table(toml_edit::Table::new());
    }
    let providers = doc
        .get_mut("model_providers")
        .ok_or_else(|| AppError::Toml("缺少 provider 表".into()))?;
    let inline = providers.as_inline_table().is_some();
    let providers = providers
        .as_table_like_mut()
        .ok_or_else(|| AppError::Toml("Codex model_providers 不是表，已停止保存".into()))?;
    if managed_destination {
        migrate_legacy_providers(providers);
    }
    if providers.get(MANAGED_PROVIDER).is_none() {
        let custom = if inline {
            Item::Value(toml_edit::Value::InlineTable(toml_edit::InlineTable::new()))
        } else {
            Item::Table(toml_edit::Table::new())
        };
        providers.insert(MANAGED_PROVIDER, custom);
    }
    let custom = providers
        .get_mut(MANAGED_PROVIDER)
        .and_then(Item::as_table_like_mut)
        .ok_or_else(|| AppError::Toml("Codex custom provider 不是表，已停止保存".into()))?;
    let same_origin = custom
        .get("base_url")
        .and_then(Item::as_str)
        .and_then(|url| crate::credential_policy::parse_origin(url).ok())
        .zip(crate::credential_policy::parse_origin(base_url).ok())
        .is_some_and(|(previous, next)| previous == next);
    if managed_destination {
        // Never forward another relay's headers, environment references or
        // routing parameters. The backup still holds the original values.
        for &key in RELAY_OVERRIDES {
            custom.remove(key);
        }
        if !same_origin {
            custom.insert("name", toml_edit::value("Custom"));
        }
    }
    clean_query_parameters(custom, same_origin)?;
    custom.insert("base_url", toml_edit::value(base_url));
    custom.insert("env_key", toml_edit::value(LEGACY_ENV_KEY));
    for &name in AUTH_OVERRIDES {
        custom.remove(name);
    }
    remove_credential_headers(custom, "http_headers")?;
    remove_credential_headers(custom, "env_http_headers")?;
    if custom
        .get("name")
        .and_then(Item::as_str)
        .is_none_or(|v| v.trim().is_empty())
    {
        custom.insert("name", toml_edit::value("Custom"));
    }
    // Older builds wrote `api = "openai-responses"`. Codex has no such field
    // and warns about it on every start; the supported spelling is `wire_api`.
    if managed_destination || custom.get("api").and_then(Item::as_str) == Some("openai-responses") {
        custom.remove("api");
    }
    if managed_destination || custom.get("wire_api").is_none() {
        custom.insert("wire_api", toml_edit::value("responses"));
    }
    Ok(())
}

/// Move the managed provider from the environment form `merge` leaves it in
/// to the requested key binding.
fn apply_key_binding(doc: &mut DocumentMut, binding: KeyBinding<'_>) -> Result<(), AppError> {
    let KeyBinding::Inline(key) = binding else {
        return Ok(());
    };
    let custom = doc
        .get_mut("model_providers")
        .and_then(|providers| providers.get_mut(MANAGED_PROVIDER))
        .and_then(Item::as_table_like_mut)
        .ok_or_else(|| AppError::Toml("Codex custom provider 缺失".into()))?;
    custom.remove("env_key");
    custom.insert(INLINE_KEY_FIELD, toml_edit::value(key));
    Ok(())
}

fn edited_codex_contents(
    previous: Option<&[u8]>,
    base_url: &str,
    model: Option<&str>,
    binding: KeyBinding<'_>,
) -> Result<Vec<u8>, AppError> {
    let raw = std::str::from_utf8(previous.unwrap_or_default())
        .map_err(|_| AppError::Toml("现有 Codex 配置不是 UTF-8，已停止写入".into()))?;
    let mut doc = if raw.trim().is_empty() {
        DocumentMut::new()
    } else {
        raw.parse::<DocumentMut>()
            .map_err(|_| AppError::Toml("现有 Codex 配置损坏，已停止写入以免丢失安全规则".into()))?
    };
    merge_codex_managed_fields(&mut doc, base_url, model)?;
    apply_key_binding(&mut doc, binding)?;
    let text = doc.to_string();
    let check = text
        .parse::<DocumentMut>()
        .map_err(|_| AppError::Toml("Codex 配置序列化校验失败，已停止保存".into()))?;
    let custom = custom_provider(&check)
        .ok_or_else(|| AppError::Toml("Codex custom provider 缺失".into()))?;
    let env_key = custom.get("env_key").and_then(Item::as_str);
    let inline_key = custom.get(INLINE_KEY_FIELD).and_then(Item::as_str);
    // Exactly one key source, bound to the URL written in this same document.
    let key_bound = match binding {
        KeyBinding::Environment => env_key == Some(LEGACY_ENV_KEY) && inline_key.is_none(),
        KeyBinding::Inline(key) => env_key.is_none() && inline_key == Some(key),
    };
    let profile = active_profile(&check)?;
    let effective_model = profile
        .and_then(|p| p.get("model"))
        .or_else(|| check.get("model"));
    if selected_provider(&check)? != MANAGED_PROVIDER
        || check.get("model_provider").and_then(Item::as_str) != Some(MANAGED_PROVIDER)
        || model
            .map(str::trim)
            .filter(|m| !m.is_empty())
            .is_some_and(|m| effective_model.and_then(Item::as_str) != Some(m))
        || custom.get("base_url").and_then(Item::as_str) != Some(base_url)
        || !key_bound
    {
        return Err(AppError::Toml(
            "Codex URL 与密钥未能在同一配置中绑定，已停止保存".into(),
        ));
    }
    Ok(text.into_bytes())
}

#[cfg_attr(not(test), allow(dead_code))]
fn write_codex_config_at(path: &Path, base_url: &str, model: Option<&str>) -> Result<(), AppError> {
    crate::safe_fs::update_file(path, |previous| {
        edited_codex_contents(previous, base_url, model, KeyBinding::Environment)
    })
}

#[derive(Debug, Clone)]
struct EnvironmentSnapshot {
    #[cfg(all(target_os = "windows", not(test)))]
    registry_value: Option<String>,
    process_value: Option<std::ffi::OsString>,
}

impl EnvironmentSnapshot {
    fn capture(name: &str) -> Result<Self, AppError> {
        #[cfg(all(target_os = "windows", not(test)))]
        {
            use winreg::{enums::HKEY_CURRENT_USER, RegKey};
            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            let registry_value = match hkcu.open_subkey("Environment") {
                Ok(env) => match env.get_value::<String, _>(name) {
                    Ok(val) => Some(val),
                    Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
                    Err(err) => return Err(AppError::Registry(err.to_string())),
                },
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
                Err(err) => return Err(AppError::Registry(err.to_string())),
            };
            let process_value = std::env::var_os(name);
            Ok(Self {
                registry_value,
                process_value,
            })
        }
        #[cfg(any(not(target_os = "windows"), test))]
        {
            let process_value = std::env::var_os(name);
            Ok(Self { process_value })
        }
    }

    fn restore(self, name: &str) -> Result<(), AppError> {
        #[cfg(all(target_os = "windows", not(test)))]
        {
            use winreg::{enums::HKEY_CURRENT_USER, RegKey};
            let hkcu = RegKey::predef(HKEY_CURRENT_USER);
            if let Some(ref reg_val) = self.registry_value {
                let (env, _) = hkcu
                    .create_subkey("Environment")
                    .map_err(|e| AppError::Registry(e.to_string()))?;
                env.set_value(name, reg_val)
                    .map_err(|e| AppError::Registry(e.to_string()))?;
            } else {
                match hkcu.open_subkey_with_flags("Environment", winreg::enums::KEY_SET_VALUE) {
                    Ok(env) => {
                        if let Err(error) = env.delete_value(name) {
                            if error.kind() != std::io::ErrorKind::NotFound {
                                return Err(AppError::Registry(error.to_string()));
                            }
                        }
                    }
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => return Err(AppError::Registry(error.to_string())),
                }
            }
            verify_registry_env(name, self.registry_value.as_deref())?;
            if let Some(proc_val) = self.process_value {
                std::env::set_var(name, proc_val);
            } else {
                std::env::remove_var(name);
            }
            broadcast_environment_change();
            Ok(())
        }
        #[cfg(any(not(target_os = "windows"), test))]
        {
            if let Some(proc_val) = self.process_value {
                std::env::set_var(name, proc_val);
            } else {
                std::env::remove_var(name);
            }
            Ok(())
        }
    }
}

#[cfg(all(target_os = "windows", not(test)))]
fn broadcast_environment_change() {
    use std::ffi::c_void;
    const HWND_BROADCAST: *mut c_void = 0xffff as *mut c_void;
    const WM_SETTINGCHANGE: u32 = 0x001A;
    const SMTO_ABORTIFHUNG: u32 = 0x0002;

    #[link(name = "user32")]
    unsafe extern "system" {
        fn SendMessageTimeoutW(
            hwnd: *mut c_void,
            msg: u32,
            wparam: usize,
            lparam: isize,
            flags: u32,
            timeout: u32,
            result: *mut usize,
        ) -> isize;
    }

    let env_str: Vec<u16> = "Environment\0".encode_utf16().collect();
    let mut result: usize = 0;
    unsafe {
        let ret = SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            0,
            env_str.as_ptr() as isize,
            SMTO_ABORTIFHUNG,
            2000,
            &mut result,
        );
        if ret == 0 {
            log::warn!("WM_SETTINGCHANGE 广播通知未完成或超时（尽力通知）");
        }
    }
}

fn write_codex_environment(name: &str, key: &str) -> Result<(), AppError> {
    if name.contains('\0') || key.contains('\0') {
        return Err(AppError::Other("环境变量名称或值包含 NUL".into()));
    }
    if key.is_empty() {
        delete_registry_env(name)
    } else {
        write_registry_env(name, key)
    }
}

fn combine_transaction_errors(
    primary: AppError,
    file_rollback: Result<(), AppError>,
    env_rollback: Result<(), AppError>,
) -> AppError {
    let file_err = file_rollback.err().map(Box::new);
    let env_err = env_rollback.err().map(Box::new);
    if file_err.is_none() && env_err.is_none() {
        primary
    } else {
        AppError::Transaction {
            primary: Box::new(primary),
            file_rollback: file_err,
            environment_rollback: env_err,
        }
    }
}

pub fn set_codex_config(
    url: String,
    api_key: String,
    model: Option<String>,
) -> Result<(), AppError> {
    set_codex_config_inner(url, api_key, model, None)
}

pub(crate) fn set_codex_config_at_generation(
    url: String,
    api_key: String,
    model: Option<String>,
    generation: u64,
) -> Result<(), AppError> {
    set_codex_config_inner(url, api_key, model, Some(generation))
}

fn set_codex_config_inner(
    url: String,
    api_key: String,
    model: Option<String>,
    generation: Option<u64>,
) -> Result<(), AppError> {
    let binding = KeyBinding::for_platform(api_key.trim());
    save_codex_config(&url, &api_key, model.as_deref(), generation, binding)
}

fn save_codex_config(
    url: &str,
    api_key: &str,
    model: Option<&str>,
    generation: Option<u64>,
    binding: KeyBinding<'_>,
) -> Result<(), AppError> {
    let uses_environment = matches!(binding, KeyBinding::Environment);
    let url = url.trim();
    // Clearing a preset key goes through reset so the original session can be restored.
    if api_key.trim().is_empty() && managed_url(url) {
        return Err(AppError::Other("请先提供 API 密钥".into()));
    }
    if api_key.contains('\0') {
        return Err(AppError::Other("API Key 不允许包含 NUL".into()));
    }
    if model.is_some_and(is_claude_model) {
        return Err(AppError::Other(CLAUDE_MODEL_REJECTED.into()));
    }
    crate::credential_policy::validate_key_destination(
        api_key,
        url,
        &crate::credential_policy::default_managed_origins(),
        crate::credential_policy::loopback_http_allowed(),
    )
    .map_err(|error| AppError::Other(error.to_string()))?;
    let default_model = managed_url(url).then_some(crate::auth::DEFAULT_CODEX_MODEL);
    let model = model
        .map(str::trim)
        .filter(|m| !m.is_empty())
        .or(default_model);
    let normalized = url.trim_end_matches('/');
    let base_url = if normalized.ends_with("/v1") {
        normalized.to_string()
    } else {
        format!("{normalized}/v1")
    };
    let path = codex_config_path()?;

    let operation = || {
        crate::safe_fs::with_file_lock(&path, || {
            let mut capture = crate::reset::CaptureReceipt::new("Codex / ChatGPT");
            if let Err(error) = crate::reset::capture_file_locked(&mut capture, &path) {
                return Err(crate::reset::rollback_capture_locked(capture, error));
            }
            // The macOS login record keeps the original GUI value in Keychain.
            #[cfg(any(not(target_os = "macos"), test))]
            if uses_environment {
                if let Err(error) = crate::reset::capture_environment(&mut capture, LEGACY_ENV_KEY)
                {
                    return Err(crate::reset::rollback_capture_locked(capture, error));
                }
            }
            let prepared = (|| {
                let previous_file = crate::safe_fs::read_optional_no_recovery_locked(&path)?;
                let previous_env = uses_environment
                    .then(|| EnvironmentSnapshot::capture(LEGACY_ENV_KEY))
                    .transpose()?;
                let expected =
                    edited_codex_contents(previous_file.as_deref(), &base_url, model, binding)?;
                Ok::<_, AppError>((previous_file, previous_env, expected))
            })();
            let (previous_file, previous_env, expected) = match prepared {
                Ok(prepared) => prepared,
                Err(error) => {
                    return Err(crate::reset::rollback_capture_locked(capture, error));
                }
            };

            #[cfg(all(target_os = "macos", not(test)))]
            let mut login_change = None;
            let result = (|| {
                crate::safe_fs::replace_with_backup_locked(
                    &path,
                    previous_file.as_deref(),
                    &expected,
                )?;

                let stored_key = if uses_environment {
                    #[cfg(all(target_os = "macos", not(test)))]
                    {
                        login_change = Some(crate::codex_login::Change::install(
                            &crate::codex_login::home()?,
                            &std::env::current_exe()?,
                            &base_url,
                            api_key.trim(),
                        )?);
                    }
                    write_codex_environment(LEGACY_ENV_KEY, api_key.trim())?;
                    let stored = read_registry_env(LEGACY_ENV_KEY)?;
                    let expected_process = (!api_key.trim().is_empty())
                        .then(|| std::ffi::OsString::from(api_key.trim()));
                    // Uninstalling on macOS restores the pre-existing GUI variable.
                    let restored =
                        cfg!(all(target_os = "macos", not(test))) && api_key.trim().is_empty();
                    if (!restored && stored != api_key.trim())
                        || std::env::var_os(LEGACY_ENV_KEY) != expected_process
                    {
                        return Err(AppError::Other("Codex 环境变量写后验证失败".into()));
                    }
                    stored
                } else {
                    String::new()
                };

                // Re-open the config after changing the credentials too. A
                // concurrent edit during Keychain/registry writes must fail
                // the transaction, even for a manually entered provider.
                verify_saved_config(
                    &path,
                    &expected,
                    &base_url,
                    model,
                    api_key.trim(),
                    stored_key,
                )?;

                // Record the file write hash for intelligent reset
                crate::reset::record_file_write("Codex / ChatGPT", &path, &expected)?;

                Ok(())
            })();

            if let Err(primary) = result {
                let file_rollback =
                    crate::safe_fs::restore_optional_locked(&path, previous_file.as_deref());
                let env_rollback = previous_env.map_or(Ok(()), |env| env.restore(LEGACY_ENV_KEY));
                #[cfg(all(target_os = "macos", not(test)))]
                let env_rollback = login_change
                    .take()
                    .map_or(Ok(()), |change| change.rollback())
                    .and(env_rollback);
                let error = combine_transaction_errors(primary, file_rollback, env_rollback);
                return Err(crate::reset::rollback_capture_locked(capture, error));
            }
            #[cfg(all(target_os = "macos", not(test)))]
            if let Some(change) = login_change {
                change.commit();
            }
            Ok(())
        })
    };
    if let Some(generation) = generation {
        crate::reset::with_config_write_at_generation(generation, operation)
    } else {
        crate::reset::with_config_write(operation)
    }
}

fn verify_saved_config(
    path: &Path,
    expected: &[u8],
    url: &str,
    model: Option<&str>,
    key: &str,
    stored_key: String,
) -> Result<(), AppError> {
    crate::safe_fs::verify_written(path, expected)?;
    let invalid =
        || AppError::Other("Codex 实际生效的节点、模型或密钥与本次配置不一致，已停止保存".into());
    let raw = std::str::from_utf8(expected).map_err(|_| invalid())?;
    let doc = raw.parse::<DocumentMut>().map_err(|_| invalid())?;
    let provider = custom_provider(&doc).ok_or_else(invalid)?;
    let config = parse_codex_content(raw, "", true, stored_key, false, None);
    if (managed_url(url)
        && (doc.get("profile").is_some()
            || provider.get("wire_api").and_then(Item::as_str) != Some("responses")))
        || provider.get("base_url").and_then(Item::as_str) != Some(url)
        || model.is_some_and(|model| config.model != model)
        || (!key.is_empty() && config.api_key != key)
        || config.base_url.is_empty()
    {
        return Err(invalid());
    }
    Ok(())
}

#[cfg(any(target_os = "windows", test))]
fn checked_environment_read(value: std::io::Result<String>) -> Result<String, AppError> {
    match value {
        Ok(value) => Ok(value),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(AppError::Registry(error.to_string())),
    }
}

#[cfg(all(target_os = "windows", not(test)))]
pub fn read_registry_env(name: &str) -> Result<String, AppError> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let env = match hkcu.open_subkey("Environment") {
        Ok(env) => env,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(String::new()),
        Err(error) => return Err(AppError::Registry(error.to_string())),
    };
    checked_environment_read(env.get_value(name))
}

#[cfg(all(target_os = "windows", not(test)))]
pub fn read_registry_env_optional(name: &str) -> Result<Option<String>, AppError> {
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let env = match hkcu.open_subkey("Environment") {
        Ok(env) => env,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(AppError::Registry(error.to_string())),
    };
    match env.get_value::<String, _>(name) {
        Ok(value) => Ok(Some(value)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(AppError::Registry(error.to_string())),
    }
}

#[cfg(all(target_os = "macos", not(test)))]
pub fn read_registry_env(name: &str) -> Result<String, AppError> {
    debug_assert_eq!(name, LEGACY_ENV_KEY);
    crate::codex_login::current()
}

#[cfg(any(not(any(target_os = "windows", target_os = "macos")), test))]
pub fn read_registry_env(name: &str) -> Result<String, AppError> {
    match std::env::var(name) {
        Ok(value) => Ok(value),
        Err(std::env::VarError::NotPresent) => Ok(String::new()),
        Err(std::env::VarError::NotUnicode(_)) => {
            Err(AppError::Registry("旧 Codex 环境凭据不是有效 UTF-8".into()))
        }
    }
}

#[cfg(all(target_os = "windows", not(test)))]
fn verify_registry_env(name: &str, expected: Option<&str>) -> Result<(), AppError> {
    if read_registry_env_optional(name)?.as_deref() != expected {
        return Err(AppError::Registry("Codex 用户环境变量写后验证失败".into()));
    }
    Ok(())
}

#[cfg(all(target_os = "windows", not(test)))]
pub fn write_registry_env(name: &str, value: &str) -> Result<(), AppError> {
    if name.contains('\0') || value.contains('\0') {
        return Err(AppError::Other("环境变量名称或值包含 NUL".into()));
    }
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let (env, _) = hkcu
        .create_subkey("Environment")
        .map_err(|e| AppError::Registry(e.to_string()))?;
    env.set_value(name, &value.to_string())
        .map_err(|e| AppError::Registry(e.to_string()))?;
    verify_registry_env(name, Some(value))?;
    std::env::set_var(name, value);
    broadcast_environment_change();
    Ok(())
}

#[cfg(any(not(target_os = "windows"), test))]
pub fn write_registry_env(name: &str, value: &str) -> Result<(), AppError> {
    if name.contains('\0') || value.contains('\0') {
        return Err(AppError::Other("环境变量名称或值包含 NUL".into()));
    }
    std::env::set_var(name, value);
    Ok(())
}

#[cfg(all(target_os = "windows", not(test)))]
pub fn delete_registry_env(name: &str) -> Result<(), AppError> {
    if name.contains('\0') {
        return Err(AppError::Other("环境变量名称包含 NUL".into()));
    }
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    match hkcu.open_subkey_with_flags("Environment", winreg::enums::KEY_SET_VALUE) {
        Ok(env) => {
            if let Err(error) = env.delete_value(name) {
                if error.kind() != std::io::ErrorKind::NotFound {
                    return Err(AppError::Registry(error.to_string()));
                }
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(AppError::Registry(error.to_string())),
    }
    verify_registry_env(name, None)?;
    std::env::remove_var(name);
    broadcast_environment_change();
    Ok(())
}

#[cfg(any(not(target_os = "windows"), test))]
pub fn delete_registry_env(name: &str) -> Result<(), AppError> {
    if name.contains('\0') {
        return Err(AppError::Other("环境变量名称包含 NUL".into()));
    }
    std::env::remove_var(name);
    Ok(())
}

// Tests exercise the platform binding and transaction without mutating HKCU.
#[cfg(all(test, target_os = "windows"))]
pub fn read_registry_env_optional(name: &str) -> Result<Option<String>, AppError> {
    Ok(std::env::var(name).ok())
}

#[cfg(test)]
mod tests {
    use super::*;

    static CONFIG_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    #[test]
    fn manual_provider_verification_rereads_after_credentials_change() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let url = "https://example.com/v1";
        let initial = b"profile='work'\nmodel_provider='custom'\n[profiles.work]\nmodel='old'";
        let expected = edited_codex_contents(
            Some(initial),
            url,
            Some("new-model"),
            KeyBinding::Environment,
        )
        .unwrap();
        let verify = |stored: &str| {
            verify_saved_config(
                &path,
                &expected,
                url,
                Some("new-model"),
                "fake-key",
                stored.into(),
            )
        };
        std::fs::write(&path, &expected).unwrap();
        verify("fake-key").unwrap();
        let error = verify("wrong-key").unwrap_err().to_string();
        assert!(!error.contains("fake-key") && !error.contains("wrong-key"));
        std::fs::write(&path, initial).unwrap();
        assert!(matches!(
            verify("fake-key"),
            Err(AppError::FileVerification { .. })
        ));
        std::fs::remove_file(&path).unwrap();
        std::fs::write(crate::safe_fs::backup_path(&path), &expected).unwrap();
        assert!(matches!(
            verify("fake-key"),
            Err(AppError::FileVerification { .. })
        ));
        assert!(!path.exists());
    }

    #[test]
    fn bob_relay_fresh_empty_and_legacy_installs_use_the_same_request_settings() {
        let _guard = CONFIG_TEST_LOCK.lock().unwrap();
        let key = "fake-managed-relay-new";
        crate::credential_policy::register_managed_key(key);
        exercise_relay_saves("windows", key, KeyBinding::Environment);
        exercise_relay_saves("macos", key, KeyBinding::Environment);
    }

    fn exercise_relay_saves(platform: &str, key: &str, binding: KeyBinding<'_>) {
        let path = codex_config_path().unwrap();
        let backup = crate::safe_fs::backup_path(&path);
        let before = EnvironmentSnapshot::capture(LEGACY_ENV_KEY).unwrap();
        let legacy = r#"profile="old"
model_provider="openai"
model="old"
[profiles.old]
sandbox_mode="read-only"
model_provider="old"
[model_providers.openai]
name="old"
base_url="https://old.example"
[model_providers.old]
wire_api="chat"
base_url="https://old.example"
[model_providers.header]
name="obsolete"
base_url="https://old.example"
env_http_headers={X-Auth="custom_openai_api_key"}
[model_providers.custom]
base_url="https://old.example"
env_key="OTHER_KEY"
query_params={group="old"}
"#;
        for (label, initial) in [
            ("absent", None),
            ("empty", Some("")),
            ("whitespace", Some("  \n")),
            ("backup_only", None),
            ("legacy", Some(legacy)),
            ("minimal", Some("model_providers = { other = { name = 'preserved' }, unnamed = { base_url = 'https://example.invalid/v1' } }")),
            ("old_inline", Some("model_provider='custom'\n[model_providers.custom]\nbase_url='https://old.example/v1'\nexperimental_bearer_token='fake-old-token'\nwire_api='chat'")),
            ("stale_headers", Some("model_provider='custom'\n[model_providers.custom]\nbase_url='https://bob-api.com/v1'\nenv_key='OTHER_KEY'\nenv_http_headers={X-Group='OLD_GROUP'}\nquery_params={group='old'}\nsupports_websockets=true")),
            ("dangling", Some("profile='missing'")),
            ("gateway", Some("model_catalog_json='missing.json'\n[model_providers.amazon-bedrock-runtime]\nname='old'\n[model_providers.gcp]\nname='old'\n[model_providers.custom]\ngateway_oauth={client_id='old'}\nmodel_catalog_url='https://old.example/catalog'\nusage_url='https://old.example/usage'\ncredential_file='old.json'\naws={profile='old'}")),
        ] {
            let directory = tempfile::tempdir().unwrap();
            crate::reset::with_test_state_path(&directory.path().join("state.json"), || {
                if path.exists() {
                    std::fs::remove_file(&path).unwrap();
                }
                if backup.exists() {
                    std::fs::remove_file(&backup).unwrap();
                }
                if let Some(raw) = initial {
                    std::fs::write(&path, raw).unwrap();
                }
                if label == "backup_only" {
                    std::fs::write(&backup, "[broken backup").unwrap();
                }
                std::env::set_var(LEGACY_ENV_KEY, "fake-stale");
                assert_eq!(
                    legacy_key_for_content(initial.unwrap_or_default(), |_| panic!(
                        "must not read an unrelated key"
                    ))
                    .unwrap(),
                    ""
                );
                save_codex_config(crate::auth::MODEL_GATEWAY, key, None, None, binding).unwrap();
                let endpoint = "https://api.bob-api.com/v1";
                let raw = std::fs::read_to_string(&path).unwrap();
                let doc = raw.parse::<DocumentMut>().unwrap();
                let custom = &doc["model_providers"]["custom"];
                assert_eq!(custom["env_key"].as_str(), Some(LEGACY_ENV_KEY));
                assert!(custom.get(INLINE_KEY_FIELD).is_none());
                assert!(!raw.contains(key));
                if platform == "macos" {
                    crate::codex_login::simulate_login(directory.path(), &path, endpoint, key);
                    #[cfg(unix)]
                    {
                        use std::os::unix::fs::PermissionsExt;
                        assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o077, 0);
                    }
                }
                assert!(!raw.contains("fake-old-token"));
                assert_eq!(
                    doc["model"].as_str(),
                    Some(crate::auth::DEFAULT_CODEX_MODEL)
                );
                assert_eq!(doc["model_provider"].as_str(), Some("custom"));
                assert_eq!(
                    doc["model_providers"]["custom"]["base_url"].as_str(),
                    Some(endpoint)
                );
                assert!(doc.get("profile").is_none());
                assert!(doc.get("model_catalog_json").is_none());
                assert!(matches_login_target(raw.as_bytes(), endpoint));
                assert!(!matches_login_target(raw.as_bytes(), "https://bob-api.com/v1"));
                assert!(!raw.contains("old.example"));
                assert!(!raw.contains("OLD_GROUP"));
                if label == "legacy" {
                    assert_eq!(doc["sandbox_mode"].as_str(), Some("read-only"));
                }
                if let Some(raw) = initial {
                    assert_eq!(std::fs::read_to_string(&backup).unwrap(), raw);
                }
                if label == "backup_only" {
                    assert_eq!(std::fs::read_to_string(&backup).unwrap(), "[broken backup");
                }
                let stored = legacy_key_for_content(&raw, read_registry_env).unwrap();
                let parsed = parse_codex_content(&raw, "", true, stored, true, None);
                assert_eq!(parsed.api_key, key);
                assert_eq!(parsed.base_url, "https://api.bob-api.com/");
                assert_eq!(parsed.model, crate::auth::DEFAULT_CODEX_MODEL);
                assert!(verify_saved_config(
                    &path,
                    raw.as_bytes(),
                    endpoint,
                    Some("wrong"),
                    key,
                    key.into()
                )
                .is_err());
                println!(
                    "relay-fixture {platform} {label} {}",
                    serde_json::to_string(&raw).unwrap()
                );
                crate::reset::restore_client_for_test("Codex / ChatGPT").unwrap();
                assert_eq!(std::fs::read_to_string(&path).ok().as_deref(), initial);
            });
        }
        before.restore(LEGACY_ENV_KEY).unwrap();
    }

    #[test]
    fn managed_keys_can_only_be_cleared_by_reset() {
        for url in [
            "https://api.bob-api.com/",
            "https://bob-api.com/",
            "https://taijiai.online/v1",
        ] {
            let err = set_codex_config(url.into(), "  ".into(), None).unwrap_err();
            assert!(err.to_string().contains("请先提供 API 密钥"));
        }
    }

    #[test]
    fn preset_saves_clean_taijiai_without_authorizing_account_keys() {
        let _guard = CONFIG_TEST_LOCK.lock().unwrap();
        let url = "https://taijiai.online/v1";
        let key = "fake-manual-taijiai";
        let account = "fake-managed-taijiai";
        crate::credential_policy::register_managed_key(account);
        assert!(crate::credential_policy::confirm_key_destination(account, url).is_err());
        assert!(save_codex_config(url, account, None, None, KeyBinding::Environment).is_err());
        assert!(save_codex_config(url, key, None, None, KeyBinding::Environment).is_err());
        crate::credential_policy::confirm_key_destination(key, url).unwrap();

        let directory = tempfile::tempdir().unwrap();
        crate::reset::with_test_state_path(&directory.path().join("state.json"), || {
            let path = codex_config_path().unwrap();
            let before = EnvironmentSnapshot::capture(LEGACY_ENV_KEY).unwrap();
            let previous = std::fs::read(&path).ok();
            let original = "model_catalog_json='old.json'
[model_providers.custom]
http_headers={X='old'}
";
            std::fs::write(&path, original).unwrap();
            save_codex_config(url, key, None, None, KeyBinding::Environment).unwrap();
            let raw = std::fs::read_to_string(&path).unwrap();
            assert!(matches_login_target(raw.as_bytes(), url));
            assert!(!raw.contains("old"));
            assert_eq!(
                get_codex_config().unwrap().model,
                crate::auth::DEFAULT_CODEX_MODEL
            );
            crate::reset::restore_client_for_test("Codex / ChatGPT").unwrap();
            assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
            crate::safe_fs::restore_optional_locked(&path, previous.as_deref()).unwrap();
            before.restore(LEGACY_ENV_KEY).unwrap();
        });
    }

    #[test]
    fn bob_relay_switch_replaces_foreign_binding_and_request_parameters() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let previous = r#"
model_provider = "custom"
model = "old-model"
approval_policy = "untrusted"
[model_providers.custom]
name = "Old relay"
base_url = "https://api.kunkunapi.top"
env_key = "OTHER_RELAY_KEY"
wire_api = "chat"
api = "old"
requires_openai_auth = true
experimental_bearer_token = "fake-old"
query_params = { group = "old" }
http_headers = { X-Group = "old" }
env_http_headers = { X-Group = "OLD_GROUP" }
[mcp_servers.editor]
command = "editor"
"#;
        std::fs::write(&path, previous).unwrap();
        write_codex_config_at(&path, "https://bob-api.com/v1", Some("new-model")).unwrap();
        assert_eq!(
            std::fs::read_to_string(path.with_extension("toml.bak")).unwrap(),
            previous
        );
        let saved = std::fs::read_to_string(path).unwrap();
        let doc = saved.parse::<DocumentMut>().unwrap();
        let custom = &doc["model_providers"]["custom"];
        assert_eq!(custom["base_url"].as_str(), Some("https://bob-api.com/v1"));
        assert_eq!(custom["wire_api"].as_str(), Some("responses"));
        assert_eq!(custom["env_key"].as_str(), Some(LEGACY_ENV_KEY));
        for field in [
            "api",
            "requires_openai_auth",
            INLINE_KEY_FIELD,
            "query_params",
            "http_headers",
            "env_http_headers",
        ] {
            assert!(custom.get(field).is_none(), "{field}");
        }
        assert_eq!(doc["approval_policy"].as_str(), Some("untrusted"));
        assert_eq!(
            doc["mcp_servers"]["editor"]["command"].as_str(),
            Some("editor")
        );
        assert_eq!(doc["model"].as_str(), Some("new-model"));
        assert!(!saved.contains("kunkunapi"));
        let again = edited_codex_contents(
            Some(saved.as_bytes()),
            "https://bob-api.com/v1",
            Some("new-model"),
            KeyBinding::Environment,
        )
        .unwrap();
        assert_eq!(again, saved.as_bytes());
    }

    #[test]
    fn bob_relay_switch_handles_inline_tables_without_relaxing_other_destinations() {
        let raw = br#"profile = "work"
profiles = { work = { model_provider = "other", model = "old", approval_policy = "untrusted" } }
model_providers = { custom = { base_url = "https://old.example", query_params = { group = "old" } }, other = { name = "preserved" } }
"#;
        assert!(edited_codex_contents(
            Some(raw),
            "https://bob-api.com.example/v1",
            Some("new"),
            KeyBinding::Environment
        )
        .is_err());
        let bytes = edited_codex_contents(
            Some(raw),
            "https://bob-api.com/v1",
            Some("new"),
            KeyBinding::Environment,
        )
        .unwrap();
        let doc = std::str::from_utf8(&bytes)
            .unwrap()
            .parse::<DocumentMut>()
            .unwrap();
        assert_eq!(selected_provider(&doc).unwrap(), MANAGED_PROVIDER);
        assert!(doc.get("profile").is_none());
        assert_eq!(doc["approval_policy"].as_str(), Some("untrusted"));
        assert_eq!(doc["model"].as_str(), Some("new"));
        assert_eq!(
            doc["profiles"]["work"]["approval_policy"].as_str(),
            Some("untrusted")
        );
        assert_eq!(
            doc["model_providers"]["other"]["name"].as_str(),
            Some("preserved")
        );
        assert!(custom_provider(&doc).unwrap().get("query_params").is_none());
    }

    #[test]
    fn bob_relay_switch_aligns_the_active_profile_and_preserves_other_profiles() {
        for selection in ["model_provider = 'old'", ""] {
            let raw = format!(
                r#"
profile = "work"
model_provider = "old"
[profiles.work]
{selection}
model = "old-model"
model_context_window = 1000
model_reasoning_effort = "high"
model_verbosity = "low"
sandbox_mode = "read-only"
[profiles.other]
model_provider = "old"
model = "keep-me"
[model_providers.old]
base_url = "https://old.example"
env_key = "OTHER_RELAY_KEY"
"#
            );
            let bytes = edited_codex_contents(
                Some(raw.as_bytes()),
                "https://bob-api.com/v1",
                Some("new-model"),
                KeyBinding::Inline("fake-new"),
            )
            .unwrap();
            let saved = std::str::from_utf8(&bytes).unwrap();
            let doc = saved.parse::<DocumentMut>().unwrap();
            assert_eq!(selected_provider(&doc).unwrap(), MANAGED_PROVIDER);
            let parsed = parse_codex_content(saved, "", true, String::new(), true, None);
            assert_eq!(parsed.base_url, "https://bob-api.com/");
            assert_eq!(parsed.api_key, "fake-new");
            assert_eq!(parsed.model, "new-model");
            assert!(doc.get("profile").is_none());
            assert_eq!(doc["sandbox_mode"].as_str(), Some("read-only"));
            for key in ["model_reasoning_effort", "model_verbosity"] {
                assert!(doc.get(key).is_none());
                assert!(doc["profiles"]["work"].get(key).is_some());
            }
            assert_eq!(
                doc["profiles"]["work"][CONTEXT_WINDOW_KEY].as_integer(),
                Some(1000)
            );
            assert_eq!(
                doc["profiles"]["work"]["sandbox_mode"].as_str(),
                Some("read-only")
            );
            assert_eq!(doc["profiles"]["other"]["model"].as_str(), Some("keep-me"));
            assert_eq!(
                doc["model_providers"]["old"]["env_key"].as_str(),
                Some("OTHER_RELAY_KEY")
            );
        }
    }

    #[test]
    fn managed_pair_commits_together_and_preserves_security_configuration() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let previous = r#"
model = "old-model"
profile = "team"
approval_policy = "untrusted"
[sandbox_workspace_write]
network_access = false
[profiles.team]
model_provider = "custom"
model = "team-model"
[model_providers.custom]
base_url = "https://old.example/v1"
env_key = "CUSTOM_OPENAI_API_KEY"
unknown_policy = { keep = true }
[model_providers.other]
base_url = "https://other.example/v1"
env_key = "OTHER_PROVIDER_KEY"
"#;
        std::fs::write(&path, previous).unwrap();
        write_codex_config_at(&path, "https://new.example/v1", Some("new-model")).unwrap();
        let current = std::fs::read_to_string(&path).unwrap();
        let doc = current.parse::<DocumentMut>().unwrap();
        let provider = custom_provider(&doc).unwrap();
        assert_eq!(
            provider.get("base_url").and_then(Item::as_str),
            Some("https://new.example/v1")
        );
        assert_eq!(
            provider.get("env_key").and_then(Item::as_str),
            Some(LEGACY_ENV_KEY)
        );
        assert!(provider.get("experimental_bearer_token").is_none());
        assert_eq!(doc["profile"].as_str(), Some("team"));
        assert_eq!(
            doc["profiles"]["team"]["model_provider"].as_str(),
            Some("custom")
        );
        assert_eq!(
            doc["sandbox_workspace_write"]["network_access"].as_bool(),
            Some(false)
        );
        assert_eq!(doc["approval_policy"].as_str(), Some("untrusted"));
        assert_eq!(
            doc["model_providers"]["custom"]["unknown_policy"]["keep"].as_bool(),
            Some(true)
        );
        assert_eq!(
            doc["model_providers"]["other"]["env_key"].as_str(),
            Some("OTHER_PROVIDER_KEY")
        );
        assert_eq!(
            std::fs::read_to_string(path.with_extension("toml.bak")).unwrap(),
            previous
        );
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(
                std::fs::metadata(&path).unwrap().permissions().mode() & 0o777,
                0o600
            );
        }
    }

    #[test]
    fn failed_atomic_update_keeps_the_previous_url_and_key_pair() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let previous = b"model_provider='custom'\n[model_providers.custom]\nbase_url='https://old.example/v1'\nenv_key='CUSTOM_OPENAI_API_KEY'\n";
        std::fs::write(&path, previous).unwrap();
        // Force the real backup write to fail before replacing the target.
        std::fs::create_dir(path.with_extension("toml.bak")).unwrap();
        assert!(write_codex_config_at(&path, "https://new.example/v1", None).is_err());
        assert_eq!(std::fs::read(&path).unwrap(), previous);
        let parsed = parse_codex_content(
            std::str::from_utf8(previous).unwrap(),
            "",
            true,
            "test-env-key".into(),
            false,
            None,
        );
        assert_eq!(parsed.base_url, "https://old.example/");
        assert_eq!(parsed.api_key, "test-env-key");
    }

    #[test]
    fn document_edit_removes_conflicting_auth_only_from_managed_provider() {
        let previous = r#"
model_provider = "other"
[model_providers.custom]
base_url = "https://old.example/v1"
env_key = "CUSTOM_OPENAI_API_KEY"
env_key_instructions = "obsolete setup"
requires_openai_auth = true
experimental_bearer_token = "fake-token"
auth = { command = "fake-command", args = ["unchanged elsewhere"] }
http_headers = { Authorization = "fake-old-key", aUtHoRiZaTiOn = "fake-second-key", X-Trace = "keep" }
env_http_headers = { AUTHORIZATION = "OLD_ENV", X-Meta = "KEEP_ENV" }
[model_providers.other]
base_url = "https://other.example/v1"
env_key = "OTHER_KEY"
requires_openai_auth = true
http_headers = { Authorization = "fake-other-key", X-Other = "keep-other" }
"#;
        let original = previous.parse::<DocumentMut>().unwrap();
        let bytes = edited_codex_contents(
            Some(previous.as_bytes()),
            "https://new.example/v1",
            None,
            KeyBinding::Environment,
        )
        .unwrap();
        let doc = std::str::from_utf8(&bytes)
            .unwrap()
            .parse::<DocumentMut>()
            .unwrap();
        let custom = custom_provider(&doc).unwrap();
        for name in [
            "experimental_bearer_token",
            "env_key_instructions",
            "auth",
            "requires_openai_auth",
        ] {
            assert!(custom.get(name).is_none());
        }
        assert_eq!(
            custom.get("env_key").and_then(Item::as_str),
            Some(LEGACY_ENV_KEY)
        );
        for field in ["http_headers", "env_http_headers"] {
            assert!(!custom
                .get(field)
                .unwrap()
                .as_table_like()
                .unwrap()
                .iter()
                .any(|(name, _)| name.eq_ignore_ascii_case("authorization")));
        }
        assert_eq!(
            doc["model_providers"]["custom"]["http_headers"]["X-Trace"].as_str(),
            Some("keep")
        );
        assert_eq!(
            doc["model_providers"]["custom"]["env_http_headers"]["X-Meta"].as_str(),
            Some("KEEP_ENV")
        );
        assert_eq!(
            doc["model_providers"]["other"].to_string(),
            original["model_providers"]["other"].to_string()
        );
    }

    #[test]
    fn inline_provider_forms_keep_unrelated_fields_and_headers() {
        for previous in [
            r#"model_providers = { custom = { base_url = "https://old.example/v1", env_key = "OLD", requires_openai_auth = true, auth = { command = "fake" }, http_headers = { Authorization = "old", X-Keep = "yes" } }, other = { env_key = "OTHER" } }"#,
            r#"model_providers = { other = { env_key = "OTHER" } }"#,
        ] {
            let bytes = edited_codex_contents(
                Some(previous.as_bytes()),
                "https://new.example/v1",
                None,
                KeyBinding::Environment,
            )
            .unwrap();
            let doc = std::str::from_utf8(&bytes)
                .unwrap()
                .parse::<DocumentMut>()
                .unwrap();
            assert_eq!(
                doc["model_providers"]["other"]["env_key"].as_str(),
                Some("OTHER")
            );
            assert_eq!(
                doc["model_providers"]["custom"]["env_key"].as_str(),
                Some(LEGACY_ENV_KEY)
            );
            assert!(doc["model_providers"]["custom"]
                .get("experimental_bearer_token")
                .is_none());
            if previous.contains("X-Keep") {
                assert_eq!(
                    doc["model_providers"]["custom"]["http_headers"]["X-Keep"].as_str(),
                    Some("yes")
                );
            }
        }
    }

    #[test]
    fn known_credential_headers_are_removed_in_all_table_forms() {
        for inline in [false, true] {
            let assignments = [
                "Authorization",
                "Proxy-Authorization",
                "Cookie",
                "X-API-Key",
                "api-key",
                "x-auth-token",
                "X-Access-Token",
            ]
            .iter()
            .map(|name| format!("'{name}' = 'fake-old-credential'"))
            .chain(std::iter::once("X-Trace = 'keep'".into()))
            .collect::<Vec<_>>();
            let raw = if inline {
                format!("model_providers = {{ custom = {{ base_url = 'https://old.example/v1', http_headers = {{ {} }}, env_http_headers = {{ {} }} }}, other = {{ http_headers = {{ Cookie = 'fake-other-cookie' }} }} }}", assignments.join(", "), assignments.join(", "))
            } else {
                format!("[model_providers.custom]\nbase_url='https://old.example/v1'\n[model_providers.custom.http_headers]\n{}\n[model_providers.custom.env_http_headers]\n{}\n[model_providers.other.http_headers]\nCookie='fake-other-cookie'\n", assignments.join("\n"), assignments.join("\n"))
            };
            let bytes = edited_codex_contents(
                Some(raw.as_bytes()),
                "https://new.example/v1",
                None,
                KeyBinding::Environment,
            )
            .unwrap();
            let doc = std::str::from_utf8(&bytes)
                .unwrap()
                .parse::<DocumentMut>()
                .unwrap();
            for field in ["http_headers", "env_http_headers"] {
                let headers = custom_provider(&doc)
                    .unwrap()
                    .get(field)
                    .unwrap()
                    .as_table_like()
                    .unwrap();
                assert_eq!(headers.iter().count(), 1);
                assert_eq!(headers.get("X-Trace").and_then(Item::as_str), Some("keep"));
            }
            assert_eq!(
                doc["model_providers"]["other"]["http_headers"]["Cookie"].as_str(),
                Some("fake-other-cookie")
            );
        }
    }

    #[test]
    fn credential_query_keys_are_removed_and_same_origin_custom_parameters_survive() {
        let raw = r#"
[model_providers.custom]
base_url = "https://new.example:443/v1"
query_params = { api_key = "fake-old", key = "fake-old", token = "fake-old", access_token = "fake-old", auth = "fake-old", signature = "fake-old", region = "keep" }
"#;
        let bytes = edited_codex_contents(
            Some(raw.as_bytes()),
            "https://new.example/v1",
            None,
            KeyBinding::Environment,
        )
        .unwrap();
        let doc = std::str::from_utf8(&bytes)
            .unwrap()
            .parse::<DocumentMut>()
            .unwrap();
        let parameters = custom_provider(&doc)
            .unwrap()
            .get("query_params")
            .unwrap()
            .as_table_like()
            .unwrap();
        assert_eq!(parameters.iter().count(), 1);
        assert_eq!(
            parameters.get("region").and_then(Item::as_str),
            Some("keep")
        );
    }

    #[test]
    fn origin_change_requires_review_of_remaining_custom_query_parameters() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let raw = "model_provider='custom'\n[model_providers.custom]\nbase_url='https://old.example/v1'\nenv_key='CUSTOM_OPENAI_API_KEY'\nquery_params={region='keep',api_key='fake-old-query-key'}";
        std::fs::write(&path, raw).unwrap();
        let error = write_codex_config_at(&path, "https://new.example/v1", None).unwrap_err();
        assert!(error.to_string().contains("query_params"));
        assert_eq!(std::fs::read_to_string(path).unwrap(), raw);
        let credential_only = "[model_providers.custom]\nbase_url='https://old.example/v1'\nquery_params={api_key='fake-old-query-key'}";
        let bytes = edited_codex_contents(
            Some(credential_only.as_bytes()),
            "https://new.example/v1",
            None,
            KeyBinding::Environment,
        )
        .unwrap();
        let doc = std::str::from_utf8(&bytes)
            .unwrap()
            .parse::<DocumentMut>()
            .unwrap();
        assert!(custom_provider(&doc)
            .unwrap()
            .get("query_params")
            .unwrap()
            .as_table_like()
            .unwrap()
            .is_empty());
    }

    #[test]
    fn malformed_provider_or_header_tables_do_not_overwrite_existing_files() {
        for previous in [
            "model_providers = 'not-a-table'",
            "[model_providers]\ncustom = 42",
            "[model_providers.custom]\nhttp_headers = ['not-a-map']",
            "[model_providers.custom]\nenv_http_headers = 'not-a-map'",
            "[invalid toml",
        ] {
            let directory = tempfile::tempdir().unwrap();
            let path = directory.path().join("config.toml");
            std::fs::write(&path, previous).unwrap();
            assert!(write_codex_config_at(&path, "https://new.example/v1", None).is_err());
            assert_eq!(std::fs::read_to_string(path).unwrap(), previous);
        }
    }

    #[test]
    fn legacy_reads_are_limited_to_the_managed_custom_environment_reference() {
        let legacy = "model_provider='custom'\n[model_providers.custom]\nbase_url='https://old.example/v1'\nenv_key='CUSTOM_OPENAI_API_KEY'\n";
        let key = legacy_key_for_content(legacy, |name| {
            assert_eq!(name, LEGACY_ENV_KEY);
            Ok("fake-legacy-key".into())
        })
        .unwrap();
        let parsed = parse_codex_content(legacy, "", true, key, false, None);
        assert_eq!(parsed.api_key, "fake-legacy-key");
        for content in [
            "[model_providers.other]\nenv_key='CUSTOM_OPENAI_API_KEY'",
            "[model_providers.custom]\nenv_key='AN_UNRELATED_SECRET'",
            "[invalid toml",
        ] {
            assert_eq!(
                legacy_key_for_content(content, |_| panic!(
                    "must not read an unrelated environment credential"
                ))
                .unwrap(),
                ""
            );
        }
    }

    #[test]
    fn codex_only_uses_environment_variable_and_ignores_bearer_token() {
        let content = "model_provider='custom'\n[model_providers.custom]\nbase_url='https://old.example/v1'\nenv_key='CUSTOM_OPENAI_API_KEY'\nexperimental_bearer_token='obsolete-bearer'";
        let parsed = parse_codex_content(content, "", true, "valid-env-key".into(), false, None);
        assert_eq!(parsed.base_url, "https://old.example/");
        assert_eq!(parsed.api_key, "valid-env-key");
    }

    #[test]
    fn legacy_read_failure_is_reported_instead_of_becoming_an_empty_key() {
        let content =
            "model_provider='custom'\n[model_providers.custom]\nenv_key='CUSTOM_OPENAI_API_KEY'";
        assert!(legacy_key_for_content(content, |_| Err(AppError::Registry(
            "injected read failure".into()
        )))
        .is_err());
    }

    #[test]
    fn active_other_provider_profile_rejects_save_and_preserves_the_old_pair() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("config.toml");
        let previous = r#"
profile = "other-profile"
model_provider = "custom"
[profiles.other-profile]
model_provider = "other"
model = "other-model"
[model_providers.custom]
base_url = "https://old.example/v1"
env_key = "CUSTOM_OPENAI_API_KEY"
[model_providers.other]
base_url = "https://other.example/v1"
env_key = "OTHER_KEY"
"#;
        std::fs::write(&path, previous).unwrap();
        let error =
            write_codex_config_at(&path, "https://new.example/v1", Some("new-model")).unwrap_err();
        assert!(error.to_string().contains("profile"));
        assert_eq!(std::fs::read_to_string(&path).unwrap(), previous);
        assert_eq!(
            legacy_key_for_content(previous, |_| panic!(
                "other active provider must not read our old global key"
            ))
            .unwrap(),
            ""
        );
    }

    #[test]
    fn managed_active_profile_updates_its_model_override_and_keeps_its_policy() {
        let previous = r#"
profile = "managed"
model_provider = "custom"
[profiles.managed]
model = "old-model"
approval_policy = "untrusted"
sandbox_mode = "read-only"
[profiles.unrelated]
model_provider = "other"
model = "unrelated-model"
"#;
        let original = previous.parse::<DocumentMut>().unwrap();
        let bytes = edited_codex_contents(
            Some(previous.as_bytes()),
            "https://new.example/v1",
            Some("new-model"),
            KeyBinding::Environment,
        )
        .unwrap();
        let doc = std::str::from_utf8(&bytes)
            .unwrap()
            .parse::<DocumentMut>()
            .unwrap();
        assert_eq!(
            doc["profiles"]["managed"]["model"].as_str(),
            Some("new-model")
        );
        assert_eq!(
            doc["profiles"]["managed"]["approval_policy"].as_str(),
            Some("untrusted")
        );
        assert_eq!(
            doc["profiles"]["managed"]["sandbox_mode"].as_str(),
            Some("read-only")
        );
        assert_eq!(
            doc["profiles"]["unrelated"].to_string(),
            original["profiles"]["unrelated"].to_string()
        );
        let parsed = parse_codex_content(
            std::str::from_utf8(&bytes).unwrap(),
            "",
            true,
            String::new(),
            false,
            None,
        );
        assert_eq!(parsed.model, "new-model");
    }

    #[test]
    fn unknown_or_unmanaged_active_profile_overrides_fail_before_write() {
        for previous in [
            "profile = 'missing'",
            "profile = 'other'\nmodel_provider = 'other'\n[profiles.other]\nmodel = 'old-model'",
            "profile = 'broken'\n[profiles]\nbroken = 42",
        ] {
            assert!(edited_codex_contents(
                Some(previous.as_bytes()),
                "https://new.example/v1",
                Some("new-model"),
                KeyBinding::Environment,
            )
            .is_err());
        }
    }

    #[test]
    fn actual_set_codex_config_binds_the_key_the_way_this_platform_delivers_it() {
        let _guard = CONFIG_TEST_LOCK.lock().unwrap();
        let key = "fake-managed-codex-env-key";
        crate::credential_policy::register_managed_key(key);
        let previous = read_registry_env(LEGACY_ENV_KEY).unwrap_or_default();
        set_codex_config(
            "https://bob-api.com/v1/".into(),
            key.into(),
            Some("fake-model".into()),
        )
        .unwrap();
        let content = std::fs::read_to_string(codex_config_path().unwrap()).unwrap();
        let doc = content.parse::<DocumentMut>().unwrap();
        assert_eq!(
            doc["model_providers"]["custom"]["base_url"].as_str(),
            Some("https://bob-api.com/v1")
        );
        let custom = &doc["model_providers"]["custom"];
        if cfg!(any(target_os = "windows", target_os = "macos")) {
            // Both desktop platforms publish a user environment variable.
            assert_eq!(custom["env_key"].as_str(), Some(LEGACY_ENV_KEY));
            assert!(custom.get(INLINE_KEY_FIELD).is_none());
        } else {
            // Linux fallback.
            assert!(custom.get("env_key").is_none());
            assert_eq!(custom[INLINE_KEY_FIELD].as_str(), Some(key));
        }
        assert_eq!(
            read_registry_env(LEGACY_ENV_KEY).unwrap(),
            if cfg!(any(target_os = "windows", target_os = "macos")) {
                key
            } else {
                &previous
            }
        );
        // Whatever the binding, the saved key reads back.
        assert_eq!(get_codex_config().unwrap().api_key, key);

        // Clean up
        if previous.is_empty() {
            let _ = delete_registry_env(LEGACY_ENV_KEY);
        } else {
            let _ = write_registry_env(LEGACY_ENV_KEY, &previous);
        }
    }

    #[test]
    fn unreadable_old_credentials_are_not_treated_as_missing() {
        assert!(checked_environment_read(Err(std::io::Error::from(
            std::io::ErrorKind::PermissionDenied,
        )))
        .is_err());
        assert!(checked_environment_read(Err(std::io::Error::from(
            std::io::ErrorKind::InvalidData,
        )))
        .is_err());
        assert_eq!(
            checked_environment_read(Err(std::io::Error::from(std::io::ErrorKind::NotFound)))
                .unwrap(),
            ""
        );
    }

    #[test]
    fn test_parse_codex_content_empty_string() {
        let cfg = parse_codex_content(
            "",
            "C:/path/config.toml",
            true,
            "test-key".to_string(),
            true,
            None,
        );
        assert_eq!(cfg.config_path, "C:/path/config.toml");
        assert!(cfg.config_exists);
        assert!(cfg.is_installed);
        assert_eq!(cfg.base_url, "");
        assert_eq!(cfg.api_key, "");
        assert_eq!(cfg.model, "");
    }

    #[test]
    fn test_parse_codex_content_whitespace_only() {
        let cfg = parse_codex_content(
            "   \r\n\t  ",
            "C:/path/config.toml",
            true,
            "".to_string(),
            true,
            None,
        );
        assert_eq!(cfg.config_path, "C:/path/config.toml");
        assert!(cfg.config_exists);
        assert_eq!(cfg.base_url, "");
        assert_eq!(cfg.api_key, "");
        assert_eq!(cfg.model, "");
    }

    #[test]
    fn test_parse_codex_content_malformed_toml() {
        let cfg = parse_codex_content(
            "[invalid toml syntax",
            "C:/path/config.toml",
            true,
            "".to_string(),
            true,
            None,
        );
        assert_eq!(cfg.config_path, "C:/path/config.toml");
        assert!(cfg.config_exists);
        assert_eq!(cfg.base_url, "");
        assert_eq!(cfg.model, "");
    }

    #[test]
    fn test_parse_codex_content_valid_toml() {
        let raw = r#"
model = "o3-mini"
model_provider = "custom"

[model_providers.custom]
name = "Custom"
env_key = "CUSTOM_OPENAI_API_KEY"
base_url = "https://api.openai.com/v1"
"#;
        let cfg = parse_codex_content(
            raw,
            "C:/path/config.toml",
            true,
            "test-key".to_string(),
            true,
            None,
        );
        assert_eq!(cfg.model, "o3-mini");
        assert_eq!(cfg.base_url, "https://api.openai.com/");
        assert_eq!(cfg.api_key, "test-key");
    }

    #[test]
    fn inline_binding_stores_the_key_in_the_provider_and_drops_env_key() {
        // A provider written by an older build in the environment form.
        let previous = "model_provider = \"custom\"\n[model_providers.custom]\nbase_url = \"https://old.example/v1\"\nenv_key = \"CUSTOM_OPENAI_API_KEY\"\napi = \"openai-responses\"\n\n[model_providers.other]\nenv_key = \"OTHER_KEY\"\n";
        let bytes = edited_codex_contents(
            Some(previous.as_bytes()),
            "https://new.example/v1",
            Some("new-model"),
            KeyBinding::Inline("sk-inline"),
        )
        .unwrap();
        let text = String::from_utf8(bytes).unwrap();
        let doc: DocumentMut = text.parse().unwrap();
        let custom = &doc["model_providers"]["custom"];
        assert_eq!(
            custom["experimental_bearer_token"].as_str(),
            Some("sk-inline")
        );
        assert!(custom.get("env_key").is_none());
        assert!(custom.get("api").is_none());
        assert_eq!(custom["wire_api"].as_str(), Some("responses"));
        // Another provider's key reference is not ours to touch.
        assert_eq!(
            doc["model_providers"]["other"]["env_key"].as_str(),
            Some("OTHER_KEY")
        );

        // The key is read back from the file, not from the environment.
        let parsed = parse_codex_content(&text, "", true, String::new(), false, None);
        assert_eq!(parsed.api_key, "sk-inline");
        assert_eq!(parsed.base_url, "https://new.example/");
    }

    #[test]
    fn environment_binding_removes_a_previously_inlined_key() {
        let previous = "model_provider = \"custom\"\n[model_providers.custom]\nbase_url = \"https://new.example/v1\"\nexperimental_bearer_token = \"sk-inline\"\n";
        let bytes = edited_codex_contents(
            Some(previous.as_bytes()),
            "https://new.example/v1",
            None,
            KeyBinding::Environment,
        )
        .unwrap();
        let text = String::from_utf8(bytes).unwrap();
        assert!(!text.contains("sk-inline"));
        let doc: DocumentMut = text.parse().unwrap();
        assert_eq!(
            doc["model_providers"]["custom"]["env_key"].as_str(),
            Some("CUSTOM_OPENAI_API_KEY")
        );
    }

    #[test]
    fn platform_binding_never_inlines_an_empty_key() {
        assert_eq!(KeyBinding::for_platform(""), KeyBinding::Environment);
        if cfg!(any(target_os = "windows", target_os = "macos")) {
            assert_eq!(KeyBinding::for_platform("sk"), KeyBinding::Environment);
        } else {
            assert_eq!(KeyBinding::for_platform("sk"), KeyBinding::Inline("sk"));
        }
    }

    #[test]
    fn reset_removes_an_inlined_key_with_the_managed_provider() {
        let current = "model = \"m\"\nmodel_provider = \"custom\"\n[model_providers.custom]\nbase_url = \"https://bob-api.com/v1\"\nexperimental_bearer_token = \"sk-inline\"\n";
        let cleaned = crate::reset::clean_legacy_codex_for_test(current.as_bytes())
            .unwrap()
            .expect("managed provider is recognized without env_key");
        let text = String::from_utf8(cleaned).unwrap();
        assert!(!text.contains("sk-inline"));
        assert!(!text.contains("model_provider"));
    }

    #[test]
    fn saving_a_model_writes_its_context_window() {
        let doc = prepare_codex_doc("https://bob-api.com/v1", Some("kimi-k3.1-pro")).unwrap();
        assert_eq!(doc[CONTEXT_WINDOW_KEY].as_integer(), Some(1_048_576));
        let doc = prepare_codex_doc("https://bob-api.com/v1", Some("gpt-6-sol")).unwrap();
        assert_eq!(doc[CONTEXT_WINDOW_KEY].as_integer(), Some(922_000));
    }

    #[test]
    fn test_prepare_codex_doc_with_model() {
        let doc = prepare_codex_doc("https://api.example.com/v1", Some("o1")).unwrap();
        assert_eq!(doc["model"].as_str(), Some("o1"));
        assert_eq!(doc["model_provider"].as_str(), Some("custom"));
        assert_eq!(
            doc["model_providers"]["custom"]["base_url"].as_str(),
            Some("https://api.example.com/v1")
        );
        assert_eq!(
            doc["model_providers"]["custom"]["wire_api"].as_str(),
            Some("responses")
        );
        assert!(doc["model_providers"]["custom"].get("api").is_none());
        assert_eq!(
            doc["model_providers"]["custom"]["env_key"].as_str(),
            Some("CUSTOM_OPENAI_API_KEY")
        );
        assert!(doc["model_providers"]["custom"]
            .get("experimental_bearer_token")
            .is_none());
    }

    #[test]
    fn test_prepare_codex_doc_without_model() {
        let doc = prepare_codex_doc("https://api.example.com/v1", None).unwrap();
        assert!(doc.get("model").is_none());
        assert_eq!(doc["model_provider"].as_str(), Some("custom"));
        assert_eq!(
            doc["model_providers"]["custom"]["base_url"].as_str(),
            Some("https://api.example.com/v1")
        );
        assert_eq!(
            doc["model_providers"]["custom"]["env_key"].as_str(),
            Some("CUSTOM_OPENAI_API_KEY")
        );
    }

    #[test]
    fn merge_preserves_other_providers_and_unknown_keys() {
        let mut doc: DocumentMut = r#"
model = "keep-me"
approval_policy = "untrusted"

[model_providers.other]
name = "OpenAI"

[model_providers.custom]
name = "Custom"
base_url = "https://old.example/v1"
extra_flag = true
"#
        .parse()
        .unwrap();
        merge_codex_managed_fields(&mut doc, "https://bob-api.com/v1", Some("new-model")).unwrap();
        assert_eq!(doc["approval_policy"].as_str(), Some("untrusted"));
        assert_eq!(
            doc["model_providers"]["other"]["name"].as_str(),
            Some("OpenAI")
        );
        assert_eq!(
            doc["model_providers"]["custom"]["base_url"].as_str(),
            Some("https://bob-api.com/v1")
        );
        assert_eq!(
            doc["model_providers"]["custom"]["env_key"].as_str(),
            Some("CUSTOM_OPENAI_API_KEY")
        );
        assert_eq!(
            doc["model_providers"]["custom"]["extra_flag"].as_bool(),
            Some(true)
        );
        assert_eq!(doc["model"].as_str(), Some("new-model"));
    }

    #[test]
    fn merge_updates_inline_table_custom_provider() {
        let mut doc: DocumentMut = r#"
[model_providers]
custom = { name = "Old", base_url = "https://old.example/v1", api = "openai-responses" }
"#
        .parse()
        .unwrap();
        merge_codex_managed_fields(&mut doc, "https://bob-api.com/v1", Some("gpt-4o")).unwrap();
        assert_eq!(
            doc["model_providers"]["custom"]["base_url"].as_str(),
            Some("https://bob-api.com/v1")
        );
        assert_eq!(
            doc["model_providers"]["custom"]["env_key"].as_str(),
            Some("CUSTOM_OPENAI_API_KEY")
        );
        let parsed = parse_codex_content(&doc.to_string(), "", true, String::new(), false, None);
        assert_eq!(parsed.base_url, "https://bob-api.com/");
    }

    #[test]
    fn set_codex_config_rejects_nul_and_preserves_environment() {
        let _guard = CONFIG_TEST_LOCK.lock().unwrap();
        let initial_env = std::env::var(LEGACY_ENV_KEY).ok();
        let result = set_codex_config(
            "https://api.openai.com/v1".into(),
            "sk-invalid\0key".into(),
            None,
        );
        assert!(result.is_err(), "Key containing NUL must be rejected");
        let err_msg = result.unwrap_err().to_string();
        assert!(err_msg.contains("NUL"), "Error must mention NUL: {err_msg}");
        assert_eq!(
            std::env::var(LEGACY_ENV_KEY).ok(),
            initial_env,
            "Environment must remain unmodified"
        );
    }

    #[test]
    fn set_codex_config_rejects_claude_models_before_writing() {
        let _guard = CONFIG_TEST_LOCK.lock().unwrap();
        let initial_env = std::env::var(LEGACY_ENV_KEY).ok();
        for model in [
            "claude-sonnet-4-5",
            "Claude-Opus-4",
            "anthropic/CLAUDE-3",
            "sonnet-4-5",
        ] {
            let result = set_codex_config(
                "https://bob-api.com/".into(),
                "sk-test".into(),
                Some(model.into()),
            );
            let err = result
                .expect_err("Claude model must be rejected")
                .to_string();
            assert!(err.contains("Claude"), "unexpected error: {err}");
        }
        assert_eq!(std::env::var(LEGACY_ENV_KEY).ok(), initial_env);
    }

    #[test]
    fn claude_model_detection_covers_aliases_without_false_positives() {
        for model in [
            "claude-sonnet-5-5",
            " CLAUDE-opus-5 ",
            "anthropic.claude-3-7-sonnet",
            "anthropic/fable-5-2",
            "sonnet-4.5",
            "opus-5-5",
            "haiku-4-5",
            "fable-5-2",
            "kiro/Opus-4.1",
            "mythos-5",
        ] {
            assert!(is_claude_model(model), "{model} must count as Claude");
        }
        for model in [
            "gpt-5.6-sol",
            "o4-mini",
            "glm-5.3",
            "kimi-k3.1-pro",
            "deepseek-v4",
            "opusx-1",
            "",
        ] {
            assert!(!is_claude_model(model), "{model} must not count as Claude");
        }
    }

    #[test]
    fn write_and_delete_codex_environment_rejects_nul() {
        assert!(write_codex_environment("TEST_KEY\0", "value").is_err());
        assert!(write_codex_environment("TEST_KEY", "val\0ue").is_err());
        assert!(delete_registry_env("TEST_KEY\0").is_err());
    }

    #[test]
    fn invalid_env_key_binding_fails_without_clearing_existing_credentials() {
        let malformed = "model_provider = 'custom'\n[model_providers.custom]\nenv_key = 42\nbase_url = 'https://example.com/v1'\n";
        let read_res = legacy_key_for_content(malformed, |_| panic!("must not read"));
        assert!(read_res.is_err(), "Malformed env_key must fail on read");
        let err_msg = read_res.unwrap_err().to_string();
        assert!(
            err_msg.contains("env_key 无效") || err_msg.contains("损坏"),
            "Error should mention invalid env_key: {err_msg}"
        );

        let edit_res = edited_codex_contents(
            Some(malformed.as_bytes()),
            "https://new.example/v1",
            None,
            KeyBinding::Environment,
        );
        assert!(edit_res.is_err(), "Malformed env_key must fail on edit");

        // A foreign binding is readable without retrieving its secret.
        let unsupported =
            "model_provider = 'custom'\n[model_providers.custom]\nenv_key = 'UNSUPPORTED_KEY'\n";
        assert_eq!(
            legacy_key_for_content(unsupported, |_| panic!("must not read")).unwrap(),
            ""
        );
        assert!(edited_codex_contents(
            Some(unsupported.as_bytes()),
            "https://new.example/v1",
            None,
            KeyBinding::Environment,
        )
        .is_err());

        // But missing env_key on legacy custom config is supported and migrates cleanly
        let legacy_missing = "model_provider = 'custom'\n[model_providers.custom]\nbase_url = 'https://old.example/v1'\n";
        let legacy_res = legacy_key_for_content(legacy_missing, |name| {
            assert_eq!(name, LEGACY_ENV_KEY);
            Ok("migrated-key".into())
        });
        assert_eq!(legacy_res.unwrap(), "migrated-key");
    }

    #[test]
    fn combine_transaction_errors_constructs_structured_transaction_error() {
        let primary = AppError::Other("写入验证失败".into());
        let file_err = AppError::Io(std::io::Error::other("disk locked"));
        let env_err = AppError::Registry("registry failure".into());

        let combined = combine_transaction_errors(primary, Err(file_err), Err(env_err));

        match combined {
            AppError::Transaction {
                primary,
                file_rollback,
                environment_rollback,
            } => {
                assert!(primary.to_string().contains("写入验证失败"));
                assert!(file_rollback.unwrap().to_string().contains("disk locked"));
                assert!(environment_rollback
                    .unwrap()
                    .to_string()
                    .contains("registry failure"));
            }
            other => panic!("Expected AppError::Transaction, got: {:?}", other),
        }
    }
}
