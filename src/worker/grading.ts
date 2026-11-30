// Deterministic grading of human-in-the-loop tool results (docs/02 §5.3).
import { toHiragana } from "wanakana";
import { ITEMS, itemLabel } from "../shared/curriculum";
import {
  FORMAT_SKILL,
  HUMAN_TOOLS,
  quizInputSchema,
  quizResultSchema,
  speakInputSchema,
  writeInputSchema,
  type Confidence,
  type GradedResult,
  type Outcome,
  type Seg,
  type SessionPlan,
  type Skill,
} from "../shared/types";
import { classify, needsTeaching, ratingFor, teachPriority } from "./engine/outcome";
import { applyReview, assumeKnown, newState, type ItemState } from "./engine/srs";
import { questionCardStmt, refreshConceptOutcomes } from "./cards";
import { upsertStateStmt, type AttemptRow } from "./db";

export const segText = (segs: Seg[] | undefined) => (segs ?? []).map((s) => s.t).join("");
const segKana = (segs: Seg[]) => toHiragana(segs.map((s) => s.r ?? s.t).join(""));
const norm = (s: string) => s.replace(/[\s。、．，,.!?！？「」『』・〜~ー]/g, "").trim();

function similarity(a: string, b: string) {
  a = norm(a);
  b = norm(b);
  if (!a.length && !b.length) return 1;
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return 1 - dp[a.length][b.length] / Math.max(a.length, b.length);
}

/** Tasks = items that the probe revealed as gaps; done once a later non-probe attempt is known/inferred. */
export function computeTasks(attempts: AttemptRow[]) {
  const tasks = new Map<string, { item_id: string; label: string; outcome: Outcome; done: boolean; order: number }>();
  attempts.forEach((a, idx) => {
    for (const id of a.item_ids) {
      if (a.purpose === "probe" && needsTeaching(a.outcome)) {
        if (!tasks.has(id)) tasks.set(id, { item_id: id, label: itemLabel(id), outcome: a.outcome, done: false, order: idx });
      } else if (a.purpose !== "probe" && tasks.has(id) && !needsTeaching(a.outcome)) {
        tasks.get(id)!.done = true;
      }
    }
  });
  return [...tasks.values()].sort((x, y) => teachPriority(x.outcome) - teachPriority(y.outcome) || x.order - y.order);
}

export function probeSummary(attempts: AttemptRow[]) {
  const probe = attempts.filter((a) => a.purpose === "probe");
  const pick = (f: (o: Outcome) => boolean) =>
    [...new Set(probe.filter((a) => f(a.outcome)).flatMap((a) => a.item_ids))].map((id) => ({ item_id: id, label: itemLabel(id) }));
  return {
    answered: probe.length,
    known: pick((o) => o === "known"),
    inferred: pick((o) => o === "inferred"),
    tasks: computeTasks(attempts).map((t) => ({ item_id: t.item_id, label: t.label, outcome: t.outcome, done: t.done })),
  };
}

interface GradeCtx {
  db: D1Database;
  userId: string;
  sessionId: string;
  plan: SessionPlan;
  states: Map<string, ItemState>;
  attempts: AttemptRow[]; // existing, mutated with new ones
  now: number;
  startedAt: number;
}

/**
 * Walk the UI messages, grade every human-tool output not yet recorded,
 * persist attempt/state/card, and replace the part's output with the graded version.
 */
