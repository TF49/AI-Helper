// 同一套规则供 Express、网页预览及桌面渲染器使用。这里不能导入服务端配置。
export const types = {
  normal: "普通公告",
  important: "重要公告",
  urgent: "紧急公告",
  maintenance: "维护通知",
  event: "活动通知",
  release: "版本通知",
};
export const platforms = {
  all: "全部平台",
  windows: "Windows",
  macos: "macOS",
};
export const important = (type) => type === "urgent" || type === "important";
export function safeUrl(value, image = false) {
  if (
    typeof value !== "string" ||
    !value.startsWith("https://") ||
    value.length > 1024 ||
    /[\s\\]/.test(value)
  )
    return false;
  try {
    const u = new URL(value);
    const allowed = image
      ? ["helper.bob-api.com", "bob-api.com"]
      : ["helper.bob-api.com", "bob-api.com", "github.com"];
    if (!allowed.includes(u.hostname) || u.username || u.password || u.port)
      return false;
    if (
      u.hostname === "github.com" &&
      !u.pathname.startsWith("/TF49/AI-Helper/")
    )
      return false;
    const path = decodeURIComponent(u.pathname);
    return image
      ? /\.(png|jpe?g|webp|gif)$/i.test(path)
      : !/\.(exe|msi|dmg|pkg|bat|cmd|ps1|sh|app|zip|tar|gz)(\/|$)/i.test(
          path,
        ) && !/^\/downloads(\/|$)/i.test(path);
  } catch {
    return false;
  }
}

export const versionOK = (v) =>
  typeof v === "string" && /^\d{1,6}\.\d{1,6}\.\d{1,6}$/.test(v);
function compare(a, b) {
  const parts = b.split(".");
  for (const [i, n] of a.split(".").entries()) {
    const d = Number(n) - Number(parts[i]);
    if (d) return d;
  }
  return 0;
}
export function visible(a, platform, version, now) {
  return (
    (a.platform === "all" || a.platform === platform) &&
    a.publishAt <= now &&
    (!a.expiresAt || a.expiresAt > now) &&
    (!a.minVersion ||
      (versionOK(version) && compare(version, a.minVersion) >= 0)) &&
    (!a.maxVersion ||
      (versionOK(version) && compare(version, a.maxVersion) <= 0)) &&
    (!a.versions.length || a.versions.includes(version))
  );
}
export function order(a, b) {
  const rank = { urgent: 2, important: 1 };
  return (
    Number(b.pinned) - Number(a.pinned) ||
    b.priority - a.priority ||
    (rank[b.type] || 0) - (rank[a.type] || 0) ||
    b.publishAt - a.publishAt ||
    a.id.localeCompare(b.id)
  );
}

// 白名单拷贝，防止将编辑器或审计字段带到公共响应。
export function content(raw) {
  function field(key, max, required = false) {
    const v = raw[key] ?? "";
    if (typeof v !== "string" || v.length > max || (required && !v.trim()))
      throw Error("请检查标题、正文与字段长度");
    return v.trim();
  }
  const type = field("type", 16) || "normal",
    platform = field("platform", 12) || "all";
  const priority = raw.priority ?? 0;
  if (
    !Object.prototype.hasOwnProperty.call(types, type) ||
    !Object.prototype.hasOwnProperty.call(platforms, platform) ||
    !Number.isInteger(priority) ||
    priority < 0 ||
    priority > 999
  )
    throw Error("请检查类型、平台和优先级");
  const minVersion = field("minVersion", 20),
    maxVersion = field("maxVersion", 20),
    versions = raw.versions ?? [];
  if (
    !Array.isArray(versions) ||
    versions.length > 100 ||
    !versions.every(versionOK) ||
    (minVersion && !versionOK(minVersion)) ||
    (maxVersion && !versionOK(maxVersion)) ||
    (minVersion && maxVersion && compare(minVersion, maxVersion) > 0) ||
    versions.some(
      (v) =>
        (minVersion && compare(v, minVersion) < 0) ||
        (maxVersion && compare(v, maxVersion) > 0),
    )
  )
    throw Error("请填写三段版本号，指定版本须在范围内");
  const image = field("image", 1024),
    url = field("url", 1024),
    button = field("button", 32);
  if (image && !safeUrl(image, true))
    throw Error("请使用官网 HTTPS 图片直链（PNG、JPEG、WebP 或 GIF）");
  if ((url && !safeUrl(url)) || !!url !== !!button)
    throw Error("请同时填写按钮文字与允许的 HTTPS 地址");
  const publishAt = raw.publishAt ?? 0,
    expiresAt = raw.expiresAt ?? 0;
  if (
    ![publishAt, expiresAt].every(
      (n) => Number.isSafeInteger(n) && n >= 0 && n < 8640000000000000,
    ) ||
    (expiresAt && expiresAt <= publishAt)
  )
    throw Error("过期时间必须晚于发布时间");
  return {
    title: field("title", 100, true),
    body: field("body", 16000, true),
    type,
    platform,
    priority,
    minVersion,
    maxVersion,
    versions,
    image,
    url,
    button,
    publishAt,
    expiresAt,
    pinned: raw.pinned === true,
    auto: important(type) && raw.auto === true,
    later: important(type) && raw.later === true,
  };
}

// 有限 Markdown。标签固定，正文一律创建文本节点，原始 HTML 不会进入解析器。
export function markdown(root, body) {
  const fragment = document.createDocumentFragment();
  let code = null;
  for (const line of body.split(/\r?\n/)) {
    if (line.startsWith("```")) {
      code = code ? null : document.createElement("pre");
      if (code) fragment.append(code);
      continue;
    }
    if (code) {
      code.append(line + "\n");
      continue;
    }
    const heading = /^#{1,3} /.test(line);
    const row = document.createElement(heading ? "h3" : "p");
    const value = line.replace(/^#{1,3} /, "").replace(/^[-*] /, "• ");
    let pos = 0;
    for (const m of value.matchAll(
      /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]\[]+)\]\((https:\/\/[^\s()]+)\)/g,
    )) {
      row.append(value.slice(pos, m.index));
      const link = m[4] && safeUrl(m[4]);
      const el = document.createElement(
        link ? "a" : m[1] ? "strong" : m[2] ? "code" : "span",
      );
      el.textContent = m[1] || m[2] || m[3];
      if (link) {
        el.href = m[4];
        el.target = "_blank";
        el.rel = "noopener noreferrer";
      }
      row.append(el);
      pos = m.index + m[0].length;
    }
    row.append(value.slice(pos) || (!value ? "\u00a0" : ""));
    fragment.append(row);
  }
  root.replaceChildren(fragment);
}
