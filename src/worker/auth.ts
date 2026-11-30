// Auth: Google OIDC (authorization code + PKCE) with an email allowlist.
// Fallback: single passcode — only when Google isn't configured (local dev / mock).
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { Env } from "./db";

const SESSION = "kd_session";
const OAUTH = "kd_oauth";
const DAY = 86400_000;
const enc = new TextEncoder();

export interface User {
  email: string;
  name?: string;
  picture?: string;
}

const b64url = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer))).replace(/[+/=]/g, (c) => ({ "+": "-", "/": "_", "=": "" })[c]!);
const b64urlJson = (o: unknown) => b64url(enc.encode(JSON.stringify(o)));
const fromB64urlJson = <T>(s: string): T => {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0))));
};
const randomToken = (n = 32) => b64url(crypto.getRandomValues(new Uint8Array(n)));

async function hmac(secret: string, value: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(value)));
}
function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

/** signed token: base64url(payload).sig */
async function seal(env: Env, payload: object) {
  const body = b64urlJson(payload);
  return `${body}.${await hmac(env.SESSION_SECRET, body)}`;
}
async function unseal<T extends { exp: number }>(env: Env, token: string | undefined): Promise<T | null> {
  if (!token || !env.SESSION_SECRET) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !safeEqual(await hmac(env.SESSION_SECRET, body), sig)) return null;
  try {
    const p = fromB64urlJson<T>(body);
    return p.exp > Date.now() ? p : null;
  } catch {
    return null;
  }
}

const googleEnabled = (env: Env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
const passcodeEnabled = (env: Env) => !googleEnabled(env) && !!env.APP_PASSCODE;
const allowed = (env: Env, email: string) =>
  (env.ALLOWED_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());

const cookieOpts = (c: Context, maxAgeSec: number, path = "/") => ({
  httpOnly: true,
  secure: new URL(c.req.url).protocol === "https:",
  sameSite: "Lax" as const,
  path,
  maxAge: maxAgeSec,
});

async function startSession(c: Context<{ Bindings: Env }>, user: User) {
  const token = await seal(c.env, { ...user, exp: Date.now() + 180 * DAY });
  setCookie(c, SESSION, token, cookieOpts(c, 180 * 86400));
}

export const auth = new Hono<{ Bindings: Env }>();

auth.get("/config", (c) => c.json({ google: googleEnabled(c.env), passcode: passcodeEnabled(c.env) }));

// ---------- Google ----------
auth.get("/google/start", async (c) => {
  if (!googleEnabled(c.env)) return c.text("Google login not configured", 404);
  const origin = new URL(c.req.url).origin;
  const state = randomToken();
  const verifier = randomToken(48);
  const challenge = b64url(await crypto.subtle.digest("SHA-256", enc.encode(verifier)));
  setCookie(c, OAUTH, await seal(c.env, { state, verifier, exp: Date.now() + 10 * 60_000 }), cookieOpts(c, 600, "/api/auth"));
  const u = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  u.search = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID!,
    redirect_uri: `${origin}/api/auth/google/callback`,
    response_type: "code",
    scope: "openid email profile",
    state,
    code_challenge: challenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  }).toString();
  return c.redirect(u.toString(), 302);
});

auth.get("/google/callback", async (c) => {
  const fail = (reason: string) => c.redirect(`/?login_error=${encodeURIComponent(reason)}`, 302);
  const q = c.req.query();
  const pending = await unseal<{ state: string; verifier: string; exp: number }>(c.env, getCookie(c, OAUTH));
  deleteCookie(c, OAUTH, { path: "/api/auth" });
  if (q.error) return fail(q.error);
  if (!pending || !q.state || !safeEqual(q.state, pending.state) || !q.code) return fail("state");

  const origin = new URL(c.req.url).origin;
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: q.code,
      client_id: c.env.GOOGLE_CLIENT_ID!,
      client_secret: c.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: `${origin}/api/auth/google/callback`,
      grant_type: "authorization_code",
      code_verifier: pending.verifier,
    }),
  });
  if (!res.ok) return fail("token");
  const { id_token } = (await res.json()) as { id_token?: string };
  if (!id_token) return fail("token");

  // id_token came straight from Google's token endpoint over TLS with our client secret,
  // so validating its claims (no JWKS signature check) is sufficient per Google's OIDC docs.
  const claims = fromB64urlJson<{
    iss: string;
    aud: string;
    exp: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
    picture?: string;
  }>(id_token.split(".")[1] ?? "");
  if (!["https://accounts.google.com", "accounts.google.com"].includes(claims.iss)) return fail("issuer");
  if (claims.aud !== c.env.GOOGLE_CLIENT_ID) return fail("audience");
  if (claims.exp * 1000 < Date.now()) return fail("expired");
  if (!claims.email || !claims.email_verified) return fail("email");
  if (!allowed(c.env, claims.email)) return fail("not_allowed");

  await startSession(c, { email: claims.email, name: claims.name, picture: claims.picture });
  return c.redirect("/", 302);
});

// ---------- passcode fallback (dev) ----------
auth.post("/login", async (c) => {
  if (!passcodeEnabled(c.env)) return c.json({ error: "disabled" }, 404);
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const now = Date.now();
  const row = await c.env.DB.prepare("SELECT fails, locked_until FROM login_attempts WHERE ip=?")
    .bind(ip)
    .first<{ fails: number; locked_until: number }>();
  if (row && row.locked_until > now) return c.json({ error: "locked" }, 429);
  const { passcode } = await c.req.json<{ passcode: string }>();
  if (!safeEqual(String(passcode ?? ""), c.env.APP_PASSCODE!)) {
    const fails = (row?.fails ?? 0) + 1;
    await c.env.DB.prepare(
      "INSERT INTO login_attempts (ip,fails,locked_until) VALUES (?1,?2,?3) ON CONFLICT(ip) DO UPDATE SET fails=?2, locked_until=?3",
    )
      .bind(ip, fails >= 5 ? 0 : fails, fails >= 5 ? now + 15 * 60_000 : 0)
      .run();
    return c.json({ error: "wrong passcode" }, 401);
  }
  await c.env.DB.prepare("DELETE FROM login_attempts WHERE ip=?").bind(ip).run();
  await startSession(c, { email: "dev@local", name: "Dev" });
  return c.json({ ok: true });
});

auth.post("/logout", (c) => {
  deleteCookie(c, SESSION, { path: "/" });
  return c.json({ ok: true });
});

/** Guards /api/* except health and /api/auth/*. Puts the user on c.var.user. */
export const requireUser: MiddlewareHandler<{ Bindings: Env; Variables: { user: User } }> = async (c, next) => {
  if (c.req.path === "/api/health" || c.req.path.startsWith("/api/auth/")) return next();
  const s = await unseal<User & { exp: number }>(c.env, getCookie(c, SESSION));
  // a Google session must still be on the allowlist (lets you revoke by editing ALLOWED_EMAILS)
  if (!s || (googleEnabled(c.env) && !allowed(c.env, s.email))) return c.json({ error: "unauthorized" }, 401);
  c.set("user", { email: s.email, name: s.name, picture: s.picture });
  return next();
};
