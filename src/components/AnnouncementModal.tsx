import { useEffect, useRef, useState } from "react";
import {
  Bell,
  CheckCheck,
  ChevronRight,
  ExternalLink,
  Pin,
  RefreshCw,
  Clock3,
  ArrowLeft,
} from "lucide-react";
import {
  types,
  important,
  markdown,
} from "../../server/announcement-admin/shared.js";
import { type Notice, type useAnnouncements } from "../lib/useAnnouncements";
import { openUrl } from "../lib/api";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "./ui/dialog";
import { cn } from "../lib/utils";

type Center = ReturnType<typeof useAnnouncements>;
const date = (t: number) =>
  new Date(t).toLocaleString("zh-CN", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

function Meta({ item }: { item: Notice }) {
  return (
    <span className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
      <span
        className={cn(
          "rounded-md px-2 py-0.5 font-semibold",
          item.type === "urgent"
            ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
            : important(item.type)
              ? "bg-amber-500/10 text-amber-600 dark:text-amber-400"
              : "bg-blue-500/10 text-blue-600 dark:text-blue-400",
        )}
      >
        {types[item.type]}
      </span>
      {item.pinned && (
        <span className="flex items-center gap-1">
          <Pin size={11} />
          置顶
        </span>
      )}
      {date(item.publishAt)}
    </span>
  );
}

function Body({ item }: { item: Notice }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ref.current) markdown(ref.current, item.body);
  }, [item.body]);
  return (
    <div className="min-h-0 overflow-y-auto px-6 py-4">
      {item.image && (
        <img
          className="mb-4 max-h-[30vh] w-full rounded-xl object-contain"
          src={item.image}
          referrerPolicy="no-referrer"
          alt="公告封面"
        />
      )}
      <div
        ref={ref}
        className="select-text whitespace-pre-wrap break-words text-sm leading-7 text-slate-600 dark:text-slate-300 [&_h3]:font-bold [&_h3]:my-2 [&_a]:text-blue-500 [&_a]:underline [&_code]:bg-slate-500/10 [&_pre]:whitespace-pre-wrap [&_pre]:bg-slate-500/10 [&_pre]:rounded-xl [&_pre]:p-3"
      />
      {item.url && (
        <Button
          className="mt-4 max-w-full"
          size="sm"
          onClick={() => void openUrl(item.url)}
        >
          <span className="truncate">{item.button}</span>
          <ExternalLink size={14} />
        </Button>
      )}
    </div>
  );
}

export function AnnouncementModal({ center: c }: { center: Center }) {
  const [filter, setFilter] = useState("全部");
  const [selected, setSelected] = useState("");
  const item = c.popup || c.items.find((a) => a.id === selected);
  useEffect(() => {
    if (!c.open) {
      setSelected("");
      setFilter("全部");
    }
  }, [c.open]);
  const back = () => (c.popup ? c.close() : setSelected(""));
  const list = c.items.filter((a) =>
    filter === "未读"
      ? !c.read(a)
      : filter === "重要"
        ? important(a.type)
        : true,
  );
  return (
    <Dialog
      open={c.open}
      onOpenChange={(open) => {
        if (!open) c.close();
      }}
    >
      <DialogContent className="flex max-h-[85vh] w-[92vw] max-w-xl flex-col gap-0 overflow-hidden p-0">
        <div className="flex shrink-0 items-start gap-3 border-b border-slate-200/70 bg-gradient-to-r from-blue-500/[.07] to-transparent p-5 pr-12 dark:border-white/10">
          <span
            className={cn(
              "grid h-10 w-10 shrink-0 place-items-center rounded-2xl text-white shadow-sm",
              item?.type === "urgent" ? "bg-rose-500" : "bg-blue-600",
            )}
          >
            <Bell size={19} />
          </span>
          <div className="min-w-0 space-y-1.5">
            <DialogTitle className="break-words text-base font-bold leading-snug">
              {item?.title || "公告中心"}
            </DialogTitle>
            <DialogDescription asChild>
              <div className="text-xs">
                {item ? (
                  <Meta item={item} />
                ) : (
                  <span>
                    {c.unread} 条未读 ·{" "}
                    {c.cached && "本地缓存 · "}
                    {c.checked ? "上次同步 " + date(c.checked) : "历史公告"}
                  </span>
                )}
              </div>
            </DialogDescription>
          </div>
        </div>
        {item ? (
          <>
            <Body item={item} />
            <div className="flex items-center justify-end gap-2 border-t border-slate-200/70 p-4 dark:border-white/10">
              {!c.popup && (
                <Button
                  variant="ghost"
                  className="mr-auto"
                  size="sm"
                  onClick={back}
                >
                  <ArrowLeft size={14} />
                  返回列表
                </Button>
              )}
              {!c.read(item) && item.auto && item.later && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => c.later(item)}
                >
                  <Clock3 size={14} />1 小时后提醒
                </Button>
              )}
              <Button
                size="sm"
                onClick={() => {
                  c.mark([item]);
                  back();
                }}
              >
                {c.read(item) ? "我知道了" : "标记已读"}
              </Button>
            </div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1 px-5 py-3">
              {["全部", "未读", "重要"].map((t) => (
                <Button
                  key={t}
                  size="sm"
                  variant={filter === t ? "default" : "ghost"}
                  aria-pressed={filter === t}
                  onClick={() => setFilter(t)}
                >
                  {t}
                </Button>
              ))}
              <Button
                className="ml-auto"
                size="sm"
                variant="ghost"
                disabled={!c.unread}
                onClick={() => c.mark(c.items)}
              >
                <CheckCheck size={15} />
                全部已读
              </Button>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={c.refreshing}
                title="刷新公告"
                aria-label="刷新公告"
                onClick={c.refresh}
              >
                <RefreshCw
                  size={14}
                  className={c.refreshing ? "animate-spin" : ""}
                />
              </Button>
            </div>
            <div className="min-h-0 space-y-2 overflow-y-auto px-5 pb-5">
              {!list.length && (
                <p className="py-12 text-center text-sm text-slate-500">
                  {filter === "未读" ? "已读完全部公告" : "暂无重要公告"}
                </p>
              )}
              {list.map((a) => (
                <button
                  key={a.id}
                  onClick={() => setSelected(a.id)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-slate-200/80 p-4 text-left transition-colors hover:bg-blue-500/5 dark:border-white/10"
                >
                  <span className="min-w-0 flex-1 space-y-2">
                    <span className="block break-words text-sm font-semibold">
                      {a.title}
                    </span>
                    <Meta item={a} />
                  </span>
                  <span
                    className={cn(
                      "flex items-center gap-1 text-xs",
                      c.read(a) ? "text-slate-400" : "text-rose-500",
                    )}
                  >
                    {!c.read(a) && (
                      <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                    )}
                    {c.read(a) ? "已读" : "未读"}
                  </span>
                  <ChevronRight size={14} className="text-slate-400" />
                </button>
              ))}
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
