// Cards: shared library (generate once), per-user cards without duplicates, deterministic tags (docs/01 §5.1, §5.3).
import { ITEM_BY_ID } from "../shared/curriculum";
import type { Outcome, Skill } from "../shared/types";
import { uid } from "./db";

export type CardKind = "question" | "concept" | "qa";
/** card:* tag values */
export type CardTagKind = "question" | "word" | "kanji" | "grammar" | "compare" | "conjugation" | "qa";
export type LibraryKind = "word" | "kanji" | "grammar" | "compare" | "conjugation";

const LIBRARY_TOOL: Record<LibraryKind, string> = {
  word: "show_word_card",
  kanji: "show_kanji_card",
  grammar: "show_grammar_card",
  compare: "show_table",
  conjugation: "show_table",
};
const LIBRARY_SKILL: Record<LibraryKind, Skill> = { word: "goi", kanji: "moji", grammar: "bunpou", compare: "bunpou", conjugation: "bunpou" };

// ---------- tags (pure) ----------
export interface TagInput {
  card: CardTagKind;
  item_ids: string[];
  skill?: Skill | null;
  format?: string | null;
  outcome?: Outcome | null;
}

/** single source of truth for card tags: namespaced, sorted, deduped, recomputed on every write */
export function buildTags(t: TagInput): string[] {
  const tags = new Set<string>([`card:${t.card}`]);
  if (t.skill) tags.add(`skill:${t.skill}`);
  if (t.format) tags.add(`format:${t.format}`);
  if (t.outcome) tags.add(`outcome:${t.outcome}`);
  for (const id of t.item_ids) {
    const it = ITEM_BY_ID.get(id);
    if (!it) continue;
    tags.add(`item:${id}`);
    tags.add(`type:${it.type}`);
    if (it.unit) tags.add(`unit:${it.unit}`);
    for (const tag of ((it as any).tags as string[] | undefined) ?? []) if (/^[a-z]+:./.test(tag)) tags.add(tag);
  }
  return [...tags].sort();
}

/** library key: the curriculum item when there is one, otherwise the normalized title */
export function libraryKey(itemIds: string[], title: string): string {
  const known = itemIds.filter((i) => ITEM_BY_ID.has(i)).sort();
  if (known.length) return known.join("+");
  return title.normalize("NFKC").toLowerCase().replace(/[\s　・、。,.!?！？「」()（）]/g, "");
}

/** question text → qa dedupe key */
export const qaKey = (q: string) => q.normalize("NFKC").toLowerCase().replace(/[\s　、。,.!?！？]/g, "").slice(0, 120);

export const libraryKindOf = (tool: string, input: any): LibraryKind | null =>
  tool === "show_word_card" ? "word" : tool === "show_kanji_card" ? "kanji" : tool === "show_grammar_card" ? "grammar" : tool === "show_table" ? (input?.kind === "conjugation" ? "conjugation" : "compare") : null;

export const toolForLibrary = (kind: LibraryKind) => LIBRARY_TOOL[kind];

// ---------- library ----------
export interface LibraryCard {
  id: string;
  kind: LibraryKind;
  key: string;
  title: string;
  item_ids: string[];
  content: any;
}
const parseLib = (r: any): LibraryCard => ({ ...r, item_ids: JSON.parse(r.item_ids), content: JSON.parse(r.content) });

export async function getLibraryCard(db: D1Database, id: string) {
  const r = await db.prepare("SELECT * FROM card_library WHERE id=?").bind(id).first<any>();
  return r ? parseLib(r) : null;
}
/** library cards that teach any of these items: { item_id → [{id, kind, title}] } */
export async function libraryForItems(db: D1Database, itemIds: string[]) {
  const out: Record<string, { id: string; kind: LibraryKind; title: string }[]> = {};
  if (!itemIds.length) return out;
  const { results } = await db
    .prepare(
      `SELECT l.id, l.kind, l.title, j.value item FROM card_library l, json_each(l.item_ids) j
       WHERE j.value IN (${itemIds.map(() => "?").join(",")})`,
    )
    .bind(...itemIds)
    .all<{ id: string; kind: LibraryKind; title: string; item: string }>();
  for (const r of results) (out[r.item] ??= []).push({ id: r.id, kind: r.kind, title: r.title });
  return out;
}

/**
 * Store generated teaching content once (first version wins), then file it into the user's cards
 * (one card per library entry; seeing it again bumps seen_count instead of duplicating).
 */
