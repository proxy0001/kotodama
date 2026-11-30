import { useEffect, useState } from "react";
import { CRAM_DAYS, type MapView } from "../../shared/types";
import { api } from "../lib/api";
import { daysUntil, usePrefs } from "../lib/prefs";
import { Sheet } from "./Sheet";

/** header pill: N5 readiness, refreshed every minute */
export function MapPill({ onClick }: { onClick: () => void }) {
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

/** learning map (read-only, docs/01 §6) */
export function MapSheet({ onClose }: { onClose: () => void }) {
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
          {daysUntil(prefs.exam_date) !== null && (
            <div className="mb-3 rounded-xl bg-card px-3 py-2 text-sm">
              距離考試 <span className="text-lg font-medium text-shu">{daysUntil(prefs.exam_date)}</span> 天
              {daysUntil(prefs.exam_date)! <= CRAM_DAYS && <span className="ml-2 text-muted">・衝刺中，以複習為主</span>}
            </div>
          )}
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
