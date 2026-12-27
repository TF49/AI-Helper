#!/usr/bin/env bash
# =============================================================================
# scripts/sync-mirror.sh
# 从 GitHub Release 拉取安装包、ZIP 和 .sig 签名文件，
# 生成带真实签名的 latest.json，写入本站 downloads 目录。
#
# 用法（服务器上执行）：
#   bash /path/to/sync-mirror.sh [VERSION]
#   例：bash sync-mirror.sh 1.0.50
#   不传 VERSION 时自动从 GitHub API 获取最新版本号
#
# 建议配合 cron 自动化（每 10 分钟检查一次，避开整点）：
#   3-59/10 * * * * /bin/bash /root/AI-Helper/scripts/sync-mirror.sh >> /var/log/ai-helper-mirror-sync.log 2>&1
#
# 每次运行都会只保留最新版本的安装包与 zip，旧版本自动删除。
# =============================================================================

set -euo pipefail

# ── 配置区（按实际环境修改）─────────────────────────────────────────────────
GITHUB_REPO="TF49/AI-Helper"
DOWNLOAD_DIR="${DOWNLOAD_DIR:-/www/ai-helper/site/downloads}"
# Tauri updater 公钥（与 tauri.conf.json pubkey 对应的私钥签出的 .sig 文件即为合法签名）
# latest.json 中的 signature 字段直接取自 GitHub Release 附件里的 .sig 文件内容
# ── 配置区结束 ───────────────────────────────────────────────────────────────

GITHUB_API="https://api.github.com/repos/${GITHUB_REPO}/releases/latest"

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*"; }

# 运行前先拉取仓库最新代码。如果本脚本自身被更新，立刻 exec 新版本重新执行：
# bash 边读边执行脚本文件，旧进程继续运行会按旧的字节偏移读取新文件，
# 而且新增的同步步骤要等到下一轮定时任务才会生效。
# 这个函数在一条命令里调用，exec 前 bash 不会再读取脚本后续内容。
self_update() {
    [[ "${SYNC_MIRROR_REEXEC:-}" == "1" ]] && return 0
    local script repo_dir before after
    script="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/$(basename "${BASH_SOURCE[0]}")"
    repo_dir="$(cd "$(dirname "${script}")/.." && pwd)"
    git -C "${repo_dir}" rev-parse --is-inside-work-tree >/dev/null 2>&1 || return 0
    before=$(sha256sum "${script}" | awk '{ print $1 }')
    if ! git -C "${repo_dir}" pull origin main --quiet; then
        log "git pull 失败，继续使用当前代码"
        return 0
    fi
    after=$(sha256sum "${script}" | awk '{ print $1 }')
    if [[ "${before}" != "${after}" ]]; then
        log "sync-mirror.sh 已更新，用新版本重新执行"
        SYNC_MIRROR_REEXEC=1 exec bash "${script}" "$@"
    fi
}
self_update "$@"

