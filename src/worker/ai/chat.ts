import { createAnthropic } from "@ai-sdk/anthropic";
import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { itemLabel } from "../../shared/curriculum";
import { bumpUsage, getProfile, insertCardStmt, loadLearnedEdges, loadNotes, loadStates, saveMessages, sessionAttempts, today, uid, type Env, type SessionRow } from "../db";
import { computeTasks, gradeMessages, HUMAN_TOOLS } from "../grading";
import { sessionKnowledge } from "../knowledge";
import { TEACHER_PROMPT, sessionContextBlock } from "./prompt";
import { buildTools } from "./tools";

export const START_TOKEN = "⟨開始⟩";

/** Frozen per session (prompt cache friendly). Built once when the session is created. */
export async function buildSessionContext(env: Env, session: SessionRow) {
  const [states, notes, learnedEdges, profile] = await Promise.all([
    loadStates(env.DB),
    loadNotes(env.DB, 10),
    loadLearnedEdges(env.DB),
    getProfile(env.DB),
  ]);
  const kn = sessionKnowledge(session.plan, { states, notes, learnedEdges });
  return sessionContextBlock({
    date: session.date,
    mode: session.plan.mode,
    minutes: profile?.daily_minutes ?? session.plan.minutes,
    probe: session.plan.probe.map((p) => ({ ...p, label: itemLabel(p.item_id) })),
    recall: session.plan.recall.map((r) => ({ ...r, label: itemLabel(r.item_id) })),
    focus_unit: session.plan.focus_unit,
    specs: kn.specs,
    concepts: kn.concepts,
    teacher_notes: notes.map((n) => `${n.kind}: ${n.content}`),
    mode_hint:
      session.plan.mode === "kana_placement"
        ? "第一次見面：先用假名題快速確認程度。全部確定答對 → 直接進入 N5 內容；有錯 → 從平假名開始。開場時順便一句話說明「先考再教、答題時選把握度」的玩法。"
        : session.plan.mode === "cards_review"
          ? "學生從卡片頁挑了這些內容要複習：直接出題（purpose=review），錯的再教。"
          : undefined,
  });
}

export async function handleChat(req: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, session: SessionRow) {
  const body = (await req.json()) as { messages: UIMessage[] };
  const messages = body.messages ?? [];
  const now = Date.now();

  const limit = Number(env.DAILY_TURN_LIMIT ?? 150);
  const turns = await bumpUsage(env.DB, today(env));
  if (turns > limit) return new Response("daily limit reached", { status: 429 });

  const [states, attempts, notes, learnedEdges] = await Promise.all([
    loadStates(env.DB),
    sessionAttempts(env.DB, session.id),
    loadNotes(env.DB, 30),
    loadLearnedEdges(env.DB),
  ]);

  await gradeMessages(messages as any[], { db: env.DB, sessionId: session.id, plan: session.plan, states, attempts, now, startedAt: session.started_at });

  const last = messages[messages.length - 1] as any;
  const context = (session.plan as any).context as string;
  const provider = createAnthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const model = env.CLAUDE_MODEL || "claude-opus-5-5";
  const tools = buildTools({ env, session, overlay: { states, notes, learnedEdges }, attempts, now }, provider);

  const result = streamText({
    model: model === "mock" ? (await import("./mock")).mockModel() : provider(model),
    instructions: [
      { role: "system", content: TEACHER_PROMPT, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
      { role: "system", content: context, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
    ],
    messages: await convertToModelMessages(messages, { tools }),
    tools,
    stopWhen: isStepCount(10),
    maxOutputTokens: 16000,
    providerOptions: {
      anthropic: {
        effort: (env.CLAUDE_EFFORT as any) || "low",
        thinking: { type: "adaptive" },
        fallbacks: "default",
      },
    },
  });

  const userText = textOf(last);
  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: messages,
      sendReasoning: false,
      sendSources: false,
      onError: () => "連線不穩，請再試一次。",
      onEnd: ({ messages: finalMessages }) => {
        const p = (async () => {
          await saveMessages(env.DB, session.id, finalMessages);
          // free-text question from the student → Q&A card
          if (last?.role === "user" && userText && !userText.startsWith("⟨")) {
            const answer = textOf(finalMessages[finalMessages.length - 1]);
            if (answer)
              await insertCardStmt(env.DB, {
                id: `a-${uid()}`,
                kind: "qa",
                session_id: session.id,
                title: userText.slice(0, 60),
                skill: null,
                item_ids: [],
                tags: ["card:qa"],
                last_outcome: null,
                front: { question: userText },
                back: { answer },
              }).run();
          }
        })().catch((e) => console.error("onEnd", e));
        waitUntil(p);
      },
    }),
  });
}

function textOf(m: any): string {
  if (!m?.parts) return "";
  return m.parts
    .filter((p: any) => p.type === "text")
    .map((p: any) => p.text)
    .join("\n")
    .trim();
}

export { computeTasks, HUMAN_TOOLS };
