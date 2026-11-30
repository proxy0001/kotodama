import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { useAISDKRuntime } from "@assistant-ui/react-ai-sdk";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, isToolUIPart, type UIMessage } from "ai";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { CHAT_ERRORS, HUMAN_TOOLS, isControlText, isRetryableChatError, START_TOKEN } from "../../shared/types";
import { api, DEVICE_ID, type PublicSession } from "../lib/api";
import { useLive } from "../lib/live";
import { MicIcon } from "../lib/jp";
import { usePrefs } from "../lib/prefs";
import { sttSupported } from "../lib/speech";
import { useMic } from "../lib/useMic";
import { useProactive } from "../lib/useProactive";
import { QuizCard } from "./tools/QuizCard";
import { ProbeResult, SessionSummary, TaskBar, TodayPlan } from "./tools/FlowCards";
import { ErrorBoundary } from "./ErrorBoundary";
import { AskOpen, PlayAudio, SpeakTask, WriteTask } from "./tools/TaskCards";
import { GrammarCard, KanjiCard, TableCard, WordCard } from "./tools/TeachingCards";

const HUMAN = new Set<string>(HUMAN_TOOLS);
const PAGE = 40;

/** auto-continue only after the student answered a human tool (never loops on server tools) */
function shouldContinue({ messages }: { messages: UIMessage[] }) {
  const m = messages[messages.length - 1];
  if (!m || m.role !== "assistant") return false;
  const lastStart = m.parts.reduce((li, p, i) => (p.type === "step-start" ? i : li), -1);
  const tools = m.parts.slice(lastStart + 1).filter(isToolUIPart);
  return (
    tools.some((p) => HUMAN.has(p.type.slice(5))) &&
    tools.every((p) => p.state === "output-available" || p.state === "output-error")
  );
}

type ThreadPage = { messages: UIMessage[]; sessions: PublicSession[]; next_before: number | null };
type Current = { session: PublicSession; needs_opening: boolean };
type Loaded = Current & { page: ThreadPage };

/** one continuous conversation per user; each study round is a dated segment of it (docs/01 §4.7) */
export function Learn() {
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState("");

  const load = (extra = false) =>
    api<Current>("/api/session", { method: "POST", body: JSON.stringify({ extra }) })
      .then(async (cur) => setData({ ...cur, page: await api<ThreadPage>(`/api/thread?limit=${PAGE}`) }))
      .catch((e) => setErr(String(e.message ?? e)));

  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return; // StrictMode runs effects twice; never open two rounds
    loaded.current = true;
    load();
  }, []);

  if (err) return <Center>連線失敗：{err}</Center>;
  if (!data) return <Center>…</Center>;
  return <ChatSession key={data.session.id} {...data} onExtra={() => load(true)} onReload={() => load(false)} />;
}

const Center = ({ children }: { children: React.ReactNode }) => (
  <div className="grid h-full place-items-center p-6 text-muted">{children}</div>
);

interface ThreadInfo {
  current: string;
  sessions: Map<string, PublicSession>;
}
const ThreadCtx = createContext<ThreadInfo>({ current: "", sessions: new Map() });
/** which study round a message belongs to: server messages carry it in metadata; fresh ones are the current round */
const sessionOfMsg = (m: any, current: string): string => m?.metadata?.custom?.session_id ?? current;
/** true when this message belongs to an earlier study round (its open questions have expired) */
const useIsPast = () => {
  const t = useContext(ThreadCtx);
  const sid = useAuiState((s: any) => sessionOfMsg(s.message, t.current));
  return sid !== t.current;
};

/** insert or replace by id (messages arriving from the user's other devices) */
function upsertMsg(list: UIMessage[], m: UIMessage): UIMessage[] {
  const i = list.findIndex((x) => x.id === m.id);
  if (i < 0) return [...list, m];
  const next = [...list];
  next[i] = m;
  return next;
}

