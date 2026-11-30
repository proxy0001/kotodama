import { useEffect, useMemo, useState } from "react";
import { OUTCOME_LABEL, SKILL_LABEL, type Outcome, type Skill } from "../../../shared/types";
import { api } from "../../lib/api";
import { segPlain } from "../../lib/jp";
import { QuizCard } from "../tools/QuizCard";
import { GrammarCard, KanjiCard, TableCard, WordCard } from "../tools/TeachingCards";

interface Card {
  id: string;
  kind: "question" | "concept" | "qa";
  title: string;
  skill: Skill | null;
  item_ids: string[];
  tags: string[];
  last_outcome: Outcome | null;
  front: any;
  back: any;
  created_at: number;
  updated_at: number;
  seen_count?: number;
  sources?: string[];
}

const SKILLS: (Skill | "")[] = ["", "kana", "moji", "goi", "bunpou", "dokkai", "choukai", "speak", "write"];
const OUTCOMES: { key: string; label: string; values: Outcome[] }[] = [
  { key: "wrong", label: "❌ 答錯", values: ["wrong", "confident_wrong", "unknown"] },
  { key: "guessed", label: "🎲 猜對", values: ["guessed"] },
  { key: "inferred", label: "🧠 推論", values: ["inferred"] },
  { key: "known", label: "✅ 會", values: ["known"] },
];
const TIMES = [
  { key: "all", label: "全部時間", ms: 0 },
  { key: "today", label: "今天", ms: 1 },
  { key: "week", label: "本週", ms: 7 },
  { key: "month", label: "本月", ms: 30 },
];

export function CardsPage({ onReview }: { onReview: () => void }) {
  const [skill, setSkill] = useState<Skill | "">("");
  const [outcome, setOutcome] = useState("");
  const [kind, setKind] = useState("");
  const [time, setTime] = useState("all");
  const [q, setQ] = useState("");
  const [tag, setTag] = useState("");
  const [cards, setCards] = useState<Card[] | null>(null);
  const [open, setOpen] = useState<Card | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams();
    if (skill) p.set("skill", skill);
    if (kind) p.set("kind", kind);
    if (outcome) p.set("outcome", OUTCOMES.find((o) => o.key === outcome)!.values.join(","));
    const t = TIMES.find((x) => x.key === time)!;
    if (t.ms) {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      p.set("from", String(d.getTime() - (t.ms - 1) * 86400_000));
    }
    if (q.trim()) p.set("q", q.trim());
    if (tag) p.set("tag", tag);
    const h = setTimeout(
      () =>
        api<{ cards: Card[] }>(`/api/cards?${p}`)
          .then((r) => setCards(r.cards))
          .catch(() => setCards([])),
      q ? 250 : 0,
    );
    return () => clearTimeout(h);
  }, [skill, outcome, kind, time, q, tag]);

  const groups = useMemo(() => {
    const g = new Map<string, Card[]>();
    for (const c of cards ?? []) {
      const key = dayLabel(c.updated_at ?? c.created_at);
      g.set(key, [...(g.get(key) ?? []), c]);
    }
    return [...g.entries()];
  }, [cards]);

  const reviewable = (cards ?? []).filter((c) => c.item_ids.length);
  const startReview = async () => {
    setBusy(true);
    try {
      await api("/api/cards/review", {
        method: "POST",
        body: JSON.stringify({ card_ids: reviewable.slice(0, 30).map((c) => c.id) }),
      });
      onReview();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-2 border-b border-line px-4 pb-3 pt-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="🔍 搜尋日文、中文、羅馬拼音"
          className="w-full rounded-xl border border-line bg-card px-3 py-2 text-[15px] outline-none"
        />
        <Chips
          items={SKILLS.map((s) => ({ key: s, label: s ? SKILL_LABEL[s] : "全部" }))}
          value={skill}
          onChange={(v) => setSkill(v as Skill | "")}
        />
        <div className="flex items-center gap-2">
          <Chips items={OUTCOMES.map((o) => ({ key: o.key, label: o.label }))} value={outcome} onChange={(v) => setOutcome(v === outcome ? "" : v)} />
        </div>
        <div className="flex gap-2">
          <select value={time} onChange={(e) => setTime(e.target.value)} className="rounded-lg border border-line bg-card px-2 py-1 text-sm">
            {TIMES.map((t) => (
              <option key={t.key} value={t.key}>
                {t.label}
              </option>
            ))}
          </select>
          <select value={kind} onChange={(e) => setKind(e.target.value)} className="rounded-lg border border-line bg-card px-2 py-1 text-sm">
            <option value="">全部類型</option>
            <option value="question">題目</option>
            <option value="concept">概念</option>
            <option value="qa">問答</option>
          </select>
          {tag && (
            <button type="button" onClick={() => setTag("")} className="rounded-full bg-ink px-3 py-1 text-sm text-paper">
              {tagLabel(tag)} ✕
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-4 pb-24">
        {cards === null ? (
          <p className="p-6 text-center text-muted">…</p>
        ) : cards.length === 0 ? (
          <p className="p-10 text-center text-muted">還沒有卡片。去學習頁做幾題吧！</p>
        ) : (
          groups.map(([day, list]) => (
            <section key={day}>
              <h3 className="sticky top-0 z-10 bg-paper/95 py-2 text-xs text-muted backdrop-blur">{day}</h3>
              <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
                {list.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setOpen(c)}
                    className="min-h-24 rounded-xl border border-line bg-card p-3 text-left active:scale-[0.98]"
                  >
                    <div className="mb-1 flex items-center gap-1 text-[11px] text-muted">
                      <span>{c.kind === "question" ? c.tags.find((t) => t.startsWith("format:"))?.slice(7) : c.kind === "qa" ? "問答" : "概念"}</span>
                      {c.skill && <span>・{SKILL_LABEL[c.skill]}</span>}
                      {c.last_outcome && <OutcomeDot o={c.last_outcome} />}
                    </div>
                    <div className="jp line-clamp-3 text-[15px]">{cardHeadline(c)}</div>
                  </button>
                ))}
              </div>
            </section>
          ))
        )}
      </div>

      {reviewable.length > 0 && (
        <div className="pointer-events-none absolute inset-x-0 bottom-20 flex justify-center">
          <button
            type="button"
            disabled={busy}
            onClick={startReview}
            className="pointer-events-auto rounded-full bg-ink px-5 py-3 text-paper shadow-lg active:scale-95 disabled:opacity-50"
          >
            ▶ 用這些卡片考我（{Math.min(reviewable.length, 30)}）
          </button>
        </div>
      )}

      {open && <CardDetail card={open} onClose={() => setOpen(null)} onTag={(t) => (setTag(t), setOpen(null))} />}
    </div>
  );
}

