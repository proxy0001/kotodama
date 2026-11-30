import { z } from "zod";

export type ItemType = "kana" | "kanji" | "vocab" | "grammar";

export interface Item {
  id: string;
  type: ItemType;
  unit: string | null;
  jp: string;
  reading: string;
  meaning: string;
  data?: Record<string, unknown>;
  ord: number;
}

export interface Unit {
  id: string;
  ord: number;
  title: string;
  description: string;
}

/** 沈伯洋分類：作答時自評的把握度 */
export const CONFIDENCES = ["sure", "inferred", "guess", "unknown"] as const;
export type Confidence = (typeof CONFIDENCES)[number];

/** 對錯 × 把握度 → 結果 */
export type Outcome = "known" | "inferred" | "guessed" | "confident_wrong" | "wrong" | "unknown";

export const SKILLS = ["kana", "moji", "goi", "bunpou", "dokkai", "choukai", "speak", "write"] as const;
export type Skill = (typeof SKILLS)[number];

export const FORMATS = [
  "K0", // 假名
  "V1", // 漢字讀法
  "V2", // 表記
  "V3", // 文脈規定
  "V4", // 同義改寫
  "G1", // 文法形式
  "G2", // 句子重組（★）
  "G3", // 文章文法
  "R1", // 短文理解
  "R2", // 資訊檢索
  "L1", // 課題/重點理解
  "L3", // 發話表現
  "L4", // 即時應答
] as const;
export type Format = (typeof FORMATS)[number];

export const FORMAT_SKILL: Record<Format | "S1" | "W1", Skill> = {
  K0: "kana",
  V1: "moji",
  V2: "moji",
  V3: "goi",
  V4: "goi",
  G1: "bunpou",
  G2: "bunpou",
  G3: "bunpou",
  R1: "dokkai",
  R2: "dokkai",
  L1: "choukai",
  L3: "choukai",
  L4: "choukai",
  S1: "speak",
  W1: "write",
};

export const SKILL_LABEL: Record<Skill, string> = {
  kana: "假名",
  moji: "文字",
  goi: "語彙",
  bunpou: "文法",
  dokkai: "讀解",
  choukai: "聽解",
  speak: "口說",
  write: "書寫",
};

export const OUTCOME_LABEL: Record<Outcome, string> = {
  known: "會了",
  inferred: "推論對",
  guessed: "猜對",
  confident_wrong: "自信答錯",
  wrong: "答錯",
  unknown: "不知道",
};

/** 一段日文，可附讀音（振假名）與底線（題目焦點） */
export const segSchema = z.object({
  t: z.string().describe("text"),
  r: z.string().optional().describe("hiragana reading for kanji in t (furigana); omit for kana"),
  u: z.boolean().optional().describe("underline this segment (question focus)"),
});
export type Seg = z.infer<typeof segSchema>;

export const exampleSchema = z.object({
  jp: z.array(segSchema).describe("example sentence as segments with furigana"),
  zh: z.string().describe("Traditional Chinese translation"),
});
export type Example = z.infer<typeof exampleSchema>;

export const quizInputSchema = z.object({
  format: z.enum(FORMATS),
  purpose: z.enum(["probe", "check", "recall", "review"]).describe(
    "probe=試探題(before teaching); check=教完後的確認題; recall=間隔重複突然考你; review=卡片複習",
  ),
  item_ids: z.array(z.string()).min(1).max(3).describe("curriculum item ids this question tests"),
  instruction_zh: z.string().describe("一句話題目指示，例如「選出劃線字的讀音」"),
  mondai: z.string().optional().describe("exam section label as on the real N5 paper, e.g. もんだい１ (from the spec)"),
  instruction_jp: z
    .string()
    .optional()
    .describe("the real-exam style Japanese direction from the spec (instruction_jp). Use it for exam-format questions so they look like the actual N5 test"),
  passage: z.array(segSchema).optional().describe("reading passage / notice (R1, R2, G3)"),
  audio_jp: z
    .string()
    .optional()
    .describe("Japanese text to be played by TTS for listening formats (L*). Use 「A：」「B：」 for speakers. Not shown by default."),
  stem: z.array(segSchema).describe("the question sentence. For G1/V3 use 「＿＿」 for the blank. For G2 use 「＿＿ ＿＿ ★ ＿＿」"),
  choices: z.array(z.string()).min(3).max(4).describe("options. For G2 these are the 4 blocks to arrange"),
  answer_index: z.number().int().min(0).max(3).describe("index of the correct choice. For G2: index of the block at the ★ position"),
  answer_order: z.array(z.number().int()).optional().describe("G2 only: correct order of the block indexes"),
  explanation_zh: z.string().describe("one-line explanation, shown only after answering (check/recall/review)"),
});
export type QuizInput = z.infer<typeof quizInputSchema>;

