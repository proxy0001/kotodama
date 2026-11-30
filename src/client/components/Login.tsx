import { useEffect, useState } from "react";
import { api, Unauthorized } from "../lib/api";

const LOGIN_ERRORS: Record<string, string> = {
  not_allowed: "這個 Google 帳號沒有使用權限",
  access_denied: "已取消登入",
  state: "登入逾時，請再試一次",
};

export function Login({ onOk }: { onOk: () => void }) {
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