export async function gradeMessages(messages: any[], ctx: GradeCtx): Promise<boolean> {
  const recorded = new Map(ctx.attempts.map((a) => [a.id, a]));
  const stmts: D1PreparedStatement[] = [];
  const latestOutcome = new Map<string, Outcome>();
  let changed = false;

  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const part of m.parts ?? []) {
      const name = typeof part.type === "string" && part.type.startsWith("tool-") ? part.type.slice(5) : null;
      if (!name || !(HUMAN_TOOLS as readonly string[]).includes(name)) continue;
      if (part.state !== "output-available") continue;
      const id: string = part.toolCallId;

      let att = recorded.get(id);
      if (!att) {
        const g = grade(name, part.input, part.output);
        if (!g) continue;
        att = {
          id,
          session_id: ctx.sessionId,
          kind: name,
          format: g.format,
          skill: g.skill,
          purpose: g.purpose,
          item_ids: g.item_ids,
          payload: part.input,
          response: part.output,
          correct: g.correct ? 1 : 0,
          confidence: g.confidence,
          outcome: g.outcome,
          created_at: ctx.now,
        };
        ctx.attempts.push(att);
        recorded.set(id, att);
        changed = true;
        // freeze what the model will see for this answer, computed once
        const graded: GradedResult & { elapsed_min: number; probe_left: number } = {
          correct: g.correct,
          outcome: g.outcome,
          correct_answer: g.correct_answer,
          your_answer: g.your_answer,
          needs_teaching: needsTeaching(g.outcome),
          tasks_remaining: computeTasks(ctx.attempts)
            .filter((t) => !t.done)
            .map((t) => ({ item_id: t.item_id, label: t.label })),
          elapsed_min: Math.round((ctx.now - ctx.startedAt) / 60000),
          probe_left: Math.max(0, ctx.plan.probe.length - ctx.attempts.filter((a) => a.purpose === "probe").length),
        };
        att.graded = graded;
        stmts.push(
          ctx.db
            .prepare(
              `INSERT INTO attempts (id,user_id,session_id,kind,format,skill,purpose,item_ids,payload,response,correct,confidence,outcome,created_at,graded)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`,
            )
            .bind(att.id, ctx.userId, att.session_id, att.kind, att.format, att.skill, att.purpose, JSON.stringify(att.item_ids), JSON.stringify(att.payload), JSON.stringify(att.response), att.correct, att.confidence, att.outcome, att.created_at, JSON.stringify(graded)),
        );
        for (const itemId of g.item_ids) {
          if (!ITEMS.some((i) => i.id === itemId)) continue;
          const prev = ctx.states.get(itemId) ?? newState(itemId, ctx.now);
          const next = applyReview(prev, ratingFor(g.outcome), g.outcome, g.skill, ctx.now, { taught: g.purpose !== "probe" });
          ctx.states.set(itemId, next);
          stmts.push(upsertStateStmt(ctx.db, ctx.userId, next));
          latestOutcome.set(itemId, g.outcome);
        }
        stmts.push(
          questionCardStmt(
            ctx.db,
            ctx.userId,
            {
              id: `q-${id}`,
              session_id: ctx.sessionId,
              title: g.title,
              skill: g.skill,
              format: g.format,
              item_ids: g.item_ids,
              outcome: g.outcome,
              front: { tool: name, input: part.input },
              back: { response: part.output, correct_answer: g.correct_answer, outcome: g.outcome },
            },
            ctx.now,
          ),
        );
      }
      // always rewrite with the frozen server truth (byte-stable across turns)
      const graded = att.graded ?? { correct: !!att.correct, outcome: att.outcome, needs_teaching: needsTeaching(att.outcome) };
      part.output = { ...(part.output ?? {}), graded };
    }
  }

  // first meeting: kana checks all known for sure (and, in the N5 diagnostic, actually reading exam questions right)
  // → treat the syllabaries as known instead of drilling them (docs/02 §4.1)
  if (ctx.plan.mode === "kana_placement" || ctx.plan.mode === "n5_diagnostic") {
    const kanaProbe = ctx.attempts.filter((a) => a.purpose === "probe" && a.format === "K0");
    const plannedKana = ctx.plan.probe.filter((p) => p.format === "K0").length;
    const examRight = ctx.attempts.filter((a) => a.purpose === "probe" && a.format !== "K0" && (a.outcome === "known" || a.outcome === "inferred")).length;
    const enough = ctx.plan.mode === "kana_placement" ? kanaProbe.length >= ctx.plan.probe.length : plannedKana > 0 && kanaProbe.length >= plannedKana && examRight >= 2;
    if (enough && kanaProbe.every((a) => a.outcome === "known")) {
      const already = ITEMS.filter((i) => i.type === "kana").every((i) => (ctx.states.get(i.id)?.mastery ?? 0) > 0.3);
      if (!already)
        for (const it of ITEMS.filter((i) => i.type === "kana")) {
          const s = assumeKnown(ctx.states.get(it.id) ?? newState(it.id, ctx.now), ctx.now);
          ctx.states.set(it.id, s);
          stmts.push(upsertStateStmt(ctx.db, ctx.userId, s));
        }
    }
  }

  if (stmts.length) await ctx.db.batch(stmts);
  await refreshConceptOutcomes(ctx.db, ctx.userId, latestOutcome);

  return changed;
}