function Chips({ items, value, onChange }: { items: { key: string; label: string }[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 [scrollbar-width:none]">
      {items.map((i) => (
        <button
          key={i.key}
          type="button"
          onClick={() => onChange(i.key)}
          className={`shrink-0 rounded-full px-3 py-1 text-sm ${value === i.key ? "bg-ink text-paper" : "border border-line bg-card text-ink-soft"}`}
        >
          {i.label}
        </button>
      ))}
    </div>
  );
}

const OutcomeDot = ({ o }: { o: Outcome }) => (
  <span
    title={OUTCOME_LABEL[o]}
    className={`ml-auto size-2 rounded-full ${o === "known" ? "bg-good" : o === "inferred" ? "bg-ink-soft" : o === "guessed" ? "bg-warn" : "bg-shu"}`}
  />
);

function cardHeadline(c: Card): string {
  if (c.kind === "qa") return c.front.question;
  if (c.kind === "question") {
    const inp = c.front.input ?? {};
    return segPlain(inp.stem) || inp.prompt_zh || segPlain(inp.target) || c.title;
  }
  return c.title;
}

function dayLabel(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.floor((today.getTime() - new Date(d).setHours(0, 0, 0, 0)) / 86400_000);
  if (diff <= 0) return "今天";
  if (diff === 1) return "昨天";
  return d.toLocaleDateString("zh-TW", { month: "long", day: "numeric", weekday: "short" });
}

function CardDetail({ card, onClose, onTag }: { card: Card; onClose: () => void; onTag: (tag: string) => void }) {
  const [flipped, setFlipped] = useState(false);
  const [retry, setRetry] = useState(0);
  const sources = card.sources ?? [];
  const flag = () => api(`/api/cards/${card.id}/flag`, { method: "POST" }).then(onClose);
  const input = card.front?.input;
  const isQuiz = card.kind === "question" && card.front?.tool === "present_quiz";

  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/30 md:items-center md:justify-center" onClick={onClose}>
      <div
        className="safe-b max-h-[88vh] w-full overflow-y-auto rounded-t-3xl bg-paper p-4 md:max-w-lg md:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-line md:hidden" />
        {card.kind === "concept" && <ConceptView front={card.front} />}
        {card.kind === "qa" && (
          <div className="rounded-2xl border border-line bg-card p-4">
            <p className="font-medium">{card.front.question}</p>
            <p className="mt-3 whitespace-pre-wrap text-ink-soft">{card.back.answer}</p>
          </div>
        )}
        {card.kind === "question" && isQuiz && (
          <>
            {!flipped ? (
              <QuizCard key={retry} args={{ ...input, purpose: "review" }} status={{ type: "complete" }} onLocalAnswer={() => {}} />
            ) : (
              <div className="rounded-2xl border border-line bg-card p-4">
                <p className="text-sm text-muted">正解</p>
                <p className="jp text-xl">{card.back.correct_answer}</p>
                <p className="mt-2 text-sm text-muted">
                  當時：{card.back.outcome ? OUTCOME_LABEL[card.back.outcome as Outcome] : ""}
                </p>
                {input?.explanation_zh && <p className="mt-2 text-ink-soft">{input.explanation_zh}</p>}
              </div>
            )}
          </>
        )}
        {card.kind === "question" && !isQuiz && (
          <div className="rounded-2xl border border-line bg-card p-4">
            <p>{card.title}</p>
            <p className="jp mt-2 text-lg">{card.back.correct_answer}</p>
          </div>
        )}
        {sources.length > 0 && <p className="mt-3 text-[11px] text-muted">出處：{sources.join("；")}</p>}
        {card.tags.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {card.tags.map((t) => (
              <button key={t} type="button" onClick={() => onTag(t)} className="rounded-full border border-line px-2 py-0.5 text-[11px] text-muted">
                {tagLabel(t)}
              </button>
            ))}
          </div>
        )}
        <div className="mt-3 flex gap-2">
          {isQuiz && (
            <>
              <button type="button" onClick={() => setRetry((r) => r + 1)} className="flex-1 rounded-xl bg-ink py-2.5 text-paper">
                再考我一次
              </button>
              <button type="button" onClick={() => setFlipped((f) => !f)} className="rounded-xl border border-line px-4">
                翻面
              </button>
            </>
          )}
          {card.kind === "question" && (
            <button type="button" onClick={flag} className="rounded-xl px-3 text-sm text-muted">
              這題有問題
            </button>
          )}
          <button type="button" onClick={onClose} className="ml-auto rounded-xl px-3 text-sm text-muted">
            關閉
          </button>
        </div>
      </div>
    </div>
  );
}