# 读取 macOS 独立签名公证版配置（scripts/macos-signed-build.json）
MAC_REPO=""
MAC_TAG=""
MAC_HAS_X64="false"
MAC_OSS_ARM64_URL=""
load_mac_signed_config() {
    local cfg
    cfg="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/macos-signed-build.json"
    if [[ ! -f "${cfg}" ]]; then
        log "跳过 macOS 签名版：找不到 ${cfg}"
        return 0
    fi
    local repo="" tag="" has_x64="" oss_arm64=""
    if command -v jq >/dev/null 2>&1; then
        repo=$(jq -r '.repo // empty' "${cfg}" 2>/dev/null || true)
        tag=$(jq -r '.tag // empty' "${cfg}" 2>/dev/null || true)
        has_x64=$(jq -r 'if .hasX64 == true then "true" else "false" end' "${cfg}" 2>/dev/null || true)
        oss_arm64=$(jq -r '.ossArm64Url // empty' "${cfg}" 2>/dev/null || true)
    elif command -v python3 >/dev/null 2>&1; then
        local parsed
        parsed=$(python3 -c '
import json, sys
d = json.load(open(sys.argv[1], encoding="utf-8"))
print(d.get("repo", ""))
print(d.get("tag", ""))
print("true" if d.get("hasX64") is True else "false")
print(d.get("ossArm64Url", "") or "")
' "${cfg}" 2>/dev/null || true)
        if [[ -n "${parsed}" ]]; then
            repo=$(printf '%s\n' "${parsed}" | sed -n '1p')
            tag=$(printf '%s\n' "${parsed}" | sed -n '2p')
            has_x64=$(printf '%s\n' "${parsed}" | sed -n '3p')
            oss_arm64=$(printf '%s\n' "${parsed}" | sed -n '4p')
        fi
    elif command -v node >/dev/null 2>&1; then
        local parsed
        parsed=$(node -e '
const fs = require("fs");
const d = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
console.log(d.repo || "");
console.log(d.tag || "");
console.log(d.hasX64 === true ? "true" : "false");
console.log(d.ossArm64Url || "");
' "${cfg}" 2>/dev/null || true)
        if [[ -n "${parsed}" ]]; then
            repo=$(printf '%s\n' "${parsed}" | sed -n '1p')
            tag=$(printf '%s\n' "${parsed}" | sed -n '2p')
            has_x64=$(printf '%s\n' "${parsed}" | sed -n '3p')
            oss_arm64=$(printf '%s\n' "${parsed}" | sed -n '4p')
        fi
    else
        repo=$(sed -n 's/.*"repo"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "${cfg}" | head -1)
        tag=$(sed -n 's/.*"tag"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "${cfg}" | head -1)
        has_x64=$(sed -n 's/.*"hasX64"[[:space:]]*:[[:space:]]*\(true\|false\).*/\1/p' "${cfg}" | head -1)
        oss_arm64=$(sed -n 's/.*"ossArm64Url"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "${cfg}" | head -1)
    fi
    if [[ ! "${repo}" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ || ! "${tag}" =~ ^v[0-9]+\.[0-9]+\.[0-9]+-macos\.[0-9]+$ ]]; then
        log "跳过 macOS 签名版：配置无效 (repo=${repo} tag=${tag})"
        return 0
    fi
    MAC_REPO="${repo}"
    MAC_TAG="${tag}"
    MAC_HAS_X64="${has_x64:-false}"
    MAC_OSS_ARM64_URL="${oss_arm64:-}"
}

# 清理旧版本安装包：只保留当前 Windows TAG 和当前 macOS 独立 TAG 的安装包
# 注意：仅当当前目标 macOS 包确实已落盘时才清理旧包，防止新包拉取失败时把旧可用包删光
cleanup_old_versions() {
    if [[ -f "${DOWNLOAD_DIR}/AI-Helper-${TAG}-Windows-x64-Setup.exe" && -f "${DOWNLOAD_DIR}/AI-Helper-${TAG}-Windows-x64-Standalone.zip" ]]; then
        find "${DOWNLOAD_DIR}" -maxdepth 1 -type f -name 'AI-Helper-v*-Windows-x64-*' ! -name "AI-Helper-${TAG}-*" -print -delete \
            | while read -r removed; do log "已删除旧版本 Windows: ${removed}"; done
    else
        log "跳过清理旧 Windows 安装包：${TAG} Setup.exe 或 Standalone.zip 尚未全部落盘"
    fi
    if [[ -n "${MAC_TAG}" && -f "${DOWNLOAD_DIR}/AI-Helper-${MAC_TAG}-macOS-aarch64.dmg" ]]; then
        local mac_ready="true"
        if [[ "${MAC_HAS_X64}" == "true" && ! -f "${DOWNLOAD_DIR}/AI-Helper-${MAC_TAG}-macOS-x64.dmg" ]]; then
            mac_ready="false"
        fi
        if [[ "${mac_ready}" == "true" ]]; then
            find "${DOWNLOAD_DIR}" -maxdepth 1 -type f -name 'AI-Helper-v*-macOS-*' ! -name "AI-Helper-${MAC_TAG}-*" -print -delete \
                | while read -r removed; do log "已删除旧版本 macOS: ${removed}"; done
        else
            log "跳过清理旧 macOS 安装包：${MAC_TAG} x64 尚未镜像就绪"
        fi
    elif [[ -n "${MAC_TAG}" ]]; then
        log "跳过清理旧 macOS 安装包：${MAC_TAG} aarch64 尚未镜像就绪"
    fi
}

# 镜像 macOS 独立维护版（已签名公证）到本站 downloads 目录。
# 安装包来自独立仓库的 GitHub Release（vX.Y.Z-macos.N），与本仓库 Windows 版本号无关。
# 下载后按对方发布的 SHA256SUMS.txt 校验，校验不通过不会放进 downloads。
sync_signed_macos_file() {
    local file="$1"
    local base="https://github.com/${MAC_REPO}/releases/download/${MAC_TAG}"
    mkdir -p "${DOWNLOAD_DIR}"

    if [[ -f "${DOWNLOAD_DIR}/${file}" ]]; then
        return 0
    fi

    local tmp expected actual
    tmp=$(mktemp -d)
    log "Downloading signed macOS build: ${base}/${file}"
    if curl -fsSL --retry 3 --retry-delay 5 -o "${tmp}/${file}" "${base}/${file}" \
        && curl -fsSL --retry 3 --retry-delay 5 -o "${tmp}/SHA256SUMS.txt" "${base}/SHA256SUMS.txt"; then
        expected=$(awk -v f="${file}" '$2 == f || $2 == "*" f { print tolower($1); exit }' "${tmp}/SHA256SUMS.txt")
        actual=$(sha256sum "${tmp}/${file}" | awk '{ print tolower($1) }')
        if [[ -n "${expected}" && "${expected}" == "${actual}" ]]; then
            chmod 644 "${tmp}/${file}"
            mv -f "${tmp}/${file}" "${DOWNLOAD_DIR}/${file}"
            log "macOS 签名版已镜像: ${DOWNLOAD_DIR}/${file} (sha256 ${actual})"
        else
            log "macOS 签名版 SHA-256 校验失败，未发布 (expected=${expected:-<missing>} actual=${actual})"
        fi
    else
        log "macOS 签名版下载失败，下次同步重试: ${file}"
    fi
    rm -rf "${tmp}"
    return 0
}

sync_macos_arm64() {
    load_mac_signed_config
    if [[ -z "${MAC_REPO}" || -z "${MAC_TAG}" ]]; then
        return 0
    fi
    sync_signed_macos_file "AI-Helper-${MAC_TAG}-macOS-aarch64.dmg"
    if [[ "${MAC_HAS_X64}" == "true" ]]; then
        sync_signed_macos_file "AI-Helper-${MAC_TAG}-macOS-x64.dmg"
    fi
    return 0
}

# 生成 downloads/version.json 供前端网站读取
write_site_version() {
    local ver="${1:-${VERSION}}"
    local tag="v${ver#v}"
    local setup="AI-Helper-${tag}-Windows-x64-Setup.exe"
    local zip="AI-Helper-${tag}-Windows-x64-Standalone.zip"
    load_mac_signed_config

    local mac_repo="${MAC_REPO}"
    local mac_tag="${MAC_TAG}"
    local mac_oss_arm64="${MAC_OSS_ARM64_URL}"
    local arm64=""
    local arm64_github=""
    local arm64_url=""
    local fast_arm64_url=""
    local mac_release_page=""
    local mac_releases_url=""
    local mac_mirror_ready="false"
    if [[ -n "${mac_repo}" && -n "${mac_tag}" ]]; then
        mac_releases_url="https://github.com/${mac_repo}/releases"
        arm64="AI-Helper-${mac_tag}-macOS-aarch64.dmg"
        arm64_github="https://github.com/${mac_repo}/releases/download/${mac_tag}/${arm64}"
        fast_arm64_url="https://ghfast.top/${arm64_github}"
        mac_release_page="https://github.com/${mac_repo}/releases/tag/${mac_tag}"
        if [[ -f "${DOWNLOAD_DIR}/${arm64}" ]]; then
            arm64_url="https://helper.bob-api.com/downloads/${arm64}"
            mac_mirror_ready="true"
        else
            arm64_url="${arm64_github}"
        fi
    fi

    local x64_available="false"
    local x64_file=""
    local x64_url="${mac_releases_url}"
    local fast_x64_url="${mac_releases_url}"
    local github_x64_url="${mac_releases_url}"
    if [[ "${MAC_HAS_X64}" == "true" && -n "${mac_repo}" && -n "${mac_tag}" ]]; then
        x64_available="true"
        x64_file="AI-Helper-${mac_tag}-macOS-x64.dmg"
        github_x64_url="https://github.com/${mac_repo}/releases/download/${mac_tag}/${x64_file}"
        fast_x64_url="https://ghfast.top/${github_x64_url}"
        if [[ -f "${DOWNLOAD_DIR}/${x64_file}" ]]; then
            x64_url="https://helper.bob-api.com/downloads/${x64_file}"
        else
            x64_url="${github_x64_url}"
            mac_mirror_ready="false"
        fi
    fi

    local mac_ready="true"
    if [[ -n "${mac_tag}" && "${mac_mirror_ready}" != "true" ]]; then
        mac_ready="false"
    fi

    # 若 macOS 目标镜像尚未就绪，且站点已有 version.json，则保留旧的可用 version.json / download-config.json / 静态网页，
    # 防止新包下载失败时提前对外暴露新 macTag 或 macX64Available: true。
    local site_dir="${SITE_DIR:-$(dirname "${DOWNLOAD_DIR}")}"
    if [[ "${mac_ready}" != "true" && -f "${DOWNLOAD_DIR}/version.json" ]]; then
        log "跳过更新 version.json / download-config.json / 静态网页：macOS ${mac_tag} 尚未全部镜像到 ${DOWNLOAD_DIR}，下次同步重试"
        return 0
    fi

    local rel_date
    rel_date=$(date '+%Y-%m-%d')

    # 若 x64 未全部镜像就绪（仅首次无旧 version.json 时才会走到这里），不要对外宣称 macX64Available: true
    if [[ "${x64_available}" == "true" && ! -f "${DOWNLOAD_DIR}/${x64_file}" ]]; then
        x64_available="false"
    fi

    mkdir -p "${DOWNLOAD_DIR}"
    cat > "${DOWNLOAD_DIR}/version.json" <<EOF
{
  "version": "${ver#v}",
  "tag": "${tag}",
  "releaseDate": "${rel_date}",
  "setupFileName": "${setup}",
  "zipFileName": "${zip}",
  "macRepo": "${mac_repo}",
  "macArm64FileName": "${arm64}",
  "macArm64Tag": "${mac_tag}",
  "macX64Available": ${x64_available},
  "macX64FileName": "${x64_file}",
  "setupDownloadUrl": "https://helper.bob-api.com/downloads/${setup}",
  "ossSetupDownloadUrl": "https://bobdong.oss-cn-beijing.aliyuncs.com/desktop/${setup}",
  "zipDownloadUrl": "https://helper.bob-api.com/downloads/${zip}",
  "macArm64DownloadUrl": "${arm64_url}",
  "ossMacArm64DownloadUrl": "${mac_oss_arm64}",
  "macX64DownloadUrl": "${x64_url}",
  "fastSetupDownloadUrl": "https://ghfast.top/https://github.com/${GITHUB_REPO}/releases/download/${tag}/${setup}",
  "fastZipDownloadUrl": "https://ghfast.top/https://github.com/${GITHUB_REPO}/releases/download/${tag}/${zip}",
  "fastMacArm64DownloadUrl": "${fast_arm64_url}",
  "fastMacX64DownloadUrl": "${fast_x64_url}",
  "githubSetupDownloadUrl": "https://github.com/${GITHUB_REPO}/releases/download/${tag}/${setup}",
  "githubZipDownloadUrl": "https://github.com/${GITHUB_REPO}/releases/download/${tag}/${zip}",
  "githubMacArm64DownloadUrl": "${arm64_github}",
  "githubMacX64DownloadUrl": "${github_x64_url}",
  "macArm64ReleasePageUrl": "${mac_release_page}",
  "macReleasesUrl": "${mac_releases_url}",
  "releasePageUrl": "https://github.com/${GITHUB_REPO}/releases/tag/${tag}"
}
EOF
    log "Generated ${DOWNLOAD_DIR}/version.json for ${tag} (macOS: ${mac_repo:-<unconfigured>}@${mac_tag:-none})"

    # 同步到站点根目录（若站点根目录与下载目录分离）
    if [[ -d "${site_dir}" && "${site_dir}" != "${DOWNLOAD_DIR}" ]]; then
        cp -f "${DOWNLOAD_DIR}/version.json" "${site_dir}/version.json" 2>/dev/null || true
        # 同步更新 download-config.json（保留 Windows 与 macOS 独立通道）
        if [[ -f "${site_dir}/download-config.json" ]]; then
            local x64_name="macOS Intel 架构（暂未提供独立公证包）"
            if [[ "${x64_available}" == "true" ]]; then
                x64_name="macOS Intel 架构 · 独立维护"
            fi
            cat > "${site_dir}/download-config.json" <<CFGEOF
{
  "version": "${ver#v}",
  "channels": {
    "oss": {
      "name": "阿里云 OSS 高速镜像 (Windows)",
      "downloadUrl": "https://bobdong.oss-cn-beijing.aliyuncs.com/desktop/${setup}",
      "description": "基于阿里云北京 OSS 节点，国内高并发千兆带宽直连",
      "enabled": true
    },
    "direct": {
      "name": "本站直链下载 (Windows)",
      "downloadUrl": "https://helper.bob-api.com/downloads/${setup}",
      "description": "自建服务器源站直连",
      "enabled": true
    },
    "mirror": {
      "name": "国内加速镜像 (ghfast - Windows)",
      "downloadUrl": "https://ghfast.top/https://github.com/${GITHUB_REPO}/releases/download/${tag}/${setup}",
      "description": "GitHub Release 反代加速镜像",
      "enabled": true
    }
  },
  "macosChannels": {
    "arm64": {
      "name": "macOS Apple Silicon (M1–M5) · Developer ID 签名 + Apple 公证",
      "repo": "${mac_repo}",
      "fileName": "${arm64}",
      "direct": "${arm64_url}",
      "oss": "${mac_oss_arm64}",
      "mirror": "${fast_arm64_url}",
      "github": "${arm64_github}",
      "version": "${mac_tag}",
      "releasePage": "${mac_release_page}"
    },
    "x64": {
      "name": "${x64_name}",
      "repo": "${mac_repo}",
      "available": ${x64_available},
      "fileName": "${x64_file}",
      "direct": "${x64_url}",
      "oss": "",
      "mirror": "${fast_x64_url}",
      "github": "${github_x64_url}",
      "releasePage": "${mac_releases_url}"
    }
  }
}
CFGEOF
            log "Updated ${site_dir}/download-config.json for ${tag}"
        fi
    fi

    # 仅在 macOS 目标镜像已就绪时才发布引用其 /downloads/ 静态直链的新网页，避免页面上线即 404
    local repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
    if [[ -d "${repo_dir}/website" && -d "${site_dir}" && "${repo_dir}/website" != "${site_dir}" ]]; then
        if [[ "${mac_ready}" != "true" ]]; then
            log "跳过同步静态网页：macOS ${mac_tag} 尚未镜像到 ${DOWNLOAD_DIR}，下次同步重试"
        else
            rsync -av --exclude 'downloads' "${repo_dir}/website/" "${site_dir}/" 2>/dev/null || cp -rn "${repo_dir}/website/"* "${site_dir}/" 2>/dev/null || true
        fi
    fi
}

# ── 1. 确定版本号 ─────────────────────────────────────────────────────────────
if [[ "${1:-}" != "" ]]; then
    VERSION="$1"
    log "Using specified version: v${VERSION}"
else
    log "Fetching latest version from GitHub API..."
    auth_header=()
    if [[ -n "${GITHUB_TOKEN:-}" ]]; then
        auth_header=(-H "Authorization: Bearer ${GITHUB_TOKEN}")
    fi
    RELEASE_JSON=$(curl -fsSL --retry 3 -H "Cache-Control: no-cache" -H "Pragma: no-cache" -H "User-Agent: AI-Helper-Mirror-Sync" "${auth_header[@]}" "${GITHUB_API}?_t=$(date +%s)")
    VERSION=$(echo "${RELEASE_JSON}" | grep '"tag_name"' | head -1 | sed 's/.*"tag_name": *"v\?\([^"]*\)".*/\1/')
    log "Latest version on GitHub: v${VERSION}"
fi

TAG="v${VERSION}"
SETUP_FILE="AI-Helper-${TAG}-Windows-x64-Setup.exe"
ZIP_FILE="AI-Helper-${TAG}-Windows-x64-Standalone.zip"
SIG_FILE="${SETUP_FILE}.sig"

GITHUB_BASE="https://github.com/${GITHUB_REPO}/releases/download/${TAG}"

# ── 2. 检查是否已同步当前版本（幂等）────────────────────────────────────────
LATEST_JSON="${DOWNLOAD_DIR}/latest.json"
if [[ -f "${LATEST_JSON}" ]]; then
    SYNCED_VER=$(grep '"version"' "${LATEST_JSON}" | head -1 | sed 's/.*"version": *"\([^"]*\)".*/\1/' | tr -d 'v')
    if [[ "${SYNCED_VER}" == "${VERSION}" ]]; then
        log "Windows is up to date (v${VERSION}). Checking Apple Silicon mirror."
        # 先镜像 ARM64 DMG，再发布引用它的网页，避免页面先上线、链接 404
        sync_macos_arm64
        write_site_version "${VERSION}"
        cleanup_old_versions
        exit 0
    fi
fi

# ── 3. 创建下载目录 ───────────────────────────────────────────────────────────
mkdir -p "${DOWNLOAD_DIR}"
TMP_DIR=$(mktemp -d)
trap 'rm -rf "${TMP_DIR}"' EXIT

download_file() {
    local url="$1"
    local dest="$2"
    log "Downloading: ${url}"
    curl -fsSL --retry 3 --retry-delay 5 -H "Cache-Control: no-cache" -o "${dest}" "${url}"
}

download_file_optional() {
    local url="$1"
    local dest="$2"
    if curl -fsSL --head -H "Cache-Control: no-cache" "${url}" >/dev/null 2>&1; then
        log "Downloading optional: ${url}"
        curl -fsSL --retry 3 --retry-delay 5 -H "Cache-Control: no-cache" -o "${dest}" "${url}" || true
    fi
}

download_file "${GITHUB_BASE}/${SETUP_FILE}" "${TMP_DIR}/${SETUP_FILE}"
download_file "${GITHUB_BASE}/${SIG_FILE}"   "${TMP_DIR}/${SIG_FILE}"
download_file_optional "${GITHUB_BASE}/${ZIP_FILE}" "${TMP_DIR}/${ZIP_FILE}"

# ── 5. 同步权威发布清单与验签文件（必须包含签名与发布日期）───────────────────
download_file "${GITHUB_BASE}/latest.json"     "${TMP_DIR}/latest.json"
download_file "${GITHUB_BASE}/latest.json.sig" "${TMP_DIR}/latest.json.sig"
download_file_optional "${GITHUB_BASE}/SHA256SUMS.txt" "${TMP_DIR}/SHA256SUMS.txt"

# ── 6. 原子替换：将临时目录文件同步至公开下载目录 ────────────────────────────
for f in "${TMP_DIR}"/*; do
    if [[ -f "$f" ]]; then
        chmod 644 "$f"
        mv "$f" "${DOWNLOAD_DIR}/"
    fi
done

# ── 7. 从独立仓库镜像已签名公证的 macOS 构建 ──────────────────────────────────
sync_macos_arm64
write_site_version "${VERSION}"
cleanup_old_versions

log "Sync complete: ${DOWNLOAD_DIR}/"
log "  ${SETUP_FILE}"
log "  ${SIG_FILE}"
log "  latest.json (v${VERSION})"
log "  latest.json.sig (verified signature)"
