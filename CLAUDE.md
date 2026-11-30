# CLAUDE.md

## 開發模式：SDD
- `docs/` 是唯一真相。行為改變前，先更新對應規格（01 產品 / 02 引擎 / 03 架構），再寫程式。
- 每個 PR 說明對應的規格章節與驗收項目（`docs/01-product-spec.md` §8）。

## 原則
- 「該練哪些、優先順序」由 `src/worker/engine/`（純函式、有測試）決定；「怎麼問、怎麼教、形式與順序」交給 AI 自主（工具箱，docs/01 §4.2）。
- 作答判分與記錄是確定性的，在 Worker 完成；唯一例外是開放回答，由 AI 用 `log_practice` 記錄（docs/02 §5.3）。
- AI 透過 tools 驅動 UI；純文字訊息保持簡短。
- 前後端共用的型別、zod schema、常數（`START_TOKEN`、`HUMAN_TOOLS`、`profilePatchSchema`…）只放 `src/shared/`，不要兩邊各寫一份。
- 說明文字用繁體中文；日文內容結構化（含讀音），由前端渲染振假名。

- 工具對學生隱形：kb / web / note 工具在前端無 UI，AI 不描述自己在做什麼（docs/01 原則 9）。

## Claude / harness
- Vercel AI SDK 7 + `@ai-sdk/anthropic`（docs/03 ADR-002）；模型由 `CLAUDE_MODEL` 決定（預設 `claude-haiku-5-5`，`mock` = 本機腳本模型；換模型先看 docs/03 §9，模型差異在 `src/worker/ai/models.ts`）。
- adaptive thinking、effort、streaming、prompt caching（兩段 system：固定教學法 + 每 session 凍結的 context）；`fallbacks: "default"` 只在支援的模型（非 Haiku）送。
- 每回合最多一個需作答工具；即時進度掛在最新 tool output 的 `graded` 上，不改快取前綴。

## 指令
- `pnpm dev` / `pnpm test` / `pnpm typecheck` / `pnpm build` / `pnpm content` / `pnpm db:migrate:local`
