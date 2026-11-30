# 00 · 前期研究

> 狀態：Draft v0.1 ・ 2026-11-30
> 本文件記錄產品設計的依據。後續規格（01–05）若與此處衝突，以規格文件為準，並回頭更新本文件。

---

## 1. 沈伯洋的讀書方式（產品核心理念來源）

### 1.1 原始內容
2026-11-19 沈伯洋在直播中回答家長「學測怎麼準備」時分享的方法（多家媒體報導，見文末來源）：

| # | 原則 | 原文重點 |
|---|------|---------|
| 1 | **先寫考卷，再讀書** | 還沒讀課本、內容還不熟時就先作答，當作一次模擬考。與其從頭死背教材，不如先刷題。 |
| 2 | **用作答結果分類** | 作答後分辨：**完全不會**、**靠推論答對**、**猜對**。能靠推論答對的觀念代表已掌握，回頭看書可快速掃過；卡關的才放慢細讀。 |
| 3 | **痛點 = 今日任務** | 寫完考卷發現 5 個不懂的地方，當天目標就是把這 5 點弄懂。不追求讀書時數。 |
| 4 | **達標就休息** | 事先規劃當天清單，完成就安心休息。期待休息是前進的動力；長時間吸收不熟的內容容易疲乏。 |
| 5 | **（延伸評論）先推理再翻書** | 作家何穎怡評：讓教育回到啟發思考，培養檢驗證據與邏輯思辨能力。 |

### 1.2 轉譯成產品原則

| 沈伯洋原則 | 產品機制 | 對應規格 |
|-----------|---------|---------|
| 先考再讀 | 每次對話 **AI 先出 3–5 題「試探題」**，不先講課 | 01 §4.2 Probe |
| 不會 / 推論 / 猜對 | 每題作答附 **把握度**：`確定` `推論` `猜的`（不會可直接按「不知道」）。**猜對 = 不會** | 02 §3 信心矩陣 |
| 推論對的快速掃過 | 推論答對 → AI 只用一句話確認推理正確，不展開 | 02 §4 |
| 痛點 = 今日任務 | 試探結束顯示 **「今天搞懂這 N 點」任務卡**，接下來只處理這幾點 | 01 §4.3 |
| 達標就休息 | Session 有明確終點：任務清空 → 收尾卡 + 「今天到這裡，去休息吧」。**不鼓勵無限聊** | 01 §4.6 |
| 先推理再翻書 | 教學時 AI 先問「你覺得為什麼？」引導推理，再給解釋（蘇格拉底式） | 02 §4 |

> 補充觀點（學習科學佐證，非沈伯洋原話）：此方法與 **pretesting effect**（先測驗即使答錯也能提升後續學習）、**retrieval practice**（提取練習）、**metacognition**（區分知道/猜到）高度一致。再加上 **spaced repetition**（間隔重複）來處理「適時重複提醒」的需求。

### 1.3 關於使用者提供的 YouTube 連結
`https://youtu.be/9eLKs9AM4tU` 實際是 **「assistant-ui | AWS GenAI Loft Demo」**，是 assistant-ui 的展示影片，並非沈伯洋的影片。因此沈伯洋的方法以新聞報導為依據；assistant-ui 能力以官方文件為依據（§2）。

---

## 2. assistant-ui 能力盤點

assistant-ui 是 React 的 AI chat UI 元件庫（shadcn 風格、可完全客製）。與本產品相關的能力：

| 能力 | API | 本產品怎麼用 |
|------|-----|-------------|
| **Generative UI / Tool UI** | `defineToolkit({ tool: { type: "backend", render } })`（舊 API `makeAssistantToolUI` 已 deprecated） | AI 呼叫 `present_quiz`、`show_word_card` 等 tool，前端渲染成互動卡片，**不用純文字表達** |
| **Human-in-the-loop tool** | `type: "human"` + `render` 內呼叫 `addResult(...)` | 題目卡：使用者作答 + 選把握度 → `addResult` 回傳給 AI 繼續對話 |
| 自動續跑 | `useChatRuntime({ sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls })` | 作答後 AI 自動接著講解 |
| **Data UI**（後端推送 UI） | `makeAssistantDataUI` | 伺服器直接推「今日計畫」「進度環」等，不經 LLM |
| **Dictation（語音輸入）** | `DictationAdapter`、內建 `WebSpeechDictationAdapter`；`ComposerPrimitive.Dictate` | 口說回答、跟讀 |
| **Speech（朗讀）** | `SpeechSynthesisAdapter`、內建 `WebSpeechSynthesisAdapter`；可自訂 `speak(text) → Utterance` | 日文朗讀、聽解題 |
| **Realtime Voice** | `RealtimeVoiceAdapter`（內建 OpenAI Realtime / Gemini Live / LiveKit） | **MVP 不用**：內建 provider 不是 Claude，且非免費。改用「STT → Claude → TTS」半即時方案 |
| Runtime | `useChatRuntime`（`@assistant-ui/ai-sdk`，吃 AI SDK UI message stream） | 前端 runtime；後端 Worker 輸出同格式串流 |
| Thread / History adapter | history adapter | 對話持久化到 D1 |

