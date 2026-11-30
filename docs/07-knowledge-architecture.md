# 07 · 知識架構：出題老師的大綱、延伸、事實

> 狀態：v0.2（與程式同步）・ 2026-11-30
> 原則：**不用純向量 RAG。** 知識是「整理過、有標籤、有關係、有出處」的結構；AI 像出題老師一樣「翻大綱 → 找概念 → 引事實」，用推理導航，不用相似度猜。
> 參考：PageIndex（樹狀目錄 + 節點摘要 + LLM 推理式導航 + 頁碼引用）、知識圖譜（typed edges）。

---

## 1. 三層模型

```
┌─ L1 出題藍圖 Blueprint（高層：教什麼、怎麼考）──────────────────────┐
│ N5 → 科目 → 大問(題型) → 能力目標 can-do                              │
│ 每個題型節點：考點、題幹規格、選項/干擾項設計、常見陷阱、對應 item 類型    │
└─────────────────────┬───────────────────────────────────────────┘
                      │ tests / practiced_by
┌─ L2 概念網 Concept Graph（中層：延伸、關聯、檢索）──────────────────┐
│ 節點：單元(主題)、文法點、語彙、漢字、假名                              │
│ 邊：prereq 先備 ・ contrast 易混對比 ・ confusable 形近 ・ uses 用到      │
│     extends 延伸 ・ in_unit 所屬 ・ learner_confuses 學習者實際混淆(動態)  │
│ 標籤：type、unit、skill、lesson、trap、scene                           │
└─────────────────────┬───────────────────────────────────────────┘
                      │ cites
┌─ L3 事實 Facts（底層：可驗證、可引用）──────────────────────────────┐
│ 讀音、字義、筆畫、文法規則、例句、題型官方定義                           │
│ 每條事實帶 source（KANJIDIC2 / Waller JLPT list / JLPT Guidebook 表6 / 本專案整理）│
└─────────────────────────────────────────────────────────────┘
```

| 層 | 回答的問題 | 誰用 | 怎麼找 |
|----|----------|------|-------|
| L1 | 這題該怎麼出？干擾項怎麼設計？考到哪個能力？ | AI 出題時 | 依 plan 的 format **直接注入**對應藍圖節點 |
| L2 | 學生錯了，下一步延伸什麼？和什麼容易混？要先補什麼？ | AI 教學/延伸時、Planner | `kb_node` 走邊與**概念家族**；`kb_outline` 逐層展開 |
| L3 | 這個字到底怎麼唸？例句對不對？ | AI 講解時（避免幻覺）、卡片顯示出處 | 綁在 L2 節點上，按 id 取 |

### 1.1 概念家族（延伸教學用）
`content/sources/families-n5.json` → build 成 `curriculum.families`：一組一個節點，列出成員與教學重點（例如數字的音變規則），共 13 組：數字、和語數數、日期、星期、相對時間、家人、位置、こそあど、疑問詞、反義形容詞、顏色、一天的時間、移動動詞。`kb_node(任一成員)` 會帶出 `families`（含每個成員的學習狀態），AI 教完一點就沿家族延伸（「三」→ 一〜十、三百）。用家族節點而不是兩兩連邊，避免 N² 條邊。

### 1.2 題型的正式指示
藍圖（L1）每個題型帶 `mondai`（もんだい１…）與 `instruction_jp`（正式考試風格的日文指示，本專案依官方題型撰寫），出題時直接帶上，讓題目看起來就是 N5 考卷。歷屆真題有版權且未公開，不收錄。

## 2. 為什麼不用向量 RAG
- N5 範圍小（~1,000 項）且**高度結構化**：本來就有清楚的分類與關係，向量相似度反而會把「は/が」這種**對比關係**當成「相似」而混在一起。
- 出題需要**規格**（題型、干擾項策略），不是「找相似段落」。
- 可解釋、可除錯：每一步走了哪個節點、哪條邊，都看得到。
- Workers 免費方案，不需要向量 DB。

