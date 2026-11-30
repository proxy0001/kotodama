# 02 · 學習引擎：地圖、記憶、出題、教學

> 狀態：v0.2（與程式同步）・ 2026-11-30
> 核心決策：**「該練哪些東西、優先順序」由程式決定（記憶排程，可測試）；「怎麼問、怎麼教、用什麼形式、什麼順序」完全交給 AI（工具箱，01 §4.2）。** 2026-11-30 起從「程式排好題序與題型」改為「程式給清單 + 建議練哪個技能，AI 自己發揮」。

---

## 1. 學習地圖（N5 課綱）

### 1.1 三層結構
```
Unit（單元，地圖節點，~16 個）
 └─ Item（最小可考單位，~1,100 個）
     kana  | kanji | vocab | grammar | skill（題型技能，如「聽解-即時應答」）
```

### 1.2 單元順序（暫定，可依實測調整）
| # | 單元 | 主要文法 | 場景 |
|---|------|---------|------|
| U00 | 平假名 | — | — |
| U01 | 片假名 | 長音・促音・拗音 | 外來語 |
| U02 | はじめまして | AはBです／じゃありません／か／の | 自我介紹 |
| U03 | 數字・時間・日期 | ～時～分、～月～日、～から～まで | 時刻、生日 |
| U04 | これ・それ・あれ | こそあど、だれ／なん | 物品、購物 |
| U05 | 動詞ます形 | ます／ません／ました、を・へ・に（時間）・で（手段） | 一天作息 |
| U06 | あります・います | に（存在）、～の上・中・となり | 房間、位置 |
| U07 | 形容詞 | い形・な形、肯否定、～くて／で | 描述 |
| U08 | 過去式 | ～でした、～かったです | 週末 |
| U09 | 好き・上手・ほしい | が（對象）、～たい | 興趣 |
| U10 | て形 | ～てください、～ています、～てから | 請求、進行 |
| U11 | ない形・辞書形 | ～ないでください、～ことができます | 規則 |
| U12 | 比較・頻度 | より、ほうが、いちばん、よく／ときどき | 比較 |
| U13 | 時間連接 | ～前に、～後で、～とき、～たり～たり | 計畫 |
| U14 | 邀約・建議 | ～ましょう、～ませんか、～でしょう | 約會 |
| U15 | 綜合 | 全題型模考 | — |

每個 Item 帶 `unit_id`、`prereqs`（例：「て形」需要「ます形」mastery ≥ 0.6）。

### 1.3 內容檔（repo 內，build 時 seed 進 D1）
```
content/n5/
  units.json        # 16 個單元
  kana.json         # ~110
  kanji.json        # ~100   (KANJIDIC2, CC BY-SA)
  vocab.json        # ~800   (Waller lists, CC BY)
  grammar.json      # ~90    (自編，繁中說明 + 例句)
  ATTRIBUTION.md
```
每個 item：`{ id, type, unit, jp, reading, meaning_zh, examples[], tags[], prereqs[] }`。

---

## 2. 學習者模型（長期個人化記憶）

### 2.1 Item 狀態（每個 item 一列）
| 欄位 | 說明 |
|------|------|
| `stability`, `difficulty`, `due_at`, `reps`, `lapses` | **FSRS** 間隔重複參數（ts-fsrs，MIT） |
| `mastery` 0–1 | 顯示用，由近期作答加權計算 |
| `status` | `unseen` → `probed`（考過沒教）→ `learning` → `review` → `mastered` |
| `last_confidence` | 最近一次把握度 |
| `skills_seen` | 這個 item 被哪些題型考過（例：讀過但沒聽過 → 下次用聽解考） |

### 2.2 教師筆記（質性記憶）
`learner_notes`：Claude 在 Session 收尾時寫入/更新，記錄**數字無法表達的觀察**：
- `misconception`：「把 は 和 が 都當主詞標記，搞不清新資訊/舊資訊」
- `preference`：「喜歡用動漫例句」「講解太長會跳過」
- `strength`：「片假名外來語很快」

每次 Session 開始時，最近/最相關的 ≤ 10 條筆記注入 prompt。

### 2.3 學習日誌（每個 Session 的摘要）
每個 Session 結束（或下一個 Session 開始時補做）由 Worker **確定性地**產生摘要 `sessions.digest`：日期、考了哪些 item 與結果、教了哪些卡、學生問了什麼、AI 的收尾一句話。不另外呼叫 LLM。這是「長期記憶」裡的情節記憶，見 §8。

### 2.4 準備度估算
每個 JLPT 大問 → 對應 items 的 mastery 平均 × 題型權重 → 推估各科分數 → 「預估 62/180」。只作為動機參考。

---

## 3. 把握度 × 對錯 矩陣（沈伯洋分類的實作）

