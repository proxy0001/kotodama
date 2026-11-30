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

type Rec = any;
const RecCtor: (new () => Rec) | undefined =
  typeof window !== "undefined" ? ((window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition) : undefined;

export const sttSupported = () => !!RecCtor;

/** Listen once in Japanese. Resolves with transcript ('' on silence). */
export function listen(opts: { lang?: string; onInterim?: (t: string) => void; signal?: AbortSignal } = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!RecCtor) return reject(new Error("unsupported"));
    const r = new RecCtor();
    r.lang = opts.lang ?? "ja-JP";
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.continuous = false;
    let finalText = "";
    r.onresult = (e: any) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += t;
        else interim += t;
      }
      opts.onInterim?.(finalText + interim);
    };
    r.onerror = (e: any) => (e.error === "no-speech" ? resolve("") : reject(new Error(e.error)));
    r.onend = () => resolve(finalText);
    opts.signal?.addEventListener("abort", () => r.stop());
    r.start();
  });
}
