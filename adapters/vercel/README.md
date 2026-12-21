# Vercel Adapter

Use this adapter when hosting on Vercel (`$0` Hobby plan or Pro).

## Files to Copy Into Your Project

1. Copy `adapters/shared/release-core.mjs` -> `lib/release-core.mjs` (or keep `adapters/shared/release-core.mjs`).
2. Copy `adapters/vercel/middleware.js` -> `middleware.js` at your repository root (or `src/middleware.js` if your app uses `src/`).
3. Merge `adapters/vercel/vercel.json` headers into your `vercel.json` so preview deployments emit `X-Robots-Tag: noindex, nofollow, noarchive`.

## Environment Variables (Vercel Dashboard)

Open **Vercel -> Your Project -> Settings -> Environment Variables**:

1. Select ONLY **Preview** (uncheck Production) for:
   - `ENVIRONMENT` = `stage` on branch `staging` (and `dev` on branch `dev`, or set `DEV_HOSTS=dev.example.com`)
   - `PRODUCTION_HOSTS` = `example.com,www.example.com`
   - `DEV_HOSTS` = `dev.example.com`
   - `STAGING_CANONICAL_HOST` = `stage.example.com`
   - `STAGING_REDIRECT_FROM` = `staging.example.com`
   - `PROJECT_NAME` = `My Project`
   - `GITHUB_REPO` = `your-org/your-repo`
   - `STAGING_PASSWORD` = *(sensitive)* your stage passphrase
   - `DEV_PASSWORD` = *(sensitive)* optional dev passphrase
   - `GITHUB_RELEASE_TOKEN` = *(sensitive)* fine-grained GitHub PAT (`Contents: Read & write`, `Pull requests: Read-only`, `Checks: Read-only`, `Commit statuses: Read-only`; add ONLY on Stage)
   - `REQUIRE_PASSING_TESTS` = `true`
2. Select ONLY **Production** for:
   - `ENVIRONMENT` = `production`
   - `PRODUCTION_HOSTS` = `example.com,www.example.com`
3. Under **Settings -> Domains**, point `stage.example.com` to branch `staging` and `dev.example.com` to branch `dev`.
