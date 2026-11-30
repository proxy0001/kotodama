import { Hono } from "hono";
import { auth, requireUser } from "./auth";
import { ITEM_BY_ID, ITEMS, UNITS } from "../shared/curriculum";
import { CHAT_ERRORS, profilePatchSchema, type User } from "../shared/types";
import { buildPlan } from "./engine/planner";
import { buildMap } from "./engine/readiness";
import { buildSessionContext, handleChat } from "./ai/chat";
import {
  bumpUsage,
  createSession,
  ensureUser,
  getProfile,
  getSession,
  latestSessionOn,
  loadStates,
  recentSkillCounts,
  sessionIdFor,
  sessionsWithoutDigest,
  latestSession,
  threadPage,
  today,
  userIdOf,
  type Env,
  type SessionRow,
} from "./db";
import { broadcast } from "./live";
import { finalizeDigests } from "./memory";

const app = new Hono<{ Bindings: Env; Variables: { user: User; userId: string } }>();

app.onError((err, c) => {
  console.error("unhandled", c.req.path, err);
  return c.text(CHAT_ERRORS.unknown.text, 500);
});

app.get("/api/health", (c) => c.json({ ok: true }));
app.route("/api/auth", auth);
app.use("/api/*", requireUser);
// every learner query below is scoped by this id (docs/03 ADR-005)
app.use("/api/*", async (c, next) => {
  if (c.get("user")) c.set("userId", userIdOf(c.get("user").email));
  return next();
});
app.get("/api/me", async (c) => {
  await ensureUser(c.env.DB, c.get("user"));
  return c.json(c.get("user"));
});

// ---------- sessions & the continuous thread (01 §4.7) ----------
async function newSession(env: Env, userId: string, origin: SessionRow["origin"], scopeItemIds?: string[]) {
  const now = Date.now();
  // close the books on earlier sessions first, so the new context carries their journal entries
  await finalizeDigests(env.DB, userId, await sessionsWithoutDigest(env.DB, userId));
  const prevId = await latestSession(env.DB, userId);
  const [states, profile, skillCounts] = await Promise.all([
    loadStates(env.DB, userId),
    getProfile(env.DB, userId),
    recentSkillCounts(env.DB, userId, now - 7 * 86400_000),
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
    seedSalt: `${userId}|${prevId ?? "-"}`, // different users / extra rounds get different exam samples
  });
  const date = today(env, now);
  const session: SessionRow = {
    id: await sessionIdFor(userId, date, origin, prevId),
    user_id: userId,
    date: plan.date,
    origin,
    plan,
    started_at: now,
    ended_at: null,
    summary: null,
    digest: null,
    compact: null,
    compact_upto: null,
  };
  const existing = await getSession(env.DB, userId, session.id);
  if (existing) return existing; // a duplicate request already opened this round
  session.plan.context = await buildSessionContext(env, session);
  return createSession(env.DB, session);
}

const publicSession = (s: Pick<SessionRow, "id" | "date" | "origin" | "ended_at" | "summary">) => ({
  id: s.id,
  date: s.date,
  origin: s.origin,
  ended: !!s.ended_at,
  summary: s.summary,
});

/** the current study round: today's latest, or a new one (extra = another round after finishing) */
app.post("/api/session", async (c) => {
  const userId = c.get("userId");
  await ensureUser(c.env.DB, c.get("user"));
  const { extra } = await c.req.json<{ extra?: boolean }>().catch(() => ({ extra: false }));
  let s = await latestSessionOn(c.env.DB, userId, today(c.env));
  if (!s || (extra && s.ended_at)) {
    s = await newSession(c.env, userId, "daily");
    c.executionCtx.waitUntil(broadcast(c.env, userId, { kind: "session", session_id: s.id }, c.req.header("x-device-id")));
  }
  const has = await c.env.DB.prepare("SELECT 1 FROM chat_messages WHERE user_id=? AND session_id=? LIMIT 1").bind(userId, s.id).first();
  return c.json({ session: publicSession(s), needs_opening: !has && !s.ended_at });
});