| | 確定 | 推論的 | 猜的 | 不知道 |
|-|------|-------|------|-------|
| **答對** | ✅ 會了 → FSRS `Good`/`Easy` | 🧠 推論對 → `Good`，教學時 1 句確認推理 | 🎲 猜對 → **當作錯** `Again`，列入任務 | — |
| **答錯** | ⚠️ 自信錯（誤解！）→ `Again`，**最高優先**、寫 misconception 筆記 | ❌ → `Again`，列入任務 | ❌ → `Again`，列入任務 | ❌ → `Again`，列入任務 |

「自信錯」是最有價值的教學點：代表有錯誤觀念，而不只是沒學過。

---

## 4. Session Planner（程式決定）

### 4.1 第一次見面（依設定「我的程度」，01 §7.5）
| start_level | 條件 | 行為 |
|-------------|------|------|
| `auto`（預設） | 什麼都還沒考過 | `mode=n5_diagnostic`（以終為始）：假名 2 題（看字讀、聽音）當閱讀前提 + 正式題型 4 題以上，從整個 N5 抽，橫跨文字・語彙・文法・聽解。假名 2 題都確定答對、且正式題至少答對 2 題 → 視為會假名，之後不再練假名 |
| `zero` | — | 不做試考，`mode=normal`，從平假名開始（每輪仍至少 1 題正式題型） |
| `kana` | 什麼都還沒考過 | `mode=n5_diagnostic`，不含假名題 |

### 4.2 一般 Session

Session 開始時，Worker 依下列規則組出 `SessionPlan`（JSON），作為 system 訊息交給 Claude：

```
budget = 使用者設定分鐘數（預設 12）
probe_size = 4（3–5）

候選池：
  A. 到期複習：due_at ≤ now，依逾期程度排序           → 取 1–2
  B. 弱點：lapses 高 / 最近自信錯 / 有 misconception    → 取 1
  C. 前緣新內容（以終為始）：從整個 N5 抽，不照單元順序 → 補滿剩下的名額（先考後教！）
     題型輪替 EXAM_FORMATS（V1 G1 V3 L4 G2 R1 V2 V4 L3 G3 L1 R2），近 7 天最少練的科目先；
     每個題型從符合官方 item_types 的未考過 item 隨機抽（種子 = 日期 + 使用者 + 上一輪，同一天穩定）
  D. 題型平衡：若某技能（例如聽解）近 7 天 < 15%，強制 1 題用該題型

約束：
  - 同一 Session 新 item ≤ 5（避免過載）
  - 假名是唯一的真先備（看不懂假名就讀不了考題）：假名還不熟（U00/U01 覆蓋 < 0.8）時，假名佔大部分新內容名額，但**每輪至少 1 題正式題型**
    （程度設為「已會假名」時跳過，假名只會因到期/弱點出現）
  - 衝刺模式（考試日期在 14 天內，含當天）：A、B 優先，最多可佔到 probe_size − 1；C 只補剩下的空位（至少 1 項）。複習夠多時，新內容就只有 1 項
  - 使用者指定「優先學這個」→ C 改從該單元取

輸出（給 AI 的「今日清單」，不是題序）：
{
  probe: [{ item_id, format /*建議題型*/, skill /*建議練的技能：這個 item 最少被練過的那個*/, reason: "due" }, ...],
  recall_slots: [{ item_id, after_task: 2 }],      // 中途回想插題
  focus_unit: "U05",
  notes: [...learner_notes],
  time_budget_min: 12,
  days_to_exam: 30 | null                        // 有設考試日期才有
}
```

- 清單是**範圍與優先順序**：AI 可以改順序、換形式（例如建議 K0 選擇題，AI 改成叫你念出來或聽音寫下來），也可以順著對話延伸到相關的點；但今日清單的每一項都要碰到。
- 建議技能（`skill`）：每個 item 依「哪個技能最少練過」輪替（聽 → 說 → 寫 → 讀），假名也一樣，所以不會一直是選擇題。

試探結束後，**任務清單 = 矩陣中需教的 item**（≤ 5 個，超過的順延並告知）。

---

## 5. Claude 的角色與工具

### 5.1 System prompt 結構（利於 prompt caching）
```
[1] TEACHER_PROMPT（src/worker/ai/prompt.ts）：角色、教學法、語言與 UI 規則      ← cache，byte-stable
[2] Session context：SessionPlan + 題型規格 + 概念節點 + 教師筆記 + mode_hint  ← cache，建立 session 時凍結
[3] 對話歷史（作答結果以伺服器 graded 取代，第一次判分後凍結）
```
即時進度（任務清單）掛在最新 tool output 的 `graded` 上，不改 [1][2]，避免破壞快取前綴。
語言規則：說明用**繁體中文**，日文例句一律附振假名資料（由 tool 結構化輸出，不寫在純文字裡）。純文字訊息 ≤ 3 行，其餘透過 UI tools。

