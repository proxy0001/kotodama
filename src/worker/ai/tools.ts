import type { AnthropicProvider } from "@ai-sdk/anthropic";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { ITEM_BY_ID, searchItems } from "../../shared/curriculum";
import {
  askOpenInputSchema,
  exampleSchema,
  logPracticeInputSchema,
  playAudioInputSchema,
  teachingPlanSchema,
  quizInputSchema,
  segSchema,
  speakInputSchema,
  writeInputSchema,
  type Outcome,
} from "../../shared/types";
import { ratingFor } from "../engine/outcome";
import { applyReview, newState } from "../engine/srs";
import { fileLibraryCard, getLibraryCard, libraryForItems, libraryKindOf, questionCardStmt, refreshConceptOutcomes, saveConceptCard, toolForLibrary } from "../cards";
import { itemAttempts, today, uid, upsertStateStmt, type Env } from "../db";
import { computeTasks, probeSummary } from "../grading";
import { kbNode, kbOutline, type LearnerOverlay } from "../knowledge";
import type { AttemptRow, SessionRow } from "../db";
import { DEFAULT_MODEL, supportsWebSearch } from "./models";

export interface ToolCtx {
  env: Env;
  userId: string;
  session: SessionRow;
  overlay: LearnerOverlay;
  attempts: AttemptRow[];
  now: number;
}

const ok = { shown: true };

