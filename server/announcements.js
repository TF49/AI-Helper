import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import {
  content,
  order,
  visible,
  versionOK,
} from "./announcement-admin/shared.js";

const schema = readFileSync(
  new URL("./announcements.sql", import.meta.url),
  "utf8",
);
export async function initAnnouncements(conn) {
  try {
    await conn.query(
      "SELECT id, revision, reminder, state, payload, actor, updated_at FROM announcement_revisions LIMIT 0",
    );
  } catch (error) {
    if (error.code !== "ER_NO_SUCH_TABLE") throw error;
    await conn.query(schema);
  }
}

const latest = `SELECT r.* FROM announcement_revisions r
 JOIN (SELECT id,MAX(revision) revision FROM announcement_revisions GROUP BY id) current_rev
 USING(id,revision)`;

function unpack(row) {
  return {
    ...content(row.payload),
    id: row.id,
    reminder: row.reminder,
    revision: row.revision,
    state: row.state,
    updatedAt: row.updated_at,
    actor: row.actor,
  };
}

export function registerAnnouncements(app, database, authorize, limiter) {
  app.use(
    "/announcement-admin",
    (req, res, next) => {
      res.set("Cache-Control", "no-store");
      res.set(
        "Content-Security-Policy",
        "default-src 'self'; img-src https://helper.bob-api.com https://bob-api.com; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
      );
      next();
    },
    express.static(
      fileURLToPath(new URL("./announcement-admin/", import.meta.url)),
      { cacheControl: false },
    ),
  );

  function route(handler) {
    return async (req, res) => {
      try {
        const db = database();
        if (!db)
          return res
            .status(503)
            .json({ error: "公告数据库未就绪，请稍后重试" });
        await handler(req, res, db);
      } catch (e) {
        if (e.code === "ER_DUP_ENTRY")
          return res.status(409).json({ error: "公告已被修改，请刷新后重试" });
        console.error("[Announcements]", e.code || e.name);
        res
          .set("Cache-Control", "no-store")
          .status(503)
          .json({ error: "公告服务暂不可用，请稍后重试" });
      }
    };
  }

  app.get(
    "/api/announcements",
    route(async (req, res, db) => {
      const { platform, version } = req.query;
      if (!["windows", "macos"].includes(platform) || !versionOK(version))
        return res.status(400).json({ error: "需要有效的平台和客户端版本" });
      const [rows] = await db.query(latest + " WHERE r.state='published'");
      const now = Date.now();
      const items = rows
        .map((r) => ({ ...content(r.payload), id: r.id, reminder: r.reminder }))
        .filter((a) => visible(a, platform, version, now))
        .sort(order);
      // Express 为确定性响应生成弱 ETag 并处理 If-None-Match。
      res.set("Cache-Control", "public, no-cache, must-revalidate");
      res.json({ items });
    }),
  );

  const admin = express.Router();
  app.use(
    "/api/admin/announcements",
    (req, res, next) => {
      res.set("Cache-Control", "no-store");
      next();
    },
    limiter,
    authorize,
    admin,
  );
  admin.get(
    "/",
    route(async (req, res, db) => {
      const [rows] = await db.query(latest + " ORDER BY updated_at DESC");
      res.json({ items: rows.map(unpack) });
    }),
  );
  admin.get(
    "/:id/history",
    route(async (req, res, db) => {
      const [rows] = await db.execute(
        "SELECT * FROM announcement_revisions WHERE id=? ORDER BY revision DESC",
        [req.params.id],
      );
      res.json({ items: rows.map(unpack) });
    }),
  );

  const save = route(async (req, res, db) => {
    const input = req.body ?? {};
    const id = req.params.id || randomUUID();
    let previous;
    if (req.params.id) {
      const [rows] = await db.execute(
        "SELECT * FROM announcement_revisions WHERE id=? ORDER BY revision DESC LIMIT 1",
        [id],
      );
      if (!rows.length || rows[0].state === "deleted")
        return res.status(404).json({ error: "公告不存在或已删除" });
      previous = unpack(rows[0]);
      if (input.revision !== previous.revision)
        return res.status(409).json({ error: "公告已被修改，请刷新后重试" });
    }
    const state = req.method === "DELETE" ? "deleted" : input.state;
    if (
      !["draft", "published", "withdrawn", "deleted"].includes(state) ||
      (state === "deleted" && req.method !== "DELETE") ||
      (state === "withdrawn" && previous?.state !== "published") ||
      (state === "draft" && previous?.state === "published")
    )
      return res
        .status(400)
        .json({ error: "状态不正确，已发布公告请先下架再转为草稿" });
    const now = Date.now();
    let payload;
    try {
      payload = content(
        ["deleted", "withdrawn"].includes(state)
          ? previous
          : {
              ...input,
              publishAt: input.publishAt || (state === "published" ? now : 0),
            },
      );
      if (
        state === "published" &&
        payload.expiresAt &&
        payload.expiresAt <= now
      )
        throw Error("过期时间必须在未来");
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
    const revision = (previous?.revision ?? 0) + 1;
    const reminder =
      (previous?.reminder ?? 1) +
      Number(!!previous && state === "published" && input.remind === true);
    await db.execute(
      `INSERT INTO announcement_revisions (id,revision,reminder,state,payload,actor,updated_at)
        VALUES(?,?,?,?,?,?,?)`,
      [
        id,
        revision,
        reminder,
        state,
        JSON.stringify(payload),
        req.user.username,
        now,
      ],
    );
    res.status(previous ? 200 : 201).json({
      ...payload,
      id,
      revision,
      reminder,
      state,
      updatedAt: now,
      actor: req.user.username,
    });
  });
  admin.post("/", save);
  admin.put("/:id", save);
  admin.delete("/:id", save);
}
