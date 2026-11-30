import { describe, expect, it } from "vitest";
import { computeTasks, grade, probeSummary } from "../src/worker/grading";
import type { AttemptRow } from "../src/worker/db";

const quiz = {
  format: "G1",
  purpose: "probe",
  item_ids: ["g.ni-existence"],
  instruction_zh: "選出正確的助詞",
  stem: [{ t: "へや" }, { t: "＿＿" }, { t: "ねこが います。" }],
  choices: ["に", "で", "を", "へ"],
  answer_index: 0,
  explanation_zh: "存在地點用に",
};

const att = (id: string, item: string, purpose: string, outcome: AttemptRow["outcome"]): AttemptRow => ({
  id,
  session_id: "s",
  kind: "present_quiz",
  format: "G1",
  skill: "bunpou",
  purpose,
  item_ids: [item],
  payload: {},
  response: {},
  correct: outcome === "known" || outcome === "inferred" || outcome === "guessed" ? 1 : 0,
  confidence: "sure",
  outcome,
  created_at: 0,
});

describe("grade", () => {
  it("correct + guess → guessed (needs teaching)", () => {
    const g = grade("present_quiz", quiz, { choice: 0, confidence: "guess" })!;
    expect(g.correct).toBe(true);
    expect(g.outcome).toBe("guessed");
    expect(g.correct_answer).toBe("に");
  });
  it("wrong + sure → confident_wrong", () => {
    expect(grade("present_quiz", quiz, { choice: 1, confidence: "sure" })!.outcome).toBe("confident_wrong");
  });
  it("G2 reorder grades by full order", () => {
    const q = { ...quiz, format: "G2", choices: ["ねこが", "へやに", "います", "くろい"], answer_index: 3, answer_order: [1, 3, 0, 2] };
    expect(grade("present_quiz", q, { choice: 3, order: [1, 3, 0, 2], confidence: "sure" })!.correct).toBe(true);
    expect(grade("present_quiz", q, { choice: 3, order: [3, 1, 0, 2], confidence: "sure" })!.correct).toBe(false);
  });
  it("speak: shadow similarity with kana reading", () => {
    const g = grade(
      "speak_task",
      { item_ids: ["g.wa-desu"], prompt_zh: "跟讀", mode: "shadow", target: [{ t: "私", r: "わたし" }, { t: "は がくせいです。" }] },
      { transcript: "わたしはがくせいです" },
    )!;
    expect(g.correct).toBe(true);
  });
  it("write: romaji-free kana match", () => {
    expect(grade("write_task", { item_ids: ["x"], prompt_zh: "學生", accept: ["がくせい", "学生"] }, { text: "学生" })!.correct).toBe(true);
    expect(grade("write_task", { item_ids: ["x"], prompt_zh: "學生", accept: ["がくせい"] }, { text: "がくせ" })!.correct).toBe(false);
  });
  it("rejects malformed input", () => {
    expect(grade("present_quiz", { foo: 1 }, { choice: 0, confidence: "sure" })).toBeNull();
  });
});

describe("tasks (今日任務)", () => {
  it("probe gaps become tasks, confident-wrong first, done after correct check", () => {
    const list = [att("1", "a", "probe", "known"), att("2", "b", "probe", "guessed"), att("3", "c", "probe", "confident_wrong")];
    let t = computeTasks(list);
    expect(t.map((x) => x.item_id)).toEqual(["c", "b"]);
    list.push(att("4", "c", "check", "known"));
    t = computeTasks(list);
    expect(t.find((x) => x.item_id === "c")!.done).toBe(true);
    const s = probeSummary(list);
    expect(s.known.map((k) => k.item_id)).toEqual(["a"]);
  });
});
