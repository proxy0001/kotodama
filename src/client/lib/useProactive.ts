import type { UIMessage } from "ai";
import { useEffect, useRef } from "react";
import { owesQuestion } from "../../shared/proactive";
import { CONTINUE_TOKEN, isControlText, NUDGE_TOKEN, PROACTIVE, RETURN_TOKEN } from "../../shared/types";

type ChatLike = { messages: UIMessage[]; status: string; sendMessage: (m: { text: string }) => unknown };

const textOf = (m?: UIMessage) => (m?.parts ?? []).map((p: any) => (p.type === "text" ? p.text : "")).join("");
const endedIn = (msgs: UIMessage[], sessionId: string) =>
  msgs.some(
    (m) =>
      m.role === "assistant" &&
      ((m.metadata as any)?.session_id ?? sessionId) === sessionId &&
      m.parts.some((p: any) => p.type === "tool-end_session"),
  );

/**
 * Keep the AI leading (docs/01 §4.8): nudge after ~60 s of silence (max 2 in a row, reset by any activity),
 * and pick up again when the student comes back after ≥10 min. Never after the round has ended.
 */
export function useProactive(chat: ChatLike, sessionId: string, endedAtLoad: boolean, enabled = true) {
  const lastActivity = useRef(Date.now());
  const nudges = useRef(0);
  const hiddenAt = useRef<number | null>(null);
  const chatRef = useRef(chat);
  chatRef.current = chat;
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const quietNow = () => {
    const c = chatRef.current;
    const last = c.messages[c.messages.length - 1];
    return (
      enabledRef.current &&
      c.status === "ready" &&
      last?.role === "assistant" &&
      ((last.metadata as any)?.session_id ?? sessionId) === sessionId && // a new day's round opens itself (⟨開始⟩)
      !endedAtLoad &&
      !endedIn(c.messages, sessionId) &&
      !(document.querySelector("textarea")?.value ?? "").trim() // the student is typing
    );
  };

  // any interaction counts as activity and re-arms the nudges
  useEffect(() => {
    const on = () => {
      lastActivity.current = Date.now();
      nudges.current = 0;
    };
    const evs = ["pointerdown", "keydown", "touchstart"] as const;
    evs.forEach((e) => window.addEventListener(e, on, { passive: true }));
    return () => evs.forEach((e) => window.removeEventListener(e, on));
  }, []);

  // the AI finished without leaving a question (or we opened on such a turn) → ask it to continue, once per turn
  const lastId = chat.messages[chat.messages.length - 1]?.id;
  const continued = useRef<string | null>(null);
  useEffect(() => {
    // deferred + cancelled on cleanup: a send fired during a mount that is immediately torn down would be lost
    const t = setTimeout(() => {
      const c = chatRef.current;
      const last = c.messages[c.messages.length - 1];
      const prevUser = [...c.messages].reverse().find((m) => m.role === "user");
      if (!last || continued.current === last.id || !quietNow() || !owesQuestion(last)) return;
      if (textOf(prevUser) === CONTINUE_TOKEN) return; // already nudged this turn — don't loop
      continued.current = last.id;
      lastActivity.current = Date.now();
      c.sendMessage({ text: CONTINUE_TOKEN });
    }, 400);
    return () => clearTimeout(t);
  }, [chat.status, lastId]);

  // the idle clock starts when the AI finishes speaking
  useEffect(() => {
    if (chat.status === "ready") lastActivity.current = Math.max(lastActivity.current, Date.now());
  }, [chat.status, lastId]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState !== "visible" || !quietNow()) return;
      if (nudges.current >= PROACTIVE.maxNudges || Date.now() - lastActivity.current < PROACTIVE.idleMs) return;
      nudges.current += 1;
      lastActivity.current = Date.now();
      chatRef.current.sendMessage({ text: NUDGE_TOKEN });
    }, 5000);
    return () => clearInterval(t);
  }, []);

  // coming back after a while: on open, and when the tab becomes visible again
  useEffect(() => {
    const comeBack = (awayFor: number) => {
      if (awayFor < PROACTIVE.awayMs || !quietNow()) return;
      lastActivity.current = Date.now();
      chatRef.current.sendMessage({ text: RETURN_TOKEN });
    };
    const c = chatRef.current;
    const last = c.messages[c.messages.length - 1];
    const at = (last?.metadata as any)?.at as number | undefined;
    const onOpen = setTimeout(() => {
      if (at && !isControlText(textOf(last))) comeBack(Date.now() - at);
    }, 400);
    const onVis = () => {
      if (document.visibilityState === "hidden") hiddenAt.current = Date.now();
      else if (hiddenAt.current) {
        comeBack(Date.now() - hiddenAt.current);
        hiddenAt.current = null;
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      clearTimeout(onOpen);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);
}
