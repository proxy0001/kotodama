# 03 · 技術架構

> 狀態：Draft v0.1 ・ 2026-11-30

---

## 1. 總覽

```
 ┌──────────── 手機 / 桌面瀏覽器 (PWA) ────────────┐
 │ React + assistant-ui + Tailwind/shadcn          │
 │  ├ useChatRuntime ── SSE (AI SDK UI stream) ──┐ │
 │  ├ Toolkit: QuizCard, WordCard, ...           │ │
 │  ├ Web Speech: TTS(ja-JP) / STT(ja-JP)        │ │
 │  └ Service Worker (Workbox) 離線殼 + 卡片快取   │ │
 └───────────────────────────────────────────────┼─┘
                                                 │ HTTPS (同網域)
 ┌──────────── Cloudflare Worker（單一）──────────▼─┐
 │ Static Assets  ← 前端 build                      │
 │ Hono API                                        │
 │  ├ /api/auth       通行碼 → 簽章 cookie          │
 │  ├ /api/session    建立 Session、Planner         │
 │  ├ /api/chat       Claude 對話（串流 + tools）    │
 │  ├ /api/cards      卡片查詢/篩選                  │
 │  ├ /api/map        地圖/進度                     │
 │  └ /api/stt        (備援) Workers AI Whisper     │
 │ Learning Engine (純 TS，可單元測試)               │
 │  ├ planner.ts  ├ fsrs.ts  ├ grading.ts           │
 │ Cron: 每日 00:00 重算 due / 準備度                │
 └──┬───────────────┬──────────────────┬───────────┘
    │               │                  │
 ┌──▼───┐   ┌───────▼────────┐   ┌─────▼──────┐
 │  D1  │   │ AI Gateway     │   │ Workers AI │
 │SQLite│   │ (log/限流/監控)  │   │ (STT/TTS 備援)│
 └──────┘   └───────┬────────┘   └────────────┘
                    │
              ┌─────▼──────┐
              │ Claude API │ claude-opus-5-5
              └────────────┘
```

## 2. 技術選型

| 層 | 選擇 | 理由 |
|----|------|------|
| 語言 | TypeScript（全端） | 前後端共用 schema |
| 套件管理 | pnpm | 快、省空間 |
| 前端 | Vite + React 19 + Tailwind v4 + shadcn/ui | assistant-ui 原生支援 shadcn |
| Chat UI | `@assistant-ui/react` + `@assistant-ui/react-ai-sdk` | Tool UI、human-in-the-loop、dictation、speech |
| PWA | `vite-plugin-pwa`（Workbox） | manifest + SW 自動產生 |
| 日文輸入 | `wanakana` | 羅馬拼音 → 假名 |
| 後端 | Cloudflare Workers + **Hono** | 免費、輕量 |
| 開發 | `@cloudflare/vite-plugin` | 一個 `vite dev` 同時跑前端與 workerd |
| DB | **D1**（原生 SQL + `wrangler d1 migrations`） | 關聯式查詢適合卡片篩選；Time Travel 備份；表少不需要 ORM |
| Agent harness | **Vercel AI SDK 7**（`ai` + `@ai-sdk/anthropic`）：`streamText` + tools + `isStepCount` | 原生 UI message stream，assistant-ui `useChatRuntime` 直接吃；Anthropic provider 支援 effort / adaptive thinking / cacheControl / fallbacks |
| 課綱 | `content/n5/curriculum.json` 打包進 Worker | 靜態、版本控制；學習者狀態才進 D1 |
| 間隔重複 | `ts-fsrs` | FSRS 演算法，MIT |
| 驗證 | `zod` | tool schema / API 驗證共用 |
| 測試 | Vitest（引擎單元測試）+ `@cloudflare/vitest-pool-workers`（API）+ Playwright（關鍵流程 smoke） | |