### 5.2 工具清單（`src/worker/ai/tools.ts`）

**human（不寫 execute，學生在 UI 作答；每回合最多一個，且必須是回合最後一個動作）**
| Tool | 輸入重點 | 判分後回給 Claude |
|------|---------|------------------|
| `present_quiz` | `format`（題型代碼，含 G2 ★重組）、`purpose`（probe/check/recall/review）、`item_ids`、`stem`（Seg[]）、`choices`、`answer_index`、`answer_order?`、`audio_jp?`、`passage?`、`explanation_zh` | `GradedResult`：對錯、把握度、outcome、是否需要教、剩餘任務 |
| `speak_task` | 目標句（Seg[]）、`mode`（shadow 跟讀 / respond 回答） | 同上（依辨識文字比對） |
| `write_task` | 題目、可接受答案 | 同上（羅馬拼音轉假名後比對） |

**顯示（Worker 端 execute，同一回合可連續出；同時產生卡片）**
| Tool | 用途 |
|------|------|
| `show_today_plan` | 開場計畫卡（伺服器補上今日計畫資料） |
| `show_probe_result` | 試探結果（會了 / 推論 / 今日任務），由伺服器依 attempts 計算 |
| `show_word_card` / `show_kanji_card` / `show_grammar_card` | 教學卡（單字 / 漢字 / 文法） |
| `show_table` | 比較或變化表（に/で、動詞變化…） |
| `end_session` | 收尾卡 + 寫教師筆記，結束 Session |

| `show_saved_card` | 叫出卡片庫裡已存的教學卡（只傳 `card_id`），不重新生成（§8） |

**互動（AI 自主選用）**
| Tool | 類型 | 用途 |
|------|------|------|
| `ask_open` | human | 開放問題卡：學生用說或打字回答，回傳原文給 AI |
| `play_audio` | display | 播一句日文（前端 TTS），之後 AI 用對話追問 |
| `log_practice` | backend | AI 判斷開放回答的結果並記錄（§5.3） |

**知識與記憶（Worker 端 execute，學生看不到，見 07、§8）**：`kb_outline`、`kb_node`、`kb_search`、`save_note`、`recall_history`；選用 Claude 內建 `web_search`（`WEB_SEARCH=on`）。

規格有、尚未做成工具的：`mini_dialog`（情境對話）。

### 5.3 作答紀錄（確定性為主，開放回答例外）
- `present_quiz` / `speak_task` / `write_task`：Worker 判分，見下。
- `ask_open` 的回答、或學生在對話裡直接回答的問題：沒有標準答案，由 AI 判斷後呼叫 `log_practice({ item_ids, skill, result: correct|partial|wrong })` 記錄。存成 `attempts`（`kind=practice`，`purpose=practice`），把握度固定記為「推論的」：對 → FSRS Good、部分對/錯 → Again。這是唯一由 AI 判分的地方，所以權重不高於選擇題，且卡片頁會標示「AI 判斷」。

#### 選擇題、跟讀、書寫
答案（`answer_index` / `answer_order` / 可接受答案）在 Claude 的 tool input 裡，前端作答前不顯示。作答 → Worker（`grading.ts`）依 tool input 判分、不信任前端送來的對錯 → 寫 `attempts`（tool call id 為 PK，重送不重複）→ 更新 FSRS → 以 `graded` 結果取代 tool output 給 Claude。**Claude 不負責記分**，只負責看結果教學。

### 5.4 模型設定
- 模型：`claude-haiku-5-5`（預設，2026-11-30 從 Opus → Sonnet → Haiku 調降以控制花費；`env.CLAUDE_MODEL` 可換，見 03 §9）
- 模型差異集中在 `src/worker/ai/models.ts`：Haiku 不送 `fallbacks`（不支援伺服器端 refusal fallback）、不開 web_search（`web_search_20260209` 系列不支援 Haiku）；Sonnet / Opus 兩者都開
- `thinking: { type: "adaptive" }`、`effort` 由 `CLAUDE_EFFORT` 決定（預設 `low`，對話回合求速度）
- 串流（streaming）、prompt caching；支援的模型加 server-side `fallbacks: "default"`（遇到 refusal 自動改用備援模型）

---

## 6. 出題品質控管
1. **Schema**（已做）：zod 驗證 tool input，選項 3–4 個、答案 index 範圍、`item_ids` 1–3 個。
2. **出題規格**（已做）：session context 帶入該題型的 L1 規格（題幹、干擾項設計，見 07）。
3. **範圍檢核**（未實作）：題幹漢字超出 N5 漢字表又沒附振假名 → 要求重出。
4. **題目重用**（未實作）：同 item 有過好題 → 偶爾直接重用舊題。
5. **回報**（部分）：卡片「這題有問題」→ 標記 `flagged`；尚未回饋給 Claude 避開。