/** one page of the whole conversation, oldest→newest (scroll up = smaller `before`) */
app.get("/api/thread", async (c) => {
  const userId = c.get("userId");
  const before = Number(c.req.query("before")) || null;
  const limit = Math.min(100, Math.max(10, Number(c.req.query("limit")) || 40));
  const rows = await threadPage(c.env.DB, userId, before, limit);
  const ids = [...new Set(rows.map((r) => r.session_id))];
  const sessions = ids.length
    ? (
        await c.env.DB.prepare(
          `SELECT id, date, origin, ended_at, summary FROM sessions WHERE user_id=? AND id IN (${ids.map(() => "?").join(",")})`,
        )
          .bind(userId, ...ids)
          .all<any>()
      ).results.map(publicSession)
    : [];
  return c.json({
    messages: rows.map((r) => ({ id: r.id, role: r.role, parts: r.parts, metadata: { session_id: r.session_id, seq: r.seq, at: r.created_at } })),
    sessions,
    next_before: rows.length === limit ? rows[0].seq : null,
  });
});

/** WebSocket: this user's devices stay in sync (ADR-007) */
app.get("/api/live", async (c) => {
  if (!c.env.HUB || c.req.header("Upgrade") !== "websocket") return c.text("expected websocket", 426);
  const stub = c.env.HUB.get(c.env.HUB.idFromName(c.get("userId")));
  return stub.fetch(c.req.raw);
});

app.post("/api/chat/:sessionId", async (c) => {
  const userId = c.get("userId");
  const s = await getSession(c.env.DB, userId, c.req.param("sessionId"));
  if (!s) return c.json({ error: "session not found" }, 404);
  return handleChat(c.req.raw, c.env, (p) => c.executionCtx.waitUntil(p), userId, s, c.req.header("x-device-id") ?? null);
});

// ---------- speech → text fallback (docs/03 ADR-003) ----------
const STT_MODEL = "@cf/openai/whisper-large-v3-turbo";
app.post("/api/stt", async (c) => {
  if (!c.env.AI) return c.json({ error: "stt unavailable" }, 503);
  const buf = await c.req.arrayBuffer();
  if (buf.byteLength > 1_000_000) return c.json({ error: "too large" }, 413);
  if (buf.byteLength < 100) return c.json({ text: "" });
  const turns = await bumpUsage(c.env.DB, c.get("userId"), today(c.env));
  if (turns > Number(c.env.DAILY_TURN_LIMIT ?? 150)) return c.text(CHAT_ERRORS.daily_limit.text, 429);
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const zh = c.req.query("lang") === "zh";
  const r = await c.env.AI.run(STT_MODEL, {
    audio: btoa(bin),
    language: zh ? "zh" : "ja",
    // Whisper follows the script of the prompt → Traditional Chinese for our learners
    ...(zh ? { initial_prompt: "以下是繁體中文的句子，關於學日文的問題。" } : {}),
  });
  return c.json({ text: String(r?.text ?? "").trim() });
});

