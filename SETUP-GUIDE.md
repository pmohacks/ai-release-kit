# Literal Click-by-Click Setup Guide (10 Minutes)

This guide covers ONLY the browser steps that need your personal login. Run `node scripts/bootstrap.mjs` locally (or let your AI run Mode A from `SKILL.md`) for everything else.

Your clean 4-address setup:
- **Step 0 (Optional) · Review:** `review.yourdomain.com` (throwaway sketches, zero Git history; skip for bug fixes or copy edits)
- **Gate 1 · Dev:** `dev.yourdomain.com` (password locked, isolated DB, zero Push Live button)
- **Gate 2 · Stage:** `stage.yourdomain.com` (password locked, `/release/` Control Hub, exact-commit test gate, rollback locks; optional `staging.` automatic forward)
- **Gate 3 · Live:** `yourdomain.com` (public site, batch releases only)

---

## Step 1: Create Your Repository & Branches (2 Minutes)

1. Open [GitHub New Repository](https://github.com/new) (or click the green **Use this template** button at the top right).
2. Name your repository (for example, `my-product`) and pick **Private** or **Public**. Click **Create repository**.
3. Run once inside your local repository folder:
   ```bash
   node scripts/bootstrap.mjs
   ALLOW_STAGING_PUSH=1 git push -u origin staging
   git push -u origin dev
   ```

---

## Step 2: Create One Least-Privilege Stage Release Token (2 Minutes)

This scoped token powers **Add Live Updates to Stage**, **Exact-Commit Test Verification**, **Push Stage Batch Live**, and **Roll Back Live** inside `/release/` on `stage.yourdomain.com` (NEVER added to Dev or Live):

1. Open `https://github.com/settings/personal-access-tokens/new` while signed into the GitHub account that owns this repository.
2. In **Token name**, enter `stage-release-controls`.
3. In **Expiration**, select **90 days** (set a quarterly reminder).
4. Under **Repository access**, choose **Only select repositories** and pick ONLY this single repository.
5. Expand **Permissions -> Repository permissions** and set ONLY these **4 permissions** (leave everything else at No access):
   - **Contents:** `Read and write`
   - **Pull requests:** `Read-only`
   - **Checks:** `Read-only`
   - **Commit statuses:** `Read-only`
6. Click the green **Generate token** button at the bottom.
7. Copy the token right away (GitHub shows it only once). Never paste it into chat or commit it to Git.

---

## Step 3: Wire Your Hosting Adapter (`dev.`, `stage.`, Live)

Review `scripts/install-into-repo.sh` and `scripts/bootstrap.mjs` in your audited/pinned copy of AI Release Kit first, then run the non-destructive installer to copy files and automatically rewrite `release-core.mjs` import paths without touching your `README.md`, `LICENSE`, or application code:

```bash
# Audit scripts/install-into-repo.sh before running
bash scripts/install-into-repo.sh /path/to/your-repo --host cloudflare --with-review --with-board
# Swap --host cloudflare for: --host vercel | --host netlify | --host github
```

Then follow ONLY the hosting section below matching your host. **Critical rule:** Put `STAGING_PASSWORD`, `DEV_PASSWORD`, `STAGING_GATE_KEY`, `DEV_GATE_KEY`, and `GITHUB_RELEASE_TOKEN` strictly outside Production. Stage and Dev **fail closed with HTTP `503`** whenever their passphrase or `ENVIRONMENT` is unset. Use **12+ character passphrases** (for example, 4 random words) and generate `*_GATE_KEY` peppers with `openssl rand -hex 32`. NEVER mount `GITHUB_RELEASE_TOKEN` on Dev or Live.

### Option A: Cloudflare Pages (Recommended)
1. Run the installer with `--host cloudflare` (or copy `adapters/cloudflare-pages/functions/_middleware.js` and `staging-release-data.js` into `functions/`, copy `adapters/shared/release-core.mjs` -> `functions/_lib/release-core.mjs`, and update the import path in `_middleware.js`).
2. Open `https://dash.cloudflare.com/` -> **Workers & Pages** -> click your Pages project -> **Settings** -> **Environment variables**.
3. Under **Preview** (NEVER Production) add:
   - `ENVIRONMENT` = `stage` *(for `staging` branch deploys; set `DEV_HOSTS=dev.example.com` so `dev.example.com` automatically switches to locked Dev mode with no Push Live controls)*
   - `PRODUCTION_HOSTS` = `example.com,www.example.com`
   - `DEV_HOSTS` = `dev.example.com`
   - `STAGING_CANONICAL_HOST` = `stage.example.com`
   - `STAGING_REDIRECT_FROM` = `staging.example.com` *(optional seamless forwarding from old links)*
   - `PROJECT_NAME` = `My Project`
   - `GITHUB_REPO` = `your-org/your-repo`
   - `STAGING_PASSWORD` = *(click **Encrypt**)* strong 12+ character stage passphrase
   - `STAGING_GATE_KEY` = *(click **Encrypt**)* 32-byte random hex key (`openssl rand -hex 32`)
   - `DEV_PASSWORD` = *(click **Encrypt**)* optional separate 12+ character dev passphrase (falls back to `STAGING_PASSWORD` if omitted)
   - `DEV_GATE_KEY` = *(click **Encrypt**)* optional separate 32-byte random hex key
   - `GITHUB_RELEASE_TOKEN` = *(click **Encrypt**)* the token from Step 2
   - `REQUIRE_PASSING_TESTS` = `true`
4. Under **Production**, add ONLY:
   - `ENVIRONMENT` = `production`
   - `PRODUCTION_HOSTS` = `example.com,www.example.com`
5. Attach custom domains: `stage.example.com` -> branch `staging`, `dev.example.com` -> branch `dev` (or Preview), and optional `staging.example.com` -> branch `staging` (auto-redirects `308` -> `stage.example.com`).
6. Optional D1 binding `DB` (Preview): stores `release_history` (exact pre-release SHAs + double-rollback lock) AND `gate_rate_limits` (persistent brute-force login lockout across edge nodes).

### Option B: Vercel
1. Copy `adapters/vercel/middleware.js` and `adapters/vercel/vercel.json` to your repo root (alongside `lib/release-core.mjs`).
2. Open `https://vercel.com/dashboard` -> select project -> **Settings** -> **Environment Variables**.
3. Check ONLY **Preview** for `PRODUCTION_HOSTS`, `DEV_HOSTS` (`dev.example.com`), `STAGING_CANONICAL_HOST` (`stage.example.com`), `STAGING_REDIRECT_FROM` (`staging.example.com`), `PROJECT_NAME`, `GITHUB_REPO`, `STAGING_PASSWORD`, `DEV_PASSWORD`, `GITHUB_RELEASE_TOKEN`, and `REQUIRE_PASSING_TESTS=true`. Scope `ENVIRONMENT=stage` to `staging` branch and `ENVIRONMENT=dev` to `dev` branch.
4. Check ONLY **Production** for `ENVIRONMENT=production` and `PRODUCTION_HOSTS`.
5. Under **Settings -> Domains**, point `stage.example.com` -> `staging` and `dev.example.com` -> `dev`.

### Option C: Netlify
1. Copy `adapters/netlify/netlify/edge-functions/staging-gate.js` and `adapters/netlify/netlify.toml` (plus `release-core.mjs`).
2. Under **Site configuration -> Build & deploy -> Branches**, add `staging` and `dev`.
3. Scope Stage variables (`ENVIRONMENT=stage`, `STAGING_PASSWORD`, `GITHUB_RELEASE_TOKEN`, `REQUIRE_PASSING_TESTS=true`, `STAGING_CANONICAL_HOST`, `STAGING_REDIRECT_FROM`) strictly to branch deploy `staging`, and scope Dev variables (`ENVIRONMENT=dev`, `DEV_PASSWORD`) strictly to `dev`.
4. Under **Domain management -> Branch subdomains**, map `stage.example.com` -> `staging` and `dev.example.com` -> `dev`.

### Option D: GitHub Actions / Any Host (VPS, Docker, AWS, Static)
1. Run `bash scripts/install-into-repo.sh /path/to/your-repo --host github` (or copy `adapters/github-actions/workflows/release-controls.yml` into `.github/workflows/`).
2. Under **Settings -> Secrets and variables -> Actions -> Variables**, add `PROD_BRANCH` (`main`) and `STAGING_BRANCH` (`staging`).
3. Under **Settings -> Environments**, create `production` -> check **Required reviewers** -> add yourself -> **Save protection rules**.
4. Trigger `sync_staging`, `push_live`, or `rollback_live` anytime from **Actions -> AI Release Kit Controls**.

---

## Step 4 (Optional, 2 Minutes): Add Step 0 Disposable Review (`review.yourdomain.com`)

Skip this step if you only want `dev -> stage -> live`, or deploy once alongside ANY host above (`$0` Cloudflare Workers free tier):

1. Open `review/worker/` in your terminal and run:
   ```bash
   npx wrangler kv namespace create REVIEW_KV
   ```
2. Copy `review/worker/wrangler.toml.example` -> `review/worker/wrangler.toml` and paste the `REVIEW_KV` `id`.
3. Create your secrets (never stored in Git):
   ```bash
   npx wrangler secret put REVIEW_PASSWORD
   npx wrangler secret put REVIEW_GATE_KEY
   npx wrangler secret put REVIEW_PUBLISH_TOKEN
   ```
4. Deploy and attach `review.example.com`:
   ```bash
   npx wrangler deploy
   ```
5. Publish throwaway sketches anytime with `node review/publish-review.mjs --slug layout-v1 --file ./sketch.html`.

---

## Step 5: Turn On Your 6-Stage Board (2 Minutes)

```bash
node scripts/setup-labels.mjs
```

Then choose either:
- **Zero-Infra Board:** On GitHub, open **Projects -> New project -> Board** and create columns: `Intake`, `Building`, `AI Review`, `Your Eyes`, `Stage`, `Done`.
- **Optional Live Web Board:** Follow `board/README.md` to deploy the lightweight Cloudflare Worker webhook sync + static board page.
