# 03 · 技術架構

> 狀態：v0.2（與程式同步）・ 2026-11-30
> 標「（未實作）」的是規劃中、程式還沒有的部分，待辦見 05。

---

## 1. 總覽

```
 ┌──────────── 手機 / 桌面瀏覽器 (PWA) ────────────┐
 │ React 19 + assistant-ui + Tailwind v4           │
 │  ├ useChatRuntime ── AI SDK UI message stream ┐ │
 │  ├ Tool UI: QuizCard, WordCard, ...           │ │
 │  ├ Web Speech: TTS(ja-JP) / STT(ja-JP)        │ │
 │  └ Service Worker (Workbox) 離線殼 + 卡片快取   │ │
 └───────────────────────────────────────────────┼─┘
                                                 │ HTTPS (同網域)
 ┌──────────── Cloudflare Worker（單一）──────────▼─┐
 │ Static Assets  ← 前端 build                      │
 │ Hono API                                        │
 │  ├ /api/auth       Google 登入 → 簽章 cookie     │
 │  ├ /api/session    建立 Session、Planner         │
 │  ├ /api/chat/:id   Claude 對話（串流 + tools）    │
 │  ├ /api/cards      卡片查詢/篩選                  │
 │  ├ /api/map        地圖/進度                     │
 │  └ /api/profile    學習者設定                    │
 │ Learning Engine (純 TS，可單元測試)               │
 │  └ engine/: outcome · srs(FSRS) · planner · readiness │
 │ grading.ts（確定性判分）・ knowledge.ts（kb 工具）  │
 └──┬──────────────────────────┬───────────────────┘
    │                          │
 ┌──▼───┐               ┌──────▼─────┐
 │  D1  │               │ Claude API │ claude-haiku-5-5（CLAUDE_MODEL）
 │SQLite│               └────────────┘
 └──────┘
 （未實作）AI Gateway（用量/log）、Workers AI Whisper（STT 備援）
```

## 2. 技術選型

