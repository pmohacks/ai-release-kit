# Netlify Adapter

Use this adapter when hosting on Netlify (`$0` Starter plan or Pro).

## Files to Copy Into Your Project

1. Copy `adapters/shared/release-core.mjs` -> `netlify/edge-functions/_lib/release-core.mjs` (or update the import path in `staging-gate.js`).
2. Copy `adapters/netlify/netlify/edge-functions/staging-gate.js` -> `netlify/edge-functions/staging-gate.js`.
3. Copy or merge `adapters/netlify/netlify.toml` -> `netlify.toml` at your repository root.

## Environment Variables (Netlify Dashboard)

Open **Netlify -> Your Site -> Site configuration -> Environment variables**:

1. Set scope to **Branch deploys (`staging`)** ONLY (NEVER Production) for:
   - `ENVIRONMENT` = `stage`
   - `PRODUCTION_HOSTS` = `example.com,www.example.com`
   - `STAGING_CANONICAL_HOST` = `stage.example.com`
   - `STAGING_REDIRECT_FROM` = `staging.example.com`
   - `PROJECT_NAME` = `My Project`
   - `GITHUB_REPO` = `your-org/your-repo`
   - `STAGING_PASSWORD` = *(secret)* your stage passphrase
   - `GITHUB_RELEASE_TOKEN` = *(secret)* fine-grained GitHub PAT (`Contents: Read & write`, `Pull requests: Read-only`, `Checks: Read-only`, `Commit statuses: Read-only`)
   - `REQUIRE_PASSING_TESTS` = `true`
2. Set scope to **Branch deploys (`dev`)** ONLY for `ENVIRONMENT=dev`, `DEV_HOSTS=dev.example.com`, `DEV_PASSWORD`, and `PRODUCTION_HOSTS` (with NO `GITHUB_RELEASE_TOKEN`).
3. Set scope to **Production** ONLY for `ENVIRONMENT=production` and `PRODUCTION_HOSTS`.
4. Under **Domain management -> Branch subdomains**, assign `stage.example.com` -> `staging` and `dev.example.com` -> `dev`.
