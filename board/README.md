# GitHub Source-of-Truth 6-Stage Board (`board/`)

Your GitHub Issues and Pull Requests are always the single source of truth. Choose the board view that fits your workflow:

---

## Option A: Zero-Infrastructure GitHub Projects Board (`$0`, Ready in 2 Minutes)

No extra Worker, database, or webpage required.

1. Run once to install all 6 stage labels, alignment labels, and AI role labels:
   ```bash
   node scripts/setup-labels.mjs
   ```
2. Open your repository on GitHub -> click the **Projects** tab -> click **New project** -> choose **Board** -> click **Create project**.
3. Rename or add these exact 6 columns:
   - `Intake` (`stage:intake`)
   - `Building` (`stage:building`)
   - `AI Review` (`stage:ai-review`)
   - `Your Eyes` (`stage:your-eyes`)
   - `Staging` (`stage:staging`)
   - `Done` (`stage:done`)
4. Open **Project Settings -> Workflows -> Auto-add to project**, point it to your repository, and let every new deliverable issue appear automatically.

---

## Option B: Optional Live Web Board (Webhook + 15-Minute Backup Cron)

Use `board/worker/` + `board/web/index.html` if you want a custom fast phone-friendly Kanban board showing **Whose Turn** (`Owner`, `Builder AI`, `Reviewer AI`), **Alignment Badges** (`Aligned` vs `Sandbox / Drift`), and a slide-over drawer with every AI's comments on each ticket.

### Setup Steps
1. Create a Cloudflare D1 database:
   ```bash
   npx wrangler d1 create ai-release-kit-board
   ```
2. Run the schema from `board/worker/schema.sql`:
   ```bash
   npx wrangler d1 execute ai-release-kit-board --remote --file=board/worker/schema.sql
   ```
3. Copy `board/worker/wrangler.toml.example` -> `board/worker/wrangler.toml`, fill your D1 `database_id`, `GITHUB_REPO`, and exact `ALLOWED_ORIGIN` (no wildcard `*` CORS is sent by default), then deploy:
   ```bash
   npx wrangler deploy --config board/worker/wrangler.toml
   ```
4. Add three secrets to the Worker (`GH_TOKEN` with `Issues: Read`, `Pull requests: Read`; `GH_WEBHOOK_SECRET` matching your GitHub webhook secret; and `BOARD_READ_TOKEN` for authenticating `/api/board` reads):
   ```bash
   npx wrangler secret put GH_TOKEN --config board/worker/wrangler.toml
   npx wrangler secret put GH_WEBHOOK_SECRET --config board/worker/wrangler.toml
   npx wrangler secret put BOARD_READ_TOKEN --config board/worker/wrangler.toml
   ```
   *Security note:* `GET /api/board` **fails closed (`503`)** unless you set `BOARD_READ_TOKEN` (recommended for private repos; send `Authorization: Bearer <BOARD_READ_TOKEN>` from your Stage proxy or private client) OR explicitly opt into a public board with `BOARD_PUBLIC = "true"` in `wrangler.toml`. Owner comment attribution is verified strictly from authenticated GitHub metadata (`author_association === "OWNER"` or exact match against `REPO_OWNER` / the owner prefix of `GITHUB_REPO`), never from comment text prefixes like `[Owner]`.
5. On GitHub (**Settings -> Webhooks -> Add webhook**), point Payload URL to `https://<your-worker>.workers.dev/github`, set Content type to `application/json`, paste `GH_WEBHOOK_SECRET`, and select **Issues**, **Issue comments**, and **Pull requests**.
6. Host `board/web/index.html` behind your Staging lock (or private Cloudflare Access route) and proxy `/api/board` with your `BOARD_READ_TOKEN` header.