### ADR-001：為什麼不用 Durable Objects / Cloudflare Agents SDK
單一使用者、對話是 request/response 串流，不需要 WebSocket 長連線或每人一個狀態物件。D1 查詢彈性較好（卡片多條件篩選）。**將來**做即時雙向語音或排程推播時再引入 DO。

### ADR-002：Harness 用 Vercel AI SDK 7（2026-11-30 修訂）
比較過：官方 Anthropic SDK 自寫迴圈、Cloudflare AIChatAgent / Think、Pi、Mastra、Claude Agent SDK、Managed Agents。
選 AI SDK 7 的理由：assistant-ui 原生吃它的 UI message stream（零轉接）；human-in-the-loop 工具（不寫 `execute`）+ `addResult` 開箱即用；`@ai-sdk/anthropic` 已支援我們要的 Claude 參數（`effort`、`thinking: adaptive`、`cacheControl`、`fallbacks: "default"`、web search）。
代價：改版頻繁 → 鎖版本；Claude 新功能要等 provider 跟上。**退路**：Worker 內改用官方 `@anthropic-ai/sdk` 自寫迴圈並輸出同樣的 UI stream，前端不變。
本地開發可設 `CLAUDE_MODEL=mock`（`src/worker/ai/mock.ts`，AI SDK `MockLanguageModelV4` 腳本化一整輪 session），不需 API key 就能測 UI 流程。

### ADR-003：語音先用瀏覽器內建
Web Speech API 免費、零延遲上傳；iOS PWA 若 STT 不穩，fallback 到 `/api/stt`（Workers AI Whisper，免費額度內）。不使用 assistant-ui Realtime Voice（內建 provider 為 OpenAI/Gemini，非 Claude，且需付費）。

### ADR-004：Google 登入 + 允許名單（2026-11-30 修訂）
- Worker 內自行實作 Google OIDC（authorization code + PKCE + state），不引入套件。`/api/auth/google/start` → Google → `/api/auth/google/callback`。
- id_token 直接取自 Google token endpoint（TLS + client secret），驗 `iss`、`aud`、`exp`、`email_verified`；email 必須在 `ALLOWED_EMAILS`（逗號分隔）內。
- 成功後發 HMAC 簽章的 HttpOnly session cookie（180 天，內含 email/name/picture）。每次請求都重驗允許名單 → 改 `ALLOWED_EMAILS` 即可撤銷。
- Secrets：`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`ALLOWED_EMAILS`、`SESSION_SECRET`。
- 未設定 Google 時（本機 / mock）退回 `APP_PASSCODE` 通行碼；設定 Google 後通行碼自動停用。

---

## 3. 專案結構

```
kotodama/
├─ docs/                      # SDD 規格
├─ content/
│  ├─ sources/                # 原始資料（vocab csv、kanji json、自編文法/藍圖/關係邊）
│  └─ n5/curriculum.json      # build 產物：units、items(L3)、edges(L2)、blueprint(L1)
├─ scripts/build-content.mjs  # sources → curriculum.json
├─ migrations/                # D1 schema
├─ src/
│  ├─ shared/                 # types、zod schemas（tool I/O）、curriculum 載入
│  ├─ worker/
│  │  ├─ index.ts             # Hono：auth、session、chat、cards、map、profile
│  │  ├─ engine/              # outcome 矩陣、FSRS、planner、readiness（純函式、有測試）
│  │  ├─ knowledge.ts         # L1/L2/L3 導航（kb_outline / kb_node / session 注入）
│  │  ├─ grading.ts           # 作答判分、任務計算、寫 attempts/states/cards
│  │  ├─ db.ts
│  │  └─ ai/                  # prompt、tools、chat（streamText）、mock
│  └─ client/                 # React + assistant-ui
│     ├─ components/Learn.tsx # Thread、Composer、tool 對應
│     ├─ components/tools/    # QuizCard、Teaching/Flow/Task cards
│     ├─ components/cards/    # 卡片頁
│     └─ lib/                 # api、speech（Web Speech）、jp（振假名）、prefs
├─ tests/                     # vitest：engine、grading
└─ .github/workflows/ci.yml   # check → migrate → deploy
```

## 4. 資料模型（D1）

> 實際 schema 以 `migrations/0001_init.sql` 為準（課綱不入庫；新增 `kb_edges_learned`、`usage`、`login_attempts`；messages 以 session 為單位存 UIMessage[]）。

```sql
-- 課綱
units(id TEXT PK, ord INT, title TEXT, description TEXT)
items(id TEXT PK, unit_id TEXT, type TEXT,         -- kana|kanji|vocab|grammar|skill
      jp TEXT, reading TEXT, meaning_zh TEXT,
      data JSON, prereqs JSON, ord INT)

