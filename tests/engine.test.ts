import { describe, expect, it } from "vitest";
import { Rating } from "ts-fsrs";
import { ITEMS, UNITS } from "../src/shared/curriculum";
import { classify, needsTeaching, ratingFor } from "../src/worker/engine/outcome";
import { buildPlan, suggestSkill } from "../src/worker/engine/planner";
import { daysToExam } from "../src/shared/types";
import { applyReview, assumeKnown, newState, type ItemState } from "../src/worker/engine/srs";
import { buildMap } from "../src/worker/engine/readiness";

const NOW = Date.parse("2026-11-30T00:00:00Z");
const DAY = 86400_000;

describe("outcome matrix (沈伯洋分類)", () => {
  it("guessed-correct counts as not known", () => {
    expect(classify(true, "guess")).toBe("guessed");
    expect(needsTeaching("guessed")).toBe(true);
    expect(ratingFor("guessed")).toBe(Rating.Again);
  });
  it("inferred-correct is fine, skimmed", () => {
    expect(classify(true, "inferred")).toBe("inferred");
    expect(needsTeaching("inferred")).toBe(false);
  });
  it("sure but wrong is a misconception", () => {
    expect(classify(false, "sure")).toBe("confident_wrong");
  });
  it("unknown overrides correctness", () => {
    expect(classify(true, "unknown")).toBe("unknown");
  });
});

describe("srs", () => {
  it("Good pushes due date forward, Again keeps it near", () => {
    const s0 = newState("x", NOW);
    const good = applyReview(s0, Rating.Good, "known", "goi", NOW);
    const again = applyReview(s0, Rating.Again, "wrong", "goi", NOW);
    expect(good.due_at).toBeGreaterThan(again.due_at);
    expect(good.status).not.toBe("unseen");
    expect(good.skills_seen).toEqual(["goi"]);
  });
  it("survives JSON round trip", () => {
    const s1 = applyReview(newState("x", NOW), Rating.Good, "known", "goi", NOW);
    const s2 = JSON.parse(JSON.stringify(s1)) as ItemState;
    const s3 = applyReview(s2, Rating.Good, "known", "goi", NOW + 3 * DAY);
    expect(s3.reps).toBe(2);
  });
});