export const quizResultSchema = z.object({
  choice: z.number().int().nullable(),
  order: z.array(z.number().int()).optional(),
  confidence: z.enum(CONFIDENCES),
  latency_ms: z.number().optional(),
});
export type QuizResult = z.infer<typeof quizResultSchema>;

export const speakInputSchema = z.object({
  item_ids: z.array(z.string()).min(1).max(3),
  prompt_zh: z.string().describe("what to say / situation, in Chinese"),
  target: z.array(segSchema).describe("model answer sentence with furigana"),
  mode: z.enum(["shadow", "respond"]).describe("shadow=跟讀 target; respond=依情境自己說"),
});
export type SpeakInput = z.infer<typeof speakInputSchema>;

export const writeInputSchema = z.object({
  item_ids: z.array(z.string()).min(1).max(3),
  prompt_zh: z.string().describe("e.g. 「用平假名寫出：學生」"),
  accept: z.array(z.string()).min(1).describe("acceptable answers (kana or kanji)"),
});
export type WriteInput = z.infer<typeof writeInputSchema>;

/** open question: the student answers by voice or typing; the AI judges and may call log_practice (02 §5.3) */
export const askOpenInputSchema = z.object({
  prompt_zh: z.string().describe("the question, in Traditional Chinese, e.g. 「用 あります 說一句你房間裡有什麼」"),
  jp: z.array(segSchema).optional().describe("optional Japanese the question is about (shown with furigana, playable)"),
  answer_mode: z.enum(["speak", "write", "either"]).describe("speak = mainly by voice, write = typing, either"),
  item_ids: z.array(z.string()).max(3).describe("curriculum items this practises (use [] if none)"),
  hint_zh: z.string().optional(),
});
export const playAudioInputSchema = z.object({
  jp: z.array(segSchema).describe("Japanese to play (1–2 short sentences); script hidden until the student asks"),
  zh: z.string().optional().describe("translation shown with the script"),
});
/** the AI thinks before it leads (docs/02 §9): written before tackling each gap, invisible to the student */
export const teachingPlanSchema = z.object({
  concept_zh: z.string().describe("the concept to teach next, e.g. 「數字的讀法與音變（三百 = さんびゃく）」"),
  item_ids: z.array(z.string()).max(6).describe("curriculum items this plan targets"),
  evidence_zh: z.string().describe("why: what the student's answers showed (which question, what they chose, confidence)"),
  next_question: z.object({
    form: z.enum(["quiz", "listen", "speak", "write", "open", "chat"]),
    idea_zh: z.string().describe("the exact question you will ask next"),
    why_zh: z.string().describe("what this question will reveal or make them notice"),
  }),
  teach_points_zh: z.array(z.string()).max(3).describe("the core rule(s), short"),
  examples: z.array(z.string()).max(3).describe("Japanese example sentences you plan to use"),
  extend_to: z
    .array(z.object({ item_id: z.string().optional(), idea_zh: z.string() }))
    .max(3)
    .describe("related points to extend into after it clicks (families / extends / contrast edges), e.g. 三 → 一〜十、三百"),
  check_zh: z.string().describe("how you'll confirm it stuck — in a different form than the first question"),
});
export type TeachingPlan = z.infer<typeof teachingPlanSchema>;

export const logPracticeInputSchema = z.object({
  item_ids: z.array(z.string()).min(1).max(3),
  skill: z.enum(SKILLS),
  result: z.enum(["correct", "partial", "wrong"]),
  prompt_zh: z.string().describe("what was asked"),
  answer: z.string().describe("what the student said or wrote"),
  better: z.string().optional().describe("a model answer / correction"),
});

/** Result the server hands back to the model (and UI) after grading */
export interface GradedResult {
  correct: boolean;
  outcome: Outcome;
  correct_answer: string;
  your_answer: string;
  needs_teaching: boolean;
  tasks_remaining: { item_id: string; label: string }[];
  note?: string;
}

export interface SessionPlan {
  date: string;
  mode: "normal" | "n5_diagnostic" | "kana_placement" | "cards_review";
  /** today's agenda (scope + priority, not a script): the AI picks order and form */
  probe: { item_id: string; format: Format; skill?: Skill; reason: "due" | "weak" | "new" | "scope" }[];
  recall: { item_id: string; format: Format }[];
  focus_unit: string | null;
  minutes: number;
  days_to_exam?: number | null;
  /** frozen AI session context (built once at session creation, prompt-cache friendly) */
  context?: string;
}