-- 學習者狀態
item_states(item_id TEXT PK, status TEXT, mastery REAL,
      stability REAL, difficulty REAL, due_at INT, reps INT, lapses INT,
      last_confidence TEXT, last_seen_at INT, skills_seen JSON)
learner_profile(id INT PK CHECK(id=1), daily_minutes INT, furigana_mode TEXT,
      voice_mode INT, tts_rate REAL, exam_date TEXT, priority_unit TEXT)
learner_notes(id TEXT PK, kind TEXT, content TEXT, item_ids JSON,
      created_at INT, updated_at INT, active INT)

-- Session 與對話
sessions(id TEXT PK, started_at INT, ended_at INT, plan JSON,
      tasks JSON, summary TEXT, origin TEXT)     -- origin: daily|cards_review
messages(id TEXT PK, session_id TEXT, role TEXT, parts JSON, created_at INT)

-- 題目與作答
questions(id TEXT PK, session_id TEXT, format TEXT, skill TEXT,
      item_ids JSON, payload JSON, answer JSON, flagged INT, created_at INT)
attempts(id TEXT PK, question_id TEXT, response JSON, correct INT,
      confidence TEXT, outcome TEXT,             -- known|inferred|guessed|wrong|confident_wrong|unknown
      latency_ms INT, created_at INT)

-- 卡片
cards(id TEXT PK, kind TEXT,                       -- question|concept|qa
      question_id TEXT NULL, session_id TEXT, title TEXT, front JSON, back JSON,
      skill TEXT, unit_id TEXT, last_outcome TEXT, tags JSON,
      created_at INT, last_reviewed_at INT)
CREATE INDEX cards_filter ON cards(skill, last_outcome, created_at);
```

預估容量：一天 1 Session ≈ 30 messages + 15 questions + 20 cards ≈ 100 KB → 一年 < 50 MB，遠低於 500 MB。

---

## 5. API

| Method | Path | 說明 |
|--------|------|------|
| GET | `/api/auth/config` | 可用的登入方式 |
| GET | `/api/auth/google/start` → `/callback` | Google 登入 |
| POST | `/api/auth/login` | 通行碼（僅未設定 Google 時） |
| POST | `/api/auth/logout` | 登出 |
| POST | `/api/session` | 建立今日 Session（或回傳進行中的）→ `{ session_id, plan, opening_messages }` |
| POST | `/api/chat` | assistant-ui 傳 `{ session_id, messages }` → SSE 串流 |
| GET | `/api/sessions/:id/messages` | 恢復對話 |
| GET | `/api/cards?skill=&outcome=&from=&to=&unit=&q=&cursor=` | 卡片列表 |
| POST | `/api/cards/review` | `{ card_ids }` → 建立 cards_review Session |
| POST | `/api/questions/:id/flag` | 回報題目問題 |
| GET | `/api/map` | 地圖、各單元 mastery、準備度 |
| PATCH | `/api/profile` | 設定 |
| POST | `/api/stt` | 音訊 → 文字（備援） |

### 5.1 AI 主動開場怎麼做
前端進入學習頁 → `POST /api/session` → 若今天沒有 Session，Worker 跑 Planner，並**由伺服器先送一個隱藏的「開始」user turn** 給 Claude，回應串流到前端。使用者看到的是 AI 先開口。

### 5.2 `/api/chat` 流程
```
1. 驗 cookie → 載入 session.plan、learner snapshot
2. 若最後一則是 human tool 結果（作答）：
     grading.ts 判分 → 寫 attempts、更新 item_states(FSRS)、upsert card
     → 用「伺服器判分結果」取代前端送來的 tool result 內容
