# 04 · CI/CD：更新就上線

> 狀態：Draft v0.1 ・ 2026-11-30

## 1. 流程

```
feature branch ──PR──► CI: typecheck · lint · unit test · build
                         └► Preview：wrangler versions upload → 預覽網址留言在 PR
main (merge/push) ──► CI 全綠 ──► D1 migrations apply (remote) ──► wrangler deploy ──► smoke test
```

- 單一環境 `production`（個人用，不另開 staging）；PR preview 用 Workers **versions**（不切流量），共用同一個 D1 → **preview 禁止寫入 migration**，只在 main 執行。
- 個人開發也可直接 push main → 自動上線（符合「更新就上線」）。

## 2. GitHub Actions

`.github/workflows/ci.yml`（單一檔案：`check` job 跑 PR 與 push；`deploy` job 只在 push main 且 check 通過後執行）
```yaml
jobs:
  check:
    steps:
      - checkout
      - pnpm/action-setup + setup-node (cache pnpm)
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

部署開關：repo **Variables** 設 `DEPLOY_ENABLED=true` 後，push main 才會部署（Cloudflare 設定好之前只跑檢查）。選用 `APP_URL` 讓部署後做 health check。

Worker runtime secrets（`ANTHROPIC_API_KEY`、`APP_PASSCODE`、`SESSION_SECRET`）用 `wrangler secret put` **手動設定一次**，不經 CI，降低外洩面。

## 3. 需要的 Cloudflare API Token 權限
用「Edit Cloudflare Workers」範本建立，並確認包含：
- Account › Workers Scripts: Edit
- Account › D1: Edit
- Account › Workers AI: Read（若用 STT 備援）
- Account › AI Gateway: Edit（選用）
- Account › Account Settings: Read

## 4. 版本與回滾
- 每次 deploy 是一個 Worker version；`wrangler rollback` 一鍵回上一版。
- D1 出事：Time Travel 還原到任意時間點（免費 7 天）。
- Migration 原則：只加不刪（additive），破壞性變更分兩次部署。
