// D1 access. Every learner query is scoped by userId (docs/03 ADR-005) — there is no unscoped variant.
import type { Edge } from "../shared/curriculum";
import type { Outcome, Profile, SessionPlan, Skill, User } from "../shared/types";
import type { ItemState } from "./engine/srs";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** per-user live sync hub (docs/03 ADR-007) */
  HUB?: DurableObjectNamespace;
  /** Workers AI (speech-to-text fallback, docs/03 ADR-003) */
  AI?: { run(model: string, input: unknown): Promise<any> };
  ANTHROPIC_API_KEY: string;
  APP_PASSCODE?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  ALLOWED_EMAILS?: string;
  SESSION_SECRET: string;
  CLAUDE_MODEL?: string;
  CLAUDE_EFFORT?: string;
  DAILY_TURN_LIMIT?: string;
  WEB_SEARCH?: string;
  TZ_OFFSET_MIN?: string;
}

export const uid = () => crypto.randomUUID();
export const userIdOf = (email: string) => email.trim().toLowerCase();

export function today(env: Env, now = Date.now()): string {
  const off = Number(env.TZ_OFFSET_MIN ?? 480); // Asia/Taipei
  return new Date(now + off * 60_000).toISOString().slice(0, 10);
}

// ---------- users ----------
/** first login creates the user and default settings (01 §10) */
export async function ensureUser(db: D1Database, u: User, now = Date.now()) {
  const id = userIdOf(u.email);
  await db.batch([
    db
      .prepare(
        `INSERT INTO users (id,email,name,picture,created_at,last_seen_at) VALUES (?1,?2,?3,?4,?5,?5)
         ON CONFLICT(id) DO UPDATE SET name=?3, picture=?4, last_seen_at=?5`,
      )
      .bind(id, u.email, u.name ?? null, u.picture ?? null, now),
    db.prepare("INSERT OR IGNORE INTO learner_profile (user_id) VALUES (?)").bind(id),
  ]);
  return id;
}

// ---------- item states ----------
export async function loadStates(db: D1Database, userId: string): Promise<Map<string, ItemState>> {
  const { results } = await db.prepare("SELECT * FROM item_states WHERE user_id=?").bind(userId).all<any>();
  return new Map(
    results.map((r) => [r.item_id, { ...r, skills_seen: JSON.parse(r.skills_seen), fsrs: JSON.parse(r.fsrs) } as ItemState]),
  );
}

export function upsertStateStmt(db: D1Database, userId: string, s: ItemState) {
  return db
    .prepare(
      `INSERT INTO item_states (user_id,item_id,status,mastery,due_at,reps,lapses,last_outcome,last_seen_at,skills_seen,fsrs)
       VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
       ON CONFLICT(user_id,item_id) DO UPDATE SET status=?3,mastery=?4,due_at=?5,reps=?6,lapses=?7,last_outcome=?8,last_seen_at=?9,skills_seen=?10,fsrs=?11`,
    )
    .bind(userId, s.item_id, s.status, s.mastery, s.due_at, s.reps, s.lapses, s.last_outcome, s.last_seen_at, JSON.stringify(s.skills_seen), JSON.stringify(s.fsrs));
}

// ---------- profile ----------
export const getProfile = (db: D1Database, userId: string) =>
  db.prepare("SELECT * FROM learner_profile WHERE user_id=?").bind(userId).first<Profile>();

// ---------- sessions ----------
export interface SessionRow {
  id: string;
  user_id: string;
  date: string;
  origin: "daily" | "cards_review";
  plan: SessionPlan;
  started_at: number;
  ended_at: number | null;
  summary: string | null;
  digest: string | null;
  compact: string | null;
  compact_upto: number | null;
  teaching_plan?: string | null;
}
const parseSession = (r: any): SessionRow => ({ ...r, plan: JSON.parse(r.plan) });

