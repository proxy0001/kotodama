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
| B | Claude 模型 `CLAUDE_MODEL` | `claude-haiku-5-5`（約 US$0.5/月，每天一次）；品質不夠可改 Sonnet 5.5（約 US$9/月）或 Opus 5.5（約 US$18/月），見 03 §9 |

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

## 加入新使用者（01 §10）
兩個地方都要加，缺一個都登不進去：
1. Google Cloud → Google Auth Platform → Audience → **Test users** 加上對方的 Gmail。
2. Cloudflare 的 `ALLOWED_EMAILS`（逗號分隔）加上同一個 Gmail：`pnpm exec wrangler secret put ALLOWED_EMAILS`。

對方第一次登入時會自動建立帳號與預設設定，資料與其他人完全分開。

## 從單人版升級：舊資料歸屬（一次性）
migration 0004 把升級前的資料標成 `user_id='__legacy__'`（repo 公開，不把 email 寫進程式）。部署後執行一次，把它歸給自己（`<email>` 換成你登入用的 Gmail，小寫）：

```bash
E='<email>'
pnpm exec wrangler d1 execute kotodama --remote --command "
DELETE FROM learner_profile WHERE user_id='$E' AND EXISTS (SELECT 1 FROM learner_profile WHERE user_id='__legacy__');
UPDATE learner_profile SET user_id='$E' WHERE user_id='__legacy__';
UPDATE OR REPLACE item_states SET user_id='$E' WHERE user_id='__legacy__';
UPDATE OR REPLACE usage SET user_id='$E' WHERE user_id='__legacy__';
UPDATE OR IGNORE kb_edges_learned SET user_id='$E' WHERE user_id='__legacy__';
UPDATE learner_notes SET user_id='$E' WHERE user_id='__legacy__';
UPDATE sessions SET user_id='$E' WHERE user_id='__legacy__';
UPDATE chat_messages SET user_id='$E' WHERE user_id='__legacy__';
UPDATE attempts SET user_id='$E' WHERE user_id='__legacy__';
UPDATE cards SET user_id='$E' WHERE user_id='__legacy__';"
```
（2026-11-30 已對正式環境執行過一次。）
