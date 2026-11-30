import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  type ToolCallMessagePartProps,
} from "@assistant-ui/react";
import { useChatRuntime } from "@assistant-ui/react-ai-sdk";
import { DefaultChatTransport, isToolUIPart, type UIMessage } from "ai";
import { useEffect, useMemo, useRef, useState } from "react";
import { CHAT_ERRORS, HUMAN_TOOLS, isControlText, isRetryableChatError, START_TOKEN } from "../../shared/types";
import { api, type PublicSession } from "../lib/api";
import { MicIcon } from "../lib/jp";
import { usePrefs } from "../lib/prefs";
import { listen, sttSupported, stopSpeaking } from "../lib/speech";
import { QuizCard } from "./tools/QuizCard";
import { ProbeResult, SessionSummary, TaskBar, TodayPlan } from "./tools/FlowCards";
import { SpeakTask, WriteTask } from "./tools/TaskCards";
import { GrammarCard, KanjiCard, TableCard, WordCard } from "./tools/TeachingCards";

const HUMAN = new Set<string>(HUMAN_TOOLS);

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

type Loaded = { session: PublicSession; messages: UIMessage[] };

export function Learn({ pending, onConsumed }: { pending: Loaded | null; onConsumed: () => void }) {
  const [data, setData] = useState<Loaded | null>(null);
  const [err, setErr] = useState("");

  const load = (extra = false) =>
    api<Loaded>("/api/session", { method: "POST", body: JSON.stringify({ extra }) })
      .then(setData)
      .catch((e) => setErr(String(e.message ?? e)));

  useEffect(() => {
    if (pending) {
      setData(pending);
      onConsumed();
    } else if (!data) load();
  }, [pending]);

  if (err) return <Center>連線失敗：{err}</Center>;
  if (!data) return <Center>…</Center>;
  return <ChatSession key={data.session.id} {...data} onExtra={() => load(true)} />;
}

const Center = ({ children }: { children: React.ReactNode }) => (
  <div className="grid h-full place-items-center p-6 text-muted">{children}</div>
);

function ChatSession({ session, messages, onExtra }: Loaded & { onExtra: () => void }) {
  const runtime = useChatRuntime({
    id: session.id,
    messages,
    transport: useMemo(() => new DefaultChatTransport({ api: `/api/chat/${session.id}` }), [session.id]),
    sendAutomaticallyWhen: shouldContinue,
  });
  const started = useRef(false);
  useEffect(() => {
    if (!started.current && messages.length === 0) {
      started.current = true;
      runtime.thread.append({ role: "user", content: [{ type: "text", text: START_TOKEN }] });
    }
  }, []);

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread ended={session.ended} onExtra={onExtra} />
    </AssistantRuntimeProvider>
  );
}

function Thread({ ended, onExtra }: { ended: boolean; onExtra: () => void }) {
  return (
    <ThreadPrimitive.Root className="flex h-full flex-col">
      <Progress />
      <ThreadPrimitive.Viewport className="flex-1 overflow-y-auto px-4 pb-4">
        <div className="mx-auto max-w-[720px]">
          <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage }} />
          <ThreadPrimitive.If running>
            <Thinking />
          </ThreadPrimitive.If>
          {ended && <DoneToday onExtra={onExtra} />}
        </div>
      </ThreadPrimitive.Viewport>
      <Composer />
    </ThreadPrimitive.Root>
  );
}

function Progress() {
  // tasks from the latest graded tool output
  // selector must return a stable reference (the part's result object itself)
  const res = useAuiState((s: any) => {
    const msgs = s.thread.messages as any[];
    for (let i = msgs.length - 1; i >= 0; i--) {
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
  if (!text || isControlText(text)) return null;
  return (
    <MessagePrimitive.Root className="my-3 flex justify-end">
      <div className="max-w-[80%] rounded-2xl rounded-br-md bg-ink px-4 py-2 text-paper">
        <MessagePrimitive.Parts />
      </div>
    </MessagePrimitive.Root>
  );
}

type TP = ToolCallMessagePartProps<any, any>;
const tools = {
  present_quiz: (p: TP) => <QuizCard args={p.args} result={p.result} status={p.status} addResult={p.addResult} />,
  speak_task: (p: TP) => <SpeakTask args={p.args} result={p.result} status={p.status} addResult={p.addResult} />,
  write_task: (p: TP) => <WriteTask args={p.args} result={p.result} status={p.status} addResult={p.addResult} />,
  show_today_plan: (p: TP) => <TodayPlan args={p.args} result={p.result} />,
  show_probe_result: (p: TP) => <ProbeResult result={p.result} />,
  show_word_card: (p: TP) => <WordCard args={p.args} />,
  show_kanji_card: (p: TP) => <KanjiCard args={p.args} />,
  show_grammar_card: (p: TP) => <GrammarCard args={p.args} />,
  show_table: (p: TP) => <TableCard args={p.args} />,
  end_session: (p: TP) => <SessionSummary args={p.args} result={p.result} />,
};

const Text = ({ text }: { text: string }) => <p className="whitespace-pre-wrap text-[16px] leading-relaxed">{text}</p>;

function AssistantMessage() {
  return (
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
  const [listening, setListening] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const dictate = async (lang: string) => {
    if (!sttSupported()) return;
    stopSpeaking();
    setListening(true);
    try {
      const t = await listen({ lang });
      if (t && inputRef.current) {
        const el = inputRef.current;
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
        setter.call(el, (el.value ? el.value + " " : "") + t);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
    } finally {
      setListening(false);
    }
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
          <button
            type="button"
            onClick={() => dictate("zh-TW")}
            onContextMenu={(e) => {
              e.preventDefault();
              dictate("ja-JP");
            }}
            title="點一下說中文；長按說日文"
            className={`mb-1 grid size-10 shrink-0 place-items-center rounded-full ${listening ? "bg-shu text-paper" : "bg-paper text-muted"}`}
          >
            <MicIcon />
          </button>
        )}
        <ComposerPrimitive.Send className="mb-1 grid size-10 shrink-0 place-items-center rounded-full bg-ink text-paper disabled:opacity-30">
          ↑
        </ComposerPrimitive.Send>
      </div>
    </ComposerPrimitive.Root>
  );
}