function ChatSession({ session, needs_opening, page, onExtra, onReload }: Loaded & { onExtra: () => void; onReload: () => void }) {
  const chat = useChat<UIMessage>({
    id: `thread-${session.id}`,
    messages: page.messages,
    sendAutomaticallyWhen: shouldContinue,
    transport: useMemo(
      () =>
        new DefaultChatTransport({
          api: `/api/chat/${session.id}`,
          headers: { "x-device-id": DEVICE_ID },
          // the server keeps the history; send only the newest message (docs/03 ADR-006)
          prepareSendMessagesRequest: ({ messages, trigger }) => ({ body: { message: messages[messages.length - 1], trigger } }),
        }),
      [session.id],
    ),
  });
  const runtime = useAISDKRuntime(chat);
  const live = useLive();
  const [remoteBusy, setRemoteBusy] = useState(false);
  // the user's other devices (docs/01 §4.7, 03 ADR-007)
  useEffect(
    () =>
      live.on((e) => {
        if (e.kind === "message") {
          if (e.session_id === session.id) chat.setMessages((cur) => upsertMsg(cur, e.message as UIMessage));
          else onReload(); // a newer round started elsewhere
        } else if (e.kind === "busy" || e.kind === "idle") {
          if (e.session_id === session.id) setRemoteBusy(e.kind === "busy");
        } else if (e.kind === "session" && e.session_id !== session.id) onReload();
      }),
    [live.on, session.id],
  );
  // after a reconnect, catch up on whatever happened while we were offline
  const wasConnected = useRef(live.connected);
  useEffect(() => {
    if (live.connected && !wasConnected.current)
      api<ThreadPage>(`/api/thread?limit=${PAGE}`)
        .then((p) => chat.setMessages((cur) => p.messages.reduce(upsertMsg, cur)))
        .catch(() => {});
    wasConnected.current = live.connected;
  }, [live.connected]);
  const endedNow = session.ended || chat.messages.some((m) => m.role === "assistant" && ((m.metadata as any)?.session_id ?? session.id) === session.id && m.parts.some((p: any) => p.type === "tool-end_session"));
  // only one device leads (nudges / follow-ups), and never while another device is talking to the AI
  useProactive(chat as any, session.id, session.ended, live.isLeader && !remoteBusy);
  const [sessions, setSessions] = useState(() => new Map([...page.sessions, session].map((s) => [s.id, s])));
  const [before, setBefore] = useState(page.next_before);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const info = useMemo<ThreadInfo>(() => ({ current: session.id, sessions }), [sessions, session.id]);

  const loadOlder = async () => {
    if (!before || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await api<ThreadPage>(`/api/thread?before=${before}&limit=${PAGE}`);
      chat.setMessages((cur) => [...older.messages.filter((m) => !cur.some((c) => c.id === m.id)), ...cur]);
      setSessions((m) => new Map([...m, ...older.sessions.map((s) => [s.id, s] as const)]));
      setBefore(older.next_before);
    } finally {
      setLoadingOlder(false);
    }
  };

  const started = useRef(false);
  useEffect(() => {
    if (needs_opening && !started.current) {
      started.current = true;
      runtime.thread.append({ role: "user", content: [{ type: "text", text: START_TOKEN }] });
    }
  }, []);

  return (
    <ThreadCtx.Provider value={info}>
      <AssistantRuntimeProvider runtime={runtime}>
        <Thread ended={endedNow} remoteBusy={remoteBusy} onExtra={onExtra} hasOlder={!!before} loadingOlder={loadingOlder} onOlder={loadOlder} />
      </AssistantRuntimeProvider>
    </ThreadCtx.Provider>
  );
}

