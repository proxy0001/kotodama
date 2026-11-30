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
 Workers AI Whisper（STT 備援，ADR-003）・（未實作）AI Gateway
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

### ADR-003：語音辨識 = 瀏覽器內建優先，錄音轉文字備援（2026-11-30 修訂）
- 先用 Web Speech API（免費、即時顯示）。以下情況改走備援：瀏覽器沒有 API、iPhone 主畫面 App（standalone 模式下 Safari 不提供語音辨識服務）、或辨識回報 `service-not-allowed` / `network` / `language-not-supported`。
- 備援：`getUserMedia` + `MediaRecorder` 錄音（點一下開始、再點一下結束，最長 20 秒）→ `POST /api/stt` → Workers AI `@cf/openai/whisper-large-v3-turbo`（同一個 Cloudflare 帳號，免費額度內；不另外接服務，符合「精簡」原則）。
- 權限被拒（`not-allowed`）不換備援，直接告訴使用者去哪裡開權限。
- 不使用 assistant-ui Realtime Voice（內建 provider 為 OpenAI/Gemini，非 Claude，且需付費）。

### ADR-004：Google 登入 + 允許名單（2026-11-30 修訂）
- Worker 內自行實作 Google OIDC（authorization code + PKCE + state），不引入套件。`/api/auth/google/start` → Google → `/api/auth/google/callback`。
- id_token 直接取自 Google token endpoint（TLS + client secret），驗 `iss`、`aud`、`exp`、`email_verified`；email 必須在 `ALLOWED_EMAILS`（逗號分隔）內。
- 成功後發 HMAC 簽章的 HttpOnly session cookie（180 天，內含 email/name/picture）。每次請求都重驗允許名單 → 改 `ALLOWED_EMAILS` 即可撤銷。
- Secrets：`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`ALLOWED_EMAILS`、`SESSION_SECRET`。
- 未設定 Google 時（本機 / mock）退回 `APP_PASSCODE` 通行碼；設定 Google 後通行碼自動停用。

### ADR-007：多裝置即時同步 = Durable Objects + WebSocket（2026-11-30，修訂 ADR-001）
- 每個使用者一個 Durable Object `UserHub`（`idFromName(userId)`），該使用者所有開著的裝置用 WebSocket 連上 `GET /api/live`（同一個 cookie 驗證）。用 **Hibernation API**（`ctx.acceptWebSocket`）：沒訊息時 DO 休眠不計費。SQLite 後端的 DO 在免費方案可用。
- 資料仍以 D1 為準；DO 只負責「通知」，不存對話。Worker 在寫入後呼叫 `UserHub` 廣播事件：
  `message`（新增/更新的一則訊息，含 session_id）、`busy` / `idle`（AI 回覆中/結束）、`session`（開了新的一輪或收尾）、`profile`（設定變更）。事件帶來源裝置 id，來源裝置自己忽略。
- 前端收到 `message` → 依 id 合併進對話；`session` → 重新載入目前的一輪；斷線重連或從背景回來 → 重抓最新一頁補齊。
- **主動引導只由一台裝置負責**：裝置回報「可見 + 最近互動時間」給 DO，DO 選出 leader（可見且最近互動的那台）並廣播；只有 leader 送 `⟨繼續引導⟩`/`⟨學生沒回應⟩`/`⟨學生回來了⟩`。連不上 DO 時各自運作（退回單機行為）。
- 同一題兩台同時作答：伺服器只採用第一個作答（mergeIncoming 只填還沒有作答的題目）。
- 為什麼不用輪詢：要「AI 回覆中」這種即時狀態，且輪詢在多裝置下請求數高；DO 是 Cloudflare 原生、休眠不計費，不需另接服務。

### ADR-005：多使用者（2026-11-30）
- 使用者 id = Google email（小寫）。允許名單本來就以 email 判斷，不另外發 id；cookie 已含 email。
- **所有學習者資料表都有 `user_id`**，每個查詢都帶 `user_id`（`db.ts` 的函式第一個參數就是 `userId`，不提供不帶 user 的查詢）。共用的只有課綱（打包在程式裡）與 `card_library`。
- 第一次登入：`users` 建一列、`learner_profile` 建預設值（`INSERT OR IGNORE`）。
- 每日 AI 回合上限改成每人計算（`usage(user_id, date)`）。
- 舊資料遷移：migration 0004 把既有資料標成 `user_id='__legacy__'`（repo 是公開的，不把 email 寫進 migration）；部署後由部署者執行一次性指令歸給自己（見 06）。

### ADR-006：連續對話與記憶（2026-11-30）
**決定**：沿用 Vercel AI SDK 官方的「伺服器端保存、前端只送最後一則」模式，記憶層自己在 D1 上做（02 §8）。
- 前端 `prepareSendMessagesRequest` 只送最新一則訊息；Worker 從 `chat_messages` 讀出本次 Session、合併、判分、存回。
- 合併 assistant 訊息時**只採用前端送來的作答結果（tool output）**，題目內容（含答案）一律用伺服器存的版本 → 前端無法竄改題目來改判分。
- 送給模型的內容由 `memory.ts` 組：凍結的長期記憶（session context）+ 本次 Session 的短期視窗（含摺疊摘要）。

**比較過的現成方案**：
| 方案 | 不採用的原因 |
|------|------------|
| Mem0 | 以向量相似度存取記憶，且需外部服務/向量庫；違反 07「不用純向量 RAG」，也多一個帳單 |
| Zep（Graphiti） | 時序知識圖譜很強，但是外部服務；我們的「概念網 + 學習者混淆邊」已經是結構化圖 |
| Letta | 完整的 agent runtime（自帶伺服器），跟 Workers + AI SDK 架構重疊 |
| Anthropic compaction（伺服器端摘要） | 綁 Claude、摘要不透明；我們要確定性、可測試的摘要，也要保留換供應商的可能（05 #15） |
| Cloudflare Agents SDK | 以 Durable Object 為單位保存對話，適合即時/長連線；我們是 request/response，D1 查詢彈性較好（ADR-001） |

**代價**：摘要品質受限於「能從結構化資料算出的東西」；若之後發現不夠，再在摺疊時加一次便宜模型摘要（仍存進 `sessions.compact`，可回放）。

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
│  │  ├─ db.ts                # D1 存取（全部以 userId 為第一參數）
│  │  ├─ memory.ts            # 短期視窗、摺疊摘要、Session 日誌（純函式、有測試）
│  │  ├─ cards.ts             # 卡片庫、卡片 upsert、標籤計算（純函式 + D1）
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

> 以 `migrations/*.sql` 為準。課綱不入庫（打包在程式裡）。除了 `card_library` 與 `login_attempts`，每張表都有 `user_id`（ADR-005）。

```sql
users(id PK /*email*/, email, name, picture, created_at, last_seen_at)