// ---------- conversation control ----------
/** hidden user turn that makes the AI open the session (docs/03 §5.1) */
export const START_TOKEN = "⟨開始⟩";
/** proactive guidance (docs/01 §4.8): the student went quiet / came back */
export const NUDGE_TOKEN = "⟨學生沒回應⟩";
/** the AI's turn left nothing to respond to → make it ask the next question right away (01 §4.8) */
export const CONTINUE_TOKEN = "⟨繼續引導⟩";
export const RETURN_TOKEN = "⟨學生回來了⟩";
export const PROACTIVE = { idleMs: 60_000, maxNudges: 2, awayMs: 10 * 60_000 } as const;
/** control turns start with ⟨ — never shown, never turned into Q&A cards */
export const isControlText = (text: string) => text.startsWith("⟨");
/** tools the student answers in the UI; at most one per turn (CLAUDE.md) */
export const HUMAN_TOOLS = ["present_quiz", "speak_task", "write_task", "ask_open"] as const;

// ---------- chat errors (docs/01 §7.6) ----------
/** what the student sees when an AI turn fails; the worker picks one, the client shows it as-is */
export const CHAT_ERRORS = {
  credit: { text: "AI 額度用完了：Anthropic 帳號需要儲值（console.anthropic.com → Plans & Billing）。儲值後重新整理這頁就好。", retryable: false },
  auth: { text: "AI 金鑰無效或未設定：請檢查 Cloudflare 上的 ANTHROPIC_API_KEY。", retryable: false },
  daily_limit: { text: "今天的 AI 使用次數已達上限，明天再來吧！可以先去翻翻卡片。", retryable: false },
  rate_limit: { text: "請求太頻繁了，等一分鐘再試。", retryable: true },
  overloaded: { text: "AI 服務暫時忙線，稍後再試。", retryable: true },
  unknown: { text: "連線不穩，請再試一次。", retryable: true },
} as const;
export type ChatErrorCode = keyof typeof CHAT_ERRORS;
/** client: show a retry button unless the server said it's pointless */
export const isRetryableChatError = (text: string | undefined) =>
  !Object.values(CHAT_ERRORS).some((e) => !e.retryable && e.text === text);

// ---------- multi-device live sync (docs/03 ADR-007) ----------
export type LiveEvent =
  | { kind: "message"; session_id: string; message: { id: string; role: string; parts: unknown[]; metadata?: unknown } }
  | { kind: "busy"; session_id: string }
  | { kind: "idle"; session_id: string }
  | { kind: "session"; session_id: string }
  | { kind: "profile" }
  | { kind: "leader"; device: string }
  | { kind: "pong" };

// ---------- learner settings (docs/01 §7.5) ----------
export type StartLevel = "auto" | "zero" | "kana";
/** exam within this many days (inclusive) → cram mode (docs/02 §4.2) */
export const CRAM_DAYS = 14;

export const profilePatchSchema = z
  .object({
    daily_minutes: z.number().int().min(3).max(60),
    furigana_mode: z.enum(["all", "unlearned", "none"]),
    voice_mode: z.union([z.literal(0), z.literal(1)]),
    tts_rate: z.number().min(0.5).max(1.5),
    priority_unit: z.string().max(10).nullable(),
    start_level: z.enum(["auto", "zero", "kana"]),
    exam_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  })
  .partial()
  .strict();
export type Profile = Required<z.infer<typeof profilePatchSchema>>;

/** whole days from `date` to `examDate` (both YYYY-MM-DD); null if unset, invalid or past */
export function daysToExam(date: string, examDate?: string | null): number | null {
  if (!examDate || !/^\d{4}-\d{2}-\d{2}$/.test(examDate)) return null;
  const d = Math.round((Date.parse(examDate) - Date.parse(date)) / 86400_000);
  return Number.isFinite(d) && d >= 0 ? d : null;
}

export interface CardRow {
  id: string;
  kind: "question" | "concept" | "qa";
  session_id: string;
  title: string;
  skill: Skill | null;
  item_ids: string[];
  last_outcome: Outcome | null;
  front: unknown;
  back: unknown;
  created_at: number;
}

// ---------- API shapes shared by worker & client ----------
export interface User {
  email: string;
  name?: string;
  picture?: string;
}

export interface MapView {
  readiness: number; // 0..1
  estimated_score: number; // /180
  units: { id: string; title: string; description: string; progress: number; seen: number; total: number }[];
  pools: { type: ItemType; label: string; progress: number; seen: number; total: number }[];
}
