// Long/short-term memory (docs/02 §8). The student sees the whole thread; the model gets a small, stable slice.
import { itemLabel } from "../shared/curriculum";
import { HUMAN_TOOLS, OUTCOME_LABEL, type Outcome } from "../shared/types";
import { type AttemptRow, type SessionRow, type StoredMessage } from "./db";

/** fold when the current session has more than this many steps (student messages + AI steps) … */
export const WINDOW_MAX = 40;
/** … keeping this many most recent ones verbatim */
export const WINDOW_KEEP = 20;

export const COMPACT_PREFIX = "⟨稍早的對話摘要⟩";

type Msg = Pick<StoredMessage, "id" | "role" | "parts"> & { seq?: number };

/** provider bookkeeping parts (AI SDK 7 emits `custom` parts such as anthropic.message_start) — not content */
const isMeta = (p: { type: string }) => p.type === "step-start" || p.type === "custom";

/** strip provider metadata parts: they are never shown, never sent back to the model, never stored */
export function stripMeta<M extends { parts?: any[] }>(m: M): M {
  return (m.parts ?? []).some((p: any) => p?.type === "custom") ? { ...m, parts: m.parts!.filter((p: any) => p?.type !== "custom") } : m;
}

/** a failed turn leaves an assistant message with no content; Claude rejects empty content */
export function dropEmptyAssistant<M extends { role: string; parts?: { type: string; text?: string }[] }>(messages: M[]): M[] {
  return messages.filter((m) => m.role !== "assistant" || (m.parts ?? []).some((p) => !isMeta(p) && (p.type !== "text" || !!p.text?.trim())));
}

const toolName = (p: any) => (typeof p?.type === "string" && p.type.startsWith("tool-") ? p.type.slice(5) : null);
const textOf = (m: Msg) =>
  (m.parts ?? [])
    .filter((p: any) => p.type === "text")
    .map((p: any) => p.text as string)
    .join(" ")
    .trim();

/** deterministic digest of a span of messages: what was asked, how it went, what was taught */
export function digestMessages(messages: Msg[]): string {
  const asked: string[] = [];
  const results: string[] = [];
  const taught: string[] = [];
  const plans: string[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      const t = textOf(m);
      if (t && !t.startsWith("⟨")) asked.push(t.slice(0, 40));
      continue;
    }
    for (const p of m.parts ?? []) {
      const name = toolName(p);
      if (!name) continue;
      const input = (p as any).input ?? {};
      if (name === "plan_teaching") {
        if (input.concept_zh) plans.push(String(input.concept_zh));
      } else if (name === "ask_open") {
        const a = (p as any).output?.text;
        results.push(`問「${String(input.prompt_zh ?? "").slice(0, 24)}」→ ${a ? `「${String(a).slice(0, 30)}」` : "未作答"}`);
      } else if (name === "present_quiz" || name === "speak_task" || name === "write_task") {
        const g = (p as any).output?.graded;
        const label = (input.item_ids ?? []).map(itemLabel).join("・") || name;
        results.push(g?.outcome ? `${label}（${OUTCOME_LABEL[g.outcome as Outcome] ?? g.outcome}）` : `${label}（未作答）`);
      } else if (name.startsWith("show_") && name !== "show_today_plan" && name !== "show_probe_result") {
        const title = input.pattern ?? input.kanji ?? input.title_zh ?? (input.word ?? []).map((s: any) => s.t).join("") ?? "";
        if (title) taught.push(title);
      }
    }
  }
  const lines: string[] = [];
  if (results.length) lines.push(`作答：${results.join("、")}`);
  if (taught.length) lines.push(`教過：${[...new Set(taught)].join("、")}`);
  if (plans.length) lines.push(`教學計畫：${plans.join(" → ")}`);
  if (asked.length) lines.push(`學生說：${asked.map((a) => `「${a}」`).join("、")}`);
  return lines.join("\n") || "（閒聊）";
}

/**
 * Every tool call sent to the model needs a result (Claude rejects the whole request otherwise).
 * A question the student skipped by just typing in chat — or a call cut off by a failed stream — gets
 * `{ skipped: true }` in the model's view only; the stored message is untouched.
 */
