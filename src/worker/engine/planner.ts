import type { Format, Item, SessionPlan, Skill, StartLevel } from "../../shared/types";
import { FORMAT_SPEC } from "../../shared/curriculum";
import { CRAM_DAYS, daysToExam, FORMAT_SKILL } from "../../shared/types";
import type { ItemState } from "./srs";

export interface PlanInput {
  items: Item[];
  states: Map<string, ItemState>;
  now: number;
  date: string;
  minutes?: number;
  probeSize?: number;
  priorityUnit?: string | null;
  scopeItemIds?: string[]; // cards review
  seedSalt?: string; // varies the exam sampling (e.g. per user / extra round)
  recentSkillCounts?: Partial<Record<Skill, number>>; // last 7 days attempts per skill
  startLevel?: StartLevel; // docs/02 §4.1
  examDate?: string | null; // YYYY-MM-DD
}


const FORMATS_FOR: Record<Item["type"], Format[]> = {
  kana: ["K0"],
  kanji: ["V1", "V2"],
  vocab: ["V3", "V1", "L4", "V4"],
  grammar: ["G1", "G2", "L3", "G3", "R1"],
};

/** skills worth practising per item type, in rotation order (docs/02 §4.2: not always multiple choice) */
const SKILLS_FOR: Record<Item["type"], Skill[]> = {
  kana: ["kana", "choukai", "write", "speak"],
  kanji: ["moji", "write", "goi"],
  vocab: ["goi", "choukai", "speak", "write", "moji"],
  grammar: ["bunpou", "speak", "choukai", "dokkai", "write"],
};

/** the skill this item has been practised with least (first unseen in rotation order, then round-robin) */
export function suggestSkill(item: Item, state: ItemState | undefined, prefer?: Skill): Skill {
  const opts = SKILLS_FOR[item.type];
  if (prefer && opts.includes(prefer)) return prefer;
  const seen = new Set(state?.skills_seen ?? []);
  return opts.find((s) => !seen.has(s)) ?? opts[(state?.reps ?? 0) % opts.length];
}

/** pick the format whose skill this item has been seen with least */
export function pickFormat(item: Item, state: ItemState | undefined, preferSkill?: Skill): Format {
  const opts = FORMATS_FOR[item.type];
  if (item.type === "vocab" && !/[一-龯]/.test(item.jp)) {
    // no kanji → reading/writing-kanji formats make no sense
    const f = opts.filter((x) => x !== "V1");
    return choose(f, state, preferSkill);
  }
  return choose(opts, state, preferSkill);
}

function choose(opts: Format[], state: ItemState | undefined, preferSkill?: Skill): Format {
  if (preferSkill) {
    const hit = opts.find((f) => FORMAT_SKILL[f] === preferSkill);
    if (hit) return hit;
  }
  const seen = new Set(state?.skills_seen ?? []);
  return opts.find((f) => !seen.has(FORMAT_SKILL[f])) ?? opts[(state?.reps ?? 0) % opts.length];
}

const isSeen = (s: ItemState | undefined) => !!s && s.status !== "unseen";

export function coverage(items: Item[], states: Map<string, ItemState>): number {
  if (!items.length) return 1;
  return items.filter((i) => (states.get(i.id)?.mastery ?? 0) >= 0.3).length / items.length;
}

// ---------- 以終為始: sample new content from the whole N5 exam, not in textbook order (docs/02 §4.1) ----------
/** real JLPT N5 sections in exam order; sampling rotates so every section keeps coming up */
const EXAM_FORMATS: Format[] = ["V1", "G1", "V3", "L4", "G2", "R1", "V2", "V4", "L3", "G3", "L1", "R2"];
const hasKanji = (s: string) => /[一-龯]/.test(s);

