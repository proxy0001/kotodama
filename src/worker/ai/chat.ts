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
import { libraryForItems, qaCardStmt } from "../cards";
import {
  bumpUsage,
  getProfile,
  loadLearnedEdges,
  loadNotes,
  loadStates,
  recentDigests,
  sessionAttempts,
  sessionMessages,
  today,
  uid,
  upsertMessageStmt,
  type Env,
  type SessionRow,
} from "../db";
import { gradeMessages } from "../grading";
import { sessionKnowledge } from "../knowledge";
import { broadcast } from "../live";
import { buildModelWindow, dropEmptyAssistant, mergeIncoming } from "../memory";
import { chatErrorText } from "./errors";
import { anthropicOptions, DEFAULT_MODEL } from "./models";
import { TEACHER_PROMPT, sessionContextBlock } from "./prompt";
import { buildTools } from "./tools";

/** Frozen per session (prompt cache friendly). Built once when the session is created. */
export async function buildSessionContext(env: Env, session: SessionRow) {
  const userId = session.user_id;
  const planItems = [...new Set([...session.plan.probe, ...session.plan.recall].map((p) => p.item_id))];
  const [states, notes, learnedEdges, profile, journal, saved] = await Promise.all([
    loadStates(env.DB, userId),
    loadNotes(env.DB, userId, 10),
    loadLearnedEdges(env.DB, userId),
    getProfile(env.DB, userId),
    recentDigests(env.DB, userId, 5),
    libraryForItems(env.DB, planItems),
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
    // long-term episodic memory (docs/02 §8); older entries via recall_history
    journal: journal.map((j) => j.digest),
    // teaching cards that already exist → show_saved_card instead of regenerating
    saved_cards: saved,
    mode_hint: modeHint(session.plan, profile, states.size === 0),
  });
}

/** one-line steering for the AI depending on the plan / first contact (docs/02 §4) */
function modeHint(plan: SessionPlan, profile: Profile | null, firstContact: boolean): string | undefined {
  if (plan.mode === "n5_diagnostic")
    return "第一次見面（以終為始）：不要問學生想從哪裡開始，直接用清單做一次 N5 小試考——題目照正式考試的形式（mondai、instruction_jp、四個選項），文字語彙、文法、聽解都有，中間穿插一兩題用說的或寫的。開場一句話說明「先考一下看看你哪裡不熟，再從那裡教」以及答題時要選把握度。試考答錯不講解，全部考完 show_probe_result，再用 plan_teaching 針對最重要的弱點開始教。";
  if (plan.mode === "kana_placement")
    return "第一次見面：用清單裡的假名快速確認程度，形式照建議 skill 輪流（看字選讀音、聽音寫假名、念出來…），不要全是選擇題。全部確定答對 → 直接進入 N5 內容；有錯 → 從平假名開始。開場時一句話說明「先考再教、答題時選把握度、隨時可以用說的回答」的玩法。";
  if (plan.mode === "cards_review") return "學生從卡片頁挑了這些內容要複習：直接出題（purpose=review），錯的再教。";
  if (firstContact)
    return profile?.start_level === "kana"
      ? "第一次見面：學生說自己已經會假名，直接從 N5 內容開始先考後教。開場一句話說明「先考再教、答題時選把握度」的玩法；假名若明顯不熟，提醒可以到設定把程度改成「讓 AI 測」。"
      : "第一次見面：學生是零基礎，從平假名開始。開場一句話說明「先考再教、答錯沒關係、答題時選把握度」的玩法；第一題就算完全不會，也鼓勵他選「不知道」。";
  if (plan.days_to_exam != null && plan.days_to_exam <= CRAM_DAYS)
    return `考前衝刺：距離考試 ${plan.days_to_exam} 天。以複習與弱點為主，新內容只教計畫裡排到的；開場可用一句話提倒數，語氣鼓勵不施壓。`;
  return undefined;
}

