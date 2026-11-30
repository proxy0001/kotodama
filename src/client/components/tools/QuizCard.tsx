import { useEffect, useMemo, useRef, useState } from "react";
import type { Confidence, GradedResult, QuizInput, QuizResult } from "../../../shared/types";
import { OUTCOME_LABEL } from "../../../shared/types";
import { JP, SpeakButton, segPlain } from "../../lib/jp";
import { speak } from "../../lib/speech";
import { usePrefs } from "../../lib/prefs";

type Props = {
  args: Partial<QuizInput>;
  result?: (QuizResult & { graded?: GradedResult }) | undefined;
  status: { type: string };
  addResult?: (r: QuizResult) => void;
  /** standalone (cards page) — answer locally, no AI */
  onLocalAnswer?: (r: QuizResult & { correct: boolean }) => void;
};

const CONF: { v: Confidence; label: string; hint: string }[] = [
  { v: "sure", label: "確定", hint: "我知道" },
  { v: "inferred", label: "推論的", hint: "想出來的" },
  { v: "guess", label: "猜的", hint: "矇的" },
];

const PURPOSE_BADGE: Record<string, string> = { probe: "試探", check: "確認", recall: "突然考你", review: "複習" };
const isListening = (f?: string) => f === "L1" || f === "L3" || f === "L4";

