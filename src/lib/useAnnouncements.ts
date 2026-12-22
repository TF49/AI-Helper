import { useEffect, useMemo, useRef, useState } from "react";
import {
  content,
  order,
  visible,
  versionOK,
  type Content,
} from "../../server/announcement-admin/shared.js";
import { legacyAnnouncements } from "./legacyAnnouncements";
import { isMac } from "./platform";
import type { AppSettings } from "../types";

export type Notice = Content & { id: string; reminder: number };
type Receipt = { read?: number; later?: number; until?: number };
type Receipts = Record<string, Receipt>;
type Feed = { items: Notice[]; etag: string; checked: number };
const platform = isMac() ? "macos" : "windows";
const receiptsKey = "ai_helper_announcement_receipts";
const archive: Notice[] = legacyAnnouncements.map((a) => ({
  ...content({
    title: a.title,
    body: a.content,
    type: "release",
    publishAt: Date.parse(a.date + "T00:00:00Z"),
  }),
  id: a.id,
  reminder: 1,
}));
function persist(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 存储空间不足时保留本次会话的状态 */
  }
}
function loadReceipts(): Receipts {
  try {
    const existing = JSON.parse(localStorage.getItem(receiptsKey) || "null");
    if (existing && typeof existing === "object" && !Array.isArray(existing))
      return existing;
    const old = localStorage.getItem("ai_helper_read_announcement_id");
    // 旧版打开一次即读完当时的全部公告。首次安装只把归档当作历史。
    const start = old ? archive.findIndex((a) => a.id === old) : 0;
    return Object.fromEntries(
      archive
        .slice(start < 0 ? archive.length : start)
        .map((a) => [a.id, { read: 1 }]),
    );
  } catch {
    return {};
  }
}
function parseItems(items: unknown): Notice[] {
  if (!Array.isArray(items)) throw Error();
  return items
    .map((item) => {
      if (
        typeof item.id !== "string" ||
        !/^[0-9a-f-]{36}$/.test(item.id) ||
        !Number.isSafeInteger(item.reminder) ||
        item.reminder < 1 ||
        !item.publishAt
      )
        throw Error();
      return { ...content(item), id: item.id, reminder: item.reminder };
    })
    .sort(order);
}

function useFeed(version: string, minutes: number) {
  const [feed, setFeed] = useState<Feed>({ items: [], checked: 0, etag: "" });
  const [refreshing, setRefreshing] = useState(false);
  const [verified, setVerified] = useState(false);
  const refresh = useRef(() => {});
  useEffect(() => {
    if (!versionOK(version)) return;
    const key = "ai_helper_announcements:" + platform + ":" + version;
    const url =
      "https://helper.bob-api.com/api/announcements?" +
      new URLSearchParams({ platform, version });
    const interval =
      ([5, 10, 15, 30, 60].includes(minutes) ? minutes : 10) * 60000;
    let cache: Feed = { items: [], checked: 0, etag: "" };
    try {
      const saved = JSON.parse(localStorage.getItem(key) || "null");
      if (
        saved &&
        typeof saved.etag === "string" &&
        Number.isFinite(saved.checked)
      )
        cache = { ...saved, items: parseItems(saved.items) };
    } catch {
      /* 旧格式或损坏的缓存会在刷新时替换 */
    }
    // 允许离线浏览，但本次启动必须先确认公告仍在线才自动弹窗。
    setVerified(false);
    setFeed(cache);
    let stopped = false,
      next = 0,
      failures = 0,
      timer = 0;
    let active: AbortController | undefined;
    async function check() {
      if (stopped || active) return;
      clearTimeout(timer);
      active = new AbortController();
      const timeout = window.setTimeout(() => active?.abort(), 8000);
      setRefreshing(true);
      try {
        const res = await fetch(url, {
          signal: active.signal,
          credentials: "omit",
          redirect: "error",
          cache: "no-store",
          headers: cache.etag ? { "If-None-Match": cache.etag } : {},
        });
        if (res.status === 304 && cache.etag) {
          cache = { ...cache, checked: Date.now() };
        } else {
          if (!res.ok) throw Error();
          const data = await res.json();
          cache = {
            items: parseItems(data.items),
            checked: Date.now(),
            etag: res.headers.get("etag") || "",
          };
        }
        if (stopped) return;
        failures = 0;
        setVerified(true);
        persist(key, cache);
        setFeed(cache);
      } catch {
        if (!stopped) setVerified(false);
        failures++;
      } finally {
        clearTimeout(timeout);
        active = undefined;
        if (!stopped) {
          setRefreshing(false);
          const delay = failures
            ? Math.min(
                interval,
                5000 * 2 ** Math.min(failures - 1, 10) + Math.random() * 1500,
              )
            : interval;
          next = Date.now() + delay;
          timer = window.setTimeout(check, delay);
        }
      }
    }
    function resume() {
      if (!document.hidden && Date.now() >= next) void check();
    }
    refresh.current = check;
    void check();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    function reconnect() {
      if (failures) void check();
      else resume();
    }
    window.addEventListener("online", reconnect);
    return () => {
      stopped = true;
      clearTimeout(timer);
      active?.abort();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", reconnect);
    };
  }, [version, minutes]);
  return { feed, verified, refreshing, refresh: () => refresh.current() };
}