## 3. 檢索方式（PageIndex 式推理導航）

AI 工具：
| 工具 | 作用 | 類比 PageIndex |
|------|------|---------------|
| `kb_outline(node_id?)` | 回傳節點 + 子節點標題/摘要（從根：「出題藍圖」「教學地圖」） | `get_document_structure` |
| `kb_node(id)` | 概念節點詳情：事實、所有邊（含學習者混淆）、學習者狀態、相關筆記 | `get_page_content` |
| `kb_search(query?, tags?, type?)` | 精確/子字串/標籤過濾（不做向量） | 目錄查找 |
| `save_note(kind, content, item_ids)` | 累積：寫筆記；若是兩個以上 item 的 misconception → 自動新增 `learner_confuses` 邊 | 知識累積 |

**預先注入**（省回合）：Session 開始時，Worker 把 plan 用到的 L1 題型規格 + L2 節點（含一跳的 contrast/confusable/prereq）+ L3 事實，整理成 session context。AI 多數情況不需呼叫工具；需要延伸時才 `kb_node` / `kb_outline` 往外走。

### 3.1 網路檢索（L3 外部事實）
- Claude 內建 `web_search`（server tool，`webSearch_20260318`），**只在策展知識不足時**使用：例如學生問到範圍外的用法、需要真實生活例句、或要確認某個說法是否自然。
- 限制：每回合最多 2 次；優先日語學習/辭典類網域；結果只作為事實來源，**不把搜尋結果貼給學生**，而是消化後轉成適合 N5 程度的素材。
- 累積：有用的外部事實以 `save_note(kind:"fact", source:url)` 存入，之後 `kb_node` 會帶出來（附出處）。
- 費用：Anthropic web search 另計（約 US$10 / 1,000 次），且需在 Console 開啟。預設關閉，`WEB_SEARCH=on` 才啟用。

### 3.2 工具是隱形的
所有 kb / web / note 工具在前端**沒有任何 UI**；思考過程不顯示。系統提示明確要求：不描述自己在查什麼、不說「根據資料庫」，直接以老師身份給出題目與素材。

## 4. 知識累積（越用越懂這個學生）
- **策展知識（curated）**：repo 內 `content/`，build 時產生，版本控制。
- **學習者知識（learned）**：D1 `kb_edges_learned`、`learner_notes`。AI 在教學中發現「他把 に 和 で 搞混」→ `save_note` → 產生 `learner_confuses(g.ni-existence, g.de-place)` 邊 → Planner 弱點池、下次出題的干擾項、卡片標籤都會用到。
- **卡片標籤**：每張卡自動帶 `skill`、`format`、`outcome`、`unit`、`item:*`、`trap:*`（如果該題型/邊有陷阱標籤）→ 卡片頁可依標籤篩。

## 5. 文件解析（未來擴充）
目前資料都是結構化清單，**不需要爬蟲或 PDF 解析**。若之後加入外部資料（例：你自己買的教材 PDF、網頁文法解說）：
1. 本機離線處理（不在 Worker 上）：PDF → PageIndex 建樹（支援 Claude）；網頁 → crawl4AI 轉 markdown → 依標題建樹。
2. 樹節點（含頁碼）存成 `content/sources/<doc>.tree.json`，作為新的 L3 事實來源（引用帶頁碼）。
3. 用 Claude 把節點對應到 L2 概念（加 `cites` 邊）與標籤 —— 人工檢查後 commit。
4. 版權：受著作權保護的教材只供個人使用，不公開散布、不放進公開 repo。

## 6. 資料檔
```
content/sources/blueprint-n5.json   # L1：題型規格（人工撰寫）
content/sources/edges-n5.json       # L2：策展邊（對比、先備、形近）
content/n5/curriculum.json          # 產出：units、items(L3 事實+source)、blueprint、edges、tags
```
自動推導的邊：`in_unit`（文法→單元）、`uses`（語彙→所含漢字）、`prereq`（單元順序）。