-- 學習者狀態（每人）
item_states(user_id, item_id, status, mastery, due_at, reps, lapses,
      last_outcome, last_seen_at, skills_seen JSON, fsrs JSON)  PK(user_id,item_id)
learner_profile(user_id PK, daily_minutes, furigana_mode, voice_mode, tts_rate,
      priority_unit, start_level, exam_date)                    -- 01 §7.5
learner_notes(id PK, user_id, kind, content, item_ids JSON, source, created_at, active)
kb_edges_learned(id PK, user_id, from_id, rel, to_id, note, created_at)  UNIQUE(user_id,from_id,rel,to_id)

-- Session 與連續對話（每人）
sessions(id PK, user_id, date, origin, plan JSON, started_at, ended_at, summary,
      digest /*學習日誌 02 §2.3*/, teaching_plan /*AI 目前的教學計畫 02 §9*/, compact /*摺疊摘要*/, compact_upto /*第一個仍送原文的位置 = seq*10000+part 索引*/)
chat_messages(seq INTEGER PK AUTOINCREMENT, id UNIQUE, user_id, session_id,
      role, parts JSON, created_at)            -- 一則一列；畫面依 seq 分頁

-- 作答（tool call id 當 PK，重送不會重複記）
attempts(id PK, user_id, session_id, kind, format, skill, purpose, item_ids JSON,
      payload JSON, response JSON, correct, confidence, outcome, graded JSON, created_at)

-- 卡片
card_library(id PK, kind, key, title, item_ids JSON, content JSON, created_at, updated_at)
      UNIQUE(kind,key)  -- 共用的教學內容；key = 課綱 item id，或標題正規化
cards(id PK, user_id, kind, library_id, qa_key, session_id, title, skill, item_ids JSON,
      tags JSON, last_outcome, front JSON, back JSON, flagged, created_at, updated_at, seen_count)
      UNIQUE(user_id,library_id)、UNIQUE(user_id,qa_key)   -- 不重複
      -- kind: question|concept|qa