/** deterministic per day (same date → same plan), different across days */
function rng(seed: string) {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** items a format can test (official spec item_types; reading/writing-kanji formats need a word with kanji) */
function eligible(items: Item[], f: Format): Item[] {
  const types = new Set(FORMAT_SPEC.get(f)?.item_types ?? []);
  return items.filter((i) => types.has(i.type) && ((f !== "V1" && f !== "V2") || i.type === "kanji" || hasKanji(i.jp)));
}

/**
 * `n` new items in real exam formats, spread across sections: the least-practised skill goes first,
 * items drawn from the whole N5 pool (any unit). priorityUnit narrows grammar picks.
 */
export function examPicks(
  items: Item[],
  states: Map<string, ItemState>,
  n: number,
  opts: { seed: string; taken?: Set<string>; recentSkillCounts?: Partial<Record<Skill, number>>; priorityUnit?: string | null },
): { item: Item; format: Format }[] {
  const rand = rng(opts.seed);
  const counts = opts.recentSkillCounts ?? {};
  const start = Math.floor(rand() * EXAM_FORMATS.length);
  const order = EXAM_FORMATS.map((_, k) => EXAM_FORMATS[(start + k) % EXAM_FORMATS.length]).sort(
    (a, b) => (counts[FORMAT_SKILL[a]] ?? 0) - (counts[FORMAT_SKILL[b]] ?? 0),
  );
  const taken = new Set(opts.taken ?? []);
  const out: { item: Item; format: Format }[] = [];
  const usedSkills = new Set<Skill>();
  for (let round = 0; out.length < n && round < 3; round++)
    for (const f of order) {
      if (out.length >= n) break;
      if (round === 0 && usedSkills.has(FORMAT_SKILL[f])) continue; // one per section first
      let pool = eligible(items, f).filter((i) => !taken.has(i.id) && !isSeen(states.get(i.id)) && i.type !== "kana");
      if (opts.priorityUnit && pool.some((i) => i.unit === opts.priorityUnit)) pool = pool.filter((i) => i.type !== "grammar" || i.unit === opts.priorityUnit);
      if (!pool.length) continue;
      const item = pool[Math.floor(rand() * pool.length)];
      taken.add(item.id);
      usedSkills.add(FORMAT_SKILL[f]);
      out.push({ item, format: f });
    }
  return out;
}

export function buildPlan(input: PlanInput): SessionPlan {
  const { items, states, now, date } = input;
  const probeSize = input.probeSize ?? 4;
  const minutes = input.minutes ?? 12;
  const startLevel = input.startLevel ?? "auto";
  const days_to_exam = daysToExam(date, input.examDate);
  const cram = days_to_exam !== null && days_to_exam <= CRAM_DAYS;
  const byId = new Map(items.map((i) => [i.id, i]));
  const chosen: SessionPlan["probe"] = [];
  const taken = new Set<string>();
  const add = (item: Item, reason: SessionPlan["probe"][number]["reason"], prefer?: Skill) => {
    if (taken.has(item.id) || chosen.length >= probeSize) return;
    taken.add(item.id);
    const st = states.get(item.id);
    chosen.push({ item_id: item.id, format: pickFormat(item, st, prefer), skill: suggestSkill(item, st, prefer), reason });
  };
  const addExam = (item: Item, format: Format, reason: SessionPlan["probe"][number]["reason"]) => {
    if (taken.has(item.id) || chosen.length >= probeSize) return;
    taken.add(item.id);
    chosen.push({ item_id: item.id, format, skill: FORMAT_SKILL[format], reason });
  };
  const examOpts = { seed: `${date}|${input.seedSalt ?? ""}`, taken, recentSkillCounts: input.recentSkillCounts, priorityUnit: input.priorityUnit };

  // ---- cards review: scope only ----
  if (input.scopeItemIds?.length) {
    for (const id of input.scopeItemIds) {
      const it = byId.get(id);
      if (it) add(it, "scope");
      if (chosen.length >= Math.max(probeSize, 5)) break;
    }
    return { date, mode: "cards_review", probe: chosen, recall: [], focus_unit: null, minutes, days_to_exam };
  }

  const hira = items.filter((i) => i.unit === "U00");
  const kata = items.filter((i) => i.unit === "U01");
  const anySeen = [...states.values()].some((s) => isSeen(s));

  // ---- first contact: a short N5 mock exam (以終為始) — what you get wrong is what we teach ----
  if (!anySeen && startLevel !== "zero") {
    const size = Math.max(probeSize, 6);
    const room = () => size - chosen.length;
    const addD = (it: Item, f: Format) => chosen.length < size && !taken.has(it.id) && (taken.add(it.id), chosen.push({ item_id: it.id, format: f, skill: FORMAT_SKILL[f], reason: "new" }));
    if (startLevel === "auto") {
      // kana only as the prerequisite for reading the exam: one hiragana by sight, one katakana by ear
      addD(hira[Math.floor(hira.length * 0.4)], "K0");
      chosen[chosen.length - 1].skill = "kana";
      addD(kata[Math.floor(kata.length * 0.6)], "K0");
      chosen[chosen.length - 1].skill = "choukai";
    }
    for (const { item, format } of examPicks(items, states, room(), examOpts)) addD(item, format);
    return { date, mode: "n5_diagnostic", probe: chosen, recall: [], focus_unit: null, minutes, days_to_exam };
  }

  // ---- A. due reviews ----
  const due = items
    .map((i) => ({ i, s: states.get(i.id) }))
    .filter(({ s }) => isSeen(s) && s!.due_at <= now)
    .sort((a, b) => a.s!.due_at - b.s!.due_at);
  // cram: reviews may take every slot but the one new item
  for (const { i } of due.slice(0, cram ? probeSize - 1 : Math.ceil(probeSize / 2))) add(i, "due");

  // ---- B. weak spots ----
  const weak = items
    .map((i) => ({ i, s: states.get(i.id) }))
    .filter(({ s }) => isSeen(s) && (s!.last_outcome === "confident_wrong" || s!.lapses >= 2))
    .sort((a, b) => b.s!.lapses - a.s!.lapses);
  for (const { i } of weak.slice(0, cram ? probeSize - 1 : 1)) add(i, "weak");

  // ---- C. frontier: new content tested before taught, drawn from the whole N5 exam (以終為始) ----
  const unseen = (arr: Item[]) => arr.filter((i) => !isSeen(states.get(i.id))).sort((a, b) => a.ord - b.ord);
  let focus: string | null = null;
  const skipKana = startLevel === "kana";
  const newSlots = Math.max(1, probeSize - chosen.length);
  // kana are the one true prerequisite (you can't read the exam without them): while weak, they share the slots
  const kanaFrontier: Item[] = [];
  if (!skipKana && coverage(hira, states) < 0.8) {
    kanaFrontier.push(...unseen(hira).slice(0, 2));
    focus = "U00";
  } else if (!skipKana && coverage(kata, states) < 0.8) {
    kanaFrontier.push(...unseen(kata).slice(0, 2));
    focus = "U01";
  }
  const kanaSlots = kanaFrontier.length ? Math.max(1, newSlots - 1) : 0;
  for (const it of kanaFrontier.slice(0, kanaSlots)) add(it, "new");
  // always at least one real exam-format question, even in the kana phase
  const examN = Math.max(1, probeSize - chosen.length);
  for (const { item, format } of examPicks(items, states, examN, examOpts)) addExam(item, format, "new");

  // ---- D. skill balance: force one listening question if under-practised ----
  const counts = input.recentSkillCounts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  if (focus !== "U00" && total >= 5 && (counts.choukai ?? 0) / total < 0.15) {
    const idx = chosen.findIndex((c) => {
      const it = byId.get(c.item_id)!;
      return it.type === "vocab" || it.type === "grammar";
    });
    if (idx >= 0) {
      const it = byId.get(chosen[idx].item_id)!;
      chosen[idx] = { ...chosen[idx], format: pickFormat(it, states.get(it.id), "choukai"), skill: "choukai" };
    }
  }

  // ---- recall slot: learned item closest to being forgotten (not in probe) ----
  const recall = items
    .map((i) => ({ i, s: states.get(i.id) }))
    .filter(({ i, s }) => s && (s.status === "review" || s.status === "learning") && !taken.has(i.id))
    .sort((a, b) => a.s!.due_at - b.s!.due_at)
    .slice(0, 1)
    .map(({ i, s }) => ({ item_id: i.id, format: pickFormat(i, s) }));

  return { date, mode: "normal", probe: chosen, recall, focus_unit: focus, minutes, days_to_exam };
}
