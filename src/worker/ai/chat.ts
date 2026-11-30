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
import { CHAT_ERRORS, CRAM_DAYS, isControlText, type Profile, type SessionPlan } from "../../shared/types";
import { bumpUsage, getProfile, insertCardStmt, loadLearnedEdges, loadNotes, loadStates, saveMessages, sessionAttempts, today, uid, type Env, type SessionRow } from "../db";
import { gradeMessages } from "../grading";
import { sessionKnowledge } from "../knowledge";
import { chatErrorText, dropEmptyAssistant } from "./errors";
import { TEACHER_PROMPT, sessionContextBlock } from "./prompt";
import { buildTools } from "./tools";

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
    days_to_exam: session.plan.days_to_exam ?? undefined,
    specs: kn.specs,
    concepts: kn.concepts,
    teacher_notes: notes.map((n) => `${n.kind}: ${n.content}`),
    mode_hint: modeHint(session.plan, profile, states.size === 0),
  });
}

/** one-line steering for the AI depending on the plan / first contact (docs/02 §4) */
function modeHint(plan: SessionPlan, profile: Profile | null, firstContact: boolean): string | undefined {
  if (plan.mode === "kana_placement")
    return "第一次見面：先用假名題快速確認程度。全部確定答對 → 直接進入 N5 內容；有錯 → 從平假名開始。開場時順便一句話說明「先考再教、答題時選把握度」的玩法。";
  if (plan.mode === "cards_review") return "學生從卡片頁挑了這些內容要複習：直接出題（purpose=review），錯的再教。";
  if (firstContact)
    return profile?.start_level === "kana"
      ? "第一次見面：學生說自己已經會假名，直接從 N5 內容開始先考後教。開場一句話說明「先考再教、答題時選把握度」的玩法；假名若明顯不熟，提醒可以到設定把程度改成「讓 AI 測」。"
      : "第一次見面：學生是零基礎，從平假名開始。開場一句話說明「先考再教、答錯沒關係、答題時選把握度」的玩法；第一題就算完全不會，也鼓勵他選「不知道」。";
  if (plan.days_to_exam != null && plan.days_to_exam <= CRAM_DAYS)
    return `考前衝刺：距離考試 ${plan.days_to_exam} 天。以複習與弱點為主，新內容只教計畫裡排到的；開場可用一句話提倒數，語氣鼓勵不施壓。`;
  return undefined;
}

export async function handleChat(req: Request, env: Env, waitUntil: (p: Promise<unknown>) => void, session: SessionRow) {
  const body = (await req.json()) as { messages: UIMessage[] };
  const messages = dropEmptyAssistant(body.messages ?? []);
  const now = Date.now();

  const limit = Number(env.DAILY_TURN_LIMIT ?? 150);
  const turns = await bumpUsage(env.DB, today(env));
  if (turns > limit) return new Response(CHAT_ERRORS.daily_limit.text, { status: 429, headers: { "content-type": "text/plain; charset=utf-8" } });

  const [states, attempts, notes, learnedEdges] = await Promise.all([
    loadStates(env.DB),
    sessionAttempts(env.DB, session.id),
    loadNotes(env.DB, 30),
    loadLearnedEdges(env.DB),
  ]);

  await gradeMessages(messages as any[], { db: env.DB, sessionId: session.id, plan: session.plan, states, attempts, now, startedAt: session.started_at });

  const last = messages[messages.length - 1] as any;
  const context = session.plan.context ?? "";
  const provider = createAnthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const model = env.CLAUDE_MODEL || "claude-sonnet-5-5";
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
      onError: (err) => {
        console.error("chat stream error", err);
        return chatErrorText(err);
      },
      onEnd: ({ messages: finalMessages }) => {
        const p = (async () => {
          await saveMessages(env.DB, session.id, dropEmptyAssistant(finalMessages));
          // free-text question from the student → Q&A card
          if (last?.role === "user" && userText && !isControlText(userText)) {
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

