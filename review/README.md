# Step 0 (Optional): Disposable Visual Review Scratchpad (`review.yourdomain.com`)

A lightweight, throwaway viewer for rough layouts, design ideas, and early AI visual experiments before a single line enters your Dev codebase.

---

## Why Keep Review Separate From Dev?

Most vibe-coders let AI dump 20 half-baked visual experiments straight into their working codebase. Soon nobody knows which files belong to real features, which CSS breaks production, or what decisions actually shipped.

Keeping **Optional Review (`review.yourdomain.com`)** as a throwaway KV scratchpad solves this cleanly:
- **Zero Git clutter:** Publishing a visual sketch creates zero branches, zero PRs, and zero commit history.
- **Zero broken Dev builds:** Your real code on `dev.yourdomain.com` stays clean, tested, and ready to promote to Stage.
- **Two clear actions:** Look at a mockup and either click **Build this** (promote intentionally to a real Gate 1 Dev ticket + branch) or **Trash it** (gone cleanly in one click, or auto-expires after 14 days).

---

## When to Use Step 0 vs Skip Step 0

| Situation | Use Step 0 (`review.`)? | Where to Start |
|---|---|---|
| Rough layout, landing page, pricing table, dashboard concept, early UI idea | **Yes (Optional Step 0)** | Publish throwaway HTML to `review.yourdomain.com/r/<slug>`, review on Desktop + Phone, click **Build this** or **Trash it** |
| Bug fix, database/API logic tweak, routine copy edit, security or test update | **Skip Step 0 completely** | Start directly on **Gate 1 (`dev.yourdomain.com`)** on a `fix/*` or `feat/*` branch |

---

## 2-Minute Setup (`$0` Free Cloudflare Workers + KV)

`review/worker/` works alongside **any** main host (Cloudflare Pages, Vercel, Netlify, or VPS/Docker) on Cloudflare's `$0` Free Workers plan (100,000 requests/day):

1. Install Wrangler or open your terminal inside `review/worker/`:
   ```bash
   npx wrangler kv namespace create REVIEW_KV
   ```
2. Copy `review/worker/wrangler.toml.example` -> `review/worker/wrangler.toml` and paste the returned `id`.
3. Set your two secrets (never stored in Git):
   ```bash
   npx wrangler secret put REVIEW_PASSWORD
   npx wrangler secret put REVIEW_PUBLISH_TOKEN
   ```
4. Deploy the Review Worker and attach custom domain `review.yourdomain.com` in Cloudflare Dashboard -> **Workers & Pages -> `ai-release-kit-review` -> Settings -> Domains & Routes**:
   ```bash
   npx wrangler deploy
   ```

---

## Publishing a Throwaway Mockup (From Terminal or Any AI)

```bash
export REVIEW_BASE_URL="https://review.yourdomain.com"
export REVIEW_PUBLISH_TOKEN="<your-review-publish-token>"

node review/publish-review.mjs \
  --slug pricing-v2 \
  --title "Pricing Card Sketch v2" \
  --summary "Testing 3-column vs 2-column layout before coding Dev branch" \
  --file ./sketch.html
```

Or test your payload locally with zero network calls:

```bash
node review/publish-review.mjs --slug pricing-v2 --file ./sketch.html --dry-run
```
