// Multi-device live sync client (docs/03 ADR-007): one WebSocket per tab to the user's hub.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { LiveEvent } from "../../shared/types";
import { DEVICE_ID } from "./api";

type Listener = (e: LiveEvent & { from?: string }) => void;
interface LiveCtx {
  /** connected to the hub */
  connected: boolean;
  /** this device drives proactive guidance (true when alone / offline) */
  isLeader: boolean;
  /** subscribe to events from the user's other devices; returns unsubscribe */
  on: (fn: Listener) => () => void;
}
const Ctx = createContext<LiveCtx>({ connected: false, isLeader: true, on: () => () => {} });
export const useLive = () => useContext(Ctx);

export function LiveProvider({ children }: { children: ReactNode }) {
  const [connected, setConnected] = useState(false);
  const [leader, setLeader] = useState<string | null>(null);
  const listeners = useRef(new Set<Listener>());
  const ws = useRef<WebSocket | null>(null);

  useEffect(() => {
    let closed = false;
    let retry = 1000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastActive = Date.now();
    let lastSent = 0;

    const presence = (force = false) => {
      const s = ws.current;
      if (!s || s.readyState !== WebSocket.OPEN) return;
      if (!force && Date.now() - lastSent < 10_000) return; // throttle; wakes the hub only when it matters
      lastSent = Date.now();
      s.send(JSON.stringify({ type: "presence", visible: document.visibilityState === "visible", active_at: lastActive }));
    };
    const connect = () => {
      if (closed) return;
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const s = new WebSocket(`${proto}://${location.host}/api/live?device=${encodeURIComponent(DEVICE_ID)}`);
      ws.current = s;
      s.onopen = () => {
        retry = 1000;
        setConnected(true);
        presence(true);
      };
      s.onmessage = (m) => {
        let e: LiveEvent & { from?: string };
        try {
          e = JSON.parse(String(m.data));
        } catch {
          return;
        }
        if (e.kind === "leader") return setLeader(e.device);
        listeners.current.forEach((fn) => fn(e));
      };
      s.onclose = () => {
        setConnected(false);
        setLeader(null);
        if (closed) return;
        timer = setTimeout(connect, retry);
        retry = Math.min(retry * 2, 30_000);
      };
    };
    connect();

    const onActive = () => {
      lastActive = Date.now();
      presence();
    };
    const onVis = () => {
      if (document.visibilityState === "visible") lastActive = Date.now();
      presence(true);
      // back from the background: make sure we're connected (mobile browsers drop sockets)
      if (document.visibilityState === "visible" && ws.current?.readyState !== WebSocket.OPEN) {
        clearTimeout(timer);
        retry = 1000;
        connect();
      }
    };
    const evs = ["pointerdown", "keydown"] as const;
    evs.forEach((e) => window.addEventListener(e, onActive, { passive: true }));
    document.addEventListener("visibilitychange", onVis);
    return () => {
      closed = true;
      clearTimeout(timer);
      evs.forEach((e) => window.removeEventListener(e, onActive));
      document.removeEventListener("visibilitychange", onVis);
      ws.current?.close();
    };
  }, []);

  const on = useCallback((fn: Listener) => {
    listeners.current.add(fn);
    return () => void listeners.current.delete(fn);
  }, []);
  const value = useMemo<LiveCtx>(
    () => ({ connected, isLeader: !connected || !leader || leader === DEVICE_ID, on }),
    [connected, leader, on],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