export function useAnnouncements(
  version: string,
  settings: AppSettings,
  blocked: boolean,
) {
  const { feed, verified, refresh, refreshing } = useFeed(
    version,
    settings.announcementInterval,
  );
  const [receipts, setReceipts] = useState(loadReceipts);
  const [now, setNow] = useState(Date.now);
  const [panel, setPanel] = useState<
    "center" | null | { id: string; reminder: number }
  >(null);
  const shown = useRef(new Set<string>());
  const [foreground, setForeground] = useState(!document.hidden);
  useEffect(() => {
    const update = () => setForeground(!document.hidden);
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => persist(receiptsKey, receipts), [receipts]);
  const items = useMemo(
    () => [
      ...feed.items.filter((a) =>
        visible(a, platform, version, Math.max(Date.now(), now)),
      ),
      ...archive,
    ],
    [feed, version, now],
  );
  const read = (a: Notice) => receipts[a.id]?.read === a.reminder;
  const popup =
    panel && panel !== "center"
      ? items.find((a) => a.id === panel.id && a.reminder === panel.reminder)
      : undefined;
  const key = (a: Notice) => a.id + ":" + a.reminder;
  useEffect(() => {
    const time = Date.now();
    const boundaries = feed.items
      .flatMap((a) => [a.expiresAt, receipts[a.id]?.until || 0])
      .filter((t) => t > time);
    const tick = () => setNow(Date.now());
    const timer = window.setTimeout(
      tick,
      Math.min(60000, ...boundaries.map((t) => t - time + 1)),
    );
    window.addEventListener("focus", tick);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", tick);
    };
  }, [feed, receipts, now]);

  useEffect(() => {
    if (
      panel &&
      panel !== "center" &&
      (!popup?.auto || blocked || !settings.showAnnouncementModal)
    )
      setPanel(null);
    if (
      !foreground ||
      blocked ||
      panel ||
      !settings.showAnnouncementModal ||
      refreshing ||
      !verified
    )
      return;
    const candidates = items.filter(
      (a) =>
        a.auto &&
        !read(a) &&
        !shown.current.has(key(a)) &&
        (receipts[a.id]?.later !== a.reminder ||
          (receipts[a.id].until || 0) <= Date.now()),
    );
    if (!candidates.length) return;
    // 同批只弹排序最高的一条。其他条目在中心保留未读。
    const timer = window.setTimeout(() => {
      if (
        document.hidden ||
        document.querySelector('[role="dialog"],[role="alertdialog"]')
      ) {
        setNow(Date.now());
        return;
      }
      for (const a of candidates) shown.current.add(key(a));
      const first = candidates[0];
      setPanel({ id: first.id, reminder: first.reminder });
    }, 750);
    return () => clearTimeout(timer);
  }, [
    panel,
    foreground,
    blocked,
    items,
    settings.showAnnouncementModal,
    receipts,
    popup,
    refreshing,
    verified,
  ]);

  function mark(list: Notice[]) {
    setReceipts((prev) => ({
      ...prev,
      ...Object.fromEntries(list.map((a) => [a.id, { read: a.reminder }])),
    }));
  }
  function later(a: Notice) {
    shown.current.delete(key(a));
    setReceipts((prev) => ({
      ...prev,
      [a.id]: { later: a.reminder, until: Date.now() + 3600000 },
    }));
    setPanel(null);
  }
  return {
    items,
    read,
    unread: items.filter((a) => !read(a)).length,
    popup,
    mark,
    later,
    open: !blocked && (panel === "center" || !!popup),
    openCenter: () => setPanel("center"),
    close: () => setPanel(null),
    refresh,
    refreshing,
    checked: feed.checked,
    cached: !verified && !refreshing && !!feed.checked,
  };
}