export function closeDangling<M extends Msg>(messages: M[]): M[] {
  const open = (p: any) => !!toolName(p) && p.state !== "output-available" && p.state !== "output-error";
  return messages.map((m) => {
    if (m.role !== "assistant" || !(m.parts ?? []).some(open)) return m;
    return {
      ...m,
      parts: m.parts.map((p: any) =>
        open(p) ? { ...p, state: "output-available", input: p.input ?? {}, output: { skipped: true, note: "學生沒有作答這題（直接用對話回覆或跳過了）" } } : p,
      ),
    };
  });
}

export interface ModelWindow {
  /** what goes to the model: [compact summary] + recent steps */
  messages: Msg[];
  /** set when this call folded more — persist to sessions.compact / compact_upto */
  newCompact?: { text: string; upto: number };
  /** message id → parts folded away from its front (re-attach them before saving that message) */
  trimmed: Map<string, any[]>;
}

/**
 * A "step" is one student message or one AI step (parts between step-start markers). The AI SDK keeps a
 * whole round's replies in ONE assistant message, so we count and fold by steps, not messages.
 * Position = seq * 10000 + index of the step's first part (a message without seq is new → always kept).
 */
interface Step {
  msg: Msg;
  start: number;
  parts: any[];
  pos: number;
}
const POS = 10000;
function stepsOf(messages: Msg[]): Step[] {
  const out: Step[] = [];
  for (const m of messages) {
    const base = m.seq !== undefined ? m.seq * POS : Infinity;
    const parts = m.parts ?? [];
    if (m.role !== "assistant") {
      out.push({ msg: m, start: 0, parts, pos: base });
      continue;
    }
    let cur: Step | null = null;
    parts.forEach((p: any, i: number) => {
      if (!cur || p.type === "step-start") {
        cur = { msg: m, start: i, parts: [], pos: base + i };
        out.push(cur);
      }
      cur.parts.push(p);
    });
  }
  return out;
}
/** regroup consecutive steps of the same message back into messages */
function regroup(steps: Step[]): Msg[] {
  const out: Msg[] = [];
  for (const st of steps) {
    const prev = out[out.length - 1];
    if (prev && prev.id === st.msg.id) prev.parts = [...prev.parts, ...st.parts];
    else out.push({ ...st.msg, parts: [...st.parts] });
  }
  return out;
}

/**
 * Current-session messages → model input. Folds in big chunks so the prefix stays byte-stable
 * (prompt cache) until the next fold. `compact_upto` = position of the first step still sent verbatim.
 */
export function buildModelWindow(all: Msg[], session: Pick<SessionRow, "compact" | "compact_upto">): ModelWindow {
  let compact = session.compact ?? null;
  let upto = session.compact_upto ?? 0;
  const steps = stepsOf(dropEmptyAssistant(all.map(stripMeta)));
  let recent = steps.filter((s) => s.pos >= upto);
  let newCompact: ModelWindow["newCompact"];

  if (recent.length > WINDOW_MAX) {
    const fold = recent.slice(0, recent.length - WINDOW_KEEP);
    recent = recent.slice(fold.length);
    if (recent[0].pos !== Infinity) {
      compact = [compact, digestMessages(regroup(fold))].filter(Boolean).join("\n");
      upto = recent[0].pos;
      newCompact = { text: compact, upto };
    } else recent = [...fold, ...recent]; // nothing persisted yet to anchor on; keep everything
  }

  // a message whose first steps were folded is sent partially; remember what to put back when saving it
  const trimmed = new Map<string, any[]>();
  const first = recent[0];
  if (first && first.start > 0) trimmed.set(first.msg.id, (first.msg.parts ?? []).slice(0, first.start));

  const head: Msg[] = compact ? [{ id: `compact-${upto}`, role: "user", parts: [{ type: "text", text: `${COMPACT_PREFIX}\n${compact}` }] }] : [];
  return { messages: [...head, ...closeDangling(regroup(recent))], newCompact, trimmed };
}