export async function handleChat(
  req: Request,
  env: Env,
  waitUntil: (p: Promise<unknown>) => void,
  userId: string,
  session: SessionRow,
  device: string | null = null,
) {
  const db = env.DB;
  const body = (await req.json().catch(() => ({}))) as { message?: UIMessage; trigger?: string };
  const incoming = body.message;
  if (!incoming?.id || !incoming.role) return new Response("bad request", { status: 400 });
  const now = Date.now();

  const limit = Number(env.DAILY_TURN_LIMIT ?? 150);
  const turns = await bumpUsage(db, userId, today(env));
  if (turns > limit) return new Response(CHAT_ERRORS.daily_limit.text, { status: 429, headers: { "content-type": "text/plain; charset=utf-8" } });

  const [stored, states, attempts, notes, learnedEdges] = await Promise.all([
    sessionMessages(db, userId, session.id),
    loadStates(db, userId),
    sessionAttempts(db, userId, session.id),
    loadNotes(db, userId, 30),
    loadLearnedEdges(db, userId),
  ]);

  // only the latest message comes from the client; the rest is server-side (ADR-006)
  let { messages, changed } = mergeIncoming(stored, incoming as any);
  if (body.trigger === "regenerate-message") {
    // retry after an error: drop whatever was stored after the message being retried
    const at = messages.findIndex((m) => m.id === incoming.id);
    const stale = at >= 0 ? messages.slice(at + 1) : [];
    if (stale.length) {
      await db.batch(stale.map((m) => db.prepare("DELETE FROM chat_messages WHERE id=? AND user_id=?").bind(m.id, userId)));
      messages = messages.slice(0, at + 1);
    }
  }

  await gradeMessages(messages as any[], { db, userId, sessionId: session.id, plan: session.plan, states, attempts, now, startedAt: session.started_at });
  if (changed) {
    const latest = messages.find((m) => m.id === changed!.id)!; // carries the frozen graded output
    await upsertMessageStmt(db, userId, session.id, latest, now).run();
    // other devices see the student's message / answer right away (ADR-007)
    waitUntil(broadcast(env, userId, { kind: "message", session_id: session.id, message: { ...latest, metadata: { session_id: session.id, at: now } } as any }, device));
  }
  waitUntil(broadcast(env, userId, { kind: "busy", session_id: session.id }, device));

  // short-term window + folded summary of older turns in this session (02 §8)
  const win = buildModelWindow(messages, session);
  if (win.newCompact)
    await db
      .prepare("UPDATE sessions SET compact=?, compact_upto=? WHERE id=? AND user_id=?")
      .bind(win.newCompact.text, win.newCompact.upto, session.id, userId)
      .run();
  const windowMsgs = win.messages as unknown as UIMessage[];
  const realMsgs = windowMsgs.filter((m) => !m.id.startsWith("compact-"));

  const last = messages[messages.length - 1] as any;
  const context = session.plan.context ?? "";
  const provider = createAnthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const model = env.CLAUDE_MODEL || DEFAULT_MODEL;
  const tools = buildTools({ env, userId, session, overlay: { states, notes, learnedEdges }, attempts, now }, provider);

  const result = streamText({
    model: model === "mock" ? (await import("./mock")).mockModel() : provider(model),
    instructions: [
      { role: "system", content: TEACHER_PROMPT, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
      { role: "system", content: context, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
    ],
    messages: await convertToModelMessages(windowMsgs, { tools }),
    tools,
    stopWhen: isStepCount(10),
    maxOutputTokens: 16000,
    providerOptions: { anthropic: anthropicOptions(model, env.CLAUDE_EFFORT) as any },
  });

  const userText = last?.role === "user" ? textOf(last) : "";
  return createUIMessageStreamResponse({
    stream: toUIMessageStream({
      stream: result.stream,
      originalMessages: realMsgs,
      generateMessageId: uid,
      messageMetadata: () => ({ session_id: session.id, at: Date.now() }),
      sendReasoning: false,
      sendSources: false,
      onError: (err) => {
        console.error("chat stream error", err);
        return chatErrorText(err);
      },
      onEnd: ({ messages: finalMessages }) => {
        const p = (async () => {
          let reply = finalMessages[finalMessages.length - 1] as any;
          // a stream cut off mid-way (client closed, error) leaves half-generated tool calls — never store those
          if (reply?.role === "assistant") reply = { ...reply, parts: reply.parts.filter((p: any) => p.state !== "input-streaming" && p.type !== "custom") };
          if (reply?.role !== "assistant" || !dropEmptyAssistant([reply]).length) return; // failed turn: don't store empty
          // this message may have been sent to the model with its oldest steps folded away — put them back
          const folded = win.trimmed.get(reply.id);
          if (folded) reply = { ...reply, parts: [...folded, ...reply.parts] };
          const stmts = [upsertMessageStmt(db, userId, session.id, reply)];
          const at = Date.now();
          // free-text question from the student → Q&A card (same question again refreshes it)
          const answer = textOf(reply);
          if (userText && !isControlText(userText) && answer) stmts.push(qaCardStmt(db, userId, session.id, userText, answer));
          await db.batch(stmts);
          await broadcast(env, userId, { kind: "message", session_id: session.id, message: { ...reply, metadata: { session_id: session.id, at } } }, device);
        })()
          .catch((e) => console.error("onEnd", e))
          .finally(() => broadcast(env, userId, { kind: "idle", session_id: session.id }, device));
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

