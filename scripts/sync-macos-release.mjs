#!/usr/bin/env node

/**
 * scripts/sync-macos-release.mjs
 *
 * 检查 scripts/macos-signed-build.json 中配置的独立 macOS 维护仓库
 * （默认 d100000/AI-Helper）最新发布版本。当检测到更高且资产完整的
 * vX.Y.Z-macos.N Release（包含 aarch64.dmg 与 SHA256SUMS.txt）时，
 * 更新 scripts/macos-signed-build.json，并可配合 sync-website.js 全量同步官网。
 *
 * 用法：
 *   node scripts/sync-macos-release.mjs [--dry-run]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "..");
const defaultConfigPath = path.join(__dirname, "macos-signed-build.json");

const REPO_PATTERN = /^[\w.-]+\/[\w.-]+$/;
const MAC_TAG_PATTERN = /^v(\d+)\.(\d+)\.(\d+)-macos\.(\d+)$/;

export function parseMacTag(tag) {
  if (typeof tag !== "string") return null;
  const match = MAC_TAG_PATTERN.exec(tag.trim());
  if (!match) return null;
  return {
    tag: tag.trim(),
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    build: Number(match[4]),
  };
}

export function compareMacTags(a, b) {
  const pa = typeof a === "string" ? parseMacTag(a) : a;
  const pb = typeof b === "string" ? parseMacTag(b) : b;
  if (!pa || !pb) {
    throw new Error(`Invalid macOS release tag comparison: ${String(a)} vs ${String(b)}`);
  }
  for (const key of ["major", "minor", "patch", "build"]) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }
  return 0;
}

export function evaluateMacRelease(config, release) {
  if (!config || !REPO_PATTERN.test(config.repo || "")) {
    throw new Error(`Invalid macOS repo: ${String(config?.repo)}`);
  }
  const current = parseMacTag(config.tag);
  if (!current) {
    throw new Error(`Invalid current macOS tag in config: ${String(config.tag)}`);
  }
  if (!release || typeof release !== "object") {
    return { updated: false, reason: "missing release payload", oldTag: current.tag, newTag: current.tag };
  }
  if (release.draft === true || release.prerelease === true) {
    return { updated: false, reason: "latest release is draft or prerelease", oldTag: current.tag, newTag: current.tag };
  }
  const candidate = parseMacTag(release.tag_name);
  if (!candidate) {
    return {
      updated: false,
      reason: `latest tag does not match vX.Y.Z-macos.N: ${String(release.tag_name)}`,
      oldTag: current.tag,
      newTag: current.tag,
    };
  }
  const order = compareMacTags(candidate, current);
  if (order < 0) {
    return {
      updated: false,
      reason: `remote tag ${candidate.tag} is older than current ${current.tag}`,
      oldTag: current.tag,
      newTag: current.tag,
    };
  }

  const assets = Array.isArray(release.assets) ? release.assets : [];
  const assetNames = new Set(assets.map((asset) => asset?.name).filter((name) => typeof name === "string"));
  const arm64File = `AI-Helper-${candidate.tag}-macOS-aarch64.dmg`;
  const x64File = `AI-Helper-${candidate.tag}-macOS-x64.dmg`;
  const hasArm64 = assetNames.has(arm64File);
  const hasChecksums = assetNames.has("SHA256SUMS.txt");
  const hasX64 = assetNames.has(x64File);

  if (!hasArm64 || !hasChecksums) {
    const missing = [
      !hasArm64 ? arm64File : null,
      !hasChecksums ? "SHA256SUMS.txt" : null,
    ].filter(Boolean);
    return {
      updated: false,
      reason: `release ${candidate.tag} is missing required asset(s): ${missing.join(", ")}`,
      oldTag: current.tag,
      newTag: current.tag,
    };
  }

  const currentHasX64 = Boolean(config.hasX64);
  if (order === 0 && hasX64 === currentHasX64) {
    return {
      updated: false,
      reason: `already up to date (${current.tag})`,
      oldTag: current.tag,
      newTag: current.tag,
    };
  }

  const nextOssArm64Url =
    order === 0
      ? (typeof config.ossArm64Url === "string" ? config.ossArm64Url : "")
      : (typeof config.ossArm64Url === "string" && config.ossArm64Url.includes(current.tag) ? "" : (config.ossArm64Url || ""));

  return {
    updated: true,
    reason: order > 0
      ? `new release detected: ${current.tag} -> ${candidate.tag}`
      : `x64 availability updated for ${current.tag}: ${currentHasX64} -> ${hasX64}`,
    oldTag: current.tag,
    newTag: candidate.tag,
    nextConfig: {
      repo: config.repo,
      tag: candidate.tag,
      ossArm64Url: nextOssArm64Url,
      hasX64,
    },
  };
}

export async function fetchLatestRelease(repo, token = "", fetchImpl = fetch) {
  if (!REPO_PATTERN.test(repo || "")) {
    throw new Error(`Invalid GitHub repository: ${String(repo)}`);
  }
  const url = `https://api.github.com/repos/${repo}/releases/latest`;
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": "AI-Helper-macOS-Release-Sync",
    "X-GitHub-Api-Version": "2022-11-28",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetchImpl(url, {
      method: "GET",
      headers,
      redirect: "error",
      signal: controller.signal,
    });
    if (response.status === 404) {
      throw new Error(`No latest release found for ${repo} (HTTP 404)`);
    }
    if (!response.ok) {
      throw new Error(`GitHub API request failed for ${repo}: HTTP ${response.status}`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function writeGithubOutput(entries) {
  const outputPath = process.env.GITHUB_OUTPUT;
  if (!outputPath) return;
  const lines = Object.entries(entries).map(([key, value]) => {
    const safe = String(value ?? "").replace(/[\r\n]+/g, " ");
    return `${key}=${safe}`;
  });
  fs.appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
}

async function main() {
  const dryRun = process.argv.includes("--dry-run");
  const configPath = defaultConfigPath;
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const release = await fetchLatestRelease(config.repo, process.env.GITHUB_TOKEN || "");
  const result = evaluateMacRelease(config, release);

  writeGithubOutput({
    updated: result.updated ? "true" : "false",
    old_tag: result.oldTag,
    new_tag: result.newTag,
    reason: result.reason,
  });

  if (!result.updated) {
    console.log(`[sync-macos-release] No update needed: ${result.reason}`);
    return;
  }

  console.log(`[sync-macos-release] ${result.reason}`);
  if (dryRun) {
    console.log(`[sync-macos-release] Dry run enabled, skipping write to ${path.relative(repoRoot, configPath)}`);
    console.log(JSON.stringify(result.nextConfig, null, 2));
    return;
  }

  fs.writeFileSync(configPath, `${JSON.stringify(result.nextConfig, null, 2)}\n`, "utf8");
  console.log(`[sync-macos-release] Updated ${path.relative(repoRoot, configPath)} -> ${result.newTag} (hasX64=${result.nextConfig.hasX64})`);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isEntrypoint) {
  main().catch((error) => {
    console.error(`[sync-macos-release] Error: ${error.message}`);
    process.exit(1);
  });
}
