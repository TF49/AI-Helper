#!/usr/bin/env node

/**
 * scripts/sync-website.js
 * 
 * 保证 website/ 下的所有文件版本信息 100% 同步且无缓存隐患：
 * 1. website/index.html 中的所有版本文字、资源版本后缀(?v=...)、下载链接、校验文件名、防缓存meta
 * 2. website/assets/script.js 中的 CURRENT_VERSION 常量
 * 3. website/version.json 中的版本号、发布日期与各分流下载地址
 * 4. GEO 页面（llms.txt、en/、guides/、404.html）中的版本号、下载链接与「最后更新」日期
 * 5. website/sitemap.xml 中的 lastmod（首页与英文页取发版日期，其余页面取最后一次非发版提交的日期）
 * 6. macOS 独立维护版（已签名公证）的仓库与 tag（来自 scripts/macos-signed-build.json，与本仓库 Windows 版本号无关）
 * 
 * 用法：
 *   node scripts/sync-website.js [新版本号，如 1.0.52，不传则自动读取 package.json]
 */

import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildReleaseNotes } from './build-release-notes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const pkgPath = path.join(repoRoot, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

let targetVersion = process.argv[2] ? process.argv[2].trim().replace(/^v/, '') : pkg.version;
if (!targetVersion) {
  console.error('[sync-website] 无法获取目标版本号');
  process.exit(1);
}

const tag = `v${targetVersion}`;
// 以北京时间（发布者所在时区）计算日期，避免 UTC 跨日导致 lastmod / releaseDate 偏差一天
const today = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
}).format(new Date());
const repoName = 'TF49/AI-Helper';
const mirrorBase = 'https://helper.bob-api.com/downloads';
const ghfastPrefix = 'https://ghfast.top/';
const ossBase = 'https://bobdong.oss-cn-beijing.aliyuncs.com/desktop';

const macBuildConfigPath = path.join(__dirname, 'macos-signed-build.json');
const macBuildConfig = JSON.parse(fs.readFileSync(macBuildConfigPath, 'utf8'));
if (!/^[\w.-]+\/[\w.-]+$/.test(macBuildConfig.repo || '') || !/^v\d+\.\d+\.\d+-macos\.\d+$/.test(macBuildConfig.tag || '')) {
  console.error(`[sync-website] ${path.relative(repoRoot, macBuildConfigPath)} 中的 repo 或 tag 格式不正确（tag 需形如 v1.0.94-macos.8）`);
  process.exit(1);
}
const macBuild = (() => {
  const { repo, tag: macTag, ossArm64Url = '', hasX64 = false } = macBuildConfig;
  const arm64FileName = `AI-Helper-${macTag}-macOS-aarch64.dmg`;
  const arm64GithubUrl = `https://github.com/${repo}/releases/download/${macTag}/${arm64FileName}`;
  const x64FileName = hasX64 ? `AI-Helper-${macTag}-macOS-x64.dmg` : '';
  const x64GithubUrl = hasX64
    ? `https://github.com/${repo}/releases/download/${macTag}/${x64FileName}`
    : `https://github.com/${repo}/releases`;
  return {
    repo,
    tag: macTag,
    hasX64: Boolean(hasX64),
    releasesUrl: `https://github.com/${repo}/releases`,
    releasePageUrl: `https://github.com/${repo}/releases/tag/${macTag}`,
    arm64FileName,
    arm64DirectUrl: `${mirrorBase}/${arm64FileName}`,
    arm64FastUrl: `${ghfastPrefix}${arm64GithubUrl}`,
    arm64GithubUrl,
    ossArm64Url: typeof ossArm64Url === 'string' ? ossArm64Url : '',
    x64FileName,
    x64DirectUrl: hasX64 ? `${mirrorBase}/${x64FileName}` : `https://github.com/${repo}/releases`,
    x64FastUrl: hasX64 ? `${ghfastPrefix}${x64GithubUrl}` : `https://github.com/${repo}/releases`,
    x64GithubUrl,
  };
})();

