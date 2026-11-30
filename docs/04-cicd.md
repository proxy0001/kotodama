# 04 · CI/CD：更新就上線

> 狀態：v0.2（與程式同步）・ 2026-11-30

## 1. 流程

```
PR ──► check: typecheck · unit test · build
main (merge/push) ──► check 全綠 ──► D1 migrations apply (remote) ──► wrangler deploy ──► smoke test (/api/health)
```

- 單一環境 `production`（個人用，不另開 staging）。migration 只在 main 執行。
- （未實作）PR preview：`wrangler versions upload` 產生預覽網址；共用同一個 D1，所以 preview 不得跑 migration。
- 個人開發也可直接 push main → 自動上線（符合「更新就上線」）。

## 2. GitHub Actions

`.github/workflows/ci.yml`（單一檔案：`check` job 跑 PR 與 push；`deploy` job 只在 push main 且 check 通過後執行）
```yaml
jobs:
  check:
    steps:
      - checkout
      - actions/checkout@v7 · pnpm/action-setup@v6 · actions/setup-node@v7（cache pnpm）
      - pnpm install --frozen-lockfile
      - pnpm typecheck && pnpm test && pnpm build
```

deploy job：
```yaml
      - pnpm build
      - npx wrangler d1 migrations apply kotodama --remote
      - npx wrangler deploy
      - curl -f $APP_URL/api/health   # 設定 repo variable APP_URL 才會跑
    env:
      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}
      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}
```

Actions 版本：三個 action 都用 Node 24 執行（GitHub 已淘汰 Node 20 的 action runtime，2026-11-30 升級）。build 用的 Node 也是 24（`node-version: 24`，與本機一致）。

部署開關：repo **Variables** 設 `DEPLOY_ENABLED=true` 後，push main 才會部署（Cloudflare 設定好之前只跑檢查）。選用 `APP_URL` 讓部署後做 health check。

Worker runtime secrets（`ANTHROPIC_API_KEY`、`GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`ALLOWED_EMAILS`、`SESSION_SECRET`）用 `wrangler secret put` **手動設定一次**，不經 CI，降低外洩面。

## 3. 需要的 Cloudflare API Token 權限
用「Edit Cloudflare Workers」範本建立，並確認包含：
- Account › Workers Scripts: Edit
- Account › D1: Edit
- Account › Workers AI: Read（語音轉文字備援，03 ADR-003；部署時若出現 AI 綁定權限錯誤就是缺這個）
- （選用）AI Gateway: Edit
- Account › Account Settings: Read

## 4. 版本與回滾
- 每次 deploy 是一個 Worker version；`wrangler rollback` 一鍵回上一版。
- D1 出事：Time Travel 還原到任意時間點（免費 7 天）。
- Migration 原則：只加不刪（additive），破壞性變更分兩次部署。