/** learning-journal entry for a finished session (docs/02 §2.3) */
export function sessionDigest(
  s: Pick<SessionRow, "date" | "origin" | "summary"> & { teaching_plan?: string | null },
  attempts: Pick<AttemptRow, "item_ids" | "outcome" | "purpose">[],
  cardTitles: string[],
  questions: string[],
): string {
  const by = (pred: (o: Outcome) => boolean) => [
    ...new Set(attempts.filter((a) => pred(a.outcome)).flatMap((a) => a.item_ids.map(itemLabel))),
  ];
  const known = by((o) => o === "known" || o === "inferred");
  const gaps = by((o) => o !== "known" && o !== "inferred");
  const parts = [`${s.date}${s.origin === "cards_review" ? "（卡片複習）" : ""}：作答 ${attempts.length} 題`];
  if (known.length) parts.push(`會：${known.slice(0, 8).join("、")}`);
  if (gaps.length) parts.push(`要補：${gaps.slice(0, 8).join("、")}`);
  if (cardTitles.length) parts.push(`教過：${cardTitles.slice(0, 6).join("、")}`);
  if (questions.length) parts.push(`問過：${questions.slice(0, 4).map((q) => `「${q.slice(0, 30)}」`).join("、")}`);
  if (s.summary) parts.push(`小結：${s.summary}`);
  // where the teacher was heading, so the next round can pick it up
  try {
    const plan = s.teaching_plan ? JSON.parse(s.teaching_plan) : null;
    if (plan?.concept_zh) parts.push(`最後的教學計畫：${plan.concept_zh}${plan.extend_to?.length ? `（下一步延伸：${plan.extend_to.map((e: any) => e.idea_zh).join("、")}）` : ""}`);
  } catch {
    /* ignore malformed */
  }
  return parts.join("；");
}

/** write journal entries for past sessions that don't have one yet (lazy, at next session start) */
export async function finalizeDigests(db: D1Database, userId: string, sessions: SessionRow[]) {
  if (!sessions.length) return;
  const stmts: D1PreparedStatement[] = [];
  for (const s of sessions) {
    const [att, cards] = await Promise.all([
      db.prepare("SELECT item_ids, outcome, purpose FROM attempts WHERE user_id=? AND session_id=?").bind(userId, s.id).all<any>(),
      db.prepare("SELECT kind, title FROM cards WHERE user_id=? AND session_id=? AND kind IN ('concept','qa')").bind(userId, s.id).all<any>(),
    ]);
    const attempts = att.results.map((r) => ({ ...r, item_ids: JSON.parse(r.item_ids) }));
    const titles = cards.results.filter((c) => c.kind === "concept").map((c) => c.title);
    const qs = cards.results.filter((c) => c.kind === "qa").map((c) => c.title);
    stmts.push(db.prepare("UPDATE sessions SET digest=? WHERE id=? AND user_id=?").bind(sessionDigest(s, attempts, titles, qs), s.id, userId));
  }
  await db.batch(stmts);
}

const HUMAN = new Set<string>(HUMAN_TOOLS);

/**
 * Merge the one message the client sent into the stored session (docs/03 ADR-006).
 * - user message: appended once (text parts only)
 * - assistant message: only the student's answers (human-tool outputs) are taken from the client;
 *   questions/answer keys always come from the server copy, so the client can't change how it's graded
 * Returns the merged list and the message that must be persisted (or null when nothing changed).
 */
export function mergeIncoming<M extends Msg>(stored: M[], incoming: { id: string; role: string; parts?: any[] }): { messages: M[]; changed: M | null } {
  const idx = stored.findIndex((m) => m.id === incoming.id);
  if (incoming.role === "user") {
    if (idx >= 0) return { messages: stored, changed: null };
    const parts = (incoming.parts ?? []).filter((p) => p?.type === "text" && typeof p.text === "string").map((p) => ({ type: "text", text: p.text }));
    if (!parts.length) return { messages: stored, changed: null };
    const m = { id: incoming.id, role: "user", parts } as unknown as M;
    return { messages: [...stored, m], changed: m };
  }
  if (incoming.role !== "assistant" || idx < 0) return { messages: stored, changed: null };
  const answers = new Map(
    (incoming.parts ?? [])
      .filter((p) => HUMAN.has(toolName(p) ?? "") && p.state === "output-available" && p.toolCallId)
      .map((p) => [p.toolCallId as string, p.output]),
  );
  let touched = false;
  const parts = (stored[idx].parts ?? []).map((p: any) => {
    if (!HUMAN.has(toolName(p) ?? "") || p.state === "output-available" || !answers.has(p.toolCallId)) return p;
    touched = true;
    return { ...p, state: "output-available", output: answers.get(p.toolCallId) };
  });
  if (!touched) return { messages: stored, changed: null };
  const m = { ...stored[idx], parts } as M;
  const messages = [...stored];
  messages[idx] = m;
  return { messages, changed: m };
}