interface Graded {
  format: string;
  skill: Skill;
  purpose: string;
  item_ids: string[];
  correct: boolean;
  confidence: Confidence;
  outcome: Outcome;
  correct_answer: string;
  your_answer: string;
  title: string;
}

export function grade(name: string, input: unknown, output: unknown): Graded | null {
  if (name === "present_quiz") {
    const q = quizInputSchema.safeParse(input);
    const r = quizResultSchema.safeParse(output);
    if (!q.success || !r.success) return null;
    const qi = q.data;
    const ri = r.data;
    let correct: boolean;
    let your = ri.choice != null ? qi.choices[ri.choice] ?? "" : "";
    if (qi.format === "G2" && qi.answer_order && ri.order) {
      correct = qi.answer_order.join(",") === ri.order.join(",");
      your = ri.order.map((i) => qi.choices[i]).join(" ");
    } else {
      correct = ri.choice === qi.answer_index;
    }
    const outcome = classify(correct, ri.confidence);
    return {
      format: qi.format,
      skill: FORMAT_SKILL[qi.format],
      purpose: qi.purpose,
      item_ids: qi.item_ids,
      correct,
      confidence: ri.confidence,
      outcome,
      correct_answer:
        qi.format === "G2" && qi.answer_order ? qi.answer_order.map((i) => qi.choices[i]).join(" ") : qi.choices[qi.answer_index],
      your_answer: your,
      title: `${qi.instruction_zh}｜${segText(qi.stem).slice(0, 40)}`,
    };
  }
  if (name === "speak_task") {
    const q = speakInputSchema.safeParse(input);
    const o = output as { transcript?: string; confidence?: Confidence } | undefined;
    if (!q.success || !o) return null;
    const t = o.transcript ?? "";
    const sim = Math.max(similarity(t, segText(q.data.target)), similarity(toHiragana(t), segKana(q.data.target)));
    const correct = q.data.mode === "shadow" ? sim >= 0.75 : sim >= 0.5;
    const confidence = o.confidence ?? (t ? "sure" : "unknown");
    return {
      format: "S1",
      skill: "speak",
      purpose: "check",
      item_ids: q.data.item_ids,
      correct,
      confidence,
      outcome: classify(correct, confidence),
      correct_answer: segText(q.data.target),
      your_answer: t,
      title: `口說｜${segText(q.data.target)}`,
    };
  }
  if (name === "write_task") {
    const q = writeInputSchema.safeParse(input);
    const o = output as { text?: string; confidence?: Confidence } | undefined;
    if (!q.success || !o) return null;
    const t = norm(o.text ?? "");
    const correct = q.data.accept.some((a) => norm(a) === t || toHiragana(norm(a)) === toHiragana(t));
    const confidence = o.confidence ?? (t ? "sure" : "unknown");
    return {
      format: "W1",
      skill: "write",
      purpose: "check",
      item_ids: q.data.item_ids,
      correct,
      confidence,
      outcome: classify(correct, confidence),
      correct_answer: q.data.accept[0],
      your_answer: o.text ?? "",
      title: `書寫｜${q.data.prompt_zh}`,
    };
  }
  return null;
}
