# ことだま · AI 日文家教（JLPT N5）

會先考你、再教你的 AI 日文家教。以沈伯洋「先寫考卷再讀書」為核心：AI 主動出題 → 找出不會/猜對的地方 → 只教今天的痛點 → 達標就休息。

- 線上：https://kotodama.g-proxy0001.workers.dev （Google 登入，限允許名單）
- PWA（手機可安裝）・ Cloudflare Workers + D1 ・ Claude ・ assistant-ui
- 開發模式：**SDD（Spec-Driven Development）**——先改規格，再寫程式。

## 本機開發

```bash
corepack enable pnpm && pnpm install
cp .dev.vars.example .dev.vars        # 填 ANTHROPIC_API_KEY；或加 CLAUDE_MODEL=mock 免 key 測 UI
pnpm db:migrate:local
pnpm dev                              # http://localhost:5173 （有設 Google 就用 Google 登入，否則用 APP_PASSCODE）
pnpm test && pnpm typecheck
pnpm content                          # 修改 content/sources/* 後重建 curriculum.json
```

## 首次部署（一次性）

```bash
pnpm exec wrangler login
pnpm exec wrangler d1 create kotodama      # 把 database_id 填進 wrangler.jsonc
pnpm exec wrangler secret put ANTHROPIC_API_KEY
pnpm exec wrangler secret put GOOGLE_CLIENT_ID
pnpm exec wrangler secret put GOOGLE_CLIENT_SECRET
pnpm exec wrangler secret put ALLOWED_EMAILS   # 你的 Gmail，多個用逗號
pnpm exec wrangler secret put SESSION_SECRET   # 任意長亂數
```
之後 push 到 `main`，GitHub Actions 自動 migrate + deploy（需 repo secrets `CLOUDFLARE_API_TOKEN`、`CLOUDFLARE_ACCOUNT_ID`）。

## 規格文件
| 文件 | 內容 |
|------|------|
| [00 研究](docs/00-research.md) | 沈伯洋讀書法、assistant-ui 能力、N5 範疇、Cloudflare 免費額度、語音可行性 |
| [01 產品規格](docs/01-product-spec.md) | 原則、Session 流程、題型、卡片、UI/UX、驗收標準 |
| [02 學習引擎](docs/02-learning-engine.md) | 課綱地圖、學習者模型、信心矩陣、Planner、Claude 工具 |
| [03 技術架構](docs/03-architecture.md) | 系統圖、選型 ADR、資料模型、API、PWA、安全、成本 |
| [04 CI/CD](docs/04-cicd.md) | GitHub Actions → Cloudflare 自動部署 |
| [05 路線圖](docs/05-roadmap.md) | M0–M7 里程碑、進度、待辦 |
| [06 部署設定](docs/06-setup-checklist.md) | 部署需要的帳號、密鑰（學習者偏好在 App ⚙ 設定，見 01 §7.5） |
| [07 知識架構](docs/07-knowledge-architecture.md) | 出題藍圖 / 概念網 / 事實三層、無向量檢索、知識累積 |
