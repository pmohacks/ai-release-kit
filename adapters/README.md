# Multi-Stack Hosting Adapters (`adapters/`)

Pick the single adapter matching where your app or site is hosted. All three edge adapters (`cloudflare-pages`, `vercel`, `netlify`) wrap the exact same Web-Standard module (`adapters/shared/release-core.mjs`), so Dev lock (`dev.*`), Stage lock (`stage.*` + `/release/`), optional `staging.* -> stage.*` forwarding, exact-commit test checks, rollback locks, and live payment guards work identically everywhere.

| Host | Adapter Path | Free Plan Support | How Dev & Stage Isolation Work |
|---|---|---|---|
| **Cloudflare Pages** (Recommended) | `adapters/cloudflare-pages/` | `$0` (Unlimited bandwidth, 100k req/day) | Pages Functions `_middleware.js` + Preview variables (`dev` & `staging` branches) + optional D1 release history table |
| **Vercel** | `adapters/vercel/` | `$0` Hobby plan | Edge Middleware (`middleware.js`) + `VERCEL_ENV=preview` scoped variables (never enabled on Production) |
| **Netlify** | `adapters/netlify/` | `$0` Starter plan | Netlify Edge Function (`staging-gate.js`) + `[context.staging]` / `dev` branch deploy scopes |
| **Any Other Host** (VPS, Docker, AWS, GitHub Pages) | `adapters/github-actions/` | `$0` | `.github/workflows/release-controls.yml` manual dispatch with GitHub `production` environment required reviewer |

Optional **Step 0 Disposable Review (`review.yourdomain.com`)** runs cleanly on `review/worker/` (`$0` Cloudflare Workers free tier) alongside ANY host above.

---

## Universal Safety Rules Across Every Adapter

1. **No secrets in Production:** Set `DEV_PASSWORD`, `STAGING_PASSWORD`, and `GITHUB_RELEASE_TOKEN` strictly outside Production. Never add `GITHUB_RELEASE_TOKEN` to `dev.*` so Dev never gets a Push Live button.
2. **Production hosts list:** Set `PRODUCTION_HOSTS` (comma-separated, e.g. `example.com,www.example.com`) everywhere so Production always bypasses passwords and returns `404` for `/release/`, `/__staging-*`, and `/__dev-*`.
3. **Live payment key guard:** Call `assertSafePaymentKey(secretKey, env)` before handling any payment SDK or checkout session so live charge keys (`sk_live_`, `rk_live_`, etc.) throw immediately on both Dev and Stage.