export async function saveConceptCard(
  db: D1Database,
  userId: string,
  sessionId: string,
  kind: LibraryKind,
  title: string,
  itemIds: string[],
  content: unknown,
  latestOutcome: Outcome | null,
  now = Date.now(),
): Promise<LibraryCard> {
  const ids = itemIds.filter((i) => ITEM_BY_ID.has(i));
  const key = libraryKey(ids, title);
  const lib = await db
    .prepare(
      `INSERT INTO card_library (id,kind,key,title,item_ids,content,created_at,updated_at) VALUES (?1,?2,?3,?4,?5,?6,?7,?7)
       ON CONFLICT(kind,key) DO UPDATE SET updated_at=?7 RETURNING *`,
    )
    .bind(`lib-${uid()}`, kind, key, title, JSON.stringify(ids), JSON.stringify(content), now)
    .first<any>();
  const card = parseLib(lib);
  await fileLibraryCard(db, userId, sessionId, card, latestOutcome, now);
  return card;
}

/** put a library card into the user's collection (or refresh it) */
export function fileLibraryCard(db: D1Database, userId: string, sessionId: string, lib: LibraryCard, latestOutcome: Outcome | null, now = Date.now()) {
  const tags = buildTags({ card: lib.kind, item_ids: lib.item_ids, skill: LIBRARY_SKILL[lib.kind], outcome: latestOutcome });
  return db
    .prepare(
      `INSERT INTO cards (id,user_id,kind,library_id,session_id,title,skill,item_ids,tags,last_outcome,front,back,created_at,updated_at)
       VALUES (?1,?2,'concept',?3,?4,?5,?6,?7,?8,?9,?10,'{}',?11,?11)
       ON CONFLICT(user_id,library_id) WHERE library_id IS NOT NULL
       DO UPDATE SET updated_at=?11, seen_count=seen_count+1, tags=?8, last_outcome=COALESCE(?9,last_outcome)`,
    )
    .bind(
      `c-${uid()}`,
      userId,
      lib.id,
      sessionId,
      lib.title,
      LIBRARY_SKILL[lib.kind],
      JSON.stringify(lib.item_ids),
      JSON.stringify(tags),
      latestOutcome,
      JSON.stringify({ tool: toolForLibrary(lib.kind), input: lib.content }),
      now,
    )
    .run();
}

// ---------- question & qa cards ----------
export function questionCardStmt(
  db: D1Database,
  userId: string,
  c: { id: string; session_id: string; title: string; skill: Skill; format: string; item_ids: string[]; outcome: Outcome; front: unknown; back: unknown },
  now = Date.now(),
) {
  const tags = buildTags({ card: "question", item_ids: c.item_ids, skill: c.skill, format: c.format, outcome: c.outcome });
  return db
    .prepare(
      `INSERT INTO cards (id,user_id,kind,session_id,title,skill,item_ids,tags,last_outcome,front,back,created_at,updated_at)
       VALUES (?,?,'question',?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
    )
    .bind(c.id, userId, c.session_id, c.title, c.skill, JSON.stringify(c.item_ids), JSON.stringify(tags), c.outcome, JSON.stringify(c.front), JSON.stringify(c.back), now, now);
}

/** asking the same question again refreshes the existing card */
export function qaCardStmt(db: D1Database, userId: string, sessionId: string, question: string, answer: string, now = Date.now()) {
  const tags = buildTags({ card: "qa", item_ids: [] });
  return db
    .prepare(
      `INSERT INTO cards (id,user_id,kind,qa_key,session_id,title,skill,item_ids,tags,front,back,created_at,updated_at)
       VALUES (?1,?2,'qa',?3,?4,?5,NULL,'[]',?6,?7,?8,?9,?9)
       ON CONFLICT(user_id,qa_key) WHERE qa_key IS NOT NULL
       DO UPDATE SET back=?8, updated_at=?9, seen_count=seen_count+1, session_id=?4`,
    )
    .bind(`a-${uid()}`, userId, qaKey(question), sessionId, question.slice(0, 60), JSON.stringify(tags), JSON.stringify({ question }), JSON.stringify({ answer }), now);
}

/** after a new attempt: keep the outcome tag of this user's concept cards for those items current */
export async function refreshConceptOutcomes(db: D1Database, userId: string, latest: Map<string, Outcome>) {
  if (!latest.size) return;
  const ids = [...latest.keys()];
  const { results } = await db
    .prepare(
      `SELECT DISTINCT c.id, c.title, c.item_ids, c.skill, l.kind FROM cards c JOIN card_library l ON l.id=c.library_id, json_each(c.item_ids) j
       WHERE c.user_id=? AND c.kind='concept' AND j.value IN (${ids.map(() => "?").join(",")})`,
    )
    .bind(userId, ...ids)
    .all<{ id: string; item_ids: string; skill: Skill; kind: LibraryKind }>();
  if (!results.length) return;
  await db.batch(
    results.map((r) => {
      const items: string[] = JSON.parse(r.item_ids);
      const outcome = items.map((i) => latest.get(i)).find(Boolean) ?? null;
      const tags = buildTags({ card: r.kind, item_ids: items, skill: r.skill, outcome });
      return db.prepare("UPDATE cards SET tags=?, last_outcome=? WHERE id=? AND user_id=?").bind(JSON.stringify(tags), outcome, r.id, userId);
    }),
  );
}