function ConceptView({ front }: { front: any }) {
  const a = front?.input ?? {};
  switch (front?.tool) {
    case "show_word_card":
      return <WordCard args={a} />;
    case "show_kanji_card":
      return <KanjiCard args={a} />;
    case "show_grammar_card":
      return <GrammarCard args={a} />;
    case "show_table":
      return <TableCard args={a} />;
    default:
      return null;
  }
}

const TAG_NS: Record<string, string> = {
  card: "種類",
  type: "類型",
  unit: "單元",
  skill: "技能",
  format: "題型",
  outcome: "結果",
  item: "項目",
  pos: "詞性",
  lesson: "課",
};
const TAG_VALUE: Record<string, string> = {
  question: "題目",
  word: "單字",
  kanji: "漢字",
  grammar: "文法",
  compare: "比較",
  conjugation: "變化表",
  qa: "問答",
  kana: "假名",
  vocab: "語彙",
  verb: "動詞",
  noun: "名詞",
};
/** "unit:U02" → "單元 U02" (tags are maintained by the server, docs/01 §5.3) */
function tagLabel(tag: string) {
  const [ns, ...rest] = tag.split(":");
  const v = rest.join(":");
  if (ns === "outcome") return `${TAG_NS.outcome} ${OUTCOME_LABEL[v as Outcome] ?? v}`;
  if (ns === "skill") return `${TAG_NS.skill} ${SKILL_LABEL[v as Skill] ?? v}`;
  if (ns === "item") {
    const seg = v.split(".");
    return seg[0] === "k" ? seg[seg.length - 1] : (seg[1] ?? v); // k.h.し → し, v.医者.いしゃ → 医者
  }
  return `${TAG_NS[ns] ?? ns} ${TAG_VALUE[v] ?? v}`;
}