export function buildTools(ctx: ToolCtx, provider: AnthropicProvider): ToolSet {
  const { env, session, userId } = ctx;
  const db = env.DB;
  const latestOutcome = (ids: string[]) => ids.map((i) => ctx.overlay.states.get(i)?.last_outcome ?? null).find(Boolean) ?? null;
  /** generated teaching content → shared library (first version wins) + this user's card (no duplicates) */
  const conceptCard = async (tool: string, title: string, item_ids: string[], input: unknown) => {
    const kind = libraryKindOf(tool, input);
    if (kind) await saveConceptCard(db, userId, session.id, kind, title, item_ids, input, latestOutcome(item_ids) as any);
  };

  const tools: ToolSet = {
    // ---------- human-in-the-loop (no execute: the student answers in the UI) ----------
    present_quiz: tool({
      description:
        "Show ONE question card to the student and wait for their answer + confidence. Must be the last action of your turn. The server grades it and returns `graded`.",
      inputSchema: quizInputSchema,
    }),
    speak_task: tool({
      description: "Ask the student to say a Japanese sentence aloud (shadowing or responding). Must be the last action of your turn.",
      inputSchema: speakInputSchema,
    }),
    write_task: tool({
      description: "Ask the student to type a Japanese word/phrase (kana or kanji). Must be the last action of your turn.",
      inputSchema: writeInputSchema,
    }),

    ask_open: tool({
      description:
        "Open question card — the student answers by voice or typing (e.g. 「用 あります 說一句你房間裡有什麼」, 「這句是什麼意思？」, 「念念看這個字」). Use it to discuss, make the student produce Japanese, and follow up on their reasoning. You get their raw answer; judge it, respond, and call log_practice when it shows whether they know an item. Must be the last action of your turn.",
      inputSchema: askOpenInputSchema,
    }),

    // ---------- display (rendered as cards; executed server-side so the turn continues) ----------
    show_today_plan: tool({
      description: "Opening card for the session: today's plan. Call once at the start.",
      inputSchema: z.object({ message_zh: z.string().describe("1–2 warm sentences") }),
      execute: async () => {
        const p = session.plan;
        return {
          minutes: p.minutes,
          review: p.probe.filter((x) => x.reason === "due" || x.reason === "weak").length,
          new: p.probe.filter((x) => x.reason === "new").length,
          scope: p.probe.filter((x) => x.reason === "scope").length,
          questions: p.probe.length,
          mode: p.mode,
        };
      },
    }),
    show_probe_result: tool({
      description: "After all probe questions: show the result card (known / inferred / today's tasks). Server computes it.",
      inputSchema: z.object({}),
      execute: async () => probeSummary(ctx.attempts),
    }),
    show_word_card: tool({
      description: "Teaching card for a vocabulary word.",
      inputSchema: z.object({
        item_id: z.string().optional(),
        word: z.array(segSchema),
        meaning_zh: z.string(),
        pos_zh: z.string().optional().describe("詞性，例如 名詞、る動詞、い形容詞"),
        examples: z.array(exampleSchema).max(3),
        note_zh: z.string().optional(),
      }),
      execute: async (input) => {
        await conceptCard("show_word_card", input.word.map((s) => s.t).join(""), input.item_id ? [input.item_id] : [], input);
        return ok;
      },
    }),
    show_kanji_card: tool({
      description: "Teaching card for a kanji.",
      inputSchema: z.object({
        item_id: z.string().optional(),
        kanji: z.string(),
        on: z.array(z.string()).describe("音讀（片假名）"),
        kun: z.array(z.string()).describe("訓讀（平假名）"),
        meaning_zh: z.string(),
        words: z.array(exampleSchema).max(4).describe("common N5 words using this kanji"),
      }),
      execute: async (input) => {
        await conceptCard("show_kanji_card", input.kanji, input.item_id ? [input.item_id] : [], input);
        return ok;
      },
    }),
    show_grammar_card: tool({
      description: "Teaching card for a grammar point: formula, meaning, examples, pitfalls.",
      inputSchema: z.object({
        item_id: z.string().optional(),
        pattern: z.string().describe("e.g. 「場所 に N が あります」"),
        meaning_zh: z.string(),
        formation: z.array(z.string()).max(4).describe("how to build it, each line a formula like 「V-ます → V-ましょう」"),
        examples: z.array(exampleSchema).max(3),
        pitfalls_zh: z.array(z.string()).max(3).optional(),
      }),
      execute: async (input) => {
        await conceptCard("show_grammar_card", input.pattern, input.item_id ? [input.item_id] : [], input);
        return ok;
      },
    }),
    show_table: tool({
      description: "Comparison or conjugation table (e.g. に vs で, verb forms). Cells: short kana/Japanese or Chinese.",
      inputSchema: z.object({
        item_ids: z.array(z.string()).max(4).optional(),
        kind: z.enum(["compare", "conjugation"]),
        title_zh: z.string(),
        headers: z.array(z.string()).max(5),
        rows: z.array(z.array(z.string())).max(8),
        footnote_zh: z.string().optional(),
      }),
      execute: async (input) => {
        await conceptCard("show_table", input.title_zh, input.item_ids ?? [], input);
        return ok;
      },
    }),
    plan_teaching: tool({
      description:
        "Think before you lead (invisible to the student). Call it before tackling each new gap or concept, and again whenever the student's answers change the picture: what concept, the evidence, the exact next question and why, teaching points, examples, what to extend into (check kb_node families / extends / contrast), and how you'll check it in a different form. Then act on it.",
      inputSchema: teachingPlanSchema,
      execute: async (plan) => {
        await db.prepare("UPDATE sessions SET teaching_plan=? WHERE id=? AND user_id=?").bind(JSON.stringify(plan), session.id, userId).run();
        return { saved: true };
      },
    }),
    play_audio: tool({
      description:
        "Play a short Japanese line to the student (script hidden until they tap). Follow with a question in chat or ask_open — e.g. 「你聽到什麼？」「她要買幾個？」. Good for listening practice beyond multiple choice.",
      inputSchema: playAudioInputSchema,
      execute: async () => ok,
    }),
    log_practice: tool({
      description:
        "Record how the student did on an open answer you judged yourself (ask_open, or an answer typed/spoken in chat). correct = knows it; partial / wrong = needs work. This feeds their spaced-repetition schedule and tasks, so only log when the answer really shows it.",
      inputSchema: logPracticeInputSchema,
      execute: async (input) => {
        const now = Date.now();
        const ids = input.item_ids.filter((i) => ITEM_BY_ID.has(i));
        if (!ids.length) return { recorded: false, error: "no valid item_ids" };
        const outcome: Outcome = input.result === "correct" ? "inferred" : "wrong"; // AI-judged: never "known" (02 §5.3)
        const id = `p-${uid()}`;
        const att = {
          id,
          session_id: session.id,
          kind: "practice",
          format: "OPEN",
          skill: input.skill,
          purpose: "practice",
          item_ids: ids,
          payload: { prompt_zh: input.prompt_zh },
          response: { answer: input.answer, judged_by: "ai" },
          correct: input.result === "correct" ? 1 : 0,
          confidence: "inferred",
          outcome,
          created_at: now,
        };
        const stmts: D1PreparedStatement[] = [
          db
            .prepare(
              `INSERT INTO attempts (id,user_id,session_id,kind,format,skill,purpose,item_ids,payload,response,correct,confidence,outcome,created_at)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            )
            .bind(id, userId, session.id, att.kind, att.format, att.skill, att.purpose, JSON.stringify(ids), JSON.stringify(att.payload), JSON.stringify(att.response), att.correct, att.confidence, outcome, now),
          questionCardStmt(db, userId, {
            id: `q-${id}`,
            session_id: session.id,
            title: `${input.prompt_zh.slice(0, 40)}（AI 判斷）`,
            skill: input.skill,
            format: "OPEN",
            item_ids: ids,
            outcome,
            front: { tool: "ask_open", input: { prompt_zh: input.prompt_zh } },
            back: { response: { answer: input.answer }, correct_answer: input.better ?? "", outcome, judged_by: "ai" },
          }),
        ];
        const latest = new Map<string, Outcome>();
        for (const itemId of ids) {
          const prev = ctx.overlay.states.get(itemId) ?? newState(itemId, now);
          const next = applyReview(prev, ratingFor(outcome), outcome, input.skill, now, { taught: true });
          ctx.overlay.states.set(itemId, next);
          stmts.push(upsertStateStmt(db, userId, next));
          latest.set(itemId, outcome);
        }
        await db.batch(stmts);
        await refreshConceptOutcomes(db, userId, latest);
        ctx.attempts.push(att as any);
        return {
          recorded: true,
          tasks_remaining: computeTasks(ctx.attempts)
            .filter((t) => !t.done)
            .map((t) => ({ item_id: t.item_id, label: t.label })),
        };
      },
    }),
    show_saved_card: tool({
      description:
        "Show a teaching card that already exists in the card library (ids are listed in session context `saved_cards` and in kb_node). Prefer this over re-creating a word/kanji/grammar/table card for the same point — it costs almost nothing.",
      inputSchema: z.object({ card_id: z.string() }),
      execute: async ({ card_id }) => {
        const lib = await getLibraryCard(db, card_id);
        if (!lib) return { shown: false as const, error: "unknown card_id" };
        await fileLibraryCard(db, userId, session.id, lib, latestOutcome(lib.item_ids) as any);
        return { shown: true as const, kind: lib.kind, tool: toolForLibrary(lib.kind), title: lib.title, content: lib.content, error: undefined };
      },
      // the UI needs the content; the model already knows what it asked for
      toModelOutput: ({ output }) => ({
        type: "json" as const,
        value: output.shown ? { shown: true, title: output.title } : { shown: false, error: output.error },
      }),
    }),
    end_session: tool({
      description: "Close the session: summary card. Also record teacher notes about this student (misconceptions, preferences, strengths).",
      inputSchema: z.object({
        summary_zh: z.string().describe("one sentence"),
        notes: z
          .array(
            z.object({
              kind: z.enum(["misconception", "preference", "strength"]),
              content_zh: z.string(),
              item_ids: z.array(z.string()),
            }),
          )
          .max(5),
      }),
      execute: async (input) => {
        const now = Date.now();
        const stmts = input.notes.map((n) =>
          db
            .prepare("INSERT INTO learner_notes (id,user_id,kind,content,item_ids,created_at) VALUES (?,?,?,?,?,?)")
            .bind(uid(), userId, n.kind, n.content_zh, JSON.stringify(n.item_ids), now),
        );
        stmts.push(db.prepare("UPDATE sessions SET ended_at=?, summary=? WHERE id=? AND user_id=?").bind(now, input.summary_zh, session.id, userId));
        await db.batch(stmts);
        const s = probeSummary(ctx.attempts);
        const cards = await db
          .prepare("SELECT COUNT(*) n FROM cards WHERE user_id=? AND session_id=?")
          .bind(userId, session.id)
          .first<{ n: number }>();
        const next = await db
          .prepare("SELECT MIN(due_at) d FROM item_states WHERE user_id=? AND due_at > ?")
          .bind(userId, now)
          .first<{ d: number | null }>();
        return {
          mastered: s.tasks.filter((t) => t.done).map((t) => t.label),
          pending: s.tasks.filter((t) => !t.done).map((t) => t.label),
          answered: ctx.attempts.length,
          cards: cards?.n ?? 0,
          next_review_at: next?.d ?? null,
          date: today(env),
        };
      },
    }),

    // ---------- knowledge (invisible to the student) ----------
    kb_outline: tool({
      description:
        "Navigate the knowledge tree (PageIndex-style). No id → root. Ids: blueprint, bp.moji/bp.bunpou/bp.choukai/bp.extend, format ids (V1, G2, ...), map, unit ids (U00..U14), pool:vocab, pool:kanji.",
      inputSchema: z.object({ node_id: z.string().optional() }),
      execute: async ({ node_id }) => kbOutline(node_id),
    }),
    kb_node: tool({
      description: "Concept node details: facts (reading/meaning/examples/source), typed edges (contrast, confusable, extends, prereq, uses, learner_confuses), learner state and notes.",
      inputSchema: z.object({ id: z.string() }),
      execute: async ({ id }) => {
        const node = kbNode(id, ctx.overlay) as any;
        const saved = (await libraryForItems(db, [id]))[id];
        return saved?.length ? { ...node, saved_cards: saved } : node;
      },
    }),
    kb_search: tool({
      description: "Find curriculum items by exact/substring match on Japanese, reading, meaning, or by tags (e.g. type:vocab, lesson:3, unit:U05, pos:verb). No semantic search.",
      inputSchema: z.object({ query: z.string().optional(), tags: z.array(z.string()).optional(), type: z.enum(["kana", "kanji", "vocab", "grammar"]).optional() }),
      execute: async ({ query, tags, type }) =>
        searchItems(query ?? "", { tags, type, limit: 10 }).map((i) => ({ id: i.id, jp: i.jp, reading: i.reading, meaning: i.meaning })),
    }),
    save_note: tool({
      description: "Remember something about this student or a useful fact. kind=fact requires source (URL or reference). Two+ item_ids with misconception → records that the student confuses them.",
      inputSchema: z.object({
        kind: z.enum(["misconception", "preference", "strength", "fact"]),
        content_zh: z.string(),
        item_ids: z.array(z.string()),
        source: z.string().optional(),
      }),
      execute: async (n) => {
        const now = Date.now();
        const ids = n.item_ids.filter((i) => ITEM_BY_ID.has(i));
        const stmts = [
          db
            .prepare("INSERT INTO learner_notes (id,user_id,kind,content,item_ids,source,created_at) VALUES (?,?,?,?,?,?,?)")
            .bind(uid(), userId, n.kind, n.content_zh, JSON.stringify(ids), n.source ?? null, now),
        ];
        if (n.kind === "misconception" && ids.length >= 2)
          for (let i = 0; i < ids.length; i++)
            for (let j = i + 1; j < ids.length; j++)
              stmts.push(
                db
                  .prepare("INSERT INTO kb_edges_learned (id,user_id,from_id,rel,to_id,note,created_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT DO NOTHING")
                  .bind(uid(), userId, ids[i], "learner_confuses", ids[j], n.content_zh, now),
              );
        await db.batch(stmts);
        return { saved: true };
      },
    }),
  };

  tools.recall_history = tool({
    description:
      "Long-term memory lookup (not pre-loaded to save tokens). item_id → this student's past answers on it + saved cards; query → past session journal entries and questions the student asked that mention it; nothing → the last 10 journal entries.",
    inputSchema: z.object({ item_id: z.string().optional(), query: z.string().optional() }),
    execute: async ({ item_id, query }) => {
      if (item_id) {
        const [att, saved] = await Promise.all([itemAttempts(db, userId, item_id, 10), libraryForItems(db, [item_id])]);
        return {
          item_id,
          attempts: att.map((a) => ({ date: today(env, a.created_at), format: a.format, purpose: a.purpose, outcome: a.outcome })),
          saved_cards: saved[item_id] ?? [],
        };
      }
      const q = `%${(query ?? "").trim()}%`;
      const [journal, asked] = await Promise.all([
        db
          .prepare("SELECT date, digest FROM sessions WHERE user_id=? AND digest IS NOT NULL AND digest LIKE ? ORDER BY started_at DESC LIMIT 10")
          .bind(userId, q)
          .all<{ date: string; digest: string }>(),
        query
          ? db
              .prepare("SELECT title, back FROM cards WHERE user_id=? AND kind='qa' AND (title LIKE ? OR back LIKE ?) ORDER BY updated_at DESC LIMIT 5")
              .bind(userId, q, q)
              .all<{ title: string; back: string }>()
          : Promise.resolve({ results: [] as { title: string; back: string }[] }),
      ]);
      return {
        journal: journal.results,
        asked: asked.results.map((r) => ({ question: r.title, answer: (JSON.parse(r.back).answer ?? "").slice(0, 200) })),
      };
    },
  });

  if (env.WEB_SEARCH === "on" && supportsWebSearch(env.CLAUDE_MODEL || DEFAULT_MODEL)) {
    tools.web_search = provider.tools.webSearch_20260318({ maxUses: 2 });
  }
  return tools;
}
