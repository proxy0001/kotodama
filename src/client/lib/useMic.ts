import { useRef, useState } from "react";
import { micErrorText, startMic, stopSpeaking, type MicSession } from "./speech";

/** Tap to start, tap again to stop. Shows live text when the browser can, explains failures (docs/01 §4.5). */
export function useMic(lang: "ja-JP" | "zh-TW" = "ja-JP") {
  const [state, setState] = useState<"idle" | "listening" | "recording" | "working">("idle");
  const [live, setLive] = useState("");
  const [err, setErr] = useState("");
  const cur = useRef<MicSession | null>(null);

  const toggle = async (onText: (text: string) => void) => {
    if (cur.current) {
      const m = cur.current;
      m.stop();
      if (m.mode === "record") setState("working"); // uploading + transcribing
      return;
    }
    setErr("");
    setLive("");
    stopSpeaking();
    const m = startMic({ lang, onInterim: setLive });
    cur.current = m;
    setState(m.mode === "record" ? "recording" : "listening");
    try {
      const t = await m.result;
      if (t) {
        setLive(t);
        onText(t);
      } else setErr(micErrorText("no-speech"));
    } catch (e: any) {
      setErr(micErrorText(String(e?.message ?? "")));
    } finally {
      cur.current = null;
      setState("idle");
    }
  };

  const label =
    state === "listening" ? "聽你說…（說完會自動停）" : state === "recording" ? "錄音中…再按一次結束" : state === "working" ? "轉文字中…" : "";
  return { state, busy: state !== "idle", live, err, label, toggle };
}
