import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { api } from "./api";

export interface Prefs {
  furigana_mode: "all" | "unlearned" | "none";
  voice_mode: number;
  tts_rate: number;
  daily_minutes: number;
  priority_unit: string | null;
}

interface PrefsCtx {
  prefs: Prefs;
  knownKanji: Set<string>;
  update: (p: Partial<Prefs>) => void;
  refreshKnown: () => void;
}

const defaults: Prefs = { furigana_mode: "unlearned", voice_mode: 0, tts_rate: 0.8, daily_minutes: 12, priority_unit: null };
const Ctx = createContext<PrefsCtx>({ prefs: defaults, knownKanji: new Set(), update: () => {}, refreshKnown: () => {} });

export function PrefsProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<Prefs>(defaults);
  const [known, setKnown] = useState<Set<string>>(new Set());
  const refreshKnown = () =>
    api<string[]>("/api/known")
      .then((ids) => setKnown(new Set(ids.filter((i) => i.startsWith("j.")).map((i) => i.slice(2)))))
      .catch(() => {});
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
