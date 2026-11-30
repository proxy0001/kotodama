// docs/01 §4.8 — the AI must always leave the student something to respond to
import { describe, expect, it } from "vitest";
import { owesQuestion } from "../src/shared/proactive";

const ai = (parts: any[]) => ({ id: "a", role: "assistant", parts }) as any;

describe("does the AI owe the student a question?", () => {
  it("ends on a statement → yes (the prod case: 「記住這點就不會搞混了。」)", () => {
    expect(owesQuestion(ai([{ type: "step-start" }, { type: "text", text: "「ね」和「れ」的差別就是有沒有小圈，記住這點就不會搞混了。" }]))).toBe(true);
  });
  it("ends on a teaching card → yes", () => {
    expect(owesQuestion(ai([{ type: "text", text: "看這張：" }, { type: "tool-show_grammar_card", state: "output-available" }]))).toBe(true);
  });
  it("a question card waiting for an answer → no", () => {
    expect(owesQuestion(ai([{ type: "text", text: "下一題：" }, { type: "tool-present_quiz", state: "input-available" }]))).toBe(false);
    expect(owesQuestion(ai([{ type: "tool-ask_open", state: "input-available" }]))).toBe(false);
  });
  it("ends with a question → no", () => {
    expect(owesQuestion(ai([{ type: "text", text: "那「さんびゃく」的「びゃく」為什麼是濁音？" }]))).toBe(false);
  });
  it("the round is over, or the last message is the student's → no", () => {
    expect(owesQuestion(ai([{ type: "tool-end_session", state: "output-available" }, { type: "text", text: "去休息吧。" }]))).toBe(false);
    expect(owesQuestion({ id: "u", role: "user", parts: [{ type: "text", text: "hi" }] } as any)).toBe(false);
  });
});
