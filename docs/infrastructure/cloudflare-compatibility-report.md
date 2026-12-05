# Cloudflare compatibility report — 2026-12-05

Ran `pnpm dlx vinext@1.4.7 check` separately in apps/landing, apps/auth and apps/web in isolated worktree at b8ba8d4449f7d2b32aa2537b4c5d6ff7f1071ab7. Node v22.14.0, pnpm 10.15.1. All three CLI exits were 0, but the report explicitly includes failures. A zero exit code is not a release gate. No build, deployment or runtime tests were performed. The checkout remained clean after scans.

| App | Scanner score | Supported | Partial | Issues |
| --- | --- | --- | --- | --- |
| landing | 86% | 9 | 1 | 1 |
| auth | 96% | 12 | 1 | 0 |
| web | 87% | 24 | 4 | 2 |

## Critical web blocker
The scanner reports `src/app/ is ignored` because a root-level `pages/` directory is present. It detected Pages Router, zero pages and a custom `_document`, not the production App Router. Do NOT move hundreds of routes or delete the custom document based solely on scanner output. Reproduce in a disposable build, inspect directory-selection behavior and evaluate OpenNext (registry version 1.20.20 observed) against the same checkout. Require route manifest parity and authenticated runtime tests before choosing adapter. Additional web issues: `__dirname`/`__filename` in src/lib/assistant/build-knowledge.ts and knowledge-search.ts; partial Turbopack/webpack loaders, typedRoutes and Sentry integration. `next/server` imports detected in 714 files. Scanner did not validate native sharp, PDF/ZIP, KMS, jobs or Supabase interactions; they remain open.

## Landing
Scanner reports CommonJS globals inside public/assets/draco/draco_decoder.js and draco_wasm_wrapper.js. These are static assets; verify actual browser behavior rather than editing vendored code blindly. reactStrictMode partial; @vercel/analytics collects by default on Vercel only. Verify images and 16 pages/3 layouts/3 route handlers.

## Auth
Four pages, one layout, two route handlers and middleware detected; partial reactStrictMode. Cross-domain session security, redirect, cookie refresh, stale JWT and password-rotation behavior require separate tests. 96% is not proof of auth correctness.

## Decision
Hold production cutover and adapter initialization for web until the critical routing incompatibility is investigated. Preserve Next.js and Vercel paths. Landing is the first low-risk candidate; staging before public DNS. Use only staging credentials and isolated data; do not enable schedules. See cloudflare-migration.md for release gates.