**結論**：assistant-ui 最大的發揮空間是 **把 AI 的「教學動作」做成一組 tool，每個 tool 有專屬 UI**。AI 決定「現在要出題 / 秀單字卡 / 比較表 / 叫你開口說」，前端把它變成可點、可聽、可說的卡片。文字只負責串場。

---

## 3. JLPT N5 學習範疇

### 3.1 認定標準（官方）
能理解某種程度的基本日語。
- **讀**：能讀懂以平假名、片假名及日常生活使用的基本漢字所寫成的固定句型、短句與文章。
- **聽**：在教室、身邊環境等日常生活中常遇到的場景，能從慢速的簡短對話中聽取必要資訊。

### 3.2 考試構成
| 科目 | 時間 | 大問 |
|------|------|------|
| 言語知識（文字・語彙） | 20 分 ※ | 1 漢字讀法 ・ 2 表記（假名→漢字）・ 3 文脈規定（填空）・ 4 言い換え類義（同義改寫） |
| 言語知識（文法）・讀解 | 40 分 ※ | 1 文法形式判斷 ・ 2 句子重組（★題）・ 3 文章文法 ・ 4 內容理解（短文）・ 5 內容理解（中文）・ 6 資訊檢索 |
| 聽解 | 30 分 | 1 課題理解 ・ 2 重點理解 ・ 3 發話表現 ・ 4 即時應答 |

※ 2020 年第 2 回起為 20/40/30 分；部分舊資料寫 25/50/30。開發時以 jlpt.jp 最新公告為準（研究期間官網連線失敗，待確認）。

**計分**：總分 180，合格 80；「言語知識・讀解」0–120（基準點 38）、「聽解」0–60（基準點 19）。全部為四選一（或三選一）選擇題，**正式考試沒有寫作和口說**。

> 產品決策：雖然考試不考說寫，使用者要求「聽說讀寫兼顧」→ 題型 = **JLPT 正式題型（主）+ 口說/書寫延伸題（輔）**，延伸題用來加深記憶，不影響「考試準備度」的計算權重。

### 3.3 內容量（業界整理，非官方公開清單）
| 類別 | 數量 | 說明 |
|------|------|------|
| 假名 | 平假名 46 + 片假名 46 + 濁音/拗音/促音/長音 | 入門必備，Unit 0 |
| 漢字 | 約 100 字 | 日、月、人、山、川、大、小、上、下、中… |
| 語彙 | 約 700–800 詞 | 日常名詞、基本動詞、形容詞、數量詞、時間 |
| 文法 | 約 80–100 個項目 | 助詞（は が を に で へ と も や から まで より）、です/ます、動詞變化（ます・て・た・ない・辞書形）、い/な形容詞、存在句、～たい、～てください、～ています、～ましょう、比較、～前に/～後で、～とき… |
| 聽讀場景 | 自我介紹、購物、時間日期、交通、餐廳、學校、家庭、天氣、興趣 | |

### 3.4 資料來源與授權（考古題 / 題庫）
| 來源 | 內容 | 授權 / 用法 |
|------|------|------------|
| jlpt.jp 問題例 (N5-mondai.pdf、N5script.pdf) | 官方範例題 + 聽解腳本 | 有著作權。**只作為出題風格參考**，不放入 repo、不重新散布 |
| 《日本語能力試験 公式問題集》 | 官方完整模考 | 付費書籍，**不可使用**。如你自己有買，可自行練習 |
| KANJIDIC2（EDRDG） | 漢字讀音、意義、舊 JLPT 級數 | CC BY-SA 4.0，可用（需標示） |
| JMdict（EDRDG） | 詞典 | CC BY-SA 4.0 |
| Jonathan Waller JLPT lists（tanos） | N5 語彙/漢字清單 | CC BY，可用（需標示） |
| 自編文法清單 | N5 文法 ~90 項 + 繁中說明 | 由本專案用 Claude 協助撰寫、人工校對 |

