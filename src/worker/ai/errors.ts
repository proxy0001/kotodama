// Classify a failed AI turn into something the student can act on (docs/01 §7.6, 03 §8).
import { CHAT_ERRORS, type ChatErrorCode } from "../../shared/types";

interface ErrorLike {
  statusCode?: number;
  responseBody?: string;
  message?: string;
  lastError?: unknown; // AI SDK RetryError
  cause?: unknown;
}

/** unwrap retry / cause wrappers down to the provider error */
function root(err: unknown): ErrorLike {
  let e = err as ErrorLike | undefined;
  for (let i = 0; i < 5 && e; i++) {
    if (e.statusCode !== undefined || e.responseBody !== undefined) return e;
    const next = (e.lastError ?? e.cause) as ErrorLike | undefined;
    if (!next || next === e) break;
    e = next;
  }
  return e ?? {};
}

export function classifyChatError(err: unknown): ChatErrorCode {
  const e = root(err);
  const text = `${e.responseBody ?? ""} ${e.message ?? ""}`.toLowerCase();
  if (/credit balance|billing_error|purchase credits/.test(text)) return "credit";
  const s = e.statusCode;
  if (s === 401 || s === 403 || /authentication_error|invalid x-api-key|permission_error/.test(text)) return "auth";
  if (s === 429 || /rate_limit_error/.test(text)) return "rate_limit";
  if ((s !== undefined && s >= 500) || /overloaded_error|api_error/.test(text)) return "overloaded";
  return "unknown";
}

export const chatErrorText = (err: unknown) => CHAT_ERRORS[classifyChatError(err)].text;

/** a failed turn leaves an assistant message with no content; Claude rejects empty content, so drop them */
export function dropEmptyAssistant<M extends { role: string; parts?: { type: string; text?: string }[] }>(messages: M[]): M[] {
  return messages.filter(
    (m) => m.role !== "assistant" || (m.parts ?? []).some((p) => p.type !== "step-start" && (p.type !== "text" || !!p.text?.trim())),
  );
}
