// Browser speech: ja-JP TTS + STT (Web Speech API). Free, on-device where supported.

let jaVoice: SpeechSynthesisVoice | null = null;
function pickVoice() {
  if (typeof speechSynthesis === "undefined") return null;
  const vs = speechSynthesis.getVoices().filter((v) => v.lang.replace("_", "-").startsWith("ja"));
  jaVoice = vs.find((v) => /Kyoko|O-ren|Google|Nanami/i.test(v.name)) ?? vs[0] ?? null;
  return jaVoice;
}
if (typeof speechSynthesis !== "undefined") {
  pickVoice();
  speechSynthesis.onvoiceschanged = pickVoice;
}

export const ttsSupported = () => typeof speechSynthesis !== "undefined";

export function speak(text: string, rate = 0.8): Promise<void> {
  return new Promise((resolve) => {
    if (!ttsSupported() || !text) return resolve();
    speechSynthesis.cancel();
    // speak dialogue lines with a small pause, strip speaker labels
    const lines = text
      .split(/\n|(?<=。)/)
      .map((l) => l.replace(/^[A-ZＡ-Ｚ男女][：:]\s*/, "").trim())
      .filter(Boolean);
    let i = 0;
    const next = () => {
      if (i >= lines.length) return resolve();
      const u = new SpeechSynthesisUtterance(lines[i++]);
      u.lang = "ja-JP";
      u.rate = rate;
      if (jaVoice ?? pickVoice()) u.voice = jaVoice;
      u.onend = () => setTimeout(next, 250);
      u.onerror = () => resolve();
      speechSynthesis.speak(u);
    };
    next();
  });
}

export const stopSpeaking = () => ttsSupported() && speechSynthesis.cancel();

// ---------- speech → text (docs/03 ADR-003) ----------
type Rec = any;
const RecCtor: (new () => Rec) | undefined =
  typeof window !== "undefined" ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) : undefined;

const isIOS = () => typeof navigator !== "undefined" && /iP(hone|ad|od)/.test(navigator.userAgent);
const isStandalone = () =>
  typeof window !== "undefined" && ((navigator as any).standalone === true || window.matchMedia?.("(display-mode: standalone)").matches);
const canRecord = () => typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined";

/** Web Speech can't be used on iPhone home-screen apps; it also fails per-device (service blocked) — then we record instead */
let webSpeechBroken = false;
const useWebSpeech = () => !!RecCtor && !webSpeechBroken && !(isIOS() && isStandalone());

/** any way to turn speech into text on this device */
export const sttSupported = () => !!RecCtor || canRecord();

/** errors the student can act on (docs/01 §4.5) */
export function micErrorText(code: string): string {
  if (code === "not-allowed" || code === "NotAllowedError" || code === "SecurityError")
    return isIOS()
      ? "麥克風權限被拒：到 iPhone「設定 › Safari › 麥克風」改成允許，或在網址列 aA › 網站設定 開啟麥克風，再試一次。"
      : "麥克風權限被拒：點網址列左邊的圖示，把「麥克風」改成允許，再試一次。";
  if (code === "audio-capture" || code === "NotFoundError") return "找不到麥克風，請確認裝置有麥克風且沒有被其他 App 占用。";
  if (code === "no-speech") return "沒聽到聲音，靠近一點再說一次？";
  if (code === "too-large") return "錄太長了，最多 20 秒，分段說說看。";
  if (code === "unsupported") return "這個瀏覽器不能錄音，請改用打字。";
  return "語音轉文字失敗了，再試一次，或改用打字。";
}

export interface MicSession {
  /** finish now (the result still resolves) */
  stop: () => void;
  /** transcript ('' when nothing was heard); rejects with Error(code) — show micErrorText(code) */
  result: Promise<string>;
  /** "live" = Web Speech (instant text), "record" = recording, transcribed on the server */
  mode: "live" | "record";
}

/** Start listening. Tap again → stop(). Falls back to recording when Web Speech isn't usable. */
export function startMic(opts: { lang?: "ja-JP" | "zh-TW"; onInterim?: (t: string) => void; maxMs?: number } = {}): MicSession {
  const lang = opts.lang ?? "ja-JP";
  if (useWebSpeech()) return webSpeech(lang, opts.onInterim);
  if (canRecord()) return record(lang, opts.maxMs ?? 20_000);
  return { stop: () => {}, result: Promise.reject(new Error("unsupported")), mode: "live" };
}

function webSpeech(lang: string, onInterim?: (t: string) => void): MicSession {
  const r = new RecCtor!();
  r.lang = lang;
  r.interimResults = true;
  r.maxAlternatives = 1;
  r.continuous = false;
  let finalText = "";
  let fallback: MicSession | null = null;
  const result = new Promise<string>((resolve, reject) => {
    r.onresult = (e: any) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t;
        else interim += t;
      }
      onInterim?.(finalText + interim);
    };
    r.onerror = (e: any) => {
      if (e.error === "no-speech") return resolve("");
      if (e.error === "aborted") return resolve(finalText);
      // the recognition *service* is unavailable here (iOS PWA, blocked, offline …) → record instead
      if (["service-not-allowed", "network", "language-not-supported"].includes(e.error) && canRecord()) {
        webSpeechBroken = true;
        fallback = record(lang as any, 20_000);
        return fallback.result.then(resolve, reject);
      }
      reject(new Error(e.error));
    };
    r.onend = () => {
      if (!fallback) resolve(finalText);
    };
    try {
      r.start();
    } catch (e: any) {
      reject(new Error(e?.name ?? "error"));
    }
  });
  return { stop: () => (fallback ? fallback.stop() : r.stop()), result, mode: "live" };
}

function record(lang: "ja-JP" | "zh-TW", maxMs: number): MicSession {
  let stopNow = () => {};
  const result = (async () => {
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e: any) {
      throw new Error(e?.name ?? "not-allowed");
    }
    const type = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported?.(t));
    const rec = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise<void>((res) => (rec.onstop = () => res()));
    rec.start();
    const timer = setTimeout(() => rec.state !== "inactive" && rec.stop(), maxMs);
    stopNow = () => rec.state !== "inactive" && rec.stop();
    await done;
    clearTimeout(timer);
    stream.getTracks().forEach((t) => t.stop());
    const blob = new Blob(chunks, { type: rec.mimeType || type || "audio/webm" });
    if (blob.size < 800) return ""; // basically silence
    if (blob.size > 1_000_000) throw new Error("too-large");
    const res = await fetch(`/api/stt?lang=${lang.startsWith("zh") ? "zh" : "ja"}`, { method: "POST", body: blob, headers: { "content-type": blob.type } });
    if (!res.ok) throw new Error(res.status === 429 ? "limit" : "server");
    return ((await res.json()) as { text: string }).text.trim();
  })();
  return { stop: () => stopNow(), result, mode: "record" };
}

/** Listen once (legacy helper used by tasks): resolves when the speaker stops / stop is pressed */
export function listen(opts: { lang?: string; onInterim?: (t: string) => void; signal?: AbortSignal } = {}): Promise<string> {
  const m = startMic({ lang: (opts.lang as any) ?? "ja-JP", onInterim: opts.onInterim });
  opts.signal?.addEventListener("abort", () => m.stop());
  return m.result;
}
