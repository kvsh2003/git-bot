# GitHub App & OAuth Setup Guide

Kaishi AI DevOps strictly separates **staff sign-in (GitHub OAuth App)** from **repository automation (GitHub App installation tokens)**.

## 1. GitHub OAuth App (Staff Sign-In Only)

1. Go to **GitHub Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Set **Homepage URL** to `https://your-domain.com` (or `http://localhost:3000`).
3. Set **Authorization callback URL** to `https://your-domain.com/api/auth/callback/github`.
4. Copy **Client ID** → `AUTH_GITHUB_ID` and **Client Secret** → `AUTH_GITHUB_SECRET`.
5. Note: Signing in via GitHub OAuth never grants access automatically. Users must first be invited via **Settings → Invite Staff User**.

## 2. GitHub App (Automation Bot)

1. Go to **GitHub Settings (or Org Settings) → Developer settings → GitHub Apps → New GitHub App**.
2. **Webhook URL**: `https://your-domain.com/api/webhooks/github` (for local development, use an HTTPS tunnel such as Cloudflare Tunnel or ngrok).
3. **Webhook Secret**: Generate a strong random secret (`openssl rand -hex 32`) → set as `GITHUB_WEBHOOK_SECRET`.
4. **Least-Privilege Permissions**:
   - **Metadata**: Read-only (mandatory)
   - **Contents**: Read-only (elevate to Read & Write only if you intend to enable Automatic Merge)
   - **Pull requests**: Read & Write
   - **Checks**: Read & Write
   - **Commit statuses**: Read-only
   - **Actions**: Read-only
   - Do **not** grant Organization Administration write permissions by default.
5. **Subscribe to Events**:
   - `pull_request`, `pull_request_review`, `push`, `check_run`, `check_suite`, `status`, `workflow_run`, `installation`, `installation_repositories`, `repository`, `merge_group`.
6. **Generate Private Key**: Click **Generate a private key** to download the `.pem` file.
   - Store outside Git and reference via `GITHUB_APP_PRIVATE_KEY_PATH=/run/secrets/github-app.pem` OR inline escaped newlines in `GITHUB_APP_PRIVATE_KEY`.
7. Record **App ID** (`GITHUB_APP_ID`) and **App Slug** (`GITHUB_APP_SLUG`).

## 3. Existing & Future Repository Synchronization

- When installing the GitHub App on an account or organization, select **All repositories** so newly created repositories are automatically authorized and synchronized on `repository` / `installation_repositories` webhooks and periodic reconciliation (`RECONCILIATION_INTERVAL_SECONDS`).
- If you select **Only select repositories**, Kaishi AI DevOps strictly respects that boundary and marks removed repositories as `authorized: false` (`REMOVED`).

## 4. Branch Protection & Rulesets

Installing the GitHub App does **not** alter branch protection. Configure GitHub Branch Protection / Rulesets on `main` (and release branches) to:
- Require pull request approvals (e.g., 1+ human reviewers).
- Require status checks including `Kaishi AI DevOps / PR Validation` and your CI workflows.
- **Do not** grant the bot a branch protection bypass role.

