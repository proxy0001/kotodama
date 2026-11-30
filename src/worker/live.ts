// Multi-device live sync (docs/03 ADR-007). One Durable Object per user; D1 stays the source of truth —
// this only fans out notifications to the user's open devices. Hibernatable WebSockets: idle costs nothing.
import { DurableObject } from "cloudflare:workers";
import type { LiveEvent } from "../shared/types";

interface Presence {
  visible: boolean;
  active_at: number;
}

export class UserHub extends DurableObject {
  /** device sockets are tagged with their device id */
  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.endsWith("/broadcast") && req.method === "POST") {
      const { event, from } = (await req.json()) as { event: LiveEvent; from?: string };
      this.send(event, from);
      return new Response(null, { status: 204 });
    }
    if (req.headers.get("Upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    const device = (url.searchParams.get("device") ?? "").slice(0, 64) || crypto.randomUUID();
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1], [device]);
    pair[1].serializeAttachment({ visible: true, active_at: Date.now() } satisfies Presence);
    this.electLeader();
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string") return;
    let msg: { type?: string; visible?: boolean; active_at?: number };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "presence") {
      ws.serializeAttachment({ visible: !!msg.visible, active_at: Number(msg.active_at) || Date.now() } satisfies Presence);
      this.electLeader();
    } else if (msg.type === "ping") ws.send(JSON.stringify({ kind: "pong" }));
  }

  async webSocketClose() {
    this.electLeader();
  }
  async webSocketError() {
    this.electLeader();
  }

  private send(event: LiveEvent, from?: string) {
    const data = JSON.stringify({ ...event, from });
    for (const ws of this.ctx.getWebSockets()) {
      if (from && this.ctx.getTags(ws).includes(from)) continue; // the sender already has it
      try {
        ws.send(data);
      } catch {
        /* closing socket */
      }
    }
  }

  /** the visible device with the most recent interaction drives proactive guidance (01 §4.7) */
  private electLeader() {
    let best: { device: string; p: Presence } | null = null;
    for (const ws of this.ctx.getWebSockets()) {
      const p = (ws.deserializeAttachment() as Presence | null) ?? { visible: false, active_at: 0 };
      const device = this.ctx.getTags(ws)[0];
      const score = (x: Presence) => (x.visible ? 1e15 : 0) + x.active_at;
      if (!best || score(p) > score(best.p)) best = { device, p };
    }
    if (best) this.send({ kind: "leader", device: best.device });
  }
}

/** fire-and-forget notification to all of a user's devices */
export function broadcast(env: { HUB?: DurableObjectNamespace }, userId: string, event: LiveEvent, from?: string | null) {
  if (!env.HUB) return Promise.resolve();
  const stub = env.HUB.get(env.HUB.idFromName(userId));
  return stub
    .fetch("https://hub/broadcast", { method: "POST", body: JSON.stringify({ event, from: from ?? undefined }) })
    .then(() => undefined)
    .catch((e) => console.error("broadcast", e));
}
