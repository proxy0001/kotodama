// docs/02 §8 — the model gets a small, stable slice; docs/03 ADR-006 — the client can't change grading
import { describe, expect, it } from "vitest";
import { buildTags, libraryKey, qaKey } from "../src/worker/cards";
import { buildModelWindow, COMPACT_PREFIX, digestMessages, mergeIncoming, sessionDigest, WINDOW_KEEP, WINDOW_MAX } from "../src/worker/memory";

const user = (seq: number, text: string) => ({ seq, id: `u${seq}`, role: "user" as const, parts: [{ type: "text", text }] });
const quiz = (seq: number, state: "input-available" | "output-available", outcome?: string) => ({
  seq,
  id: `a${seq}`,
  role: "assistant" as const,
  parts: [
    { type: "step-start" },
    {
      type: "tool-present_quiz",
      toolCallId: `call${seq}`,
      state,
      input: { item_ids: ["g.ni-existence"], answer_index: 0, choices: ["に", "で", "を"] },
      ...(state === "output-available" ? { output: { choice: 0, confidence: "sure", graded: { outcome } } } : {}),
    },
  ],
});

describe("short-term window", () => {
  it("a normal session goes to the model as-is", () => {
    const msgs = Array.from({ length: 10 }, (_, i) => user(i + 1, `q${i}`));
    const w = buildModelWindow(msgs, { compact: null, compact_upto: null });
    expect(w.messages).toHaveLength(10);
    expect(w.newCompact).toBeUndefined();
  });

  it("a long session folds the oldest part into a summary and keeps the recent turns", () => {
    const msgs = Array.from({ length: WINDOW_MAX + 5 }, (_, i) => (i % 2 ? quiz(i + 1, "output-available", "wrong") : user(i + 1, `問題${i}`)));
    const w = buildModelWindow(msgs, { compact: null, compact_upto: null });
    expect(w.newCompact).toBeDefined();
    expect(w.messages).toHaveLength(WINDOW_KEEP + 1); // summary + recent
    const head = w.messages[0].parts[0] as { text: string };
    expect(head.text.startsWith(COMPACT_PREFIX)).toBe(true);
    expect(head.text).toContain("答錯");
  });

  it("once folded, the prefix stays byte-stable until the next fold (prompt cache)", () => {
    const msgs = Array.from({ length: WINDOW_MAX + 5 }, (_, i) => user(i + 1, `m${i}`));
    const first = buildModelWindow(msgs, { compact: null, compact_upto: null });
    const session = { compact: first.newCompact!.text, compact_upto: first.newCompact!.upto };
    const later = buildModelWindow([...msgs, user(100, "next")], session);
    expect(later.newCompact).toBeUndefined();
    expect(later.messages[0]).toEqual(first.messages[0]);
  });

  it("one long assistant message (a whole round) is folded by steps, and the folded parts can be restored", () => {
    const parts = Array.from({ length: WINDOW_MAX + 10 }, (_, i) => [
      { type: "step-start" },
      { type: "tool-present_quiz", toolCallId: `c${i}`, state: "output-available", input: { item_ids: ["k.h.し"] }, output: { graded: { outcome: "known" } } },
    ]).flat();
    const big = { seq: 2, id: "big", role: "assistant" as const, parts };
    const w = buildModelWindow([user(1, "⟨開始⟩"), big], { compact: null, compact_upto: null });
    expect(w.newCompact).toBeDefined();
    const sent = w.messages.find((m) => m.id === "big")!;
    expect(sent.parts.filter((p: any) => p.type === "step-start")).toHaveLength(WINDOW_KEEP);
    const folded = w.trimmed.get("big")!;
    expect([...folded, ...sent.parts]).toEqual(parts); // nothing lost when saving back
  });

  it("a question skipped by typing in chat still gets a result, so Claude accepts the request (prod bug 11/30)", async () => {
    const { convertToModelMessages } = await import("ai");
    const stored = [user(1, "⟨開始⟩"), quiz(2, "input-available"), user(3, "來點別的")];
    const w = buildModelWindow(stored, { compact: null, compact_upto: null });
    const model = await convertToModelMessages(w.messages as any);
    const parts = model.flatMap((m: any) => (Array.isArray(m.content) ? m.content : []));
    expect(parts.filter((c: any) => c.type === "tool-call").map((c: any) => c.toolCallId)).toEqual(["call2"]);
    expect(parts.filter((c: any) => c.type === "tool-result").map((c: any) => c.toolCallId)).toEqual(["call2"]);
    expect((stored[1].parts[1] as any).state).toBe("input-available"); // stored copy untouched
  });

  it("a reply that is only provider metadata (custom parts) counts as empty (prod 11/30)", () => {
    const meta = { seq: 2, id: "m", role: "assistant" as const, parts: [{ type: "step-start" }, { type: "custom", kind: "anthropic.message_start" }] };
    const w = buildModelWindow([user(1, "⟨繼續引導⟩"), meta], { compact: null, compact_upto: null });
    expect(w.messages.map((m) => m.id)).toEqual(["u1"]);
  });

  it("empty assistant turns from failed requests never reach the model", () => {
    const w = buildModelWindow([user(1, "hi"), { seq: 2, id: "x", role: "assistant", parts: [] }], { compact: null, compact_upto: null });
    expect(w.messages.map((m) => m.id)).toEqual(["u1"]);
  });
});

