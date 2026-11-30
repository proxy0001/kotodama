import { Hono } from "hono";
import { auth, requireUser } from "./auth";
import { ITEM_BY_ID, ITEMS, UNITS } from "../shared/curriculum";
import { CHAT_ERRORS, profilePatchSchema, type User } from "../shared/types";
import { buildPlan } from "./engine/planner";
import { buildMap } from "./engine/readiness";
import { buildSessionContext, handleChat } from "./ai/chat";
import {
  createSession,
  getProfile,
  getSession,
  latestDailySession,
  loadMessages,
  loadStates,
  recentSkillCounts,
  today,
  uid,
  type Env,
  type SessionRow,
} from "./db";

const app = new Hono<{ Bindings: Env; Variables: { user: User } }>();

app.onError((err, c) => {
  console.error("unhandled", c.req.path, err);
  return c.text(CHAT_ERRORS.unknown.text, 500);
});

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api/auth", auth);
app.use("/api/*", requireUser);
app.get("/api/me", (c) => c.json(c.get("user")));

// ---------- sessions ----------
async function newSession(env: Env, origin: SessionRow["origin"], scopeItemIds?: string[]) {
  const now = Date.now();
  const [states, profile, skillCounts] = await Promise.all([
    loadStates(env.DB),
    getProfile(env.DB),
    recentSkillCounts(env.DB, now - 7 * 86400_000),
  ]);
  const plan = buildPlan({
    items: ITEMS,
    states,
    now,
    date: today(env, now),
    minutes: profile?.daily_minutes,
    priorityUnit: profile?.priority_unit,
    startLevel: profile?.start_level,
    examDate: profile?.exam_date,
    scopeItemIds,
    recentSkillCounts: skillCounts,
  });
  const session: SessionRow = { id: uid(), date: plan.date, origin, plan, started_at: now, ended_at: null, summary: null };
  session.plan.context = await buildSessionContext(env, session);
  await createSession(env.DB, session);
  return session;
}

const publicSession = (s: SessionRow) => ({ id: s.id, date: s.date, origin: s.origin, ended: !!s.ended_at, summary: s.summary });

app.post("/api/session", async (c) => {
  const { extra } = await c.req.json<{ extra?: boolean }>().catch(() => ({ extra: false }));
  const date = today(c.env);
  let s = await latestDailySession(c.env.DB, date);
  if (!s || (extra && s.ended_at)) s = await newSession(c.env, "daily");
  const messages = await loadMessages(c.env.DB, s.id);
  return c.json({ session: publicSession(s), messages });
});

app.get("/api/session/:id", async (c) => {
  const s = await getSession(c.env.DB, c.req.param("id"));
  if (!s) return c.json({ error: "not found" }, 404);
  return c.json({ session: publicSession(s), messages: await loadMessages(c.env.DB, s.id) });
});

app.post("/api/chat/:sessionId", async (c) => {
  const s = await getSession(c.env.DB, c.req.param("sessionId"));
  if (!s) return c.json({ error: "session not found" }, 404);
  return handleChat(c.req.raw, c.env, (p) => c.executionCtx.waitUntil(p), s);
});

// ---------- cards ----------
app.get("/api/cards", async (c) => {
  const q = c.req.query();
  const where: string[] = [];
  const args: unknown[] = [];
  if (q.kind) (where.push("kind = ?"), args.push(q.kind));
  if (q.skill) (where.push("skill = ?"), args.push(q.skill));
  if (q.outcome) {
    const list = q.outcome.split(",");
    where.push(`last_outcome IN (${list.map(() => "?").join(",")})`);
    args.push(...list);
  }
  if (q.from) (where.push("created_at >= ?"), args.push(Number(q.from)));
  if (q.to) (where.push("created_at < ?"), args.push(Number(q.to)));
  if (q.tag) (where.push("tags LIKE ?"), args.push(`%"${q.tag}"%`));
  if (q.q) (where.push("(title LIKE ? OR front LIKE ? OR back LIKE ?)"), args.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`));
  if (q.cursor) (where.push("created_at < ?"), args.push(Number(q.cursor)));
  const sql = `SELECT * FROM cards ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY created_at DESC LIMIT 60`;
  const { results } = await c.env.DB.prepare(sql).bind(...args).all<any>();
  const cards = results.map((r) => ({
    ...r,
    sources: [...new Set((JSON.parse(r.item_ids) as string[]).map((i) => (ITEM_BY_ID.get(i) as any)?.source).filter(Boolean))],
    item_ids: JSON.parse(r.item_ids),
    tags: JSON.parse(r.tags),
    front: JSON.parse(r.front),
    back: JSON.parse(r.back),
  }));
  return c.json({ cards, next: cards.length === 60 ? cards[59].created_at : null });
});

app.post("/api/cards/review", async (c) => {
  const { card_ids } = await c.req.json<{ card_ids: string[] }>();
  if (!card_ids?.length) return c.json({ error: "no cards" }, 400);
  const { results } = await c.env.DB.prepare(
    `SELECT item_ids FROM cards WHERE id IN (${card_ids.slice(0, 50).map(() => "?").join(",")})`,
  )
    .bind(...card_ids.slice(0, 50))
    .all<{ item_ids: string }>();
  const ids = [...new Set(results.flatMap((r) => JSON.parse(r.item_ids) as string[]))];
  if (!ids.length) return c.json({ error: "這些卡片沒有可出題的項目" }, 400);
  const s = await newSession(c.env, "cards_review", ids.sort(() => Math.random() - 0.5));
  return c.json({ session: publicSession(s), messages: [] });
});

app.post("/api/cards/:id/flag", async (c) => {
  await c.env.DB.prepare("UPDATE cards SET flagged=1 WHERE id=?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

// ---------- map & profile ----------
app.get("/api/map", async (c) => {
  const states = await loadStates(c.env.DB);
  return c.json(buildMap(UNITS, ITEMS, states));
});

app.get("/api/profile", async (c) => c.json(await getProfile(c.env.DB)));
app.patch("/api/profile", async (c) => {
  const parsed = profilePatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid profile" }, 400);
  const entries = Object.entries(parsed.data);
  if (entries.length)
    await c.env.DB.prepare(`UPDATE learner_profile SET ${entries.map(([k]) => `${k}=?`).join(",")} WHERE id=1`)
      .bind(...entries.map(([, v]) => v ?? null))
      .run();
  return c.json(await getProfile(c.env.DB));
});

/** item states for client-side furigana decisions (learned kanji) */
app.get("/api/known", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT item_id FROM item_states WHERE mastery >= 0.4").all<{ item_id: string }>();
  return c.json(results.map((r) => r.item_id));
});

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