**題庫策略**：不建靜態考古題庫。**以課綱項目為種子、由 Claude 依 JLPT 正式題型即時生成題目**，生成後存入 D1（之後可複習、可統計）。好處：題目無限、可針對弱點、無著作權問題。風險：生成題品質 → 用 strict schema + 自動檢核 + 使用者「這題有問題」回報（見 02 §6）。

---

## 4. Cloudflare 免費方案

| 服務 | 免費額度（2026 查詢） | 用途 |
|------|---------------------|------|
| Workers | 10 萬 requests/天、每次 10ms CPU（等待 I/O 不計） | API + 靜態資源 |
| Workers Static Assets | 靜態檔請求免費 | 前端 SPA / PWA |
| D1 (SQLite) | 單 DB 500 MB、帳號 5 GB、每日讀寫額度、Time Travel 7 天 | 學習紀錄、題目、卡片 |
| Durable Objects (SQLite) | 免費方案可用，10 萬 req/天 | MVP 不需要；之後做即時語音/排程可用 |
| Workers AI | 每日 10,000 neurons 免費 | 語音辨識備援（Whisper）、TTS 備援 |
| AI Gateway | 免費 | Claude 呼叫的 log、用量監控、快取、rate limit |
| Cron Triggers | 免費 | 每日重算複習排程 |

**CPU 10ms 注意**：串流 Claude 回應時大部分是等待網路 I/O，不計 CPU；但 JSON 解析/轉換要精簡。若超出可再評估 Paid（US$5/月）。

**Claude API 不是免費的**。見 03 §9 成本估算。

---

## 5. 語音技術可行性

| 需求 | 主方案（免費） | 備援 |
|------|--------------|------|
| 日文朗讀 (TTS) | Web Speech `speechSynthesis`，`lang=ja-JP`（iOS/Android/Chrome 都有日文聲音） | Workers AI TTS（MeloTTS 支援日文），伺服器產生音檔並快取到 R2/KV |
| 日文辨識 (STT) | Web Speech `SpeechRecognition`，`lang=ja-JP` | MediaRecorder 錄音 → Workers AI Whisper（iOS PWA standalone 模式下 Web Speech 不穩時） |
| 中文輸入 | 鍵盤 / 系統語音輸入 | — |
| 發音評分 | MVP：Claude 比對「辨識文字 vs 目標句」給回饋 | 之後：音高（アクセント）分析 |

---

## 來源
- [鏡週刊：告別填鴨式死背！沈伯洋公開超狂備考秘訣](https://www.mirrormedia.mg/story/20261121web001)
- [東森新聞：學測生別急著啃課本！沈伯洋曝讀書訣竅：先寫考卷](https://news.ebc.net.tw/news/politics/581688)
- [Yahoo：沈伯洋公開備考秘訣「先寫考卷」](https://tw.news.yahoo.com/%E5%AD%B8%E9%9C%B8%E9%83%BD%E6%80%8E%E9%BA%BC%E8%AE%80%E6%9B%B8-%E6%B2%88%E4%BC%AF%E6%B4%8B%E5%85%AC%E9%96%8B%E5%82%99%E8%80%83%E7%A7%98%E8%A8%A3-%E5%85%88%E5%AF%AB%E8%80%83%E5%8D%B7-%E9%9D%A0%E9%80%99%E6%8B%9B%E6%8E%8C%E6%8F%A1%E5%AD%B8%E7%BF%92%E9%80%B2%E5%BA%A6-061400234.html)
- [FTNN：沈伯洋直播親曝學生時期讀書訣竅](https://www.ftnn.com.tw/news/597504)
- [壹蘋新聞：沈伯洋傳授讀書祕訣](https://news.nextapple.com/politics/20261120/759BBABF3CF1D973544034F045411458)
- [assistant-ui Tool UI](https://www.assistant-ui.com/docs/guides/tool-ui) ・ [Dictation](https://www.assistant-ui.com/docs/guides/dictation) ・ [Speech](https://www.assistant-ui.com/docs/guides/speech) ・ [Realtime Voice](https://www.assistant-ui.com/docs/guides/voice)
- [JLPT N5 官方指引 (台灣版 PDF)](https://www.jlpt.jp/tw/guideline/pdf/n5.pdf) ・ [N5 問題例](https://www.JLPT.jp/samples/pdf/N5-mondai.pdf) ・ [JLPT Guidebook](https://www.JLPT.jp/reference/pdf/guidebook1e.pdf)
- [Cloudflare D1 limits](https://developers.cloudflare.com/d1/platform/limits) ・ [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing) ・ [DO free tier changelog](https://developers.cloudflare.com/changelog/2025-04-07-durable-objects-free-tier)