/** 将文本中的 macOS 独立签名版链接与文件名统一同步到 scripts/macos-signed-build.json */
function syncMacSignedBuild(text) {
  let out = text
    // 同步 README 等文档中的行内 macOS 独立版本号标记（如 `v1.0.94-macos.8`）
    .replace(/`v\d+\.\d+\.\d+-macos\.\d+`/g, `\`${macBuild.tag}\``)
    // 同步 macOS ARM64 版本标签标记
    .replace(
      /(<[a-zA-Z0-9]+\b[^>]*class="[^"]*\bmac-signed-version-tag\b[^"]*"[^>]*>)\s*v?[0-9A-Za-z.-]+\s*(<\/[a-zA-Z0-9]+>)/g,
      `$1${macBuild.tag}$2`
    )
    // 同步 ARM64 DMG 文件名（无论原来源是本仓库还是旧 macos tag）
    .replace(/AI-Helper-v\d+\.\d+\.\d+(?:-macos\.\d+)?-macOS-aarch64\.dmg/g, macBuild.arm64FileName)
    // 同步 ARM64 GitHub / ghfast 下载路径
    .replace(
      /https:\/\/github\.com\/[^/\s"'<>]+\/[^/\s"'<>]+\/releases\/download\/v\d+\.\d+\.\d+(?:-macos\.\d+)?\/AI-Helper-v\d+\.\d+\.\d+(?:-macos\.\d+)?-macOS-aarch64\.dmg/g,
      macBuild.arm64GithubUrl
    )
    // 同步 macOS 独立发布页链接（支持未来切换 repo）
    .replace(
      /https:\/\/github\.com\/[^/\s"'<>]+\/[^/\s"'<>]+\/releases\/tag\/v\d+\.\d+\.\d+-macos\.\d+/g,
      macBuild.releasePageUrl
    )
    // 同步 macOS 独立仓库 Releases 总页链接（仅匹配其他 AI-Helper fork，避免误改第三方软件链接）
    .replace(
      /https:\/\/github\.com\/(?!TF49\/)[^/\s"'<>]+\/AI-Helper\/releases(?=["'\s<>)\]]|$)/g,
      macBuild.releasesUrl
    );
  const isEn = /<html\b[^>]*\blang="en"/i.test(text);
  if (macBuild.hasX64) {
    out = out
      .replace(/AI-Helper-v\d+\.\d+\.\d+(?:-macos\.\d+)?-macOS-x64\.dmg/g, macBuild.x64FileName)
      .replace(
        /https:\/\/github\.com\/[^/\s"'<>]+\/[^/\s"'<>]+\/releases\/download\/v\d+\.\d+\.\d+(?:-macos\.\d+)?\/AI-Helper-v\d+\.\d+\.\d+(?:-macos\.\d+)?-macOS-x64\.dmg/g,
        macBuild.x64GithubUrl
      )
      // 当 hasX64 切换为 true 时，恢复 Intel 直链、镜像按钮显示、文案与版本矩阵行
      .replace(
        /(<a\s+id="link-dl-mac-x64"[^>]*\bhref=")[^"]*("[^>]*>)[^<]*(<\/a>)/,
        (_, open, mid, close) =>
          `${open}${macBuild.x64DirectUrl}${mid}${isEn ? 'Direct download ↗' : '本站下载 ↗'}${close}`
      )
      .replace(
        /(<a\s+id="link-dl-mac-x64-fast"[^>]*\bhref=")[^"]*(")([^>]*>)/,
        (_, open, mid, rest) => `${open}${macBuild.x64FastUrl}${mid}${rest.replace(/\s*style="display:\s*none;?"/i, '')}`
      )
      .replace(
        /(<p\s+id="mac-x64-desc"[^>]*>)[\s\S]*?(<\/p>)/,
        (_, open, close) =>
          `${open}${isEn
            ? 'For Intel-based Macs (x86_64). Maintained in the separate macOS release repository.'
            : '适用于 Intel 处理器 Mac（x86_64），由 macOS 独立维护仓库发布。'}${close}`
      )
      .replace(
        /(<tr\s+id="matrix-row-mac-x64"[^>]*>)[\s\S]*?(<\/tr>)/,
        (_, open, close) =>
          isEn
            ? `${open}
                    <td><strong>macOS Intel (x86_64)</strong></td>
                    <td><code>${macBuild.x64FileName}</code></td>
                    <td>DMG (separate repo)</td>
                    <td><a href="${macBuild.x64DirectUrl}"
                        class="table-dl-link">Download ↗</a></td>
                    <td><a
                        href="${macBuild.x64FastUrl}"
                        class="table-dl-link">Mirror ↗</a></td>
                  ${close}`
            : `${open}
                    <td><strong>macOS Intel (x86_64)</strong></td>
                    <td><code>${macBuild.x64FileName}</code></td>
                    <td>DMG 镜像（独立源）</td>
                    <td><a href="${macBuild.x64DirectUrl}"
                        class="table-dl-link">下载 ↗</a></td>
                    <td><a
                        href="${macBuild.x64FastUrl}"
                        class="table-dl-link">镜像 ↗</a></td>
                  ${close}`
      );
  } else {
    // 当 hasX64 切换回 false 时，安全回退为「暂未提供独立公证包」状态
    out = out
      .replace(
        /(<a\s+id="link-dl-mac-x64"[^>]*\bhref=")[^"]*("[^>]*>)[^<]*(<\/a>)/,
        (_, open, mid, close) =>
          `${open}${macBuild.releasesUrl}${mid}${isEn ? 'macOS releases ↗' : '查看 macOS 发布页 ↗'}${close}`
      )
      .replace(
        /(<a\s+id="link-dl-mac-x64-fast"[^>]*\bhref=")[^"]*(")([^>]*>)/,
        (_, open, mid, rest) => {
          const updatedRest = /style=/i.test(rest)
            ? rest.replace(/style="[^"]*"/i, 'style="display:none"')
            : rest.replace(/>$/, ' style="display:none">');
          return `${open}${macBuild.releasesUrl}${mid}${updatedRest}`;
        }
      )
      .replace(
        /(<p\s+id="mac-x64-desc"[^>]*>)[\s\S]*?(<\/p>)/,
        (_, open, close) =>
          `${open}${isEn
            ? 'No notarized Intel build is published yet; check the macOS release repository for updates.'
            : '当前独立维护仓库暂未发布 Intel 公证包，请关注其 Releases 页面动态。'}${close}`
      )
      .replace(
        /(<tr\s+id="matrix-row-mac-x64"[^>]*>)[\s\S]*?(<\/tr>)/,
        (_, open, close) =>
          isEn
            ? `${open}
                    <td><strong>macOS Intel (x86_64)</strong></td>
                    <td><code>Not yet published</code></td>
                    <td>macOS releases</td>
                    <td><a href="${macBuild.releasesUrl}"
                        class="table-dl-link">View ↗</a></td>
                    <td><a href="${macBuild.releasesUrl}"
                        class="table-dl-link">Releases ↗</a></td>
                  ${close}`
            : `${open}
                    <td><strong>macOS Intel (x86_64)</strong></td>
                    <td><code>暂未提供独立公证包</code></td>
                    <td>独立发布页</td>
                    <td><a href="${macBuild.releasesUrl}"
                        class="table-dl-link">查看 ↗</a></td>
                    <td><a href="${macBuild.releasesUrl}"
                        class="table-dl-link">发布页 ↗</a></td>
                  ${close}`
      );
  }
  return out;
}

console.log(`[sync-website] 正在全量同步官网版本信息 -> ${targetVersion} (${tag})`);

const websiteDir = path.join(repoRoot, 'website');
const versionJsonPath = path.join(websiteDir, 'version.json');
// 同一版本重复同步时保留原发布日期。
let releaseDate = today;
try {
  const existing = JSON.parse(fs.readFileSync(versionJsonPath, 'utf8'));
  if (existing.version === targetVersion && /^\d{4}-\d{2}-\d{2}$/.test(existing.releaseDate || '')) {
    releaseDate = existing.releaseDate;
  }
} catch {
  // 文件不存在或损坏时按新版本处理
}
const notesHash = buildReleaseNotes(tag, releaseDate);

// ─────────────────────────────────────────────────────────────────────────────
// 0. 先同步 script.js 中的 CURRENT_VERSION，再统一计算静态资源内容 hash
//    这样无论是发版还是同版本内改样式/脚本，?v=<hash> 都会立即变化，
//    彻底避免与线上 7 天 immutable 缓存错配。
// ─────────────────────────────────────────────────────────────────────────────
const scriptJsPath = path.join(websiteDir, 'assets', 'script.js');
if (fs.existsSync(scriptJsPath)) {
  const js = fs.readFileSync(scriptJsPath, 'utf8');
  const nextJs = js
    .replace(/const CURRENT_VERSION = "v[^"]*";/, `const CURRENT_VERSION = "${tag}";`)
    .replace(/const MAC_SIGNED_REPO = "[^"]*";/, `const MAC_SIGNED_REPO = "${macBuild.repo}";`)
    .replace(/const MAC_SIGNED_TAG = "[^"]*";/, `const MAC_SIGNED_TAG = "${macBuild.tag}";`)
    .replace(/const MAC_HAS_X64 = (?:true|false);/, `const MAC_HAS_X64 = ${macBuild.hasX64};`);
  if (nextJs !== js) fs.writeFileSync(scriptJsPath, nextJs, 'utf8');
  console.log(`[sync-website] ✓ website/assets/script.js 已同步 (CURRENT_VERSION = "${tag}", MAC_SIGNED_TAG = "${macBuild.tag}")`);
}

function assetHash(fileName) {
  const filePath = path.join(websiteDir, 'assets', fileName);
  if (!fs.existsSync(filePath)) return null;
  return createHash('sha256').update(fs.readFileSync(filePath)).digest('hex').slice(0, 12);
}

const assetHashes = {
  'style.css': assetHash('style.css'),
  'script.js': assetHash('script.js'),
  'docs.css': assetHash('docs.css'),
  'guides.js': assetHash('guides.js'),
  'release-notes.js': notesHash,
};

/** 将受管静态资源的 ?v= 参数统一替换为文件内容 hash（防止 7 天 immutable 缓存错配） */
function syncAssetVersions(text) {
  return text.replace(
    /assets\/(docs\.css|guides\.js|style\.css|script\.js|release-notes\.js)(\?v=[^"'\s>]+)?/g,
    (match, file) => (assetHashes[file] ? `assets/${file}?v=${assetHashes[file]}` : match)
  );
}

/**
 * 页面「内容」的最后修改日期，用于 sitemap lastmod、JSON-LD dateModified 与页面上的「最后更新」。
 *
 * 只把真正的内容改动算作修改：比较时先用 normalizeForDate 抹掉本脚本会自动改写的部分
 * （版本号、下载链接、docs.css 防缓存后缀、各类日期）。这样：
 * - 发版只替换版本号时不会刷新日期（否则所有页面每次都是同一天，搜索引擎会学着忽略 lastmod）；
 * - release.ps1 会先经 bump-version.ps1 跑一次本脚本、再跑一次，第二次看到的「未提交改动」
 *   只有版本号，同样不会误判为内容更新；
 * - 内容改动即使混在发版提交里，也能按那次提交的日期识别出来。
 *
 * 判断顺序：工作区与 HEAD 内容不同 → 今天（这次会一起提交）；否则沿 git 历史往回找
 * 最近一次内容有变化的提交，取其日期。git 不可用时回退为今天。
 */
const DATE_PLACEHOLDER = '0000-00-00';
function normalizeForDate(text) {
  return syncSecondaryPage(text.replace(/\r\n/g, '\n'), DATE_PLACEHOLDER)
    .replace(/<lastmod>[^<]*<\/lastmod>/g, '')
    // 只改静态资源防缓存后缀不算内容更新
    .replace(/assets\/(docs\.css|guides\.js|style\.css|script\.js|release-notes\.js)\?v=[^"'\s>]+/g, 'assets/$1')
    .trim();
}

function contentDate(file) {
  const rel = path.relative(repoRoot, file).replace(/\\/g, '/');
  const git = (args) =>
    execFileSync('git', args, {
      cwd: repoRoot,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  const show = (rev) => {
    try {
      return git(['show', `${rev}:${rel}`]);
    } catch {
      return null; // 该提交里不存在这个文件（新建或已删除）
    }
  };
  try {
    const head = show('HEAD');
    if (head === null || normalizeForDate(fs.readFileSync(file, 'utf8')) !== normalizeForDate(head)) {
      return today;
    }
    const commits = git(['log', '-n', '100', '--date=short', '--format=%H %cd', '--', rel])
      .split('\n')
      .map((line) => line.trim().split(' '))
      .filter(([hash, date]) => hash && /^\d{4}-\d{2}-\d{2}$/.test(date || ''));
    for (const [hash, date] of commits) {
      const current = show(hash);
      if (current === null) continue;
      const parent = show(`${hash}^`);
      if (parent === null || normalizeForDate(current) !== normalizeForDate(parent)) return date;
    }
    return commits.length ? commits[commits.length - 1][1] : today;
  } catch {
    return today;
  }
}

/**
 * 每次发版都会实际变化的页面（版本号、下载区是页面主体内容），日期固定取今天；
 * 其余页面（教程、关于页、llms.txt 以外的 GEO 页）按 contentDate 计算。
 */
const releaseDrivenPages = new Set([
  path.join(websiteDir, 'index.html'),
  path.join(websiteDir, 'en', 'index.html'),
  path.join(websiteDir, 'llms.txt'),
]);
const pageDates = new Map();
function pageDate(file) {
  if (releaseDrivenPages.has(file)) return today;
  if (!pageDates.has(file)) pageDates.set(file, contentDate(file));
  return pageDates.get(file);
}

/** 同步 JSON-LD dateModified 与 <time class="last-updated"> 的日期 */
function syncGeoDates(text, date = today) {
  return text
    .replace(/"dateModified":\s*"[^"]*"/g, `"dateModified": "${date}"`)
    .replace(
      /(<time\s+class="last-updated"\s+datetime=")[^"]*(">)[^<]*(<\/time>)/g,
      `$1${date}$2${date}$3`
    );
}

/** 同步教程页 / 英文页 / 404 页 / 关于页 / llms.txt 中的版本号、下载链接、资源版本后缀与日期 */
function syncSecondaryPage(text, date) {
  return syncMacSignedBuild(
    syncAssetVersions(
      syncGeoDates(
        text
          .replace(
            /(<[a-zA-Z0-9]+\b[^>]*class="[^"]*\bcurrent-version-tag\b[^"]*"[^>]*>)\s*v?[0-9.]+\s*(<\/[a-zA-Z0-9]+>)/g,
            `$1${tag}$2`
          )
          .replace(/AI-Helper-v\d+\.\d+\.\d+-(?!macos\.)/g, `AI-Helper-${tag}-`)
          .replace(/(?<=TF49\/AI-Helper\/)releases\/download\/v\d+\.\d+\.\d+/g, `releases/download/${tag}`)
          .replace(/(?<=TF49\/AI-Helper\/)releases\/tag\/v\d+\.\d+\.\d+/g, `releases/tag/${tag}`)
          .replace(/"softwareVersion":\s*"[^"]*"/g, `"softwareVersion": "${targetVersion}"`)
          // llms.txt 中的纯文本版本行
          .replace(/^- Current version: v[0-9.]+ \(last updated: [0-9-]+\)$/m, `- Current version: ${tag} (last updated: ${today})`),
        date
      )
    )
  );
}

// 在写入任何文件之前，先算好所有 GEO 页面与 sitemap 页面的内容日期
const geoFiles = [
  path.join(websiteDir, 'llms.txt'),
  path.join(websiteDir, '404.html'),
  path.join(websiteDir, 'about.html'),
  path.join(websiteDir, 'en', 'index.html'),
];
for (const guidesDir of [path.join(websiteDir, 'guides'), path.join(websiteDir, 'en', 'guides')]) {
  if (!fs.existsSync(guidesDir)) continue;
  for (const name of fs.readdirSync(guidesDir)) {
    if (name.endsWith('.html')) geoFiles.push(path.join(guidesDir, name));
  }
}
for (const file of geoFiles) {
  if (fs.existsSync(file)) pageDate(file);
}

// 写入任何文件之前先校验所有页面的 JSON-LD：结构化数据损坏时直接中止，
// 避免发版时改了一半文件、最后在生成 llms-full.txt 时才失败
for (const file of [path.join(websiteDir, 'index.html'), ...geoFiles.filter((f) => f.endsWith('.html'))]) {
  if (!fs.existsSync(file)) continue;
  const html = fs.readFileSync(file, 'utf8');
  for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
    try {
      JSON.parse(match[1]);
    } catch (error) {
      console.error(`[sync-website] ${path.relative(repoRoot, file)} 的 JSON-LD 无法解析：${error.message}`);
      process.exit(1);
    }
  }
}

/** sitemap 中的 <loc> 映射到 website/ 下的文件 */
function sitemapLocToFile(loc) {
  const urlPath = new URL(loc).pathname;
  const rel = urlPath.endsWith('/') ? `${urlPath}index.html` : urlPath;
  return path.join(websiteDir, ...rel.split('/').filter(Boolean));
}
const sitemapPath = path.join(websiteDir, 'sitemap.xml');
if (fs.existsSync(sitemapPath)) {
  const locs = fs.readFileSync(sitemapPath, 'utf8').match(/<loc>[^<]+<\/loc>/g) || [];
  for (const loc of locs) {
    const file = sitemapLocToFile(loc.slice(5, -6));
    if (fs.existsSync(file)) pageDate(file);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 1. 同步 website/index.html
// ─────────────────────────────────────────────────────────────────────────────
const indexHtmlPath = path.join(repoRoot, 'website', 'index.html');
if (fs.existsSync(indexHtmlPath)) {
  let html = fs.readFileSync(indexHtmlPath, 'utf8');

  // 1.1 注入 / 确保包含 HTTP 强缓存禁用 meta 标签（防止浏览器缓存旧 HTML）
  const cacheMeta = `  <meta http-equiv="Cache-Control" content="no-cache, no-store, must-revalidate">\n  <meta http-equiv="Pragma" content="no-cache">\n  <meta http-equiv="Expires" content="0">`;
  if (!html.includes('http-equiv="Cache-Control"')) {
    html = html.replace(/(<meta\s+name="viewport"[^>]*>)/i, `$1\n${cacheMeta}`);
  }

  // 1.2 资源防缓存版本后缀（按文件内容 hash 自动更新，兼容 7 天 immutable 缓存）
  html = syncAssetVersions(html);

  // 1.3 替换所有带有 current-version-tag class 的标签内容（如 span, strong, small 等）
  html = html.replace(
    /(<[a-zA-Z0-9]+\b[^>]*class="[^"]*\bcurrent-version-tag\b[^"]*"[^>]*>)\s*v?[0-9.]+\s*(<\/[a-zA-Z0-9]+>)/g,
    `$1${tag}$2`
  );

  // 1.4 Hero 下载按钮文本（确保 UTF-8 中文不乱码）
  html = html.replace(
    /(<span\s+id="hero-btn-text">)[^<]*(<\/span>)/g,
    `$1立即下载 Windows 安装包 (${tag})$2`
  );

  // 1.5 替换所有 Windows 通用安装包和压缩包文件名中的版本号（保留 macOS 独立签名版 vX.Y.Z-macos.N）
  html = html.replace(/AI-Helper-v\d+\.\d+\.\d+-(?!macos\.)/g, `AI-Helper-${tag}-`);

  // 1.6 仅替换本仓库（TF49/AI-Helper）的 GitHub Release 路径版本号
  html = html.replace(/(?<=TF49\/AI-Helper\/)releases\/download\/v\d+\.\d+\.\d+/g, `releases/download/${tag}`);
  html = html.replace(/(?<=TF49\/AI-Helper\/)releases\/tag\/v\d+\.\d+\.\d+/g, `releases/tag/${tag}`);

  // 1.6.1 同步 macOS 独立签名版链接与版本标记
  html = syncMacSignedBuild(html);

  // 1.7 校验和文件名
  html = html.replace(
    /(<code\s+id="checksum-setup-filename">)[^<]*(<\/code>)/g,
    `$1AI-Helper-${tag}-Windows-x64-Setup.exe$2`
  );

  // 1.8 结构化数据 Schema.org 软件版本号
  html = html.replace(/"softwareVersion":\s*"[^"]*"/g, `"softwareVersion": "${targetVersion}"`);

  // 1.9 GEO：结构化数据 dateModified 与页面可见的「最后更新」日期
  html = syncGeoDates(html);

  fs.writeFileSync(indexHtmlPath, html, 'utf8');
  console.log(`[sync-website] ✓ website/index.html 已同步 (版本: ${tag})`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 2. 同步 website/assets/diagnostics-core.js 与 website/diagnostics.html
//    (website/assets/script.js 已在计算内容 hash 前完成同步)
// ─────────────────────────────────────────────────────────────────────────────
const diagJsPath = path.join(repoRoot, 'website', 'assets', 'diagnostics-core.js');
if (fs.existsSync(diagJsPath)) {
  let js = fs.readFileSync(diagJsPath, 'utf8');
  js = js.replace(/this\.version\s*=\s*['"][^'"]*['"];/, `this.version = '${targetVersion}';`);
  fs.writeFileSync(diagJsPath, js, 'utf8');
  console.log(`[sync-website] ✓ website/assets/diagnostics-core.js 已同步 (version: ${targetVersion})`);
}

const diagHtmlPath = path.join(repoRoot, 'website', 'diagnostics.html');
if (fs.existsSync(diagHtmlPath)) {
  let html = fs.readFileSync(diagHtmlPath, 'utf8');
  html = html.replace(/diagnostics-core\.js(\?v=[^"'\s>]+)?/g, `diagnostics-core.js?v=${targetVersion}`);
  fs.writeFileSync(diagHtmlPath, html, 'utf8');
  console.log(`[sync-website] ✓ website/diagnostics.html 已同步 (防缓存版本: ${targetVersion})`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 3. 同步 website/version.json
// ─────────────────────────────────────────────────────────────────────────────
const versionData = {
  version: targetVersion,
  tag: tag,
  releaseDate,
  setupFileName: `AI-Helper-${tag}-Windows-x64-Setup.exe`,
  zipFileName: `AI-Helper-${tag}-Windows-x64-Standalone.zip`,
  macRepo: macBuild.repo,
  macArm64FileName: macBuild.arm64FileName,
  macArm64Tag: macBuild.tag,
  macX64Available: macBuild.hasX64,
  macX64FileName: macBuild.x64FileName,
  setupDownloadUrl: `${mirrorBase}/AI-Helper-${tag}-Windows-x64-Setup.exe`,
  ossSetupDownloadUrl: `${ossBase}/AI-Helper-${tag}-Windows-x64-Setup.exe`,
  zipDownloadUrl: `${mirrorBase}/AI-Helper-${tag}-Windows-x64-Standalone.zip`,
  macArm64DownloadUrl: macBuild.arm64DirectUrl,
  ossMacArm64DownloadUrl: macBuild.ossArm64Url,
  macX64DownloadUrl: macBuild.x64DirectUrl,
  fastSetupDownloadUrl: `${ghfastPrefix}https://github.com/${repoName}/releases/download/${tag}/AI-Helper-${tag}-Windows-x64-Setup.exe`,
  fastZipDownloadUrl: `${ghfastPrefix}https://github.com/${repoName}/releases/download/${tag}/AI-Helper-${tag}-Windows-x64-Standalone.zip`,
  fastMacArm64DownloadUrl: macBuild.arm64FastUrl,
  fastMacX64DownloadUrl: macBuild.x64FastUrl,
  githubSetupDownloadUrl: `https://github.com/${repoName}/releases/download/${tag}/AI-Helper-${tag}-Windows-x64-Setup.exe`,
  githubZipDownloadUrl: `https://github.com/${repoName}/releases/download/${tag}/AI-Helper-${tag}-Windows-x64-Standalone.zip`,
  githubMacArm64DownloadUrl: macBuild.arm64GithubUrl,
  githubMacX64DownloadUrl: macBuild.x64GithubUrl,
  macArm64ReleasePageUrl: macBuild.releasePageUrl,
  macReleasesUrl: macBuild.releasesUrl,
  releasePageUrl: `https://github.com/${repoName}/releases/tag/${tag}`
};

fs.writeFileSync(versionJsonPath, JSON.stringify(versionData, null, 2) + '\n', 'utf8');
console.log(`[sync-website] ✓ website/version.json 已生成 (发布日期: ${releaseDate})`);

// ─────────────────────────────────────────────────────────────────────────────
// 4. 同步 website/download-config.json（如果存在）
// ─────────────────────────────────────────────────────────────────────────────
const downloadConfigPath = path.join(repoRoot, 'website', 'download-config.json');
if (fs.existsSync(downloadConfigPath)) {
  try {
    const cfg = JSON.parse(fs.readFileSync(downloadConfigPath, 'utf8'));
    cfg.version = targetVersion;
    if (cfg.channels) {
      if (cfg.channels.oss) {
        cfg.channels.oss.downloadUrl = `${ossBase}/AI-Helper-${tag}-Windows-x64-Setup.exe`;
      }
      if (cfg.channels.direct) {
        cfg.channels.direct.downloadUrl = `${mirrorBase}/AI-Helper-${tag}-Windows-x64-Setup.exe`;
      }
      if (cfg.channels.mirror) {
        cfg.channels.mirror.downloadUrl = `${ghfastPrefix}https://github.com/${repoName}/releases/download/${tag}/AI-Helper-${tag}-Windows-x64-Setup.exe`;
      }
    }
    if (cfg.macosChannels) {
      if (cfg.macosChannels.arm64) {
        cfg.macosChannels.arm64.name = 'macOS Apple Silicon (M1–M5) · Developer ID 签名 + Apple 公证';
        cfg.macosChannels.arm64.repo = macBuild.repo;
        cfg.macosChannels.arm64.version = macBuild.tag;
        cfg.macosChannels.arm64.fileName = macBuild.arm64FileName;
        cfg.macosChannels.arm64.direct = macBuild.arm64DirectUrl;
        cfg.macosChannels.arm64.oss = macBuild.ossArm64Url;
        cfg.macosChannels.arm64.mirror = macBuild.arm64FastUrl;
        cfg.macosChannels.arm64.github = macBuild.arm64GithubUrl;
        cfg.macosChannels.arm64.releasePage = macBuild.releasePageUrl;
      }
      if (cfg.macosChannels.x64) {
        cfg.macosChannels.x64.name = macBuild.hasX64
          ? 'macOS Intel 架构 · 独立维护'
          : 'macOS Intel 架构（暂未提供独立公证包）';
        cfg.macosChannels.x64.repo = macBuild.repo;
        cfg.macosChannels.x64.available = macBuild.hasX64;
        cfg.macosChannels.x64.fileName = macBuild.x64FileName;
        cfg.macosChannels.x64.direct = macBuild.x64DirectUrl;
        cfg.macosChannels.x64.oss = '';
        cfg.macosChannels.x64.mirror = macBuild.x64FastUrl;
        cfg.macosChannels.x64.github = macBuild.x64GithubUrl;
        cfg.macosChannels.x64.releasePage = macBuild.releasesUrl;
      }
    }
    fs.writeFileSync(downloadConfigPath, JSON.stringify(cfg, null, 2) + '\n', 'utf8');
    console.log(`[sync-website] ✓ website/download-config.json 已同步 (版本: ${targetVersion})`);
  } catch (err) {
    console.warn(`[sync-website] 同步 download-config.json 警告:`, err.message);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 4.1 同步 GEO 相关页面：llms.txt、英文页、教程页、关于页、404 页
// ─────────────────────────────────────────────────────────────────────────────
for (const file of geoFiles) {
  if (!fs.existsSync(file)) continue;
  const date = pageDate(file);
  const before = fs.readFileSync(file, 'utf8');
  const after = syncSecondaryPage(before, date);
  if (after !== before) fs.writeFileSync(file, after, 'utf8');
  console.log(`[sync-website] ✓ ${path.relative(repoRoot, file).replace(/\\/g, '/')} 已同步 (内容日期: ${date})`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5. 同步 website/sitemap.xml 中的 <lastmod>（每页取各自的内容日期）
// ─────────────────────────────────────────────────────────────────────────────
if (fs.existsSync(sitemapPath)) {
  let sitemap = fs.readFileSync(sitemapPath, 'utf8');
  sitemap = sitemap.replace(/<url>[\s\S]*?<\/url>/g, (block) => {
    const loc = block.match(/<loc>([^<]+)<\/loc>/);
    if (!loc) return block;
    const file = sitemapLocToFile(loc[1]);
    const date = fs.existsSync(file) ? pageDate(file) : today;
    return block.replace(/<lastmod>[^<]*<\/lastmod>/, `<lastmod>${date}</lastmod>`);
  });
  fs.writeFileSync(sitemapPath, sitemap, 'utf8');
  console.log(`[sync-website] ✓ website/sitemap.xml 已同步 (lastmod 按页面内容日期)`);
}

// ─────────────────────────────────────────────────────────────────────────────
// 5.1 README 中的 macOS 独立签名版下载链接（其余 Windows 版本号由 bump-version.ps1 维护）
// ─────────────────────────────────────────────────────────────────────────────
for (const name of ['README.md', 'README_ZH.md']) {
  const file = path.join(repoRoot, name);
  if (!fs.existsSync(file)) continue;
  const before = fs.readFileSync(file, 'utf8');
  const after = syncMacSignedBuild(before);
  if (after !== before) {
    fs.writeFileSync(file, after, 'utf8');
    console.log(`[sync-website] ✓ ${name} 中的 macOS 签名版链接已同步 (${macBuild.tag})`);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 6. 由已同步的 llms.txt 与各页面重新生成 website/llms-full.txt
// ─────────────────────────────────────────────────────────────────────────────
execFileSync(process.execPath, [path.join(__dirname, 'build-llms-full.js')], { stdio: 'inherit' });

console.log(`[sync-website] 全部官网文件同步完成！`);
