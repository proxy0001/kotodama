import { useEffect, useState } from "react";
import type { User } from "../shared/types";
import { CardsPage } from "./components/cards/CardsPage";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Learn } from "./components/Learn";
import { Login } from "./components/Login";
import { MapPill, MapSheet } from "./components/MapSheet";
import { SettingsSheet } from "./components/SettingsSheet";
import { api, Unauthorized } from "./lib/api";
import { LiveProvider } from "./lib/live";
import { PrefsProvider } from "./lib/prefs";

type Tab = "learn" | "cards";


export function App() {
  const [me, setUser] = useState<User | null | undefined>(undefined);
  const load = () =>
    api<User>("/api/me")
      .then(setUser)
      .catch((e) => setUser(e instanceof Unauthorized ? null : { email: "" }));
  useEffect(() => {
    load();
  }, []);
  if (me === undefined) return null;
  if (me === null) return <Login onOk={load} />;
  return (
    <LiveProvider>
      <PrefsProvider>
        <Shell me={me} />
      </PrefsProvider>
    </LiveProvider>
  );
}

function Shell({ me }: { me: User }) {
  const [tab, setTab] = useState<Tab>("learn");
  const [sheet, setSheet] = useState<"map" | "settings" | null>(null);
  const [learnKey, setLearnKey] = useState(0);

  return (
    <div className="safe-t relative flex h-full flex-col">
      <header className="flex items-center gap-2 px-4 py-2">
        <span className="jp text-lg font-bold tracking-wide">ことだま</span>
        <MapPill onClick={() => setSheet("map")} />
        <button type="button" onClick={() => setSheet("settings")} className="ml-1 grid size-9 place-items-center rounded-full text-muted hover:bg-line/50" aria-label="設定">
          ⚙
        </button>
      </header>
      <main className="relative min-h-0 flex-1">
        <div className={tab === "learn" ? "h-full" : "hidden"}>
          <ErrorBoundary
            fallback={
              <div className="grid h-full place-items-center p-6 text-center text-muted">
                <p>
                  學習頁出了點問題。
                  <button type="button" className="ml-1 underline" onClick={() => location.reload()}>
                    重新整理
                  </button>
                </p>
              </div>
            }
          >
            <Learn key={learnKey} />
          </ErrorBoundary>
        </div>
        {tab === "cards" && (
          <CardsPage
            onReview={() => {
              // the review round is now the latest session; reloading the thread picks it up
              setLearnKey((k) => k + 1);
              setTab("learn");
            }}
          />
        )}
      </main>
      <nav className="safe-b grid grid-cols-2 border-t border-line bg-card">
        {(["learn", "cards"] as const).map((t) => (
          <button
            key={t}
            type="button"
            onClick={() => setTab(t)}
            className={`flex flex-col items-center gap-0.5 py-2 text-xs ${tab === t ? "text-ink" : "text-muted"}`}
          >
            <span className="text-xl">{t === "learn" ? "💬" : "🗂"}</span>
            {t === "learn" ? "學習" : "卡片"}
          </button>
        ))}
      </nav>
      {sheet === "map" && <MapSheet onClose={() => setSheet(null)} />}
      {sheet === "settings" && <SettingsSheet me={me} onClose={() => setSheet(null)} />}
    </div>
  );
}
