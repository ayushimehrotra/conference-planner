# Hosting

The app is a **static site** (`public/`) plus a tiny **sync API** (`/api/state`).
You can run it three ways, in increasing order of capability:

1. **Local-only** — open the site anywhere static files are served. Picks are
   stored in the browser (`localStorage`). No backend, no sync. Good for a quick
   personal copy.
2. **Static host + no sync** — any static host (GitHub Pages, Netlify, S3,
   `python3 -m http.server`). Same as above but on the web. The Settings sheet's
   sync just stays local because `/api/state` isn't there.
3. **Cloudflare Worker + KV (recommended)** — one Worker serves the static site
   **and** the persistence API, giving cross-device sync. This is what the
   reference deployment uses, and what the rest of this doc covers.

## Why Cloudflare Workers

- One deployable unit serves both the static assets and the API — no separate
  backend to run.
- **Workers KV** is a globally-replicated key/value store; the sync API is ~60
  lines (`src/index.js`) and stores one blob per user passcode.
- Generous free tier; a personal conference planner fits comfortably (see limits
  below).

## Deploy

Prerequisites: a (free) Cloudflare account and Node.js for `npx wrangler`.

```bash
# 1. Create a KV namespace for sync storage
npx wrangler kv namespace create AGENDA_KV
#    → copy the printed id into wrangler.toml under [[kv_namespaces]] id

# 2. Set your conference id (namespaces the sync buckets) in wrangler.toml:
#       name        = "yourconf2027"
#       [vars] CONF_NS = "yourconf2027"     # keep equal to config.js / conference.json "id"

# 3. Deploy
npx wrangler deploy
```

Or wire it to git via the dashboard: **Workers & Pages → Create → Workers →
Import a repository**, with the **Deploy command** set to `npx wrangler deploy`
(leave the build command empty — there's no build step). `wrangler.toml` declares
the static-assets dir (`public/`) and the `AGENDA_KV` binding; pushes auto-deploy.

> Steps 1–2 are only needed for cross-device **sync**. Skip them and the site
> still works (local-only) — the API returns `501 KV not configured` and the app
> falls back to `localStorage`.

A **custom domain** is set in the dashboard (Worker → Settings → Domains &
Routes) or with a `route` in `wrangler.toml`.

## How sync works (and its limits)

`/api/state` is a passcode-keyed blob store:

```
GET  /api/state   header X-Passcode  → { state, updatedAt } | 204 (empty)
PUT  /api/state   header X-Passcode  body { state, updatedAt } → { ok, updatedAt }
```

The KV key is `state:<sha256(CONF_NS + ":" + passcode)>`, so **each passcode is
its own private bucket**. The user sets one long passcode in ⚙︎ Settings and uses
it on every device; sync is conflict-free via per-key last-writer-wins merge (see
[ARCHITECTURE.md](ARCHITECTURE.md) → "Conflict-free sync").

This is **not real auth.** Anyone who knows a passcode can read/write that bucket —
pick something unguessable. It's a personal planner, not a multi-tenant service.

### Capacity / free-tier ceiling

The one limit that matters for sharing widely is the **KV write quota**:

- **Free plan:** 1,000 KV writes/day, account-wide (plus 100k reads/day).
- **Workers Paid ($5/mo):** removes the practical ceiling.

Each device save is one write, so a handful of personal users is fine on free;
dozens of active concurrent users may hit the daily write cap. Sync degrades
gracefully when it does — local data is never lost, writes just retry later. The
`state too large` guard is 24 MB/blob. See [ARCHITECTURE.md](ARCHITECTURE.md) for
the sync invariants that keep writes lean.

## Privacy notes

- **Attendee-only Zoom links are never committed** to the repo or served from
  `/public` (the deployed site is public). They're delivered as a private,
  passcode-synced `_partialImport` file and `*zoom-links*.json` is gitignored.
- **Per-user travel** lives in the synced bucket, not in the code — sharing the
  app doesn't share anyone's itinerary.
- No analytics ship by default. If you want cookieless traffic stats, add a
  Cloudflare Web Analytics (or similar) beacon `<script>` to `public/index.html`
  yourself.
