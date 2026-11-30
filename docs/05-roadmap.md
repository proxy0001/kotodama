# 05 · 開發路線（SDD 里程碑）

> 每個里程碑：先更新/確認對應規格 → 寫測試 → 實作 → 部署 → 用驗收標準（01 §8）檢查。

| 里程碑 | 內容 | 完成定義 |
|--------|------|---------|
| **M0 骨架 + CI/CD** | Vite + React + assistant-ui + Hono Worker + D1 + PWA manifest；Google 登入（允許名單）；GitHub Actions 自動部署；`/api/health` | push main → 線上可開、可安裝到手機主畫面 |
| **M1 課綱內容** | `content/n5/*.json`（假名、漢字、語彙、文法 ~90 項含繁中說明）、16 單元、seed 進 D1；ATTRIBUTION | `GET /api/map` 回傳完整地圖 |
| **M2 學習引擎** | FSRS、Planner、grading、信心矩陣、準備度（純函式 + 單元測試） | 測試覆蓋主要規則；給定假資料可產出合理 SessionPlan |
| **M3 AI 對話核心** | Claude 串流 + tools + stream adapter、AI 主動開場、`present_quiz`（選擇題）、`show_probe_result`、`complete_task`、`end_session`、作答寫 DB | 走完一次 ①→⑥ Session（文字 + 選擇題） |
| **M4 Tool UI 全套** | Word/Kanji/Grammar/Compare/Conjugation/Example 卡、句子重組、振假名模式、動效 | 補洞階段不出現文字牆 |
| **M5 語音** | ja-JP TTS adapter、聽解題、STT 口說題、語音模式、Whisper 備援 | 手機上可「邊聽邊說邊看」完成一次 Session |
| **M6 卡片** | 自動成卡、篩選/搜尋、翻面、再考我一次、用這些卡片考我、離線快取 | F2 驗收全過 |
| **M7 打磨** | 花費保護、錯誤處理、離線提示、深色模式、Playwright smoke、實際用一週後調整 Planner 參數 | 自己每天用得下去 |

預估：M0–M3 是可用的最小版本（MVP），M4–M6 補齊體驗。

## 進度（2026-11-30 更新）
| 里程碑 | 狀態 |
|--------|------|
| M0 骨架 + CI/CD | ✅ 已上線 https://kotodama.g-proxy0001.workers.dev ；push main 自動部署；Google 登入 |
| M1 課綱內容 | ✅ 142 假名、79 漢字、718 語彙、78 文法、360 關係邊、13 題型藍圖（docs/07） |
| M2 學習引擎 | ✅ 信心矩陣、FSRS、Planner（含假名分級、程度設定、考前衝刺）、準備度；24 個單元測試 |
| M3 AI 對話核心 | ✅ AI 主動開場、試探→診斷→補洞→確認→收尾；mock 模式走完整輪；Claude API key 已設定，**待實際使用驗收** |
| M4 Tool UI | ✅ 題目卡（選擇/聽解/★重組/把握度）、單字/漢字/文法/表格卡、試探結果、收尾、任務條 |
| M5 語音 | ✅ Web Speech 朗讀/辨識、語音模式；錄音 → Workers AI Whisper 備援（iPhone 主畫面 App 也能用，ADR-003） |
| M6 卡片 | ✅ 自動成卡、篩選/搜尋、翻面、再考一次、用這些卡片考我、出處；離線快取（NetworkFirst） |
| M9 AI 主導互動 | ✅ 清單（範圍+建議技能）取代題序；工具箱 ask_open / play_audio / log_practice；聽說讀寫輪流（01 §2 原則 12、§4.2；02 §4.2、§5.3） |
| M8 多使用者 + 記憶 | ✅ 每人資料獨立（01 §10）、連續對話與分頁（01 §4.7）、長短期記憶與摺疊（02 §8）、卡片庫重用與自動標籤（01 §5.1、§5.3）；ADR-005/006 |
| M7 打磨 | 🟡 花費上限、登入鎖定、學習者設定（01 §7.5）、深色模式（跟系統）已做；其餘見下方待辦 |

## 待辦：規格有、程式還沒有
依優先順序。做之前照 SDD 確認規格仍然要這樣。

| # | 項目 | 規格 |
|---|------|------|
| 1 | 實際使用驗收：逐項打勾 01 §8 | 01 §8 |
| 2 | 離線提示「離線中，先翻卡片吧」 | 01 §7.3 |
| 3 | 錯誤處理細修：串流中斷後自動重試（錯誤分類提示已做，01 §7.6） | 03 §8 |
| 4 | Planner 參數調整（用一週後） | 02 §4 |
| 5 | 快速模式（不問把握度，預設「確定」） | 01 §4.3 |
| 6 | 「全部朗讀」選項（含中文） | 01 §4.5 |
| 7 | 桌面鍵盤快捷鍵（1–4 / Q·W·E / 空白 / M） | 01 §7.2 |
| 8 | `mini_dialog` 情境對話工具 | 01 §7.4、02 §5.2 |
| 9 | 出題範圍檢核、好題重用、flagged 回饋給 Claude | 02 §6 |
| 11 | Playwright smoke、API 測試 | 03 §2 |
| 12 | CSP、AI Gateway | 03 §8 |
| 13 | PR preview（`wrangler versions upload`） | 04 §1 |
| 14 | 每回合 token 用量記錄 + 設定頁顯示花費；確認快取命中 | 03 §9 |
| 15 | 模型供應商可切換（例：Gemini 免費版），需新 ADR | 03 §9 |