describe("planner", () => {
  it("first session = kana placement spread over hiragana & katakana", () => {
    const plan = buildPlan({ items: ITEMS, states: new Map(), now: NOW, date: "2026-11-30" });
    expect(plan.mode).toBe("kana_placement");
    expect(plan.probe.length).toBe(4);
    expect(plan.probe.every((p) => p.format === "K0")).toBe(true);
  });

  it("first meeting checks kana in different ways, not only multiple choice (01 §2 原則 12)", () => {
    const plan = buildPlan({ items: ITEMS, states: new Map(), now: NOW, date: "2026-11-30", probeSize: 5 });
    const skills = new Set(plan.probe.map((p) => p.skill));
    expect(skills.size).toBeGreaterThanOrEqual(3);
    expect([...skills]).toEqual(expect.arrayContaining(["kana", "choukai", "write"]));
  });

  it("suggested skill rotates to what this item has been practised least", () => {
    const k = ITEMS.find((i) => i.type === "kana")!;
    expect(suggestSkill(k, undefined)).toBe("kana");
    const st = { ...newState(k.id, NOW), skills_seen: ["kana", "choukai"] } as ItemState;
    expect(suggestSkill(k, st)).toBe("write");
  });

  it("after kana known, probes grammar/vocab frontier before teaching", () => {
    const states = new Map<string, ItemState>();
    for (const it of ITEMS.filter((i) => i.type === "kana")) states.set(it.id, assumeKnown(newState(it.id, NOW), NOW));
    const plan = buildPlan({ items: ITEMS, states, now: NOW, date: "2026-11-30" });
    expect(plan.mode).toBe("normal");
    const types = plan.probe.map((p) => ITEMS.find((i) => i.id === p.item_id)!.type);
    expect(types).toContain("grammar");
    expect(types).toContain("vocab");
    expect(plan.probe.every((p) => p.reason === "new")).toBe(true);
  });

  it("due items come first", () => {
    const states = new Map<string, ItemState>();
    for (const it of ITEMS.filter((i) => i.type === "kana")) states.set(it.id, assumeKnown(newState(it.id, NOW), NOW));
    const v = ITEMS.find((i) => i.type === "vocab")!;
    states.set(v.id, { ...applyReview(newState(v.id, NOW - 5 * DAY), Rating.Again, "wrong", "goi", NOW - 5 * DAY) });
    const plan = buildPlan({ items: ITEMS, states, now: NOW, date: "2026-11-30" });
    expect(plan.probe[0]).toMatchObject({ item_id: v.id, reason: "due" });
  });

  it("cards review uses only scope", () => {
    const ids = ITEMS.filter((i) => i.type === "grammar").slice(0, 3).map((i) => i.id);
    const plan = buildPlan({ items: ITEMS, states: new Map(), now: NOW, date: "d", scopeItemIds: ids });
    expect(plan.mode).toBe("cards_review");
    expect(plan.probe.map((p) => p.item_id)).toEqual(ids);
  });

  // docs/02 §4.1 — start_level setting
  it("start_level=zero skips placement and starts hiragana from the top", () => {
    const plan = buildPlan({ items: ITEMS, states: new Map(), now: NOW, date: "2026-11-30", startLevel: "zero" });
    expect(plan.mode).toBe("normal");
    expect(plan.focus_unit).toBe("U00");
    const hira = ITEMS.filter((i) => i.unit === "U00").sort((a, b) => a.ord - b.ord);
    expect(plan.probe[0].item_id).toBe(hira[0].id);
  });

  it("start_level=kana skips kana entirely on a fresh learner", () => {
    const plan = buildPlan({ items: ITEMS, states: new Map(), now: NOW, date: "2026-11-30", startLevel: "kana" });
    expect(plan.mode).toBe("normal");
    const types = plan.probe.map((p) => ITEMS.find((i) => i.id === p.item_id)!.type);
    expect(types).not.toContain("kana");
    expect(types).toContain("grammar");
  });

  // docs/02 §4.2 — exam date / cram
  it("daysToExam handles unset, past and future dates", () => {
    expect(daysToExam("2026-11-30", null)).toBeNull();
    expect(daysToExam("2026-11-30", "2026-11-29")).toBeNull();
    expect(daysToExam("2026-11-30", "2026-11-30")).toBe(0);
    expect(daysToExam("2026-11-30", "2026-12-07")).toBe(7);
  });

  it("within 14 days of the exam, at most 1 new item and reviews fill the rest", () => {
    const states = new Map<string, ItemState>();
    for (const it of ITEMS.filter((i) => i.type === "kana")) states.set(it.id, assumeKnown(newState(it.id, NOW), NOW));
    for (const v of ITEMS.filter((i) => i.type === "vocab").slice(0, 5))
      states.set(v.id, applyReview(newState(v.id, NOW - 5 * DAY), Rating.Again, "wrong", "goi", NOW - 5 * DAY));
    const far = buildPlan({ items: ITEMS, states, now: NOW, date: "2026-11-30", examDate: "2027-07-05" });
    const cram = buildPlan({ items: ITEMS, states, now: NOW, date: "2026-11-30", examDate: "2026-12-10" });
    expect(far.days_to_exam).toBe(217);
    expect(cram.days_to_exam).toBe(10);
    expect(cram.probe.filter((p) => p.reason === "new").length).toBeLessThanOrEqual(1);
    expect(cram.probe.filter((p) => p.reason === "due").length).toBeGreaterThan(far.probe.filter((p) => p.reason === "due").length);
  });

  it("cram mode with nothing to review still fills the probe with new items", () => {
    const states = new Map<string, ItemState>();
    for (const it of ITEMS.filter((i) => i.type === "kana")) states.set(it.id, assumeKnown(newState(it.id, NOW), NOW));
    const plan = buildPlan({ items: ITEMS, states, now: NOW, date: "2026-11-30", examDate: "2026-12-01" });
    expect(plan.probe.length).toBe(4);
  });

  it("kana-free vocab never gets a kanji-reading format", () => {
    const states = new Map<string, ItemState>();
    for (const it of ITEMS.filter((i) => i.type === "kana")) states.set(it.id, assumeKnown(newState(it.id, NOW), NOW));
    const plan = buildPlan({ items: ITEMS, states, now: NOW, date: "d", probeSize: 5 });
    for (const p of plan.probe) {
      const it = ITEMS.find((i) => i.id === p.item_id)!;
      if (it.type === "vocab" && !/[一-龯]/.test(it.jp)) expect(p.format).not.toBe("V1");
    }
  });
});

describe("map", () => {
  it("empty learner → 0 readiness", () => {
    const m = buildMap(UNITS, ITEMS, new Map());
    expect(m.readiness).toBe(0);
    expect(m.units.length).toBe(15);
  });
});
