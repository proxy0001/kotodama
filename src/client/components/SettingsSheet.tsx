import type { User } from "../../shared/types";
import { api } from "../lib/api";
import { usePrefs } from "../lib/prefs";
import { Sheet } from "./Sheet";

/** learner settings (docs/01 §7.5) */
export function SettingsSheet({ me, onClose }: { me: User; onClose: () => void }) {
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
      <Opt
        label="我的程度"
        value={prefs.start_level}
        options={[["auto", "讓 AI 測"], ["zero", "完全零基礎"], ["kana", "已會假名"]]}
        onChange={(v) => update({ start_level: v })}
      />
      <div className="mb-4">
        <div className="mb-1.5 text-sm text-muted">考試日期</div>
        <div className="flex items-center gap-2">
          <input
            type="date"
            value={prefs.exam_date ?? ""}
            onChange={(e) => update({ exam_date: e.target.value || null })}
            className="rounded-full border border-line bg-card px-3 py-1.5 text-sm"
          />
          {prefs.exam_date ? (
            <button type="button" onClick={() => update({ exam_date: null })} className="rounded-full border border-line px-3 py-1.5 text-sm">
              清除
            </button>
          ) : (
            <span className="text-sm text-muted">未設定</span>
          )}
        </div>
      </div>
      <p className="-mt-2 mb-4 text-xs text-muted">程度、考試日期、時間的變更從下一次學習開始生效。</p>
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