-- 營運
usage(user_id, date, turns)  PK(user_id,date)  -- 每人每日回合數
login_attempts(ip PK, fails, locked_until)     -- 通行碼模式防暴力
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
| GET | `/api/me` | 目前登入者（第一次呼叫時建立帳號與預設設定） |
| POST | `/api/session` | `{ extra? }` → 確保有「目前的 Session」（今天沒有就跑 Planner 建立；`extra` = 已完成後再來一輪）→ `{ session, needs_opening }` |
| GET | `/api/thread?before=<seq>&limit=` | 連續對話分頁（新→舊取一頁，回傳時依時間排）→ `{ messages, sessions, next_before }`；每則訊息的 `metadata` 帶 `session_id`、`seq` |
| POST | `/api/chat/:sessionId` | 前端只送 `{ message }`（最新一則）→ UI message stream（ADR-006） |
| GET | `/api/cards?kind=&skill=&outcome=&from=&to=&tag=&q=&cursor=` | 卡片列表（60 張一頁） |
| POST | `/api/cards/review` | `{ card_ids }` → 建立 cards_review Session |
| POST | `/api/cards/:id/flag` | 回報這題有問題 |
| GET | `/api/map` | 地圖、各單元 mastery、準備度 |
| GET / PATCH | `/api/profile` | 學習者設定（01 §7.5）；PATCH 用 `profilePatchSchema` 驗證，未知欄位或錯的值回 400 |
| GET | `/api/known` | 已學會的 item（前端決定振假名） |
| GET（WebSocket） | `/api/live?device=` | 多裝置同步：接上使用者的 `UserHub`，收 `message` / `busy` / `idle` / `session` / `profile` / `leader` 事件；送 `presence`（可見、最近互動）（ADR-007） |
| POST | `/api/stt?lang=ja\|zh` | 錄音（≤ 1 MB）→ Workers AI Whisper → `{ text }`；計入每日回合上限 |

### 5.1 AI 主動開場怎麼做
前端進入學習頁 → 先 `GET /api/thread` 載入最近的對話 → `POST /api/session` → 若今天沒有 Session，Worker 先把上一個 Session 的日誌補齊，再跑 Planner 並凍結 AI context（含長期記憶）。`needs_opening` 為真時，前端在同一條對話裡自動送出一個隱藏的控制訊息 `START_TOKEN`（`⟨開始⟩`，`src/shared/types.ts`），Claude 收到就用 `show_today_plan` 開場。控制訊息（`⟨` 開頭）不顯示、不成卡。使用者看到的是 AI 先開口。同一機制也用在主動引導（01 §4.8）：`CONTINUE_TOKEN`（`⟨繼續引導⟩`，AI 沒留問題時立刻補一次）、`NUDGE_TOKEN`（`⟨學生沒回應⟩`，閒置 60 秒，連續最多 2 次）與 `RETURN_TOKEN`（`⟨學生回來了⟩`，離開 ≥ 10 分鐘），計時與次數限制在前端 `useProactive`。

### 5.2 `/api/chat/:sessionId` 流程
```
1. 驗 cookie → userId；Session 必須屬於這個人；每人每日回合數 +1，超過 DAILY_TURN_LIMIT → 429
2. 收到 { message }：user 訊息 → 新增一列；assistant 訊息 → 找到伺服器存的那則，只把作答結果
   （human tool 的 output）合併進去（題目內容以伺服器為準）
3. 讀出本次 Session 的訊息 → grading.gradeMessages：判分、寫 attempts、更新 item_states(FSRS)、
   upsert 題目卡；用伺服器判分結果（graded）取代 tool output（第一次判分後凍結）
4. memory.buildModelWindow：濾掉失敗回合的空訊息、沒作答就被跳過的工具呼叫補上 `{ skipped: true }`（closeDangling，否則 Claude 會拒絕整個請求）→ 本次 Session 超過 40 步就把舊的摺疊成摘要
   （存 sessions.compact，下次沿用）→ 送給模型的 = [摺疊摘要] + 最近的原文
5. streamText（Vercel AI SDK 7）：instructions = [TEACHER_PROMPT (cache)] + [session context (cache，
   建立 session 時凍結，含長期記憶)]；tools；stopWhen = isStepCount(10)
6. toUIMessageStream → 前端；onEnd 把新產生的 assistant 訊息存進 chat_messages；學生自由提問 → upsert 問答卡
     串流中斷時產生到一半的工具呼叫（`input-streaming`）不存；前端每張卡片各有 ErrorBoundary，一張卡壞掉不會讓整頁空白
7. 前端作答後 sendAutomaticallyWhen 自動送下一輪（只在 human tool 有結果時，避免迴圈）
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
- SW（`vite.config.ts`）：頁面（index.html）**不 precache**，導覽一律 NetworkFirst（有網路就是最新部署，重新整理一次就換新版；離線用上次的副本）；JS/CSS 等帶 hash 的檔案 precache；`/api/cards` 用 NetworkFirst（最近 50 個回應）；Google Fonts CacheFirst；其他 `/api/*` 不快取。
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