---

## 7. 間隔重複如何「適時提醒」
- 跨 Session：Planner 候選池 A（FSRS due）。
- Session 內：`recall_slots` 讓 Claude 在第 N 個任務後插 1 題「突然考你」。
- 收尾前：回扣今天第一個痛點（同日第二次提取）。
- 卡片頁：「用這些卡片考我」走同一套引擎。

---

## 8. 記憶：長期 + 短期（不把完整對話丟給 AI）

使用者看到的對話是永久、連續的（01 §4.7）；**AI 每回合讀到的是精心挑過的一小份**。原則：能用結構化資料表達的就不用對話原文；能確定性產生的摘要就不叫 LLM 寫。

| 層 | 內容 | 存在哪 | 何時給 AI |
|----|------|-------|-----------|
| 長期・語意 | item 熟練度/FSRS（§2.1）、教師筆記（§2.2）、學到的混淆關係 | `item_states` `learner_notes` `kb_edges_learned` | Session 開始時凍結進 context（弱點、到期、筆記 ≤ 10 條） |
| 長期・情節 | 學習日誌：最近 5 次 Session 摘要（§2.3） | `sessions.digest` | 同上 |
| 長期・查詢 | 更早的日誌、某個 item 的作答史、問過的問題 | 同上 + `attempts` `cards` | AI 需要時呼叫 `recall_history`（不注入，省 token） |
| 短期・工作 | 這次 Session 的對話 | `chat_messages` | 每回合 |
| 短期・壓縮 | 這次 Session 太長時，較早的部分變成摘要 | `sessions.compact` | 每回合（取代被摺疊的原文） |

**短期視窗規則**（`src/worker/memory.ts`，純函式、有測試）：
- 只送「本次 Session」的訊息；以前的 Session 一律只以日誌摘要出現。
- 以「步」計算長度：學生的一則訊息 = 1 步；AI 的每一步（一次回覆或一次工具呼叫，UI 訊息裡以 `step-start` 分隔）= 1 步。AI SDK 會把一整輪的回覆放在**同一則** assistant 訊息裡，所以不能用訊息數。
- 本次 Session 超過 **40 步**時，把最舊的部分摺疊成摘要，只保留最近 **20 步**原文（可以從一則訊息的中間切）。摺疊是「一次摺一大塊」，之後到再次超過 40 步前都不變 → 前綴穩定，prompt cache 仍有效。被切掉前段的那則訊息，存回資料庫時會把前段接回去，畫面上的紀錄完整不變。
- 摺疊摘要由程式產生：期間考過的 item 與結果（來自 `attempts`）、出現過的教學卡標題、學生的提問。
- 不送失敗回合留下的空訊息（03 §5.2）。
- **沒作答就被跳過的題目**（學生沒按題目、直接在對話框打字）：送給模型時補上結果 `{ skipped: true }`。Claude API 要求每個工具呼叫都有結果，少了會整輪被拒、之後每一句都失敗。只改送給模型的內容，資料庫裡的紀錄不動，學生之後仍可回頭作答。

**卡片庫重用**（01 §5.1）：Session context 會列出本次計畫 item 已有的卡片庫 id；`kb_node` 也會帶出 `saved_cards`。AI 要教已有卡片的概念時，用 `show_saved_card({ card_id })` 叫出，不重新生成。

**為什麼不用現成記憶框架**：見 03 ADR-006。

---

## 9. 教學計畫：AI 先想清楚再帶（plan_teaching）

AI 自主帶學生，但每一步要有理由。處理每個新弱點前（以及學生的回答改變判斷時），AI 呼叫 `plan_teaching`（學生看不到）寫下：

| 欄位 | 內容 |
|------|------|
| `concept_zh` | 要教的概念——題目背後的觀念，不只是那個字 |
| `evidence_zh` | 證據：哪題錯、選了什麼、把握度 |
| `next_question` | 下一題的形式（選擇/聽/說/寫/開放/對話）、題目、為什麼這樣問 |
| `teach_points_zh`、`examples` | 核心規則、例句 |
| `extend_to` | 教會後延伸到哪（家族 / extends / contrast，例：三 → 一〜十、さんびゃく） |
| `check_zh` | 用「不同形式」確認學會 |

- 存在 `sessions.teaching_plan`（最新一份）；完整歷程留在對話裡（工具呼叫），對話摺疊時摘要會保留「教學計畫：A → B → C」（§8）。
- 迴圈：試考 → `show_probe_result` → 對最重要的弱點 `plan_teaching` → 問 → 教 → 延伸 → 換形式確認 → 下一個弱點。
- 不問學生想從哪裡開始；順序由 AI 依計畫決定。
