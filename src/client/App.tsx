import { useEffect, useState } from "react";
import { api, Unauthorized, type PublicSession } from "./lib/api";
import { PrefsProvider, usePrefs } from "./lib/prefs";
import { Learn } from "./components/Learn";
import { CardsPage } from "./components/cards/CardsPage";

type Tab = "learn" | "cards";

interface Me {
  email: string;
  name?: string;
  picture?: string;
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const load = () =>
    api<Me>("/api/me")
      .then(setMe)
      .catch((e) => setMe(e instanceof Unauthorized ? null : { email: "" }));
  useEffect(() => {
    load();
  }, []);
  if (me === undefined) return null;
  if (me === null) return <Login onOk={load} />;
  return (
    <PrefsProvider>
      <Shell me={me} />
    </PrefsProvider>
  );
}

function Shell({ me }: { me: Me }) {
  const [tab, setTab] = useState<Tab>("learn");
  const [pending, setPending] = useState<{ session: PublicSession; messages: any[] } | null>(null);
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
          <Learn key={learnKey} pending={pending} onConsumed={() => setPending(null)} />
        </div>
        {tab === "cards" && (
          <CardsPage
            onReview={(s) => {
              setPending(s);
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

interface MapView {
  readiness: number;
  estimated_score: number;
  units: { id: string; title: string; description: string; progress: number; seen: number; total: number }[];
  pools: { type: string; label: string; progress: number; seen: number; total: number }[];
}

function MapPill({ onClick }: { onClick: () => void }) {
  const [m, setM] = useState<MapView | null>(null);
  useEffect(() => {
    const load = () => api<MapView>("/api/map").then(setM).catch(() => {});
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, []);
  const pct = Math.round((m?.readiness ?? 0) * 100);
  return (
    <button type="button" onClick={onClick} className="ml-auto flex items-center gap-2 rounded-full border border-line bg-card px-3 py-1 text-xs">
      <span className="text-muted">N5</span>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-line">
        <span className="block h-full rounded-full bg-ink" style={{ width: `${Math.max(pct, 2)}%` }} />
      </span>
      <span>{pct}%</span>
    </button>
  );
}

function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/30 md:items-center md:justify-center" onClick={onClose}>
      <div className="safe-b max-h-[85vh] w-full overflow-y-auto rounded-t-3xl bg-paper p-5 md:max-w-lg md:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div className="mb-4 flex items-center">
          <h2 className="text-lg font-medium">{title}</h2>
          <button type="button" onClick={onClose} className="ml-auto text-muted">
            關閉
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function MapSheet({ onClose }: { onClose: () => void }) {
  const [m, setM] = useState<MapView | null>(null);
  const { prefs, update } = usePrefs();
  useEffect(() => {
    api<MapView>("/api/map").then(setM);
  }, []);
  return (
    <Sheet title="N5 地圖" onClose={onClose}>
      {!m ? (
        <p className="text-muted">…</p>
      ) : (
        <>
          <div className="mb-4 flex items-end gap-3">
            <div className="text-4xl font-medium">{Math.round(m.readiness * 100)}%</div>
            <div className="pb-1 text-sm text-muted">準備度 ・ 預估 {m.estimated_score}/180（合格 80）</div>
          </div>
          <div className="mb-5 grid grid-cols-4 gap-2">
            {m.pools.map((p) => (
              <div key={p.type} className="rounded-xl bg-card p-2 text-center">
                <div className="text-xs text-muted">{p.label}</div>
                <div className="text-lg">{Math.round(p.progress * 100)}%</div>
                <div className="text-[10px] text-muted">
                  {p.seen}/{p.total}
                </div>
              </div>
            ))}
          </div>
          <ul className="space-y-2">
            {m.units.map((u) => (
              <li key={u.id} className="rounded-xl bg-card p-3">
                <div className="flex items-center gap-2">
                  <span className={`size-2.5 rounded-full ${u.progress >= 0.8 ? "bg-good" : u.seen ? "bg-warn" : "bg-line"}`} />
                  <span className="font-medium">{u.title}</span>
                  <span className="ml-auto text-xs text-muted">{Math.round(u.progress * 100)}%</span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
                  <div className="h-full bg-ink" style={{ width: `${u.progress * 100}%` }} />
                </div>
                <div className="mt-1 flex items-center text-xs text-muted">
                  <span className="jp">{u.description}</span>
                  <button
                    type="button"
                    onClick={() => update({ priority_unit: prefs.priority_unit === u.id ? null : u.id })}
                    className={`ml-auto rounded-full px-2 py-0.5 ${prefs.priority_unit === u.id ? "bg-shu text-paper" : "border border-line"}`}
                  >
                    {prefs.priority_unit === u.id ? "優先中" : "優先學這個"}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </Sheet>
  );
}

function SettingsSheet({ me, onClose }: { me: Me; onClose: () => void }) {
  const { prefs, update } = usePrefs();
  const Opt = <T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) => (
    <div className="mb-4">
      <div className="mb-1.5 text-sm text-muted">{label}</div>
      <div className="flex flex-wrap gap-1.5">
        {options.map(([v, l]) => (
          <button key={String(v)} type="button" onClick={() => onChange(v)} className={`rounded-full px-3 py-1.5 text-sm ${value === v ? "bg-ink text-paper" : "border border-line bg-card"}`}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <Sheet title="設定" onClose={onClose}>
      <Opt label="每次學習時間" value={prefs.daily_minutes} options={[[5, "5 分"], [12, "12 分"], [20, "20 分"]]} onChange={(v) => update({ daily_minutes: v })} />
      <Opt
        label="振假名"
        value={prefs.furigana_mode}
        options={[["unlearned", "只標未學過的"], ["all", "全部"], ["none", "不顯示"]]}
        onChange={(v) => update({ furigana_mode: v })}
      />
      <Opt label="語音模式（自動朗讀）" value={prefs.voice_mode} options={[[0, "關"], [1, "開"]]} onChange={(v) => update({ voice_mode: v })} />
      <Opt label="朗讀速度" value={prefs.tts_rate} options={[[0.7, "慢"], [0.8, "N5 慢速"], [1, "正常"]]} onChange={(v) => update({ tts_rate: v })} />
      <div className="mt-6 flex items-center gap-3 rounded-xl bg-card p-3">
        {me.picture ? <img src={me.picture} alt="" referrerPolicy="no-referrer" className="size-9 rounded-full" /> : <div className="size-9 rounded-full bg-line" />}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm">{me.name ?? "已登入"}</div>
          <div className="truncate text-xs text-muted">{me.email}</div>
        </div>
        <button
          type="button"
          onClick={() => api("/api/auth/logout", { method: "POST" }).finally(() => location.reload())}
          className="rounded-lg border border-line px-3 py-1.5 text-sm"
        >
          登出
        </button>
      </div>
      <p className="mt-6 text-xs text-muted">內容來源：KANJIDIC2 (EDRDG)、J. Waller JLPT 清單。</p>
    </Sheet>
  );
}

const LOGIN_ERRORS: Record<string, string> = {
  not_allowed: "這個 Google 帳號沒有使用權限",
  access_denied: "已取消登入",
  state: "登入逾時，請再試一次",
};

function Login({ onOk }: { onOk: () => void }) {
  const [cfg, setCfg] = useState<{ google: boolean; passcode: boolean } | null>(null);
  const [v, setV] = useState("");
  const [err, setErr] = useState(() => {
    const e = new URLSearchParams(location.search).get("login_error");
    if (e) history.replaceState(null, "", "/");
    return e ? (LOGIN_ERRORS[e] ?? "登入失敗，請再試一次") : "";
  });
  useEffect(() => {
    api<{ google: boolean; passcode: boolean }>("/api/auth/config").then(setCfg).catch(() => setCfg({ google: false, passcode: false }));
  }, []);
  return (
    <div className="grid h-full place-items-center p-6">
      <div className="w-full max-w-xs text-center">
        <div className="jp mb-1 text-3xl font-bold">ことだま</div>
        <p className="mb-8 text-sm text-muted">先考再教的日文家教</p>
        {cfg?.google && (
          <a
            href="/api/auth/google/start"
            className="flex w-full items-center justify-center gap-3 rounded-xl border border-line bg-white py-3 font-medium text-[#1f1f1f] shadow-sm active:scale-[0.98]"
          >
            <GoogleIcon />
            使用 Google 登入
          </a>
        )}
        {cfg?.passcode && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setErr("");
              try {
                await api("/api/auth/login", { method: "POST", body: JSON.stringify({ passcode: v }) });
                onOk();
              } catch (e: any) {
                setErr(e instanceof Unauthorized ? "通行碼不對" : "請稍後再試");
              }
            }}
          >
            <input
              type="password"
              value={v}
              onChange={(e) => setV(e.target.value)}
              placeholder="通行碼（開發模式）"
              className="w-full rounded-xl border border-line bg-card px-4 py-3 text-center outline-none"
              autoFocus
            />
            <button className="mt-3 w-full rounded-xl bg-ink py-3 text-paper">進入</button>
          </form>
        )}
        {cfg && !cfg.google && !cfg.passcode && <p className="text-sm text-muted">尚未設定登入方式</p>}
        {err && <p className="mt-3 text-sm text-shu">{err}</p>}
      </div>
    </div>
  );
}

const GoogleIcon = () => (
  <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden>
    <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
    <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
    <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
    <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
  </svg>
);