| 層 | 選擇 | 理由 |
|----|------|------|
| 語言 | TypeScript（全端） | 前後端共用 schema |
| 套件管理 | pnpm | 快、省空間 |
| 前端 | Vite + React 19 + Tailwind v4（primitives 自刻樣式，未用 shadcn） | assistant-ui primitives 無樣式，自己控制版面 |
| Chat UI | `@assistant-ui/react` + `@assistant-ui/react-ai-sdk` | Tool UI、human-in-the-loop、dictation、speech |
| PWA | `vite-plugin-pwa`（Workbox） | manifest + SW 自動產生 |
| 日文輸入 | `wanakana` | 羅馬拼音 → 假名 |
| 後端 | Cloudflare Workers + **Hono** | 免費、輕量 |
| 開發 | `@cloudflare/vite-plugin` | 一個 `vite dev` 同時跑前端與 workerd |
| DB | **D1**（原生 SQL + `wrangler d1 migrations`） | 關聯式查詢適合卡片篩選；Time Travel 備份；表少不需要 ORM |
| Agent harness | **Vercel AI SDK 7**（`ai` + `@ai-sdk/anthropic`）：`streamText` + tools + `isStepCount` | 原生 UI message stream，assistant-ui `useChatRuntime` 直接吃；Anthropic provider 支援 effort / adaptive thinking / cacheControl / fallbacks |
| 課綱 | `content/n5/curriculum.json` 打包進 Worker 與前端 | 靜態、版本控制；學習者狀態才進 D1 |
| 間隔重複 | `ts-fsrs` | FSRS 演算法，MIT |
| 驗證 | `zod` | tool schema / API 驗證共用 |
| 測試 | Vitest（engine、grading 單元測試）；API 測試與 Playwright smoke（未實作） | |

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
│  ├─ shared/                 # types、zod schemas（tool I/O、設定）、共用常數、curriculum 載入
│  ├─ worker/
│  │  ├─ index.ts             # Hono 路由：session、chat、cards、map、profile
│  │  ├─ auth.ts              # Google OIDC + 允許名單；通行碼 fallback
│  │  ├─ engine/              # outcome 矩陣、FSRS、planner、readiness（純函式、有測試）
│  │  ├─ knowledge.ts         # L1/L2/L3 導航（kb_outline / kb_node / session 注入）
│  │  ├─ grading.ts           # 作答判分、任務計算、寫 attempts/states/cards
│  │  ├─ db.ts                # D1 存取
│  │  └─ ai/                  # prompt、tools、chat（streamText）、mock
│  └─ client/                 # React + assistant-ui
│     ├─ App.tsx              # 登入判斷、外殼（header / tab / sheet）
│     ├─ components/          # Learn（Thread）、Login、MapSheet、SettingsSheet、Sheet
│     ├─ components/tools/    # QuizCard、Teaching/Flow/Task cards
│     ├─ components/cards/    # 卡片頁
│     └─ lib/                 # api、speech（Web Speech）、jp（振假名）、prefs（設定）
├─ tests/                     # vitest：engine、grading
└─ .github/workflows/ci.yml   # check → migrate → deploy
```

## 4. 資料模型（D1）

> 以 `migrations/*.sql` 為準。課綱不入庫（打包在程式裡），D1 只存學習者狀態與歷史。

```sql
-- 學習者狀態
item_states(item_id PK, status, mastery, due_at, reps, lapses,
      last_outcome, last_seen_at, skills_seen JSON, fsrs JSON)   -- fsrs = ts-fsrs Card
learner_profile(id=1, daily_minutes, furigana_mode, voice_mode, tts_rate,
      priority_unit, start_level, exam_date)    -- 01 §7.5；start_level: auto|zero|kana
learner_notes(id PK, kind, content, item_ids JSON, source, created_at, active)
      -- kind: misconception|preference|strength|fact
kb_edges_learned(id PK, from_id, rel, to_id, note, created_at)  -- rel: learner_confuses

-- Session 與對話
sessions(id PK, date, origin, plan JSON, started_at, ended_at, summary)
      -- origin: daily|cards_review；plan 內含凍結的 AI context
messages(session_id PK, data JSON, updated_at)  -- 整個 session 的 UIMessage[]

-- 作答（tool call id 當 PK，重送不會重複記）
attempts(id PK, session_id, kind, format, skill, purpose, item_ids JSON,
      payload JSON, response JSON, correct, confidence, outcome, graded JSON, created_at)
      -- kind: quiz|speak|write；outcome: known|inferred|guessed|wrong|confident_wrong|unknown

-- 卡片
cards(id PK, kind, session_id, title, skill, item_ids JSON, tags JSON,
      last_outcome, front JSON, back JSON, flagged, created_at)   -- kind: question|concept|qa

-- 營運
usage(date PK, turns)                           -- 每日回合數（花費上限）
login_attempts(ip PK, fails, locked_until)      -- 通行碼模式防暴力
```

預估容量：一天 1 Session ≈ 30 messages + 15 questions + 20 cards ≈ 100 KB → 一年 < 50 MB，遠低於 500 MB。

---

## 5. API

| Method | Path | 說明 |
|--------|------|------|
| GET | `/api/health` | 健康檢查（不需登入） |
| GET | `/api/auth/config` | 可用的登入方式 |
| GET | `/api/auth/google/start` → `/callback` | Google 登入 |
| POST | `/api/auth/login` | 通行碼（僅未設定 Google 時） |
| POST | `/api/auth/logout` | 登出 |
| GET | `/api/me` | 目前登入者 |
| POST | `/api/session` | `{ extra? }` → 今日 Session（沒有就跑 Planner 建立；`extra` = 已完成後再來一輪）→ `{ session, messages }` |
| GET | `/api/session/:id` | 恢復某個 Session 的對話 |
| POST | `/api/chat/:sessionId` | assistant-ui 傳 `{ messages }` → UI message stream |
| GET | `/api/cards?kind=&skill=&outcome=&from=&to=&tag=&q=&cursor=` | 卡片列表（60 張一頁） |
| POST | `/api/cards/review` | `{ card_ids }` → 建立 cards_review Session |
| POST | `/api/cards/:id/flag` | 回報這題有問題 |
| GET | `/api/map` | 地圖、各單元 mastery、準備度 |
| GET / PATCH | `/api/profile` | 學習者設定（01 §7.5）；PATCH 用 `profilePatchSchema` 驗證，未知欄位或錯的值回 400 |
| GET | `/api/known` | 已學會的 item（前端決定振假名） |
| POST | `/api/stt` | 音訊 → 文字（備援，未實作） |

### 5.1 AI 主動開場怎麼做
前端進入學習頁 → `POST /api/session` → 若今天沒有 Session，Worker 跑 Planner 並凍結 AI context。前端拿到空對話後，自動送出一個隱藏的控制訊息 `START_TOKEN`（`⟨開始⟩`，`src/shared/types.ts`），Claude 收到就用 `show_today_plan` 開場。控制訊息（`⟨` 開頭）不顯示、不成卡。使用者看到的是 AI 先開口。

### 5.2 `/api/chat/:sessionId` 流程
```
1. 驗 cookie；每日回合數 +1，超過 DAILY_TURN_LIMIT → 429
2. grading.gradeMessages：找出前端剛回答的 human tool（present_quiz / speak_task / write_task）
     → 依 tool input 的答案判分（不信任前端的對錯）→ 寫 attempts、更新 item_states(FSRS)、upsert card
     → 用伺服器判分結果（graded）取代 tool output；第一次判分後凍結，讓歷史 byte-stable
3. streamText（Vercel AI SDK 7）：
     instructions = [TEACHER_PROMPT (cache)] + [session context (cache，建立 session 時凍結)]
     messages = convertToModelMessages(歷史)
     tools = 顯示/後端/kb 工具（有 execute，同一回合內繼續）+ human 工具（沒有 execute，回合結束等作答）
     stopWhen = isStepCount(10)；effort / adaptive thinking / fallbacks: "default"
4. toUIMessageStream → 前端；onEnd 存 messages，若是學生自由提問 → 產生 Q&A 卡
     失敗的回合（沒有任何內容的 assistant 訊息）不存，送給 Claude 前也濾掉（`dropEmptyAssistant`），
     否則空內容會讓之後每一輪都被 Claude 拒絕
5. 前端作答後 sendAutomaticallyWhen 自動送下一輪（只在 human tool 有結果時，避免迴圈）
```

---

## 6. 前端重點

- **Runtime**：`useChatRuntime({ id, messages, transport: new DefaultChatTransport({ api: `/api/chat/${id}` }), sendAutomaticallyWhen: shouldContinue })`；`shouldContinue` 只在最後一步含 human tool 且都有結果時才自動送出。
- **語音**：`lib/speech.ts` 包 `speechSynthesis` / `SpeechRecognition`，`lang="ja-JP"`、選日文 voice、rate 依設定；只朗讀日文片段（tool 結構化資料中的日文欄位）。
- **Display tools**：在 Worker 端 `execute`（回傳 `{ shown: true }` 或伺服器計算的資料），同一回合可以連續出多張卡，不需前端回應。
- **振假名**：日文以 Seg（`{ t, r?, u? }`）結構傳遞，`lib/jp.tsx` 渲染 `<ruby>`；依 `furigana_mode` + `/api/known` 決定是否顯示。
- **觸覺 / 動效**：CSS transitions + `navigator.vibrate`，不引入動畫套件。

## 7. PWA
- `manifest.webmanifest`：name、icons（192/512/maskable）、`display: standalone`、`theme_color #1F3A5F`、`lang: zh-TW`。
- SW（`vite.config.ts`）：App shell precache；`/api/cards` 用 NetworkFirst（最近 50 個回應）；Google Fonts CacheFirst；其他 `/api/*` 不快取。
- iOS：`apple-touch-icon`、`apple-mobile-web-app-capable`、safe-area insets。

## 8. 安全
- Secrets 只放 Worker secrets / GitHub secrets，不進 repo。
- `/api/*` 全部要 session cookie（Google 允許名單）；通行碼模式登入 5 次失敗鎖 15 分鐘。
- **錯誤分類**（01 §7.6）：`src/worker/ai/errors.ts` 的 `classifyChatError`（純函式、有測試）把 Claude 錯誤分成 credit / auth / rate_limit / overloaded / unknown，轉成中文訊息放進串流的 `errorText`；前端用 `ErrorPrimitive.Message` 原樣顯示。串流前的錯誤（今日上限）直接回中文純文字 + 狀態碼。原始錯誤一律 `console.error` 留在 Workers log。
- **花費保護**：每日 Claude 呼叫上限（`DAILY_TURN_LIMIT`，預設 150 回合），超過回 429 與中文說明；Anthropic Console 另設月度 spend limit。（未實作）AI Gateway rate limit。
- （未實作）CSP：只允許自身網域 + Google Fonts。

## 9. 成本估算（每天 1 次 12 分鐘 Session）

假設：一次 Session ≈ 15 個 Claude 回合；每回合輸入 ~10k tokens（其中 ~6k 命中快取）、輸出 ~1.2k tokens（含 thinking）。

| 模型 | 單價 (in / out / cache read，每百萬 tokens) | 每次 Session | 每月（30 次） |
|------|-------------------------------------------|-------------|--------------|
| Claude Opus 5.5 | $4 / $20 / $0.20 | ≈ $0.6 | ≈ $18 |
| Claude Sonnet 5.5 | $2 / $10 / $0.10 | ≈ $0.3 | ≈ $9 |
| **Claude Haiku 5.5（預設）** | $0.10 / $0.50 / $0.01 | ≈ $0.02 | ≈ **$0.5** |

Cloudflare 部分：免費方案內，$0。
**預設 Haiku 5.5**（2026-11-30 決定：先求便宜，US$5 約可用 300 次；出題與講解品質實測後若不夠再升 Sonnet）。模型由 `wrangler.jsonc` 的 `CLAUDE_MODEL` 決定，改完 push 即生效；各模型支援功能的差異由 `src/worker/ai/models.ts` 自動處理，換模型不用改程式。

其他供應商（例：Gemini 免費版）：harness 是 Vercel AI SDK，可以接；需另寫 ADR 與切換機制，尚未做（05 待辦）。上線後看 Anthropic Console 的實際用量再調整。
