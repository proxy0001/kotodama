import type { Item, Unit } from "../../shared/types";
import type { ItemState } from "./srs";

export interface MapView {
  readiness: number; // 0..1
  estimated_score: number; // /180
  units: { id: string; title: string; description: string; progress: number; seen: number; total: number }[];
  pools: { type: Item["type"]; label: string; progress: number; seen: number; total: number }[];
}

const POOL_LABEL: Record<Item["type"], string> = { kana: "假名", kanji: "漢字", vocab: "語彙", grammar: "文法" };

export function buildMap(units: Unit[], items: Item[], states: Map<string, ItemState>): MapView {
  const m = (i: Item) => states.get(i.id)?.mastery ?? 0;
  const seen = (i: Item) => (states.get(i.id)?.status ?? "unseen") !== "unseen";
  const avg = (arr: Item[]) => (arr.length ? arr.reduce((a, i) => a + m(i), 0) / arr.length : 0);

  const unitViews = units.map((u) => {
    const its = items.filter((i) => i.unit === u.id);
    return { id: u.id, title: u.title, description: u.description, progress: avg(its), seen: its.filter(seen).length, total: its.length };
  });
  const pools = (["kana", "kanji", "vocab", "grammar"] as const).map((t) => {
    const its = items.filter((i) => i.type === t);
    return { type: t, label: POOL_LABEL[t], progress: avg(its), seen: its.filter(seen).length, total: its.length };
  });
  const p = Object.fromEntries(pools.map((x) => [x.type, x.progress]));
  // 文字語彙 ≈ kanji+vocab, 文法讀解 ≈ grammar, 聽解 ≈ vocab+grammar (rough proxy)
  const readiness = 0.15 * p.kana + 0.15 * p.kanji + 0.35 * p.vocab + 0.35 * p.grammar;
  return { readiness, estimated_score: Math.round(180 * Math.min(1, readiness * 1.05)), units: unitViews, pools };
}
