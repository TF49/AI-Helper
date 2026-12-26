import { types, platforms, content, important, markdown } from "./shared.js";
const $ = (selector) => document.querySelector(selector);
const login = $("#login"),
  form = $("#editor"),
  library = $("#library"),
  fields = form.elements;
const path = "/api/admin/announcements";
let token = "",
  items = [],
  editing = null,
  busy = false;
const date = (n) =>
  n ? new Date(n).toLocaleString("zh-CN", { hour12: false }) : "—";
const local = (n) =>
  n
    ? new Date(n - new Date(n).getTimezoneOffset() * 60000)
        .toISOString()
        .slice(0, 23)
    : "";
function node(tag, text, style) {
  const el = document.createElement(tag);
  if (text) el.textContent = text;
  if (style) el.className = style;
  return el;
}
function action(title, fn, style) {
  const b = node("button", title, style);
  b.onclick = () => run(fn);
  return b;
}
function message(text = "") {
  $("#message").hidden = !text;
  $("#message").textContent = text;
}
async function run(fn) {
  if (busy) return;
  busy = true;
  message();
  try {
    await fn();
  } catch (e) {
    message(e.message);
  } finally {
    busy = false;
  }
}
async function api(endpoint, method = "GET", data) {
  const res = await fetch(endpoint, {
    method,
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(data),
  });
  if (res.status === 401 && token) signOut();
  const result = await res.json().catch(() => {
    throw Error("服务响应异常，请检查后台接口并刷新列表确认保存结果");
  });
  if (!res.ok) throw Error(result.error || "请求失败");
  return result;
}
function signOut() {
  token = "";
  items = [];
  editing = null;
  form.reset();
  $("#list").replaceChildren();
  $("#detail").replaceChildren();
  $("dialog").close();
  $("main").hidden = $("#logout").hidden = true;
  login.hidden = false;
}
login.onsubmit = (e) => {
  e.preventDefault();
  run(async () => {
    const data = Object.fromEntries(new FormData(login));
    const result = await api("/api/auth/login", "POST", data);
    token = result.token;
    login.reset();
    login.hidden = true;
    $("main").hidden = $("#logout").hidden = false;
    showList();
    await reload();
  });
};
$("#logout").onclick = () =>
  run(async () => {
    try {
      await api("/api/auth/logout", "POST");
    } finally {
      signOut();
    }
  });
