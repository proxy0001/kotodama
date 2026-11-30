import { createEmptyCard, fsrs, State, type Card, type Grade } from "ts-fsrs";
import type { Outcome, Skill } from "../../shared/types";

const scheduler = fsrs({ enable_fuzz: false });

export type ItemStatus = "unseen" | "probed" | "learning" | "review" | "mastered";

export interface ItemState {
  item_id: string;
  status: ItemStatus;
  mastery: number; // 0..1
  due_at: number; // epoch ms
  reps: number;
  lapses: number;
  last_outcome: Outcome | null;
  last_seen_at: number;
  skills_seen: Skill[];
  fsrs: Card;
}

export function newState(item_id: string, now: number): ItemState {
  return {
    item_id,
    status: "unseen",
    mastery: 0,
    due_at: now,
    reps: 0,
    lapses: 0,
    last_outcome: null,
    last_seen_at: 0,
    skills_seen: [],
    fsrs: createEmptyCard(new Date(now)),
  };
}

export function masteryOf(card: Card): number {
  if (card.state === State.New) return 0;
  if (card.state === State.Learning || card.state === State.Relearning) return Math.min(0.4, 0.15 + card.stability / 20);
  return Math.min(1, 0.4 + card.stability / 50);
}

export function applyReview(
  prev: ItemState,
  rating: Grade,
  outcome: Outcome,
  skill: Skill,
  now: number,
  opts: { taught?: boolean } = {},
): ItemState {
  const card = reviveCard(prev.fsrs);
  const { card: next } = scheduler.next(card, new Date(now), rating);
  const mastery = masteryOf(next);
  const status: ItemStatus =
    mastery >= 0.9 ? "mastered" : next.state === State.Review ? "review" : opts.taught || prev.status !== "unseen" ? "learning" : "probed";
  return {
    ...prev,
    fsrs: next,
    due_at: next.due.getTime(),
    reps: next.reps,
    lapses: next.lapses,
    mastery,
    status,
    last_outcome: outcome,
    last_seen_at: now,
    skills_seen: prev.skills_seen.includes(skill) ? prev.skills_seen : [...prev.skills_seen, skill],
  };
}

/** JSON round-trip turns Dates into strings; restore them. */
export function reviveCard(c: Card): Card {
  return {
    ...c,
    due: new Date(c.due),
    last_review: c.last_review ? new Date(c.last_review) : undefined,
  } as Card;
}

/** Placement: user already knows this (e.g. passed kana check) — schedule far out. */
export function assumeKnown(prev: ItemState, now: number): ItemState {
  const card: Card = {
    ...createEmptyCard(new Date(now)),
    state: State.Review,
    stability: 20,
    difficulty: 3,
    reps: 1,
    due: new Date(now + 14 * 86400_000),
    last_review: new Date(now),
  };
  return { ...prev, fsrs: card, due_at: card.due.getTime(), status: "review", mastery: masteryOf(card), last_seen_at: now };
}