export async function getSession(db: D1Database, userId: string, id: string) {
  const r = await db.prepare("SELECT * FROM sessions WHERE id=? AND user_id=?").bind(id, userId).first<any>();
  return r ? parseSession(r) : null;
}
/** the most recent session started today (any origin) */
export async function latestSessionOn(db: D1Database, userId: string, date: string) {
  const r = await db
    .prepare("SELECT * FROM sessions WHERE user_id=? AND date=? ORDER BY started_at DESC LIMIT 1")
    .bind(userId, date)
    .first<any>();
  return r ? parseSession(r) : null;
}
/** idempotent: a concurrent duplicate request computes the same id and is ignored (returns the stored winner) */
export async function createSession(db: D1Database, s: Pick<SessionRow, "id" | "user_id" | "date" | "origin" | "plan" | "started_at">) {
  await db
    .prepare("INSERT OR IGNORE INTO sessions (id,user_id,date,origin,plan,started_at) VALUES (?,?,?,?,?,?)")
    .bind(s.id, s.user_id, s.date, s.origin, JSON.stringify(s.plan), s.started_at)
    .run();
  return (await getSession(db, s.user_id, s.id))!;
}
export async function latestSession(db: D1Database, userId: string) {
  const r = await db.prepare("SELECT id FROM sessions WHERE user_id=? ORDER BY started_at DESC LIMIT 1").bind(userId).first<{ id: string }>();
  return r?.id ?? null;
}
/** same user + day + kind + previous round → same id, so double requests can't open two rounds */
export async function sessionIdFor(userId: string, date: string, origin: string, prevId: string | null) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${userId}|${date}|${origin}|${prevId ?? "-"}`));
  const h = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}
/** sessions (newest first) that still need a journal entry, excluding `exceptId` */
export async function sessionsWithoutDigest(db: D1Database, userId: string, exceptId?: string) {
  const { results } = await db
    .prepare("SELECT * FROM sessions WHERE user_id=? AND digest IS NULL AND id<>? ORDER BY started_at DESC LIMIT 10")
    .bind(userId, exceptId ?? "")
    .all<any>();
  return results.map(parseSession);
}
export async function recentDigests(db: D1Database, userId: string, limit = 5) {
  const { results } = await db
    .prepare("SELECT date, digest FROM sessions WHERE user_id=? AND digest IS NOT NULL ORDER BY started_at DESC LIMIT ?")
    .bind(userId, limit)
    .all<{ date: string; digest: string }>();
  return results;
}

// ---------- chat messages (continuous thread, 01 §4.7) ----------
export interface StoredMessage {
  seq: number;
  id: string;
  session_id: string;
  role: "user" | "assistant" | "system";
  parts: any[];
  created_at: number;
}
const parseMsg = (r: any): StoredMessage => ({ ...r, parts: JSON.parse(r.parts) });

export async function sessionMessages(db: D1Database, userId: string, sessionId: string): Promise<StoredMessage[]> {
  const { results } = await db
    .prepare("SELECT * FROM chat_messages WHERE user_id=? AND session_id=? ORDER BY seq")
    .bind(userId, sessionId)
    .all<any>();
  return results.map(parseMsg);
}
/** one page of the whole thread, oldest→newest, ending just before `before` */
export async function threadPage(db: D1Database, userId: string, before: number | null, limit: number) {
  const { results } = await db
    .prepare("SELECT * FROM chat_messages WHERE user_id=? AND seq < ? ORDER BY seq DESC LIMIT ?")
    .bind(userId, before ?? Number.MAX_SAFE_INTEGER, limit)
    .all<any>();
  return results.map(parseMsg).reverse();
}
export function upsertMessageStmt(db: D1Database, userId: string, sessionId: string, m: { id: string; role: string; parts: unknown[] }, now = Date.now()) {
  return db
    .prepare(
      `INSERT INTO chat_messages (id,user_id,session_id,role,parts,created_at) VALUES (?1,?2,?3,?4,?5,?6)
       ON CONFLICT(id) DO UPDATE SET parts=?5 WHERE user_id=?2`,
    )
    .bind(m.id, userId, sessionId, m.role, JSON.stringify(m.parts), now);
}

// ---------- attempts ----------
export interface AttemptRow {
  id: string;
  session_id: string;
  kind: string;
  format: string;
  skill: Skill;
  purpose: string;
  item_ids: string[];
  payload: unknown;
  response: unknown;
  correct: number;
  confidence: string;
  outcome: Outcome;
  created_at: number;
  graded?: unknown;
}
const parseAttempt = (r: any): AttemptRow => ({
  ...r,
  item_ids: JSON.parse(r.item_ids),
  payload: JSON.parse(r.payload),
  response: JSON.parse(r.response),
  graded: r.graded ? JSON.parse(r.graded) : undefined,
});
export async function sessionAttempts(db: D1Database, userId: string, sessionId: string): Promise<AttemptRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM attempts WHERE user_id=? AND session_id=? ORDER BY created_at")
    .bind(userId, sessionId)
    .all<any>();
  return results.map(parseAttempt);
}
export async function itemAttempts(db: D1Database, userId: string, itemId: string, limit = 10): Promise<AttemptRow[]> {
  const { results } = await db
    .prepare(
      "SELECT a.* FROM attempts a, json_each(a.item_ids) j WHERE a.user_id=? AND j.value=? ORDER BY a.created_at DESC LIMIT ?",
    )
    .bind(userId, itemId, limit)
    .all<any>();
  return results.map(parseAttempt);
}
export async function recentSkillCounts(db: D1Database, userId: string, since: number) {
  const { results } = await db
    .prepare("SELECT skill, COUNT(*) n FROM attempts WHERE user_id=? AND created_at>=? GROUP BY skill")
    .bind(userId, since)
    .all<{ skill: Skill; n: number }>();
  return Object.fromEntries(results.map((r) => [r.skill, r.n])) as Partial<Record<Skill, number>>;
}

// ---------- notes & learned edges ----------
export async function loadNotes(db: D1Database, userId: string, limit = 30) {
  const { results } = await db
    .prepare("SELECT kind, content, item_ids, source FROM learner_notes WHERE user_id=? AND active=1 ORDER BY created_at DESC LIMIT ?")
    .bind(userId, limit)
    .all<any>();
  return results.map((r) => ({ kind: r.kind, content: r.content, item_ids: JSON.parse(r.item_ids) as string[], source: r.source }));
}
export async function loadLearnedEdges(db: D1Database, userId: string): Promise<Edge[]> {
  const { results } = await db
    .prepare("SELECT from_id, rel, to_id, note FROM kb_edges_learned WHERE user_id=?")
    .bind(userId)
    .all<any>();
  return results.map((r) => ({ from: r.from_id, rel: r.rel, to: r.to_id, note: r.note ?? "" }));
}

// ---------- usage ----------
export async function bumpUsage(db: D1Database, userId: string, date: string): Promise<number> {
  const r = await db
    .prepare(
      "INSERT INTO usage (user_id,date,turns) VALUES (?,?,1) ON CONFLICT(user_id,date) DO UPDATE SET turns=turns+1 RETURNING turns",
    )
    .bind(userId, date)
    .first<{ turns: number }>();
  return r?.turns ?? 1;
}