describe("merging the client's message", () => {
  const stored = [user(1, "⟨開始⟩"), quiz(2, "input-available")];

  it("takes only the student's answer; the answer key stays the server's", () => {
    const tampered = {
      id: "a2",
      role: "assistant",
      parts: [{ type: "tool-present_quiz", toolCallId: "call2", state: "output-available", input: { answer_index: 2 }, output: { choice: 2, confidence: "sure" } }],
    };
    const { messages, changed } = mergeIncoming(stored, tampered);
    const part = (changed!.parts as any[]).find((p) => p.toolCallId === "call2");
    expect(part.state).toBe("output-available");
    expect(part.output).toEqual({ choice: 2, confidence: "sure" });
    expect(part.input.answer_index).toBe(0); // not 2
    expect(messages).toHaveLength(2);
  });

  it("appends a new user message once, text only", () => {
    const m = { id: "u3", role: "user", parts: [{ type: "text", text: "hello" }, { type: "tool-x", input: 1 }] };
    const once = mergeIncoming(stored, m);
    expect(once.messages).toHaveLength(3);
    expect(once.changed!.parts).toEqual([{ type: "text", text: "hello" }]);
    expect(mergeIncoming(once.messages, m).changed).toBeNull();
  });

  it("ignores assistant messages the server never sent", () => {
    expect(mergeIncoming(stored, { id: "fake", role: "assistant", parts: [] }).changed).toBeNull();
  });
});

describe("journal", () => {
  it("summarises a session deterministically", () => {
    const d = sessionDigest(
      { date: "2026-11-30", origin: "daily", summary: "に 的存在用法搞懂了" },
      [
        { item_ids: ["g.ni-existence"], outcome: "confident_wrong", purpose: "probe" },
        { item_ids: ["k.h.し"], outcome: "known", purpose: "probe" },
      ],
      ["場所 に N が あります"],
      ["一定都是選擇題嗎"],
    );
    expect(d).toContain("2026-11-30");
    expect(d).toContain("會：し");
    expect(d).toContain("要補：");
    expect(d).toContain("小結：に 的存在用法搞懂了");
  });
  it("the journal keeps where the teacher was heading", () => {
    const d = sessionDigest(
      { date: "2026-12-01", origin: "daily", summary: null, teaching_plan: JSON.stringify({ concept_zh: "數字音變", extend_to: [{ idea_zh: "三百 さんびゃく" }] }) },
      [],
      [],
      [],
    );
    expect(d).toContain("最後的教學計畫：數字音變（下一步延伸：三百 さんびゃく）");
  });

  it("digest of a span lists results and what the student said", () => {
    const d = digestMessages([user(1, "為什麼是に"), quiz(2, "output-available", "known")]);
    expect(d).toContain("學生說：「為什麼是に」");
    expect(d).toContain("作答：");
  });
});

describe("card tags & keys (01 §5.3)", () => {
  it("tags are namespaced, sorted, and derived from the curriculum", () => {
    const tags = buildTags({ card: "question", item_ids: ["g.wa-desu"], skill: "bunpou", format: "G1", outcome: "wrong" });
    expect(tags).toEqual([...tags].sort());
    expect(tags).toEqual(expect.arrayContaining(["card:question", "format:G1", "item:g.wa-desu", "outcome:wrong", "skill:bunpou", "type:grammar", "unit:U02"]));
    expect(tags.every((t) => /^[a-z]+:.+/.test(t))).toBe(true);
  });
  it("unknown items add no tags", () => {
    expect(buildTags({ card: "qa", item_ids: ["nope"] })).toEqual(["card:qa"]);
  });
  it("library key prefers curriculum items, falls back to a normalized title", () => {
    expect(libraryKey(["g.wa-desu"], "whatever")).toBe("g.wa-desu");
    expect(libraryKey([], "に vs で")).toBe(libraryKey([], "に VS で "));
  });
  it("the same question asked twice maps to one card", () => {
    expect(qaKey("一定都是選擇題嗎？")).toBe(qaKey("一定都是選擇題嗎"));
  });
});
