import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { daysToExam, type Profile } from "../../shared/types";
import { api } from "./api";
import { useLive } from "./live";

export type Prefs = Profile;

/** days until the exam from the learner's local today; null if unset or past */
export function daysUntil(examDate: string | null): number | null {
  const d = new Date();
  const local = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return daysToExam(local, examDate);
}

interface PrefsCtx {
  prefs: Prefs;
  knownKanji: Set<string>;
  update: (p: Partial<Prefs>) => void;
  refreshKnown: () => void;
}

const defaults: Prefs = { furigana_mode: "unlearned", voice_mode: 0, tts_rate: 0.8, daily_minutes: 12, priority_unit: null, start_level: "auto", exam_date: null };
const Ctx = createContext<PrefsCtx>({ prefs: defaults, knownKanji: new Set(), update: () => {}, refreshKnown: () => {} });

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(defaults);
  const [known, setKnown] = useState<Set<string>>(new Set());
  const refreshKnown = () =>
    api<string[]>("/api/known")
      .then((ids) => setKnown(new Set(ids.filter((i) => i.startsWith("j.")).map((i) => i.slice(2)))))
      .catch(() => {});
  const live = useLive();
  // settings changed on another device → pick them up
  useEffect(() => live.on((e) => e.kind === "profile" && api<Prefs>("/api/profile").then(setPrefs).catch(() => {})), [live.on]);
  useEffect(() => {
    api<Prefs>("/api/profile").then(setPrefs).catch(() => {});
    refreshKnown();
  }, []);
  const value = useMemo<PrefsCtx>(
    () => ({
      prefs,
      knownKanji: known,
      refreshKnown,
      update: (p) => {
        setPrefs((x) => ({ ...x, ...p }));
        api("/api/profile", { method: "PATCH", body: JSON.stringify(p) }).catch(() => {});
      },
    }),
    [prefs, known],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const usePrefs = () => useContext(Ctx);
