# Owner Decision Log (`_ops/DECISIONS.md`)

Newest decisions first. Only the human owner adds or edits rows here. Every AI agent MUST obey these locked decisions and never silently reverse them in a later branch.

| Date | Decision | Owner | Reference |
|---|---|---|---|
| `YYYY-MM-DD` | Adopt Instant Dev-Stage-Prod workflow (`Review -> Dev -> Stage -> Prod`), Strategic Alignment Anchor, and GitHub Source-of-Truth Board. | Owner | Initial setup |
| `YYYY-MM-DD` | Keep Staging behind password lock + `noindex` + isolated test database + live payment key blocker; promote to Production in owner-approved batches only. | Owner | `AGENTS.md` |
