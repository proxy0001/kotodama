// Proactive guidance rules shared by the client and tests (docs/01 §4.8). Pure — no DOM.
import { HUMAN_TOOLS } from "./types";

type Msg = { role: string; parts: unknown[] };

const HUMAN = new Set<string>(HUMAN_TOOLS);
/**
 * The AI's last turn gives the student nothing to respond to: no question card waiting for an answer
 * and the last thing said isn't a question. Exported for tests.
 */
export function owesQuestion(last: Msg | undefined): boolean {
  if (!last || last.role !== "assistant") return false;
  const parts = last.parts as any[];
  if (parts.some((p) => p.type === "tool-end_session")) return false;
  if (parts.some((p) => typeof p.type === "string" && HUMAN.has(p.type.slice(5)) && p.state !== "output-available" && p.state !== "output-error")) return false;
  const texts = parts.filter((p) => p.type === "text").map((p) => String(p.text).trim()).filter(Boolean);
  const lastText = texts[texts.length - 1] ?? "";
  const lastPart = parts.filter((p) => p.type !== "step-start" && p.type !== "custom").pop(); // custom = provider metadata
  // a turn that ends on a tool (e.g. a teaching card) or on a statement still owes a question
  return !(lastPart?.type === "text" && /[？?]\s*$/.test(lastText));
}

