import type { Edge } from "../shared/curriculum";
import type { CardRow, Outcome, SessionPlan, Skill } from "../shared/types";
import type { ItemState } from "./engine/srs";

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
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

export function today(env: Env, now = Date.now()): string {
  const off = Number(env.TZ_OFFSET_MIN ?? 480); // Asia/Taipei
  return new Date(now + off * 60_000).toISOString().slice(0, 10);
}

// ---------- item states ----------
export async function loadStates(db: D1Database): Promise<Map<string, ItemState>> {
  const { results } = await db.prepare("SELECT * FROM item_states").all<any>();
  return new Map(
    results.map((r) => [
      r.item_id,
      { ...r, skills_seen: JSON.parse(r.skills_seen), fsrs: JSON.parse(r.fsrs) } as ItemState,
    ]),
  );
}

export function upsertStateStmt(db: D1Database, s: ItemState) {
  return db
    .prepare(
      `INSERT INTO item_states (item_id,status,mastery,due_at,reps,lapses,last_outcome,last_seen_at,skills_seen,fsrs)
       VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10)
       ON CONFLICT(item_id) DO UPDATE SET status=?2,mastery=?3,due_at=?4,reps=?5,lapses=?6,last_outcome=?7,last_seen_at=?8,skills_seen=?9,fsrs=?10`,
    )
    .bind(s.item_id, s.status, s.mastery, s.due_at, s.reps, s.lapses, s.last_outcome, s.last_seen_at, JSON.stringify(s.skills_seen), JSON.stringify(s.fsrs));
}

// ---------- profile ----------
export interface Profile {
  daily_minutes: number;
  furigana_mode: "all" | "unlearned" | "none";
  voice_mode: number;
  tts_rate: number;
  priority_unit: string | null;
}
export const getProfile = (db: D1Database) => db.prepare("SELECT * FROM learner_profile WHERE id=1").first<Profile>();

// ---------- sessions ----------
export interface SessionRow {
  id: string;
  date: string;
  origin: "daily" | "cards_review";
  plan: SessionPlan;
  started_at: number;
  ended_at: number | null;
  summary: string | null;
}
const parseSession = (r: any): SessionRow => ({ ...r, plan: JSON.parse(r.plan) });

export async function getSession(db: D1Database, id: string) {
  const r = await db.prepare("SELECT * FROM sessions WHERE id=?").bind(id).first<any>();
  return r ? parseSession(r) : null;
}
export async function latestDailySession(db: D1Database, date: string) {
  const r = await db
    .prepare("SELECT * FROM sessions WHERE date=? AND origin='daily' ORDER BY started_at DESC LIMIT 1")
    .bind(date)
    .first<any>();
  return r ? parseSession(r) : null;
}
export async function createSession(db: D1Database, s: Omit<SessionRow, "ended_at" | "summary">) {
  await db
    .prepare("INSERT INTO sessions (id,date,origin,plan,started_at) VALUES (?,?,?,?,?)")
    .bind(s.id, s.date, s.origin, JSON.stringify(s.plan), s.started_at)
    .run();
}

export async function loadMessages(db: D1Database, sessionId: string): Promise<unknown[]> {
  const r = await db.prepare("SELECT data FROM messages WHERE session_id=?").bind(sessionId).first<{ data: string }>();
  return r ? JSON.parse(r.data) : [];
}
export async function saveMessages(db: D1Database, sessionId: string, messages: unknown[]) {
  await db
    .prepare(
      "INSERT INTO messages (session_id,data,updated_at) VALUES (?1,?2,?3) ON CONFLICT(session_id) DO UPDATE SET data=?2, updated_at=?3",
    )
    .bind(sessionId, JSON.stringify(messages), Date.now())
    .run();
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
export async function sessionAttempts(db: D1Database, sessionId: string): Promise<AttemptRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM attempts WHERE session_id=? ORDER BY created_at")
    .bind(sessionId)
    .all<any>();
  return results.map((r) => ({
    ...r,
    item_ids: JSON.parse(r.item_ids),
    payload: JSON.parse(r.payload),
    response: JSON.parse(r.response),
    graded: r.graded ? JSON.parse(r.graded) : undefined,
  }));
}
export async function recentSkillCounts(db: D1Database, since: number) {
  const { results } = await db
    .prepare("SELECT skill, COUNT(*) n FROM attempts WHERE created_at>=? GROUP BY skill")
    .bind(since)
    .all<{ skill: Skill; n: number }>();
  return Object.fromEntries(results.map((r) => [r.skill, r.n])) as Partial<Record<Skill, number>>;
}

// ---------- notes & learned edges ----------
export async function loadNotes(db: D1Database, limit = 30) {
  const { results } = await db
    .prepare("SELECT kind, content, item_ids, source FROM learner_notes WHERE active=1 ORDER BY created_at DESC LIMIT ?")
    .bind(limit)
    .all<any>();
  return results.map((r) => ({ kind: r.kind, content: r.content, item_ids: JSON.parse(r.item_ids) as string[], source: r.source }));
}
export async function loadLearnedEdges(db: D1Database): Promise<Edge[]> {
  const { results } = await db.prepare("SELECT from_id, rel, to_id, note FROM kb_edges_learned").all<any>();
  return results.map((r) => ({ from: r.from_id, rel: r.rel, to: r.to_id, note: r.note ?? "" }));
}

// ---------- cards ----------
export function insertCardStmt(db: D1Database, c: Omit<CardRow, "created_at"> & { tags: string[] }, now = Date.now()) {
  return db
    .prepare(
      `INSERT INTO cards (id,kind,session_id,title,skill,item_ids,tags,last_outcome,front,back,created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
    )
    .bind(c.id, c.kind, c.session_id, c.title, c.skill, JSON.stringify(c.item_ids), JSON.stringify(c.tags), c.last_outcome, JSON.stringify(c.front), JSON.stringify(c.back), now);
}

export async function bumpUsage(db: D1Database, date: string): Promise<number> {
  const r = await db
    .prepare("INSERT INTO usage (date,turns) VALUES (?,1) ON CONFLICT(date) DO UPDATE SET turns=turns+1 RETURNING turns")
    .bind(date)
    .first<{ turns: number }>();
  return r?.turns ?? 1;
}