$("#theme").onclick = () => {
  const root = document.documentElement;
  root.dataset.theme =
    (root.dataset.theme ||
      (matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light")) === "dark"
      ? "light"
      : "dark";
};
for (const [field, values] of [
  [fields.type, types],
  [fields.platform, platforms],
]) {
  for (const [value, label] of Object.entries(values))
    field.add(new Option(label, value));
}
$("#zone").textContent =
  "按当前时区填写 · " + Intl.DateTimeFormat().resolvedOptions().timeZone;
function status(a) {
  if (a.state !== "published")
    return { withdrawn: "已下架", draft: "草稿", deleted: "已删除" }[a.state];
  if (a.publishAt > Date.now()) return "待发布";
  return a.expiresAt && a.expiresAt <= Date.now() ? "已过期" : "生效中";
}
async function reload() {
  items = (await api(path)).items;
  render();
}
function showList() {
  library.hidden = false;
  form.hidden = true;
  message();
  render();
}
function render() {
  const list = $("#list");
  list.replaceChildren();
  for (const a of items) {
    const state = status(a),
      filter = $("#status").value;
    if (
      !a.title.includes($("#search").value) ||
      (filter === "全部状态" ? a.state === "deleted" : filter !== state)
    )
      continue;
    const card = node("article", "", "panel"),
      group = node("div", "", "bar");
    group.append(
      node("span", state, state === "生效中" ? "live" : "tag"),
      node(
        "small",
        [
          types[a.type],
          platforms[a.platform],
          a.pinned ? "置顶" : "",
          "优先级 " + a.priority,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    const buttons = node("div", "", "bar");
    if (a.state !== "deleted") {
      buttons.append(action("编辑", () => edit(a)));
      if (a.state === "published")
        buttons.append(action("下架", () => change(a, "withdrawn")));
      else buttons.append(action("发布", () => edit(a)));
      buttons.append(action("删除", () => change(a, "deleted"), "danger"));
    }
    buttons.append(
      action("历史记录", async () => {
        const history = (await api(path + "/" + a.id + "/history")).items;
        openDialog("历史记录", history);
      }),
    );
    card.append(
      group,
      node("h2", a.title),
      node(
        "small",
        "发布 " +
          date(a.publishAt) +
          "　更新 " +
          date(a.updatedAt) +
          "　过期 " +
          date(a.expiresAt),
      ),
      buttons,
    );
    list.append(card);
  }
  if (!list.childElementCount)
    list.append(
      node(
        "p",
        items.length
          ? "当前筛选条件下暂无公告"
          : "暂无公告，点击「新建公告」开始编辑。",
        "empty panel",
      ),
    );
}
$("#reload").onclick = () => run(reload);
$("#search").oninput = $("#status").onchange = render;
setInterval(() => {
  if (token && !library.hidden && !$("dialog").open) render();
}, 30000);
$("#new").onclick = () => edit();
$("#back").onclick = showList;
function options() {
  fields.auto.disabled = !important(fields.type.value);
  fields.later.disabled = fields.auto.disabled || !fields.auto.checked;
}
fields.type.onchange = fields.auto.onchange = options;
function edit(a) {
  message();
  editing = a;
  form.reset();
  library.hidden = true;
  form.hidden = false;
  $("#heading").textContent = a ? "编辑公告" : "新建公告";
  $("#draft").hidden = a?.state === "published";
  $("#publish").textContent =
    a?.state === "published" ? "更新发布" : "发布公告";
  $("#again").hidden = !a;
  if (a) {
    for (const field of fields) {
      if (!Object.hasOwn(a, field.name)) continue;
      const v = a[field.name];
      if (field.type === "checkbox") field.checked = v;
      else field.value = field.type === "datetime-local" ? local(v) : String(v);
    }
  }
  options();
  window.scrollTo(0, 0);
}
function read() {
  const v = Object.fromEntries(new FormData(form));
  return content({
    ...v,
    priority: Number(v.priority),
    versions: v.versions.split(/[,，\s]+/).filter(Boolean),
    pinned: !!v.pinned,
    auto: !!v.auto,
    later: !!v.later,
    publishAt: Date.parse(v.publishAt) || 0,
    expiresAt: Date.parse(v.expiresAt) || 0,
  });
}
async function change(a, state) {
  if (
    !confirm(
      (state === "deleted" ? "删除" : "下架") +
        "「" +
        a.title +
        "」？客户端下次刷新后将不再显示。",
    )
  )
    return;
  await api(path + "/" + a.id, state === "deleted" ? "DELETE" : "PUT", {
    revision: a.revision,
    state,
  });
  await reload();
}
async function save(state) {
  const data = read();
  const result = await api(
    path + (editing ? "/" + editing.id : ""),
    editing ? "PUT" : "POST",
    {
      ...data,
      state,
      revision: editing?.revision,
      remind: fields.remind.checked,
    },
  );
  items = [result, ...items.filter((a) => a.id !== result.id)];
  $("#status").selectedIndex = 0;
  $("#search").value = "";
  showList();
}
// 输入框内回车不得直接向用户发布。
form.onsubmit = (e) => e.preventDefault();
$("#publish").onclick = () => {
  if (form.reportValidity()) run(() => save("published"));
};
$("#draft").onclick = () => run(() => save("draft"));
$("#preview").onclick = () => run(() => openDialog("发布预览", [read()]));
$("#close").onclick = () => $("dialog").close();
function openDialog(title, entries) {
  $("#caption").textContent = title;
  const detail = $("#detail");
  detail.replaceChildren();
  for (const a of entries) {
    const section = node("section");
    if (a.revision)
      section.append(
        node(
          "small",
          [
            "修订 " + a.revision,
            {
              draft: "保存草稿",
              published: "发布",
              withdrawn: "下架",
              deleted: "删除",
            }[a.state],
            a.actor,
            date(a.updatedAt),
            "提醒批次 " + a.reminder,
          ].join(" · "),
        ),
      );
    section.append(
      node("h2", a.title),
      node(
        "small",
        [
          types[a.type],
          platforms[a.platform],
          a.pinned ? "置顶" : "",
          a.auto ? "自动弹窗" : "",
          a.auto && a.later ? "允许稍后提醒" : "",
          "优先级 " + a.priority,
          a.publishAt ? "发布 " + date(a.publishAt) : "立即发布",
          a.expiresAt ? "过期 " + date(a.expiresAt) : "长期有效",
          a.minVersion ? "最低 " + a.minVersion : "",
          a.maxVersion ? "最高 " + a.maxVersion : "",
          a.versions.length ? "指定 " + a.versions.join(", ") : "",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    );
    if (a.image) {
      const img = node("img");
      img.alt = "公告封面";
      img.referrerPolicy = "no-referrer";
      img.src = a.image;
      section.append(img);
    }
    const body = node("div", "", "body");
    markdown(body, a.body);
    section.append(body);
    if (a.url) {
      const link = node("a", a.button, "primary");
      link.href = a.url;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      section.append(link);
    }
    detail.append(section);
  }
  $("dialog").showModal();
}
