import { OUTCOME_LABEL, type Outcome } from "../../../shared/types";

export function TodayPlan({ args, result }: { args: { message_zh?: string }; result?: any }) {
  return (
    <div className="animate-in my-2 rounded-2xl bg-ink p-5 text-paper shadow-sm">
      <div className="text-xs opacity-70">今天</div>
      <p className="mt-1 text-[17px] leading-relaxed">{args.message_zh}</p>
      {result && (
        <div className="mt-4 flex gap-3 text-sm">
          <Stat n={`${result.minutes}`} label="分鐘" />
          {result.mode === "cards_review" ? (
            <Stat n={result.scope} label="複習" />
          ) : (
            <>
              <Stat n={result.review} label="複習" />
              <Stat n={result.new} label="新挑戰" />
            </>
          )}
        </div>
      )}
    </div>
  );
}
const Stat = ({ n, label }: { n: string | number; label: string }) => (
  <div className="rounded-xl bg-paper/10 px-3 py-2">
    <div className="text-xl font-medium">{n}</div>
    <div className="text-xs opacity-70">{label}</div>
  </div>
);

type Entry = { item_id: string; label: string; outcome?: Outcome; done?: boolean };

export function ProbeResult({ result }: { result?: { known: Entry[]; inferred: Entry[]; tasks: Entry[] } }) {
  if (!result) return null;
  return (
    <div className="animate-in my-2 rounded-2xl border border-line bg-card p-4 shadow-sm">
      <div className="mb-3 text-xs text-muted">試探結果</div>
      <div className="grid grid-cols-3 gap-2 text-center">
        <Col title="會了" icon="✅" items={result.known} />
        <Col title="推論對" icon="🧠" items={result.inferred} />
        <Col title="今天搞懂" icon="🎯" items={result.tasks} accent />
      </div>
    </div>
  );
}
function Col({ title, icon, items, accent }: { title: string; icon: string; items: Entry[]; accent?: boolean }) {
  return (
    <div className={`rounded-xl p-2 ${accent ? "bg-shu/10" : "bg-paper"}`}>
      <div className="text-lg">{icon}</div>
      <div className={`text-xs ${accent ? "text-shu" : "text-muted"}`}>{title}</div>
      <div className="mt-1 text-2xl font-medium">{items.length}</div>
      <ul className="jp mt-1 space-y-0.5 text-[13px]">
        {items.slice(0, 5).map((e) => (
          <li key={e.item_id} className="truncate" title={e.outcome ? OUTCOME_LABEL[e.outcome] : ""}>
            {e.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function SessionSummary({ args, result }: { args: { summary_zh?: string }; result?: any }) {
  const next = result?.next_review_at ? new Date(result.next_review_at) : null;
  return (
    <div className="animate-in my-2 rounded-2xl border border-good/40 bg-good/5 p-5 shadow-sm">
      <div className="text-xs text-good">今天完成</div>
      <p className="mt-1 text-[17px]">{args.summary_zh}</p>
      {result && (
        <>
          {result.mastered?.length > 0 && (
            <div className="jp mt-3 flex flex-wrap gap-1.5">
              {result.mastered.map((m: string) => (
                <span key={m} className="rounded-full bg-good/15 px-2.5 py-1 text-sm text-good">
                  ✔ {m}
                </span>
              ))}
            </div>
          )}
          <div className="mt-3 text-sm text-muted">
            作答 {result.answered} 題 ・ 新增 {result.cards} 張卡片
            {next && ` ・ 下次複習 ${next.toLocaleDateString("zh-TW", { month: "numeric", day: "numeric" })}`}
          </div>
        </>
      )}
      <p className="mt-4 text-center text-lg">今天到這裡，去休息吧 🍵</p>
    </div>
  );
}

/** Thin sticky bar of today's tasks, derived from the latest graded output */
export function TaskBar({ tasks, total }: { tasks: { label: string }[]; total: number }) {
  if (!total) return null;
  const done = total - tasks.length;
  return (
    <div className="flex items-center gap-2 text-xs text-muted">
      <span>今日任務</span>
      <span className="flex gap-1">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`size-2 rounded-full ${i < done ? "bg-good" : "bg-line"}`} />
        ))}
      </span>
      {tasks[0] && <span className="jp truncate">下一個：{tasks[0].label}</span>}
    </div>
  );
}
