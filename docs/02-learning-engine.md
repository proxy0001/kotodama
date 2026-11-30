# 02 · 學習引擎：地圖、記憶、出題、教學

> 狀態：Draft v0.1 ・ 2026-11-30
> 核心決策：**「教什麼、何時考」由程式決定（可預測、可測試）；「怎麼考、怎麼教」由 Claude 決定（有彈性、有溫度）。**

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

### 2.3 準備度估算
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

Session 開始時，Worker 依下列規則組出 `SessionPlan`（JSON），作為 system 訊息交給 Claude：

```
budget = 使用者設定分鐘數（預設 12）
probe_size = 4（3–5）

候選池：
  A. 到期複習：due_at ≤ now，依逾期程度排序           → 取 1–2
  B. 弱點：lapses 高 / 最近自信錯 / 有 misconception    → 取 1
  C. 前緣新內容：prereqs 已滿足、status=unseen、依單元順序 → 取 1–2（先考後教！）
  D. 題型平衡：若某技能（例如聽解）近 7 天 < 15%，強制 1 題用該題型

約束：
  - 同一 Session 新 item ≤ 5（避免過載）
  - 假名未完成前（U00/U01 mastery < 0.8）只排假名 + 簡單語彙
  - 使用者指定「優先學這個」→ C 改從該單元取

輸出：
{
  probe: [{ item_id, suggested_format: "G1", reason: "due" }, ...],
  recall_slots: [{ item_id, after_task: 2 }],      // 中途回想插題
  focus_unit: "U05",
  notes: [...learner_notes],
  time_budget_min: 12
}
```

試探結束後，**任務清單 = 矩陣中需教的 item**（≤ 5 個，超過的順延並告知）。

---

## 5. Claude 的角色與工具

### 5.1 System prompt 結構（利於 prompt caching）
```
[1] 固定：角色、教學法（沈伯洋流程 + 蘇格拉底引導）、語言規則、UI 使用規則   ← cache
[2] 固定：N5 課綱摘要（單元與文法清單）                                       ← cache
[3] 每 Session：SessionPlan + learner snapshot + notes                    （mid-conversation system message）
[4] 對話歷史
```
語言規則：說明用**繁體中文**，日文例句一律附振假名資料（由 tool 結構化輸出，不寫在純文字裡）。純文字訊息 ≤ 3 行，其餘透過 UI tools。

### 5.2 工具清單

**顯示 / 互動工具（前端渲染，assistant-ui toolkit）**
| Tool | 類型 | 輸入（strict schema） | 回傳給 Claude |
|------|------|---------------------|--------------|
| `present_quiz` | human | `{ question_id?, format, item_ids[], stem, stem_ruby, choices[], answer_index, audio_script?, explanation_brief }` | `{ choice, correct, confidence, latency_ms }` |
| `present_reorder` | human | `{ blocks[], answer_order[], star_position }` | 同上 |
| `speak_task` | human | `{ target_jp, target_reading, prompt_zh }` | `{ transcript, similarity }` |
| `write_task` | human | `{ prompt_zh, accept[] }` | `{ text, correct }` |
| `show_word_card` / `show_kanji_card` / `show_grammar_card` | display | 對應內容 | `{ shown: true }` |
| `show_compare_table` / `show_conjugation_table` | display | 表格資料 | `{ shown: true }` |
| `show_example` | display | `{ jp, ruby[], zh }` | `{ shown: true }` |
| `mini_dialog` | human | `{ scenario, turns[] }` | 使用者每輪回應 |
| `show_probe_result` | display | `{ known[], inferred[], tasks[] }` | `{ shown: true }` |
| `complete_task` | backend | `{ item_id, evidence }` | 更新任務清單 |
| `end_session` | backend | `{ summary, mastered[], new_notes[] }` | 寫筆記、結束 |

**資料工具（Worker 端執行）**
| Tool | 用途 |
|------|------|
| `lookup_items` | 查課綱 item（例句、讀音），避免幻覺 |
| `get_item_history` | 查某 item 過去作答紀錄 |
| `save_note` | 新增/更新教師筆記 |

### 5.3 作答紀錄是確定性的
`present_quiz` 的 `answer_index` 存在伺服器端（question 存 DB 時），前端渲染時不顯示答案。作答 → Worker 判分 → 寫 `attempts` → 更新 FSRS → 再把結果當 tool result 給 Claude。**Claude 不負責記分**，只負責看結果教學。

### 5.4 模型設定
- 模型：`claude-opus-5-5`（預設；`env.CLAUDE_MODEL` 可換）
- `thinking: { type: "adaptive" }`、`output_config.effort: "low"`（對話回合，求速度）；`end_session` 摘要用 `medium`
- 串流（streaming）、prompt caching、server-side `fallbacks: "default"`（遇到 refusal 自動改用備援模型）

---

## 6. 出題品質控管
1. **Strict schema**：選項必須 4 個、答案 index 合法、`item_ids` 必須存在於課綱。
2. **範圍檢核**（Worker）：題幹中的漢字若超出 N5 漢字表 → 必須附振假名，否則要求重出。
3. **題目重用**：同 item 有過好題（使用者沒回報問題、答對率合理）→ 偶爾直接重用舊題（也是間隔重複）。
4. **回報**：卡片「這題有問題」→ 標記 `flagged`，不再重用，並寫入筆記讓 Claude 避開。

---

## 7. 間隔重複如何「適時提醒」
- 跨 Session：Planner 候選池 A（FSRS due）。
- Session 內：`recall_slots` 讓 Claude 在第 N 個任務後插 1 題「突然考你」。
- 收尾前：回扣今天第一個痛點（同日第二次提取）。
- 卡片頁：「用這些卡片考我」走同一套引擎。
