# GitHub Actions / Generic Host Adapter

Use this adapter when deploying to a VPS, Docker container, Fly.io, Render, AWS S3/CloudFront, GitHub Pages, or any stack without edge middleware.

## How It Works

1. Run `bash scripts/install-into-repo.sh /path/to/your-repo --host github` (or copy `adapters/github-actions/workflows/release-controls.yml` and `ai-notes-check.yml` into `.github/workflows/`). `.github/workflows/release-controls.yml` gives you safe release actions directly inside GitHub's **Actions -> AI Release Kit Controls -> Run workflow** menu:
   - `sync_staging`: Non-destructive `main -> staging` merge.
   - `push_live`: Requires typing `YES`, verifies `staging` is NOT behind `main` (including any live rollback commits), then merges `staging -> main`.
   - `rollback_live`: Requires typing `YES`, enforces the **double-rollback lock**, and creates a forward-only tree-restore commit on `main` without rewriting history.
2. Pair it with GitHub **Environments -> `production` -> Required reviewers** (plus passing CI status checks) so only you can approve Production deployments.
3. For Dev/Stage password locks on static/VPS hosts, enable basic auth + `X-Robots-Tag: noindex, nofollow, noarchive` on `dev.*` and `stage.*`, and add an automatic `308` redirect from `staging.*` -> `stage.*` if desired.
4. For Optional Step 0 (`review.*`), `review/worker/` works alongside this adapter with zero changes to your VPS or static host (`$0` Cloudflare Workers free tier).