function Thread({
  ended,
  remoteBusy,
  onExtra,
  hasOlder,
  loadingOlder,
  onOlder,
}: {
  ended: boolean;
  remoteBusy: boolean;
  onExtra: () => void;
  hasOlder: boolean;
  loadingOlder: boolean;
  onOlder: () => void;
}) {
  const viewport = useRef<HTMLDivElement>(null);
  // scrolling to the top pulls in the previous page (like a messaging app)
  const onScroll = () => {
    if (hasOlder && !loadingOlder && (viewport.current?.scrollTop ?? 1) < 80) onOlder();
  };
  return (
    <ThreadPrimitive.Root className="flex h-full flex-col">
      <Progress />
      <ThreadPrimitive.Viewport ref={viewport} onScroll={onScroll} className="flex-1 overflow-y-auto px-4 pb-4">
        <div className="mx-auto max-w-[720px]">
          {hasOlder && (
            <div className="py-3 text-center">
              <button type="button" onClick={onOlder} className="text-xs text-muted">
                {loadingOlder ? "載入中…" : "載入更早的對話"}
              </button>
            </div>
          )}
          <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
          <ThreadPrimitive.If running>
            <Thinking />
          </ThreadPrimitive.If>
          {remoteBusy && <Thinking />}
          {ended && <DoneToday onExtra={onExtra} />}
        </div>
      </ThreadPrimitive.Viewport>
      <Composer />
    </ThreadPrimitive.Root>
  );
}

const WEEK = ["日", "一", "二", "三", "四", "五", "六"];
/** "── 11/30（一）今日學習 ──" above the first message of every study round */
function SessionDivider() {
  const t = useContext(ThreadCtx);
  // "" when this message continues the previous one's round, otherwise its session id (a stable string for the selector)
  const sid = useAuiState((s: any) => {
    const msgs = s.thread.messages as any[];
    const i = msgs.findIndex((m) => m.id === s.message.id);
    const mine = sessionOfMsg(s.message, t.current);
    return i > 0 && sessionOfMsg(msgs[i - 1], t.current) === mine ? "" : mine;
  }) as string;
  if (!sid) return null;
  const s = t.sessions.get(sid);
  if (!s) return null;
  const d = new Date(`${s.date}T00:00:00`);
  const label = `${d.getMonth() + 1}/${d.getDate()}（${WEEK[d.getDay()]}）${s.origin === "cards_review" ? "卡片複習" : "今日學習"}`;
  return (
    <div className="my-5 flex items-center gap-3 text-xs text-muted" role="separator">
      <span className="h-px flex-1 bg-line" />
      {label}
      <span className="h-px flex-1 bg-line" />
    </div>
  );
}

function Progress() {
  const t = useContext(ThreadCtx);
  // tasks from the latest graded tool output of the current round only
  // selector must return a stable reference (the part's result object itself)
  const res = useAuiState((s: any) => {
    const msgs = s.thread.messages as any[];
    for (let i = msgs.length - 1; i >= 0; i--) {
      if (sessionOfMsg(msgs[i], t.current) !== t.current) break;
      const parts = msgs[i].content ?? [];
      for (let j = parts.length - 1; j >= 0; j--) {
        const p = parts[j];
        if (p.type === "tool-call" && p.toolName === "show_probe_result" && p.result) return p.result;
        if (p.type === "tool-call" && p.result?.graded?.tasks_remaining?.length) return p.result;
      }
    }
    return null;
  }) as any;
  const [total, setTotal] = useState(0);
  const tasks: { label: string }[] = res?.graded?.tasks_remaining ?? res?.tasks?.filter((t: any) => !t.done) ?? [];
  useEffect(() => {
    if (res?.tasks) setTotal(res.tasks.length);
    else if (tasks.length > total) setTotal(tasks.length);
  }, [res]);
  if (!total) return null;
  return (
    <div className="border-b border-line bg-paper/90 px-4 py-2 backdrop-blur">
      <div className="mx-auto max-w-[720px]">
        <TaskBar tasks={tasks} total={total} />
      </div>
    </div>
  );
}

const Thinking = () => (
  <div className="my-3 flex gap-1 pl-1">
    {[0, 1, 2].map((i) => (
      <span key={i} className="size-1.5 animate-bounce rounded-full bg-muted" style={{ animationDelay: `${i * 120}ms` }} />
    ))}
  </div>
);

function DoneToday({ onExtra }: { onExtra: () => void }) {
  return (
    <div className="my-6 text-center text-sm text-muted">
      <p>今天的份已經完成 ✔</p>
      <button type="button" onClick={onExtra} className="mt-2 rounded-full border border-line px-4 py-1.5">
        加練 5 分鐘
      </button>
    </div>
  );
}

