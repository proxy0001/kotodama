import type { Seg } from "../../shared/types";
import { speak } from "./speech";
import { usePrefs } from "./prefs";

const KANJI = /[一-龯々]/g;

/** Render Japanese segments with furigana according to the learner's setting. */
export function JP({ segs, className = "", hideReadings = false }: { segs?: Seg[]; className?: string; hideReadings?: boolean }) {
  const { prefs, knownKanji } = usePrefs();
  // segments arrive incrementally while a card streams in — skip ones that aren't complete yet
  const ok = (segs ?? []).filter((s): s is Seg => !!s && typeof s.t === "string");
  if (!ok.length) return null;
  return (
    <span className={`jp ${className}`}>
      {ok.map((s, i) => {
        const kanji = s.t.match(KANJI) ?? [];
        const show =
          !hideReadings &&
          !!s.r &&
          kanji.length > 0 &&
          (prefs.furigana_mode === "all" || (prefs.furigana_mode === "unlearned" && !kanji.every((k) => knownKanji.has(k))));
        const body = show ? (
          <ruby>
            {s.t}
            <rt>{s.r}</rt>
          </ruby>
        ) : (
          s.t
        );
        return s.u ? (
          <span key={i} className="underline decoration-shu decoration-2 underline-offset-[6px]">
            {body}
          </span>
        ) : (
          <span key={i}>{body}</span>
        );
      })}
    </span>
  );
}

/** Plain text spoken form: prefer reading for TTS accuracy */
export const segSpeech = (segs?: Seg[]) => (segs ?? []).map((s) => s?.r ?? s?.t ?? "").join("");
export const segPlain = (segs?: Seg[]) => (segs ?? []).map((s) => s?.t ?? "").join("");

export function SpeakButton({ text, className = "", label }: { text: string; className?: string; label?: string }) {
  const { prefs } = usePrefs();
  return (
    <button
      type="button"
      aria-label="播放"
      onClick={(e) => {
        e.stopPropagation();
        speak(text, prefs.tts_rate);
      }}
      className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-sm text-ink-soft hover:bg-line/60 active:scale-95 ${className}`}
    >
      <SpeakerIcon />
      {label}
    </button>
  );
}

export const SpeakerIcon = ({ size = 18 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M11 5 6 9H2v6h4l5 4V5z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M19 5a10 10 0 0 1 0 14" />
  </svg>
);
export const MicIcon = ({ size = 20 }: { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <rect x="9" y="2" width="6" height="12" rx="3" />
    <path d="M5 10a7 7 0 0 0 14 0M12 19v3" />
  </svg>
);