export function QuizCard({ args, result, status, addResult, onLocalAnswer }: Props) {
  const { prefs } = usePrefs();
  const ready = status.type !== "running" && !!args.choices?.length && args.answer_index != null;
  const [choice, setChoice] = useState<number | null>(null);
  const [order, setOrder] = useState<number[]>([]);
  const [local, setLocal] = useState<(QuizResult & { correct: boolean }) | null>(null);
  const [showScript, setShowScript] = useState(false);
  const started = useRef(Date.now());
  const played = useRef(false);
  const isG2 = args.format === "G2" && !!args.answer_order;
  const answered = result ?? local;

  // star slot index for G2
  const starIdx = useMemo(() => {
    const t = segPlain(args.stem);
    const before = t.split("★")[0] ?? "";
    return (before.match(/＿＿/g) ?? []).length;
  }, [args.stem]);

  // auto-play listening once (voice mode or listening format)
  useEffect(() => {
    if (!ready || answered || played.current || !args.audio_jp) return;
    if (isListening(args.format) || prefs.voice_mode) {
      played.current = true;
      speak(args.audio_jp, prefs.tts_rate);
    }
  }, [ready, answered, args.audio_jp, args.format, prefs.voice_mode, prefs.tts_rate]);

  if (!ready) return <Skeleton />;

  const submit = (confidence: Confidence, c: number | null = choice) => {
    const r: QuizResult = {
      choice: isG2 ? (order[starIdx] ?? null) : c,
      ...(isG2 ? { order } : {}),
      confidence,
      latency_ms: Date.now() - started.current,
    };
    const correct = isG2 ? order.join(",") === args.answer_order!.join(",") : r.choice === args.answer_index;
    navigator.vibrate?.(correct ? 15 : [30, 40, 30]);
    if (onLocalAnswer) {
      const l = { ...r, correct };
      setLocal(l);
      onLocalAnswer(l);
    } else addResult?.(r);
  };

  const correctIdx = args.answer_index!;
  const chosen = answered?.choice ?? null;
  const graded = (answered as any)?.graded as GradedResult | undefined;
  const wasCorrect = graded ? graded.correct : answered ? (isG2 ? answered.order?.join(",") === args.answer_order?.join(",") : chosen === correctIdx) : null;
  const showExplain = answered && args.purpose !== "probe" && args.explanation_zh;
  const pickedReady = isG2 ? order.length === args.choices!.length : choice != null;

  return (
    <div className={`animate-in my-2 rounded-2xl border border-line bg-card p-4 shadow-sm ${answered ? (wasCorrect ? "pop" : "shake") : ""}`}>
      <div className="mb-2 flex items-center justify-between text-xs text-muted">
        <span className="rounded-full bg-paper px-2 py-0.5">
          {PURPOSE_BADGE[args.purpose ?? "probe"]}
          {args.mondai ? `・${args.mondai}` : ""}
        </span>
        {!args.instruction_jp && <span>{args.instruction_zh}</span>}
      </div>
      {args.instruction_jp && (
        // real N5 paper style: the Japanese direction, with the Chinese gist underneath
        <div className="mb-3 border-l-2 border-line pl-2">
          <p className="jp text-[13px] leading-relaxed">{args.instruction_jp}</p>
          <p className="mt-0.5 text-xs text-muted">{args.instruction_zh}</p>
        </div>
      )}

      {args.passage?.length ? (
        <div className="mb-3 whitespace-pre-wrap rounded-xl bg-paper p-3 text-[17px] leading-loose">
          <JP segs={args.passage} />
        </div>
      ) : null}

      {args.audio_jp && (
        <div className="mb-3 flex items-center gap-2">
          <button
            type="button"
            onClick={() => speak(args.audio_jp!, prefs.tts_rate)}
            className="flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-sm text-paper active:scale-95"
          >
            ▶ 播放
          </button>
          {(answered || !isListening(args.format)) && (
            <button type="button" className="text-xs text-muted underline" onClick={() => setShowScript((s) => !s)}>
              {showScript ? "隱藏" : "看"}腳本
            </button>
          )}
        </div>
      )}
      {showScript && args.audio_jp && <p className="jp mb-3 whitespace-pre-wrap rounded-lg bg-paper p-2 text-sm">{args.audio_jp}</p>}

      <div className="mb-4 text-[22px] leading-[2.2]">
        <JP segs={args.stem} hideReadings={args.format === "V1" && !answered} />
        {!isListening(args.format) && <SpeakButton text={segPlain(args.stem).replace(/＿＿|★/g, "")} className="ml-1 align-middle" />}
      </div>

      {isG2 ? (
        <Reorder args={args} order={order} setOrder={setOrder} answered={answered} starIdx={starIdx} />
      ) : (
        <div className="grid gap-2">
          {args.choices!.map((c, i) => {
            const isChosen = (answered ? chosen : choice) === i;
            const state = answered ? (i === correctIdx ? "correct" : isChosen ? "wrong" : "idle") : isChosen ? "picked" : "idle";
            return (
              <button
                key={i}
                type="button"
                disabled={!!answered}
                onClick={() => setChoice(i)}
                className={`jp flex min-h-12 items-center gap-3 rounded-xl border px-4 py-2 text-left text-lg transition active:scale-[0.99] ${
                  {
                    idle: "border-line bg-card",
                    picked: "border-ink bg-ink/5",
                    correct: "border-good bg-good/10",
                    wrong: "border-shu bg-shu/10",
                  }[state]
                }`}
              >
                <span className="w-5 text-sm text-muted">{i + 1}</span>
                <span className="flex-1">{c}</span>
                {answered && i === correctIdx && <span className="text-good">✓</span>}
              </button>
            );
          })}
        </div>
      )}

      {!answered && (
        <div className="mt-3">
          {pickedReady ? (
            <div className="animate-in">
              <p className="mb-2 text-center text-xs text-muted">你有多確定？</p>
              <div className="grid grid-cols-3 gap-2">
                {CONF.map((c) => (
                  <button
                    key={c.v}
                    type="button"
                    onClick={() => submit(c.v)}
                    className="rounded-xl bg-ink py-2.5 text-paper active:scale-95"
                  >
                    <div className="text-[15px] font-medium">{c.label}</div>
                    <div className="text-[11px] opacity-70">{c.hint}</div>
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => submit("unknown", null)} className="w-full py-2 text-sm text-muted">
              不知道，跳過
            </button>
          )}
        </div>
      )}

      {answered && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <span className={`rounded-full px-2.5 py-1 ${wasCorrect ? "bg-good/10 text-good" : "bg-shu/10 text-shu"}`}>
            {wasCorrect ? "答對" : answered.confidence === "unknown" ? "跳過" : "答錯"}
          </span>
          {graded && <span className="text-muted">{OUTCOME_LABEL[graded.outcome]}</span>}
          {showExplain && <p className="mt-1 w-full text-[15px] leading-relaxed text-ink-soft">{args.explanation_zh}</p>}
        </div>
      )}
    </div>
  );
}

function Reorder({
  args,
  order,
  setOrder,
  answered,
  starIdx,
}: {
  args: Partial<QuizInput>;
  order: number[];
  setOrder: (o: number[]) => void;
  answered: QuizResult | null | undefined;
  starIdx: number;
}) {
  const blocks = args.choices!;
  const shown = answered?.order ?? order;
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-2">
        {blocks.map((_, slot) => {
          const b = shown[slot];
          return (
            <button
              key={slot}
              type="button"
              disabled={!!answered}
              onClick={() => b != null && setOrder(order.filter((_, k) => k !== slot))}
              className={`jp relative min-h-11 min-w-16 rounded-lg border-2 border-dashed px-3 text-lg ${
                slot === starIdx ? "border-shu" : "border-line"
              }`}
            >
              {slot === starIdx && <span className="absolute -top-2.5 left-1 text-xs text-shu">★</span>}
              {b != null ? blocks[b] : ""}
            </button>
          );
        })}
      </div>
      {!answered && (
        <div className="flex flex-wrap gap-2">
          {blocks.map((b, i) => (
            <button
              key={i}
              type="button"
              disabled={order.includes(i)}
              onClick={() => setOrder([...order, i])}
              className="jp min-h-11 rounded-lg bg-paper px-3 text-lg disabled:opacity-30"
            >
              {b}
            </button>
          ))}
        </div>
      )}
      {answered && args.answer_order && (
        <p className="jp text-sm text-good">正解：{args.answer_order.map((i) => blocks[i]).join(" ")}</p>
      )}
    </div>
  );
}

const Skeleton = () => (
  <div className="my-2 animate-pulse rounded-2xl border border-line bg-card p-4">
    <div className="mb-3 h-3 w-24 rounded bg-line" />
    <div className="mb-4 h-6 w-3/4 rounded bg-line" />
    <div className="grid gap-2">
      {[0, 1, 2, 3].map((i) => (
        <div key={i} className="h-12 rounded-xl bg-line/60" />
      ))}
    </div>
  </div>
);
