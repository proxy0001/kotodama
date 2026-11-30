import { useRef, useState } from "react";
import { toKana } from "wanakana";
import type { GradedResult, Seg } from "../../../shared/types";
import { JP, MicIcon, SpeakButton, segPlain, segSpeech } from "../../lib/jp";
import { listen, sttSupported } from "../../lib/speech";

type ToolProps<A, R> = { args: Partial<A>; result?: R & { graded?: GradedResult }; status: { type: string }; addResult?: (r: R) => void };

export function SpeakTask({
  args,
  result,
  status,
  addResult,
}: ToolProps<{ prompt_zh: string; target: Seg[]; mode: "shadow" | "respond" }, { transcript: string; confidence?: string }>) {
  const [live, setLive] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [typed, setTyped] = useState("");
  if (status.type === "running" || !args.target) return null;
  const done = !!result;

  const rec = async () => {
    setErr("");
    setBusy(true);
    try {
      const t = await listen({ onInterim: setLive });
      setLive(t);
      if (t) addResult?.({ transcript: t });
      else setErr("沒聽到聲音，再試一次？");
    } catch (e: any) {
      setErr(e?.message === "not-allowed" ? "需要麥克風權限" : "這個瀏覽器不支援語音辨識，改用打字吧");
    } finally {
      setBusy(false);
    }
  };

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
          {sttSupported() ? (
            <button
              type="button"
              onClick={rec}
              disabled={busy}
              className={`flex w-full items-center justify-center gap-2 rounded-xl py-3 text-paper active:scale-95 ${busy ? "bg-shu" : "bg-ink"}`}
            >
              <MicIcon /> {busy ? "聽你說…" : "按一下開始說"}
            </button>
          ) : (
            <div className="flex gap-2">
              <input
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                className="jp flex-1 rounded-xl border border-line bg-paper px-3 py-2"
                placeholder="這裡無法收音，改用打字"
              />
              <button type="button" className="rounded-xl bg-ink px-4 text-paper" onClick={() => typed && addResult?.({ transcript: typed })}>
                送出
              </button>
            </div>
          )}
          {live && <p className="jp mt-2 text-sm text-muted">{live}</p>}
          {err && <p className="mt-2 text-sm text-shu">{err}</p>}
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

export { segPlain };
