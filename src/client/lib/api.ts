export class Unauthorized extends Error {}

/** one id per tab: lets the server tell the user's devices apart for live sync (docs/03 ADR-007) */
export const DEVICE_ID: string = (() => {
  try {
    const k = "kd-device";
    const v = sessionStorage.getItem(k) ?? crypto.randomUUID();
    sessionStorage.setItem(k, v);
    return v;
  } catch {
    return crypto.randomUUID();
  }
})();

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", "x-device-id": DEVICE_ID, ...(init?.headers ?? {}) },
    credentials: "same-origin",
  });
  if (res.status === 401) throw new Unauthorized();
  if (!res.ok) throw new Error((await res.text()) || res.statusText);
  return res.json() as Promise<T>;
}

export interface PublicSession {
  id: string;
  date: string;
  origin: "daily" | "cards_review";
  ended: boolean;
  summary: string | null;
}
