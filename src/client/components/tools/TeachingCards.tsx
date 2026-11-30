import type { Example, Seg } from "../../../shared/types";
import { speak } from "../../lib/speech";
import { JP, SpeakButton, segPlain, segSpeech } from "../../lib/jp";

const Shell = ({ tag, children }: { tag: string; children: React.ReactNode }) => (
  <div className="animate-in my-2 rounded-2xl border border-line bg-card p-4 shadow-sm">
    <div className="mb-2 text-xs tracking-wide text-muted">{tag}</div>
    {children}
  </div>
);

export function Examples({ examples }: { examples?: Example[] }) {
  if (!examples?.length) return null;
  return (
    <ul className="mt-3 space-y-2 border-t border-line pt-3">
      {examples.filter((e) => e && Array.isArray(e.jp)).map((e, i) => (
        <li key={i} className="flex items-start gap-1">
          <div className="flex-1">
            <div className="text-[17px] leading-loose">
              <JP segs={e.jp} />
            </div>
            <div className="text-sm text-muted">{e.zh}</div>
          </div>
          <SpeakButton text={segSpeech(e.jp)} />
        </li>
      ))}
    </ul>
  );
}

export function WordCard({ args }: { args: { word?: Seg[]; meaning_zh?: string; pos_zh?: string; examples?: Example[]; note_zh?: string } }) {
  if (!args.word) return null;
  return (
    <Shell tag="單字">
      <div className="flex items-center gap-2">
        <div className="text-3xl font-medium leading-[2]">
          <JP segs={args.word} />
        </div>
        <SpeakButton text={segSpeech(args.word)} />
      </div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-lg">{args.meaning_zh}</span>
        {args.pos_zh && <span className="rounded bg-paper px-1.5 text-xs text-muted">{args.pos_zh}</span>}
      </div>
      {args.note_zh && <p className="mt-2 text-sm text-ink-soft">💡 {args.note_zh}</p>}
      <Examples examples={args.examples} />
    </Shell>
  );
}

export function KanjiCard({ args }: { args: { kanji?: string; on?: string[]; kun?: string[]; meaning_zh?: string; words?: Example[] } }) {
  if (!args.kanji) return null;
  return (
    <Shell tag="漢字">
      <div className="flex items-center gap-4">
        <div className="jp grid size-20 place-items-center rounded-xl bg-paper text-5xl">{args.kanji}</div>
        <div className="space-y-1 text-sm">
          <div>
            <span className="text-muted">音 </span>
            <span className="jp">{args.on?.join("・")}</span>
          </div>
          <div>
            <span className="text-muted">訓 </span>
            <span className="jp">{args.kun?.join("・")}</span>
          </div>
          <div className="text-base">{args.meaning_zh}</div>
        </div>
      </div>
      <Examples examples={args.words} />
    </Shell>
  );
}

export function GrammarCard({
  args,
}: {
  args: { pattern?: string; meaning_zh?: string; formation?: string[]; examples?: Example[]; pitfalls_zh?: string[] };
}) {
  if (!args.pattern) return null;
  return (
    <Shell tag="文法">
      <div className="jp text-2xl font-medium">{args.pattern}</div>
      <div className="mt-1 text-lg">{args.meaning_zh}</div>
      {args.formation?.length ? (
        <div className="mt-3 flex flex-col gap-1.5">
          {args.formation.filter((f) => typeof f === "string").map((f, i) => (
            <FormulaLine key={i} text={f} />
          ))}
        </div>
      ) : null}
      {args.pitfalls_zh?.length ? (
        <ul className="mt-3 space-y-1 text-sm text-shu">
          {args.pitfalls_zh.filter(Boolean).map((p, i) => (
            <li key={i}>⚠ {p}</li>
          ))}
        </ul>
      ) : null}
      <Examples examples={args.examples} />
    </Shell>
  );
}

/** 「名詞 + に + あります」→ colored blocks */
function FormulaLine({ text }: { text: string }) {
  const parts = text.split(/\s*([+＋→])\s*/);
  return (
    <div className="jp flex flex-wrap items-center gap-1 text-[15px]">
      {parts.map((p, i) =>
        /^[+＋→]$/.test(p) ? (
          <span key={i} className="text-muted">
            {p}
          </span>
        ) : (
          <span key={i} className={`rounded-md px-2 py-0.5 ${/^[ぁ-ん]{1,2}$/.test(p) ? "bg-shu/10 text-shu" : "bg-paper"}`}>
            {p}
          </span>
        ),
      )}
    </div>
  );
}

export function TableCard({
  args,
}: {
  args: { kind?: string; title_zh?: string; headers?: string[]; rows?: string[][]; footnote_zh?: string };
}) {
  if (!args.headers || !args.rows) return null;
  return (
    <Shell tag={args.kind === "conjugation" ? "變化表" : "比較"}>
      <div className="mb-2 font-medium">{args.title_zh}</div>
      <div className="-mx-1 overflow-x-auto">
        <table className="w-full border-collapse text-[15px]">
          <thead>
            <tr>
              {args.headers.filter((h) => typeof h === "string").map((h, i) => (
                <th key={i} className="border-b border-line px-2 py-1.5 text-left text-xs font-medium text-muted">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {args.rows.filter(Array.isArray).map((r, i) => (
              <tr key={i}>
                {r.map((c, j) => (
                  <td key={j} className="jp border-b border-line/60 px-2 py-2">
                    <button type="button" className="text-left" onClick={() => /[ぁ-んァ-ン一-龯]/.test(c) && speak(c)}>
                      {c}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {args.footnote_zh && <p className="mt-2 text-sm text-muted">{args.footnote_zh}</p>}
    </Shell>
  );
}

export { segPlain };
