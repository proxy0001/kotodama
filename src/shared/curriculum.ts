import data from "../../content/n5/curriculum.json";
import type { Item, Unit } from "./types";

export interface Edge {
  from: string;
  rel: "contrast" | "confusable" | "extends" | "prereq" | "uses" | "learner_confuses";
  to: string | null;
  to_text?: string;
  note: string;
}
export interface FormatSpec {
  id: string;
  title: string;
  /** exam-style direction (kana) and section number, as on the real N5 paper */
  mondai?: string;
  instruction_jp?: string;
  can_do: string;
  item_types: string[];
  stem: string;
  answer: string;
  distractors: string[];
  traps: string[];
}
export interface BlueprintSection {
  id: string;
  title: string;
  summary: string;
  formats: FormatSpec[];
}

export const UNITS: Unit[] = data.units;
export const ITEMS: Item[] = data.items as Item[];
export const ITEM_BY_ID = new Map(ITEMS.map((i) => [i.id, i]));
export const EDGES: Edge[] = data.edges as Edge[];
export const BLUEPRINT = data.blueprint as {
  source: string;
  sections: BlueprintSection[];
  traps: Record<string, string>;
};
export interface Family {
  id: string;
  title: string;
  note: string;
  members: string[];
}
/** concept groups for extension teaching: 三 → 一〜十 (docs/07) */
export const FAMILIES: Family[] = (data as any).families ?? [];
export const FAMILIES_OF = new Map<string, Family[]>();
for (const f of FAMILIES) for (const m of f.members) FAMILIES_OF.set(m, [...(FAMILIES_OF.get(m) ?? []), f]);
export const FORMAT_SPEC = new Map(BLUEPRINT.sections.flatMap((s) => s.formats.map((f) => [f.id, f] as const)));

export function itemLabel(id: string): string {
  const it = ITEM_BY_ID.get(id);
  if (!it) return id.split(".")[1] ?? id;
  if (it.type === "vocab" && it.reading && it.reading !== it.jp) return `${it.jp}（${it.reading}）`;
  return it.jp;
}

export function searchItems(q: string, opts: { tags?: string[]; type?: string; limit?: number } = {}): Item[] {
  const limit = opts.limit ?? 8;
  const s = q.trim().toLowerCase();
  let pool = ITEMS;
  if (opts.type) pool = pool.filter((i) => i.type === opts.type);
  if (opts.tags?.length) pool = pool.filter((i) => opts.tags!.every((t) => (i as any).tags?.includes(t)));
  if (!s) return pool.slice(0, limit);
  const exact = pool.filter((i) => i.jp === q || i.reading === q);
  const partial = pool.filter(
    (i) =>
      !exact.includes(i) &&
      (i.jp.includes(q) || i.reading.includes(q) || i.meaning.toLowerCase().includes(s) || i.id.includes(s)),
  );
  return [...exact, ...partial].slice(0, limit);
}
