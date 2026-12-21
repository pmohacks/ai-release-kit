# Cloudflare Pages Adapter

Use this adapter when hosting on Cloudflare Pages (`$0` Free plan).

## Files to Copy Into Your Project

1. Copy `adapters/shared/release-core.mjs` -> `functions/_lib/release-core.mjs` (or adjust the import path at the top of `functions/_middleware.js`).
2. Copy `adapters/cloudflare-pages/functions/_middleware.js` -> `functions/_middleware.js`.
3. Copy `adapters/cloudflare-pages/functions/staging-release-data.js` -> `functions/staging-release-data.js`.

## Environment Variables (Cloudflare Dashboard)

Open **Workers & Pages -> Your Project -> Settings -> Environment variables**:

1. Under **Preview** ONLY (NEVER Production):
   - `ENVIRONMENT` = `stage`
   - `PRODUCTION_HOSTS` = `example.com,www.example.com`
   - `DEV_HOSTS` = `dev.example.com` *(switches automatically to blue Private Dev lock with zero `/release/` button)*
   - `STAGING_CANONICAL_HOST` = `stage.example.com`
   - `STAGING_REDIRECT_FROM` = `staging.example.com` *(optional seamless `308` redirect)*
   - `PROJECT_NAME` = `My Project`
   - `GITHUB_REPO` = `your-org/your-repo`
   - `STAGING_PASSWORD` = *(Encrypt)* strong stage passphrase
   - `DEV_PASSWORD` = *(Encrypt)* optional separate dev passphrase
   - `GITHUB_RELEASE_TOKEN` = *(Encrypt)* fine-grained GitHub PAT (`Contents: Read & write`, `Pull requests: Read-only`, `Checks: Read-only`, `Commit statuses: Read-only`)
   - `REQUIRE_PASSING_TESTS` = `true`
2. Under **Production** ONLY:
   - `ENVIRONMENT` = `production`
   - `PRODUCTION_HOSTS` = `example.com,www.example.com`
3. Optional D1 binding `DB` (Preview): if bound, `/release/` persists `release_history` so rollbacks target exact pre-release SHAs and double-rollback locks enforce cleanly.
