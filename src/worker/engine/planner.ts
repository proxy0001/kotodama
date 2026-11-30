import type { Format, Item, SessionPlan, Skill, StartLevel } from "../../shared/types";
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
  const kanaSeenAny = [...hira, ...kata].some((i) => isSeen(states.get(i.id)));

  // ---- first contact: kana placement (spread across the syllabary) ----
  if (!kanaSeenAny && startLevel === "auto") {
    const pick = (arr: Item[], n: number) =>
      Array.from({ length: n }, (_, k) => arr[Math.floor(((k + 0.5) * arr.length) / n)]);
    // vary how kana are checked from the very first meeting: read, hear, write, say
    const forms: Skill[] = ["kana", "choukai", "write", "kana", "speak"];
    [...pick(hira, 3), ...pick(kata, 2)].forEach((it, i) => add(it, "new", forms[i]));
    return { date, mode: "kana_placement", probe: chosen, recall: [], focus_unit: "U00", minutes, days_to_exam };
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

  // ---- C. frontier (new content — tested before taught) ----
  const frontier: Item[] = [];
  const unseen = (arr: Item[]) => arr.filter((i) => !isSeen(states.get(i.id))).sort((a, b) => a.ord - b.ord);
  let focus: string | null = null;
  const skipKana = startLevel === "kana";
  if (!skipKana && coverage(hira, states) < 0.8) {
    frontier.push(...unseen(hira).slice(0, 3));
    focus = "U00";
  } else if (!skipKana && coverage(kata, states) < 0.8) {
    frontier.push(...unseen(kata).slice(0, 2));
    frontier.push(...unseen(items.filter((i) => i.type === "vocab")).slice(0, 1));
    focus = "U01";
  } else {
    const grammar = items.filter((i) => i.type === "grammar");
    const g = input.priorityUnit
      ? unseen(grammar.filter((i) => i.unit === input.priorityUnit))
      : unseen(grammar);
    if (g[0]) {
      frontier.push(g[0]);
      focus = g[0].unit;
    }
    frontier.push(...unseen(items.filter((i) => i.type === "vocab")).slice(0, 2));
    const kanjiSeen = items.filter((i) => i.type === "kanji" && isSeen(states.get(i.id))).length;
    const vocabSeen = items.filter((i) => i.type === "vocab" && isSeen(states.get(i.id))).length;
    if (kanjiSeen * 6 <= vocabSeen) frontier.push(...unseen(items.filter((i) => i.type === "kanji")).slice(0, 1));
  }
  const newSlots = Math.max(1, probeSize - chosen.length);
  for (const it of frontier.slice(0, newSlots)) add(it, "new");
  // still room (e.g. nothing due yet) → more frontier
  for (const it of frontier) add(it, "new");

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
