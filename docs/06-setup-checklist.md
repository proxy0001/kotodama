# 06 · 需要你提供的資訊 / 帳號

全部用免費方案；**唯一要花錢的是 Claude API**（見 03 §9）。

## 必要

| # | 項目 | 怎麼取得 | 給我的方式 |
|---|------|---------|-----------|
| 1 | **GitHub repo** | 在 GitHub 建一個空 repo（建議 private），例如 `kotodama` | 告訴我 repo 名稱，或在本機執行 `git remote add origin ...` |
| 2 | **Cloudflare 帳號**（Free） | dash.cloudflare.com 註冊 | — |
| 3 | **Cloudflare Account ID** | Dashboard 右側欄 / Workers 頁 | 放進 GitHub secret `CLOUDFLARE_ACCOUNT_ID` |
| 4 | **Cloudflare API Token** | My Profile → API Tokens → 範本「Edit Cloudflare Workers」+ 加 D1 Edit（04 §3） | 放進 GitHub secret `CLOUDFLARE_API_TOKEN`（**不要貼在對話裡**） |
| 5 | **Anthropic API Key** | console.anthropic.com → 儲值（最低約 US$5）→ API Keys；**建議設定月度 spend limit** | 部署後在本機執行 `wrangler secret put ANTHROPIC_API_KEY`（**不要貼在對話裡**） |
| 6 | **Google OAuth 用戶端**（免費） | 見下方「Google 登入設定」 | `wrangler secret put GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `ALLOWED_EMAILS`；本機則填進 `.dev.vars` |
| 7 | **SESSION_SECRET** | 任意長亂數（`openssl rand -hex 32`） | `wrangler secret put SESSION_SECRET` |

本機另需：`wrangler login`（瀏覽器授權一次）、安裝 pnpm（我可以幫你裝）。

## 部署者決定的（改 `wrangler.jsonc`，push 後生效）

| # | 問題 | 目前 |
|---|------|------|
| A | App 名稱 / 網址 | ことだま / `https://kotodama.g-proxy0001.workers.dev`（子網域要改再提） |
| B | Claude 模型 `CLAUDE_MODEL` | `claude-sonnet-5-5`（約 US$9/月，每天一次）；可改 Opus 5.5（約 US$18/月，品質最好）或 Haiku 5.5（約 US$0.5/月，品質需實測），見 03 §9 |

> 學習者自己的偏好（程度、考試日期、每次學習時間、振假名、語音）不在這裡，在 App 右上 ⚙ 設定調整，見 01 §7.5。

## 選用
- 自有網域（掛在 Cloudflare 上）— 沒有就用 workers.dev。
- Cloudflare AI Gateway（免費）— 建一個 gateway 名稱給我，可看 Claude 用量與 log。

## Google 登入設定（約 5 分鐘）
1. 開 [Google Cloud Console](https://console.cloud.google.com/) → 建立（或選一個）專案。
2. **Google Auth Platform → Branding / OAuth consent screen**：User type 選 **External**，填 App 名稱「ことだま」與你的 email；Audience 保持 **Testing**，在 **Test users** 加入你自己的 Gmail（Testing 模式只有測試使用者能登入，剛好符合個人用）。
3. **Clients → Create client** → Application type **Web application**：
   - Authorized JavaScript origins：`http://localhost:5173`、`https://<你的 workers.dev 網址>`
   - Authorized redirect URIs：`http://localhost:5173/api/auth/google/callback`、`https://<你的 workers.dev 網址>/api/auth/google/callback`
4. 複製 Client ID 與 Client secret：
   - 本機：寫進 `.dev.vars`（`GOOGLE_CLIENT_ID=…`、`GOOGLE_CLIENT_SECRET=…`、`ALLOWED_EMAILS=你的gmail`）
   - 線上：`wrangler secret put` 三個值
5. Scope 只用 `openid email profile`，不需要 Google 審核。