function UserMessage() {
  const text = useAuiState((s: any) =>
    (s.message.content as any[])
      .filter((p) => p.type === "text")
      .map((p) => p.text)
      .join(""),
  );
  return (
    <>
      <SessionDivider />
      {text && !isControlText(text) && (
        <MessagePrimitive.Root className="my-3 flex justify-end">
          <div className="max-w-[80%] rounded-2xl rounded-br-md bg-ink px-4 py-2 text-paper">
            <MessagePrimitive.Parts />
          </div>
        </MessagePrimitive.Root>
      )}
    </>
  );
}

type TP = ToolCallMessagePartProps<any, any>;
/**
 * A question left unanswered in an earlier round can't be answered any more (it would be graded on the wrong day).
 * "Answered" means the server graded it: when a new round starts the runtime marks dangling calls as cancelled,
 * which gives them a result without `graded`.
 */
function Answerable({ p, children }: { p: TP; children: React.ReactNode }) {
  const past = useIsPast();
  const r = p.result as any;
  if (past && !(r?.graded || typeof r?.text === "string")) return <div className="my-2 rounded-xl border border-dashed border-line px-3 py-2 text-sm text-muted">這題已過期（上次沒作答）</div>;
  return <>{children}</>;
}
/** a card pulled from the library: render it with the matching teaching card */
function SavedCard({ p }: { p: TP }) {
  const r = p.result as { shown?: boolean; tool?: string; content?: any } | undefined;
  if (!r?.shown) return null;
  if (r.tool === "show_word_card") return <WordCard args={r.content} />;
  if (r.tool === "show_kanji_card") return <KanjiCard args={r.content} />;
  if (r.tool === "show_grammar_card") return <GrammarCard args={r.content} />;
  if (r.tool === "show_table") return <TableCard args={r.content} />;
  return null;
}
const rawTools = {
  present_quiz: (p: TP) => (
    <Answerable p={p}>
      <QuizCard args={p.args} result={p.result} status={p.status} addResult={p.addResult} />
    </Answerable>
  ),
  speak_task: (p: TP) => (
    <Answerable p={p}>
      <SpeakTask args={p.args} result={p.result} status={p.status} addResult={p.addResult} />
    </Answerable>
  ),
  write_task: (p: TP) => (
    <Answerable p={p}>
      <WriteTask args={p.args} result={p.result} status={p.status} addResult={p.addResult} />
    </Answerable>
  ),
  ask_open: (p: TP) => (
    <Answerable p={p}>
      <AskOpen args={p.args} result={p.result} status={p.status} addResult={p.addResult} />
    </Answerable>
  ),
  play_audio: (p: TP) => <PlayAudio args={p.args} />,
  show_today_plan: (p: TP) => <TodayPlan args={p.args} result={p.result} />,
  show_probe_result: (p: TP) => <ProbeResult result={p.result} />,
  show_word_card: (p: TP) => <WordCard args={p.args} />,
  show_kanji_card: (p: TP) => <KanjiCard args={p.args} />,
  show_grammar_card: (p: TP) => <GrammarCard args={p.args} />,
  show_table: (p: TP) => <TableCard args={p.args} />,
  show_saved_card: (p: TP) => <SavedCard p={p} />,
  end_session: (p: TP) => <SessionSummary args={p.args} result={p.result} />,
};
/** every tool card renders inside its own error boundary */
const tools = Object.fromEntries(
  Object.entries(rawTools).map(([name, render]) => [
    name,
    (p: TP) => (
      <ErrorBoundary key={p.toolCallId}>
        {render(p)}
      </ErrorBoundary>
    ),
  ]),
) as typeof rawTools;

const Text = ({ text }: { text: string }) => <p className="whitespace-pre-wrap text-[16px] leading-relaxed">{text}</p>;

