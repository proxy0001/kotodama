// L1/L2/L3 knowledge navigation (docs/07). No vectors — tree outline + typed edges + tagged facts.
import { BLUEPRINT, EDGES, FAMILIES_OF, FORMAT_SPEC, ITEM_BY_ID, ITEMS, UNITS, itemLabel, type Edge } from "../shared/curriculum";
import type { Item, SessionPlan } from "../shared/types";
import type { ItemState } from "./engine/srs";

export interface LearnerOverlay {
  states: Map<string, ItemState>;
  learnedEdges: Edge[];
  notes: { kind: string; content: string; item_ids: string[] }[];
}

const factOf = (it: Item) => ({
  id: it.id,
  type: it.type,
  jp: it.jp,
  reading: it.reading || undefined,
  meaning: it.meaning,
  ...(it.data ?? {}),
  source: (it as any).source,
  tags: (it as any).tags,
});

/** PageIndex-style outline: node + children with short summaries */
export function kbOutline(nodeId?: string) {
  if (!nodeId || nodeId === "root") {
    return {
      node: { id: "root", title: "N5 知識樹" },
      children: [
        { id: "blueprint", title: "出題藍圖（題型規格）", summary: "科目 → 題型 → 考點、干擾項設計、陷阱" },
        { id: "map", title: "教學地圖（單元與概念）", summary: "U00–U14 單元，以及語彙/漢字池" },
      ],
    };
  }
  if (nodeId === "blueprint")
    return {
      node: { id: "blueprint", title: "出題藍圖", source: BLUEPRINT.source },
      children: BLUEPRINT.sections.map((s) => ({ id: s.id, title: s.title, summary: s.summary })),
    };
  const sec = BLUEPRINT.sections.find((s) => s.id === nodeId);
  if (sec)
    return {
      node: { id: sec.id, title: sec.title, summary: sec.summary },
      children: sec.formats.map((f) => ({ id: f.id, title: f.title, summary: f.can_do })),
    };
  const spec = FORMAT_SPEC.get(nodeId);
  if (spec) return { node: { ...spec, traps: spec.traps.map((t) => BLUEPRINT.traps[t] ?? t) }, children: [] };
  if (nodeId === "map")
    return {
      node: { id: "map", title: "教學地圖" },
      children: [
        ...UNITS.map((u) => ({ id: u.id, title: u.title, summary: u.description })),
        { id: "pool:vocab", title: "語彙池", summary: `${ITEMS.filter((i) => i.type === "vocab").length} 詞，依課次 lesson:1..24` },
        { id: "pool:kanji", title: "漢字池", summary: `${ITEMS.filter((i) => i.type === "kanji").length} 字，依頻率` },
      ],
    };
  const unit = UNITS.find((u) => u.id === nodeId);
  if (unit)
    return {
      node: unit,
      children: ITEMS.filter((i) => i.unit === unit.id).map((i) => ({ id: i.id, title: i.jp, summary: i.meaning })),
    };
  if (nodeId.startsWith("pool:")) {
    const t = nodeId.slice(5);
    return {
      node: { id: nodeId },
      children: ITEMS.filter((i) => i.type === t)
        .slice(0, 60)
        .map((i) => ({ id: i.id, title: itemLabel(i.id), summary: i.meaning })),
      note: "只列前 60 項；用 kb_search 加 tags（如 lesson:3）過濾",
    };
  }
  return kbNode(nodeId, null);
}

/** Concept node: facts + all edges (curated + learner) + learner state */
export function kbNode(id: string, overlay: LearnerOverlay | null) {
  const it = ITEM_BY_ID.get(id);
  if (!it) return { error: `unknown node ${id}` };
  const all = [...EDGES, ...(overlay?.learnedEdges ?? [])];
  const rel = all
    .filter((e) => e.from === id || e.to === id)
    .slice(0, 30)
    .map((e) => {
      const other = e.from === id ? e.to : e.from;
      return {
        rel: e.rel,
        dir: e.from === id ? "out" : "in",
        node: other ? { id: other, label: itemLabel(other) } : { label: e.to_text },
        note: e.note || undefined,
      };
    });
  const st = overlay?.states.get(id);
  // families: the rest of the group to extend into (三 → 一〜十), with how the learner is doing on each
  const families = (FAMILIES_OF.get(id) ?? []).map((f) => ({
    id: f.id,
    title: f.title,
    note: f.note,
    members: f.members.slice(0, 20).map((m) => ({ id: m, label: itemLabel(m), status: overlay?.states.get(m)?.status ?? "unseen" })),
  }));
  return {
    fact: factOf(it),
    edges: rel,
    ...(families.length ? { families } : {}),
    learner: st
      ? { status: st.status, mastery: Math.round(st.mastery * 100) / 100, last_outcome: st.last_outcome, lapses: st.lapses }
      : { status: "unseen" },
    notes: overlay?.notes.filter((n) => n.item_ids.includes(id)).map((n) => `${n.kind}: ${n.content}`),
  };
}

/** Pre-injected context for a session: specs for planned formats + 1-hop concept neighbourhood */
export function sessionKnowledge(plan: SessionPlan, overlay: LearnerOverlay) {
  const formats = [...new Set([...plan.probe.map((p) => p.format), ...plan.recall.map((r) => r.format)])];
  const specs = formats.map((f) => {
    const s = FORMAT_SPEC.get(f)!;
    return {
      format: f,
      title: s.title,
      mondai: s.mondai,
      instruction_jp: s.instruction_jp,
      stem: s.stem,
      answer: s.answer,
      distractors: s.distractors,
      traps: s.traps.map((t) => BLUEPRINT.traps[t] ?? t),
    };
  });
  const ids = [...plan.probe.map((p) => p.item_id), ...plan.recall.map((r) => r.item_id)];
  const concepts = ids.map((id) => kbNode(id, overlay));
  return { specs, concepts };
}
