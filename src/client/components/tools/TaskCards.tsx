import { useRef, useState } from "react";
import { toKana } from "wanakana";
import type { GradedResult, Seg } from "../../../shared/types";
import { JP, MicIcon, SpeakButton, segPlain, segSpeech } from "../../lib/jp";
import { speak, sttSupported } from "../../lib/speech";
import { usePrefs } from "../../lib/prefs";
import { useMic } from "../../lib/useMic";

type ToolProps<A, R> = { args: Partial<A>; result?: R & { graded?: GradedResult }; status: { type: string }; addResult?: (r: R) => void };

export function SpeakTask({
  args,
  result,
  status,
  addResult,
}: ToolProps<{ prompt_zh: string; target: Seg[]; mode: "shadow" | "respond" }, { transcript: string; confidence?: string }>) {
  const mic = useMic("ja-JP");
  const [typed, setTyped] = useState("");
  if (status.type === "running" || !args.target) return null;
  const done = !!result;

  return (
    <div className="animate-in my-2 rounded-2xl border border-line bg-card p-4 shadow-sm">
      <div className="mb-2 text-xs text-muted">{args.mode === "shadow" ? "跟著說" : "說說看"}</div>
      <p className="mb-2">{args.prompt_zh}</p>
      {(args.mode === "shadow" || done) && (
        <div className="mb-3 flex items-center gap-1 text-xl leading-loose">
          <JP segs={args.target} />
          <SpeakButton text={segSpeech(args.target)} />
        </div>
      )}
      {done ? (
        <div className="text-sm">
          <div className="jp rounded-lg bg-paper p-2">🎙 {result.transcript}</div>
          {result.graded && (
            <div className={`mt-2 ${result.graded.correct ? "text-good" : "text-shu"}`}>{result.graded.correct ? "說得很好！" : "再接再厲"}</div>
          )}
        </div>
      ) : (
        <>
          {sttSupported() && (
            <button
              type="button"
              onClick={() => mic.toggle((t) => addResult?.({ transcript: t }))}
              disabled={mic.state === "working"}
              className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 text-paper active:scale-95 ${mic.busy ? "bg-shu" : "bg-ink"}`}
            >
              <MicIcon /> {mic.label || "按一下開始說"}
            </button>
          )}
          <TypeInstead placeholder={sttSupported() ? "或打字回答" : "這裡無法收音，改用打字"} onSend={(t) => addResult?.({ transcript: t })} value={typed} onChange={setTyped} />
          {mic.live && <p className="jp mt-2 text-sm text-muted">{mic.live}</p>}
          {mic.err && <p className="mt-2 text-sm text-shu">{mic.err}</p>}
          <button type="button" onClick={() => addResult?.({ transcript: "", confidence: "unknown" })} className="mt-1 w-full py-1 text-xs text-muted">
            跳過
          </button>
        </>
      )}
    </div>
  );
}

export function WriteTask({
  args,
  result,
  status,
  addResult,
}: ToolProps<{ prompt_zh: string; accept: string[] }, { text: string; confidence?: string }>) {
  const [v, setV] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  if (status.type === "running" || !args.prompt_zh) return null;
  const done = !!result;
  const kana = /[a-z]/i.test(v) ? toKana(v, { IMEMode: true }) : v;
  return (
    <div className="animate-in my-2 rounded-2xl border border-line bg-card p-4 shadow-sm">
      <div className="mb-2 text-xs text-muted">寫寫看</div>
      <p className="mb-3">{args.prompt_zh}</p>
      {done ? (
        <div className="text-sm">
          <div className="jp rounded-lg bg-paper p-2 text-lg">{result.text || "（跳過）"}</div>
          {(() => {
            const ok = result.graded?.correct ?? (args.accept ?? []).some((a) => a.replace(/\s/g, "") === (result.text ?? "").replace(/\s/g, ""));
            return result.text ? (
              <div className={`mt-2 ${ok ? "text-good" : "text-shu"}`}>
                {ok ? "正確！" : <>正解：<span className="jp">{args.accept?.[0]}</span></>}
              </div>
            ) : null;
          })()}
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (kana.trim()) addResult?.({ text: kana.trim() });
          }}
          className="flex gap-2"
        >
          <input
            ref={ref}
            value={kana}
            onChange={(e) => setV(e.target.value)}
            autoCapitalize="off"
            autoCorrect="off"
            className="jp flex-1 rounded-xl border border-line bg-paper px-3 py-2 text-lg"
            placeholder="可打羅馬拼音，會自動轉假名"
          />
          <button className="rounded-xl bg-ink px-4 text-paper">送出</button>
        </form>
      )}
    </div>
  );
}

function TypeInstead({ value, onChange, onSend, placeholder }: { value: string; onChange: (v: string) => void; onSend: (t: string) => void; placeholder: string }) {
  const kana = /[a-z]/i.test(value) ? toKana(value, { IMEMode: true }) : value;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (kana.trim()) onSend(kana.trim());
      }}
      className="mt-2 flex gap-2"
    >
      <input
        value={kana}
        onChange={(e) => onChange(e.target.value)}
        autoCapitalize="off"
        autoCorrect="off"
        className="jp min-w-0 flex-1 rounded-xl border border-line bg-paper px-3 py-2"
        placeholder={placeholder}
      />
      <button className="rounded-xl border border-line px-4">送出</button>
    </form>
  );
}

/** open question: answer by voice or typing; the AI reads the answer and follows up (docs/01 §4.2) */
export function AskOpen({
  args,
  result,
  status,
  addResult,
}: ToolProps<{ prompt_zh: string; jp?: Seg[]; answer_mode?: "speak" | "write" | "either"; hint_zh?: string }, { text: string; via: "voice" | "typed" }>) {
  const mic = useMic("ja-JP");
  const [typed, setTyped] = useState("");
  const [zh, setZh] = useState(false);
  const zhMic = useMic("zh-TW");
  if (status.type === "running" || !args.prompt_zh) return null;
  const m = zh ? zhMic : mic;
  const showMic = args.answer_mode !== "write" && sttSupported();
  return (
    <div className="animate-in my-2 rounded-2xl border border-line bg-card p-4 shadow-sm">
      <div className="mb-2 text-xs text-muted">{args.answer_mode === "speak" ? "說說看" : args.answer_mode === "write" ? "寫寫看" : "你怎麼說？"}</div>
      <p className="mb-2">{args.prompt_zh}</p>
      {args.jp?.length ? (
        <div className="mb-3 flex items-center gap-1 text-xl leading-loose">
          <JP segs={args.jp} />
          <SpeakButton text={segSpeech(args.jp)} />
        </div>
      ) : null}
      {result ? (
        <div className="jp rounded-lg bg-paper p-2">
          {result.via === "voice" ? "🎙 " : ""}
          {result.text}
        </div>
      ) : (
        <>
          {showMic && (
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => m.toggle((t) => addResult?.({ text: t, via: "voice" }))}
                disabled={m.state === "working"}
                className={`flex flex-1 items-center justify-center gap-2 rounded-xl py-3 text-paper active:scale-95 ${m.busy ? "bg-shu" : "bg-ink"}`}
              >
                <MicIcon /> {m.label || (zh ? "用中文說" : "用日文說")}
              </button>
              <button type="button" onClick={() => setZh((z) => !z)} disabled={m.busy} className="rounded-xl border border-line px-3 text-sm">
                {zh ? "中" : "日"}
              </button>
            </div>
          )}
          {args.answer_mode !== "speak" || !showMic ? (
            <TypeInstead value={typed} onChange={setTyped} onSend={(t) => addResult?.({ text: t, via: "typed" })} placeholder="打字回答（羅馬拼音會轉假名）" />
          ) : (
            <TypeInstead value={typed} onChange={setTyped} onSend={(t) => addResult?.({ text: t, via: "typed" })} placeholder="說不出來？也可以打字" />
          )}
          {m.live && <p className="jp mt-2 text-sm text-muted">{m.live}</p>}
          {m.err && <p className="mt-2 text-sm text-shu">{m.err}</p>}
          {args.hint_zh && <p className="mt-2 text-xs text-muted">提示：{args.hint_zh}</p>}
          <button type="button" onClick={() => addResult?.({ text: "（不知道）", via: "typed" })} className="mt-1 w-full py-1 text-xs text-muted">
            不知道
          </button>
        </>
      )}
    </div>
  );
}

/** listen first: plays a Japanese line (script hidden until asked); the AI then asks about it */
export function PlayAudio({ args }: { args: Partial<{ jp: Seg[]; zh?: string }> }) {
  const { prefs } = usePrefs();
  const [script, setScript] = useState(false);
  const [plays, setPlays] = useState(0);
  if (!args.jp?.length) return null;
  const text = segSpeech(args.jp);
  const play = () => {
    setPlays((n) => n + 1);
    speak(text, prefs.tts_rate);
  };
  return (
    <div className="animate-in my-2 rounded-2xl border border-line bg-card p-4 shadow-sm">
      <div className="mb-2 text-xs text-muted">聽聽看</div>
      <div className="flex items-center gap-3">
        <button type="button" onClick={play} className="grid size-12 place-items-center rounded-full bg-ink text-xl text-paper active:scale-95" aria-label="播放">
          ▶
        </button>
        <span className="text-sm text-muted">{plays ? `已播 ${plays} 次，可以再聽` : "按一下播放"}</span>
        <button type="button" onClick={() => setScript((v) => !v)} className="ml-auto text-xs text-muted underline">
          {script ? "隱藏文字" : "看文字"}
        </button>
      </div>
      {script && (
        <div className="mt-3 text-lg leading-loose">
          <JP segs={args.jp} />
          {args.zh && <p className="mt-1 text-sm text-muted">{args.zh}</p>}
        </div>
      )}
    </div>
  );
}

export { segPlain };
