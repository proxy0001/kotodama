import type { AnthropicProvider } from "@ai-sdk/anthropic";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { ITEM_BY_ID, searchItems } from "../../shared/curriculum";
import { exampleSchema, quizInputSchema, segSchema, speakInputSchema, writeInputSchema } from "../../shared/types";
import { insertCardStmt, today, uid, type Env } from "../db";
import { probeSummary } from "../grading";
import { kbNode, kbOutline, type LearnerOverlay } from "../knowledge";
import type { AttemptRow, SessionRow } from "../db";
import { DEFAULT_MODEL, supportsWebSearch } from "./models";

export interface ToolCtx {
  env: Env;
  session: SessionRow;
  overlay: LearnerOverlay;
  attempts: AttemptRow[];
  now: number;
}

const ok = { shown: true };

export function buildTools(ctx: ToolCtx, provider: AnthropicProvider): ToolSet {
  const { env, session } = ctx;
  const db = env.DB;
  const conceptCard = (title: string, skill: string | null, item_ids: string[], front: unknown, back: unknown, tags: string[]) =>
    insertCardStmt(db, {
      id: `c-${uid()}`,
      kind: "concept",
      session_id: session.id,
      title,
      skill: skill as any,
      item_ids,
      tags: [...tags, ...item_ids.map((i) => `item:${i}`)],
      last_outcome: null,
      front,
      back,
    }).run();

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
        await conceptCard(
          input.word.map((s) => s.t).join(""),
          "goi",
          input.item_id ? [input.item_id] : [],
          { tool: "show_word_card", input },
          {},
          ["card:word"],
        );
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
        await conceptCard(input.kanji, "moji", input.item_id ? [input.item_id] : [], { tool: "show_kanji_card", input }, {}, ["card:kanji"]);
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
        await conceptCard(input.pattern, "bunpou", input.item_id ? [input.item_id] : [], { tool: "show_grammar_card", input }, {}, ["card:grammar"]);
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
        await conceptCard(input.title_zh, "bunpou", input.item_ids ?? [], { tool: "show_table", input }, {}, [`card:${input.kind}`]);
        return ok;
      },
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
            .prepare("INSERT INTO learner_notes (id,kind,content,item_ids,created_at) VALUES (?,?,?,?,?)")
            .bind(uid(), n.kind, n.content_zh, JSON.stringify(n.item_ids), now),
        );
        stmts.push(db.prepare("UPDATE sessions SET ended_at=?, summary=? WHERE id=?").bind(now, input.summary_zh, session.id));
        await db.batch(stmts);
        const s = probeSummary(ctx.attempts);
        const cards = await db.prepare("SELECT COUNT(*) n FROM cards WHERE session_id=?").bind(session.id).first<{ n: number }>();
        const next = await db
          .prepare("SELECT MIN(due_at) d FROM item_states WHERE due_at > ?")
          .bind(now)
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
      execute: async ({ id }) => kbNode(id, ctx.overlay),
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
            .prepare("INSERT INTO learner_notes (id,kind,content,item_ids,source,created_at) VALUES (?,?,?,?,?,?)")
            .bind(uid(), n.kind, n.content_zh, JSON.stringify(ids), n.source ?? null, now),
        ];
        if (n.kind === "misconception" && ids.length >= 2)
          for (let i = 0; i < ids.length; i++)
            for (let j = i + 1; j < ids.length; j++)
              stmts.push(
                db
                  .prepare("INSERT INTO kb_edges_learned (id,from_id,rel,to_id,note,created_at) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING")
                  .bind(uid(), ids[i], "learner_confuses", ids[j], n.content_zh, now),
              );
        await db.batch(stmts);
        return { saved: true };
      },
    }),
  };

  if (env.WEB_SEARCH === "on" && supportsWebSearch(env.CLAUDE_MODEL || DEFAULT_MODEL)) {
    tools.web_search = provider.tools.webSearch_20260318({ maxUses: 2 });
  }
  return tools;
}