function AssistantMessage() {
  return (
    <>
      <SessionDivider />
      <MessagePrimitive.Root className="my-3">
      <MessagePrimitive.Parts
        components={{
          Text,
          Reasoning: () => null,
          tools: { by_name: tools, Fallback: () => null },
        }}
      />
      <MessagePrimitive.Error>
        <ChatError />
      </MessagePrimitive.Error>
      </MessagePrimitive.Root>
    </>
  );
}

/** failed AI turn: show the server's reason as-is (docs/01 §7.6); retry only when it can help */
function ChatError() {
  const text = useAuiState((s: any) => {
    const st = s.message.status;
    if (st?.type !== "incomplete" || st.reason !== "error") return undefined;
    const e = st.error;
    return typeof e === "string" ? e : typeof e?.message === "string" ? e.message : undefined;
  }) as string | undefined;
  // server text is one of CHAT_ERRORS; anything else (e.g. a raw network error) gets the generic line
  const known = Object.values(CHAT_ERRORS).some((e) => e.text === text);
  const shown = known ? text : CHAT_ERRORS.unknown.text;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-2 rounded-xl border border-shu/30 bg-shu/5 px-3 py-2 text-sm text-shu" role="alert">
      <span className="min-w-0 flex-1">{shown}</span>
      {isRetryableChatError(shown) && (
        <ActionBarPrimitive.Reload className="shrink-0 rounded-full border border-shu/40 px-3 py-1 text-xs">再試一次</ActionBarPrimitive.Reload>
      )}
    </div>
  );
}

function Composer() {
  const { prefs, update } = usePrefs();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [lang, setLang] = useState<"zh-TW" | "ja-JP">("zh-TW");
  const zh = useMic("zh-TW");
  const ja = useMic("ja-JP");
  const mic = lang === "zh-TW" ? zh : ja;
  const insert = (t: string) => {
    const el = inputRef.current;
    if (!el) return;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(el, (el.value ? el.value + " " : "") + t);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return (
    <ComposerPrimitive.Root className="safe-b border-t border-line bg-card px-3 pt-2">
      <div className="mx-auto flex max-w-[720px] items-end gap-2">
        <button
          type="button"
          title="語音模式：自動朗讀日文"
          onClick={() => update({ voice_mode: prefs.voice_mode ? 0 : 1 })}
          className={`mb-1 grid size-10 shrink-0 place-items-center rounded-full ${prefs.voice_mode ? "bg-ink text-paper" : "bg-paper text-muted"}`}
        >
          🎧
        </button>
        <ComposerPrimitive.Input
          ref={inputRef}
          rows={1}
          placeholder="有問題隨時問我…"
          className="max-h-32 min-h-10 flex-1 resize-none rounded-2xl border border-line bg-paper px-4 py-2 text-[16px] outline-none focus:border-ink-soft"
        />
        {sttSupported() && (
          <>
            <button
              type="button"
              onClick={() => setLang((l) => (l === "zh-TW" ? "ja-JP" : "zh-TW"))}
              disabled={mic.busy}
              title="語音輸入的語言"
              className="mb-1 grid size-10 shrink-0 place-items-center rounded-full bg-paper text-sm text-muted"
            >
              {lang === "zh-TW" ? "中" : "日"}
            </button>
            <button
              type="button"
              onClick={() => mic.toggle(insert)}
              disabled={mic.state === "working"}
              title={mic.label || "點一下開始說，再點一下結束"}
              aria-label="語音輸入"
              className={`mb-1 grid size-10 shrink-0 place-items-center rounded-full ${mic.busy ? "bg-shu text-paper" : "bg-paper text-muted"}`}
            >
              <MicIcon />
            </button>
          </>
        )}
        <ComposerPrimitive.Send className="mb-1 grid size-10 shrink-0 place-items-center rounded-full bg-ink text-paper disabled:opacity-30">
          ↑
        </ComposerPrimitive.Send>
      </div>
      {(mic.label || mic.err) && (
        <p className={`mx-auto max-w-[720px] px-1 pb-1 text-xs ${mic.err ? "text-shu" : "text-muted"}`}>{mic.err || mic.label}</p>
      )}
    </ComposerPrimitive.Root>
  );
}