// ---------- cards ----------
app.get("/api/cards", async (c) => {
  const userId = c.get("userId");
  const q = c.req.query();
  const where: string[] = ["user_id = ?"];
  const args: unknown[] = [userId];
  if (q.kind) (where.push("kind = ?"), args.push(q.kind));
  if (q.skill) (where.push("skill = ?"), args.push(q.skill));
  if (q.outcome) {
    const list = q.outcome.split(",");
    where.push(`last_outcome IN (${list.map(() => "?").join(",")})`);
    args.push(...list);
  }
  if (q.from) (where.push("updated_at >= ?"), args.push(Number(q.from)));
  if (q.to) (where.push("updated_at < ?"), args.push(Number(q.to)));
  if (q.tag) (where.push("EXISTS (SELECT 1 FROM json_each(cards.tags) t WHERE t.value = ?)"), args.push(q.tag));
  if (q.q) (where.push("(title LIKE ? OR front LIKE ? OR back LIKE ?)"), args.push(`%${q.q}%`, `%${q.q}%`, `%${q.q}%`));
  if (q.cursor) (where.push("updated_at < ?"), args.push(Number(q.cursor)));
  const sql = `SELECT * FROM cards WHERE ${where.join(" AND ")} ORDER BY updated_at DESC LIMIT 60`;
  const { results } = await c.env.DB.prepare(sql).bind(...args).all<any>();
  const cards = results.map((r) => ({
    ...r,
    sources: [...new Set((JSON.parse(r.item_ids) as string[]).map((i) => (ITEM_BY_ID.get(i) as any)?.source).filter(Boolean))],
    item_ids: JSON.parse(r.item_ids),
    tags: JSON.parse(r.tags),
    front: JSON.parse(r.front),
    back: JSON.parse(r.back),
  }));
  return c.json({ cards, next: cards.length === 60 ? cards[59].updated_at : null });
});

app.post("/api/cards/review", async (c) => {
  const { card_ids } = await c.req.json<{ card_ids: string[] }>();
  if (!card_ids?.length) return c.json({ error: "no cards" }, 400);
  const { results } = await c.env.DB.prepare(
    `SELECT item_ids FROM cards WHERE user_id=? AND id IN (${card_ids.slice(0, 50).map(() => "?").join(",")})`,
  )
    .bind(c.get("userId"), ...card_ids.slice(0, 50))
    .all<{ item_ids: string }>();
  const ids = [...new Set(results.flatMap((r) => JSON.parse(r.item_ids) as string[]))];
  if (!ids.length) return c.json({ error: "這些卡片沒有可出題的項目" }, 400);
  const s = await newSession(c.env, c.get("userId"), "cards_review", ids.sort(() => Math.random() - 0.5));
  c.executionCtx.waitUntil(broadcast(c.env, c.get("userId"), { kind: "session", session_id: s.id }, c.req.header("x-device-id")));
  return c.json({ session: publicSession(s), needs_opening: true });
});

app.post("/api/cards/:id/flag", async (c) => {
  await c.env.DB.prepare("UPDATE cards SET flagged=1 WHERE id=? AND user_id=?").bind(c.req.param("id"), c.get("userId")).run();
  return c.json({ ok: true });
});

// ---------- map & profile ----------
app.get("/api/map", async (c) => {
  const states = await loadStates(c.env.DB, c.get("userId"));
  return c.json(buildMap(UNITS, ITEMS, states));
});

app.get("/api/profile", async (c) => c.json(await getProfile(c.env.DB, c.get("userId"))));
app.patch("/api/profile", async (c) => {
  const parsed = profilePatchSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: "invalid profile" }, 400);
  const entries = Object.entries(parsed.data);
  if (entries.length)
    await c.env.DB.prepare(`UPDATE learner_profile SET ${entries.map(([k]) => `${k}=?`).join(",")} WHERE user_id=?`)
      .bind(...entries.map(([, v]) => v ?? null), c.get("userId"))
      .run();
  c.executionCtx.waitUntil(broadcast(c.env, c.get("userId"), { kind: "profile" }, c.req.header("x-device-id")));
  return c.json(await getProfile(c.env.DB, c.get("userId")));
});

/** item states for client-side furigana decisions (learned kanji) */
app.get("/api/known", async (c) => {
  const { results } = await c.env.DB.prepare("SELECT item_id FROM item_states WHERE user_id=? AND mastery >= 0.4")
    .bind(c.get("userId"))
    .all<{ item_id: string }>();
  return c.json(results.map((r) => r.item_id));
});

export { UserHub } from "./live";

export default {
  fetch: app.fetch,
} satisfies ExportedHandler<Env>;
