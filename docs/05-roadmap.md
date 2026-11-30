# 05 · 開發路線（SDD 里程碑）

> 每個里程碑：先更新/確認對應規格 → 寫測試 → 實作 → 部署 → 用驗收標準（01 §8）檢查。

| 里程碑 | 內容 | 完成定義 |
|--------|------|---------|
| **M0 骨架 + CI/CD** | Vite + React + assistant-ui + Hono Worker + D1 + PWA manifest；通行碼登入；GitHub Actions 自動部署；`/api/health` | push main → 線上可開、可安裝到手機主畫面 |
| **M1 課綱內容** | `content/n5/*.json`（假名、漢字、語彙、文法 ~90 項含繁中說明）、16 單元、seed 進 D1；ATTRIBUTION | `GET /api/map` 回傳完整地圖 |
| **M2 學習引擎** | FSRS、Planner、grading、信心矩陣、準備度（純函式 + 單元測試） | 測試覆蓋主要規則；給定假資料可產出合理 SessionPlan |
| **M3 AI 對話核心** | Claude 串流 + tools + stream adapter、AI 主動開場、`present_quiz`（選擇題）、`show_probe_result`、`complete_task`、`end_session`、作答寫 DB | 走完一次 ①→⑥ Session（文字 + 選擇題） |
| **M4 Tool UI 全套** | Word/Kanji/Grammar/Compare/Conjugation/Example 卡、句子重組、振假名模式、動效 | 補洞階段不出現文字牆 |
| **M5 語音** | ja-JP TTS adapter、聽解題、STT 口說題、語音模式、Whisper 備援 | 手機上可「邊聽邊說邊看」完成一次 Session |
| **M6 卡片** | 自動成卡、篩選/搜尋、翻面、再考我一次、用這些卡片考我、離線快取 | F2 驗收全過 |
| **M7 打磨** | 花費保護、錯誤處理、離線提示、深色模式、Playwright smoke、實際用一週後調整 Planner 參數 | 自己每天用得下去 |

預估：M0–M3 是可用的最小版本（MVP），M4–M6 補齊體驗。

## 進度（2026-11-30）
| 里程碑 | 狀態 |
|--------|------|
| M0 骨架 + CI/CD | ✅ 程式完成；**待你提供 Cloudflare 帳號後首次部署** |
| M1 課綱內容 | ✅ 142 假名、79 漢字、718 語彙、78 文法、360 關係邊、13 題型藍圖（docs/07） |
| M2 學習引擎 | ✅ 信心矩陣、FSRS、Planner（含假名分級）、準備度；19 個單元測試 |
| M3 AI 對話核心 | ✅ AI 主動開場、試探→診斷→補洞→確認→收尾；mock 模式走完整輪；**待 API key 實測 Claude** |
| M4 Tool UI | ✅ 題目卡（選擇/聽解/★重組/把握度）、單字/漢字/文法/表格卡、試探結果、收尾、任務條 |
| M5 語音 | 🟡 Web Speech 朗讀/辨識、語音模式；Whisper 備援未做 |
| M6 卡片 | ✅ 自動成卡、篩選/搜尋、翻面、再考一次、用這些卡片考我、出處；離線快取（NetworkFirst） |
| M7 打磨 | 🟡 花費上限、登入鎖定已做；待實際使用一週後調整 |