3. 組 Claude 請求：
     system = [固定角色 (cache)] + [課綱摘要 (cache)]
     messages = 歷史 + mid-conversation system（plan/snapshot，只在開場加一次）
     tools = 全部工具（strict schema）
4. client.messages.stream(...) → 轉 UI message stream → 回前端
5. 遇到 backend/資料工具（lookup_items、complete_task、end_session…）→ Worker 執行 → 續跑
   遇到 human/display 工具 → 串流結束，等前端 addResult
6. 存 messages；display/題目工具同時產生 cards
```

---

## 6. 前端重點

- **Runtime**：`useChatRuntime({ api: "/api/chat", sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls, adapters: { speech: JaSpeechAdapter, dictation: JaDictationAdapter } })`
- **自訂 speech adapter**：包 `speechSynthesis`，設定 `lang="ja-JP"`、選日文 voice、`rate=0.8`；只朗讀日文片段（tool 結構化資料中的 `jp` 欄位）。
- **Display tools 自動完成**：display 類工具在 render 時立即 `addResult({shown:true})`，讓 AI 可以連續出多張卡。
- **振假名**：`<Ruby jp="公園" reading="こうえん" />`；依 `furigana_mode` + item_states 決定是否顯示。
- **觸覺 / 動效**：Framer Motion（或 CSS transitions，若 bundle 太大）。

## 7. PWA
- `manifest.webmanifest`：name、icons（192/512/maskable）、`display: standalone`、`theme_color #1F3A5F`、`lang: zh-TW`。
- SW：App shell precache；`/api/cards` 用 StaleWhileRevalidate；`/api/chat` NetworkOnly。
- iOS：`apple-touch-icon`、`apple-mobile-web-app-capable`、safe-area insets。

## 8. 安全
- Secrets 只放 Worker secrets / GitHub secrets，不進 repo。
- `/api/*` 全部要 session cookie（Google 允許名單）；通行碼模式登入 5 次失敗鎖 15 分鐘。
- **花費保護**：每日 Claude 呼叫上限（`DAILY_TURN_LIMIT`，預設 150 回合），超過回 429 並在 UI 顯示「今天的額度用完了」；Anthropic Console 另設月度 spend limit；AI Gateway 開 rate limit。
- CSP：只允許自身網域 + Google Fonts。

## 9. 成本估算（每天 1 次 12 分鐘 Session）

假設：一次 Session ≈ 15 個 Claude 回合；每回合輸入 ~10k tokens（其中 ~6k 命中快取）、輸出 ~1.2k tokens（含 thinking）。

| 模型 | 單價 (in / out / cache read，每百萬 tokens) | 每次 Session | 每月（30 次） |
|------|-------------------------------------------|-------------|--------------|
| **Claude Opus 5.5（預設）** | $4 / $20 / $0.20 | ≈ $0.6 | ≈ **$18** |
| Claude Sonnet 5.5 | $2 / $10 / $0.10 | ≈ $0.3 | ≈ $9 |
| Claude Haiku 5.5 | $0.10 / $0.50 | ≈ $0.02 | ≈ $0.5 |

Cloudflare 部分：免費方案內，$0。
模型可隨時用 `CLAUDE_MODEL` 環境變數切換；要不要換成較便宜的模型由你決定（Opus 教學品質最好，Haiku 便宜很多但出題/講解品質需實測）。上線後用 AI Gateway 看實際用量再調整。
