# Architecture

The app is a static vanilla-JS SPA (`public/`) plus a ~60-line Cloudflare Worker
(`src/index.js`) backed by one Workers KV namespace. No build step, no framework,
no database. This doc covers the one genuinely non-obvious part — **cross-device
sync** — plus the invariants that keep it from losing data, and how to test it.

For hosting/deploy and the free-tier write ceiling see [HOSTING.md](HOSTING.md);
for the data schemas see [DATA_FORMAT.md](DATA_FORMAT.md).

## Storage model

Each user picks a passcode. The Worker stores one JSON blob per passcode at KV key
`state:sha256(CONF_NS + ":" + passcode)`, so **each passcode is its own private
bucket** (`CONF_NS` is the conference id from `wrangler.toml`). The Worker itself
is a dumb blob store — a `GET`/`PUT` of `{ state, updatedAt }` — and contains **no
merge logic**; all conflict resolution happens client-side and passes through KV
transparently. With no passcode the app is local-only (`localStorage`).

## Conflict-free sync — per-key last-writer-wins (schema v3)

Naive whole-document last-write-wins clobbers data: a tab left open pushes its
*stale whole `state`* and wipes edits another device made in the meantime. KV has
no compare-and-swap, so the fix is a CRDT-flavored merge rather than locking.

- **State is a set of per-key LWW registers.** `state.meta` maps a namespaced key
  (`"<ns>:<id>"`, e.g. `selected:poster-40516`) → epoch-ms of that unit's last
  change. Every mutation calls `touch("<ns>:<id>")`.
- **Devices merge edit-by-edit, not document-by-document.** `mergeStates(a, b)`
  takes the newer side *per key*. It's pure and commutative, so the cloud and
  every device **converge** even if two writes race.
- **Deletions are tombstones carried WITH a timestamp**, so a delete isn't
  resurrected by a stale push: unstar → `selected[id] = false`; cleared note →
  `notes[id] = ""`; deleted custom event / removed link → `_del: true`. Read sites
  already treat `false`/`""` as absent, and renderers skip `_del`.
- **Sync flow is pull-before-push.** `pushRemote` does GET → `mergeStates` → PUT,
  so a stale tab can't clobber. `pullRemote` merges both sides. A
  `visibilitychange`→visible handler pulls+merges (throttled ~3s) so a
  backgrounded tab catches up. No background polling.
- **Migration:** `ensureV3()` upgrades older blobs (local + cloud) on read,
  backfilling one timestamp per existing unit (old `updatedAt`, or `1`) so legacy
  data beats an empty device (0) but loses to any fresh edit. `updatedAt` is now
  just `max(meta)` — it drives the empty-device first-pull shortcut and the sync
  dot, never merge resolution.

## Invariants — do not regress these

These were data-loss bugs once; the comments in `app.js` say the same:

- **`freshState().updatedAt = 0`.** It used to be `Date.now()`, which made a
  brand-new device look "newer" than real cloud data and **push its empty state
  over the bucket** on first pull. `isEmptyState()` guards the pull/push decision:
  never overwrite local data with an empty bucket; an empty device always pulls;
  both-have-data → newest wins. Don't reintroduce an on-load push.
- **Keep tombstones as `false`/`""`/`_del`, not `delete`/`filter`.** Switching
  back to real deletion reintroduces the resurrection bug (a stale push brings the
  item back).
- **A tombstone-bearing device is NOT empty.** `isEmptyState()` key-counts so such
  a device merges (preserving its tombstones) rather than wholesale-pulling.
- **Keep writes lean.** No write when already in sync; save is debounced with a
  flush on `visibilitychange`/`pagehide`; `pushRemote` dedupes via a content
  signature (`stateSig`, which excludes `meta`/`updatedAt`). The free KV tier caps
  *writes* (see [HOSTING.md](HOSTING.md)); sync fails safe (local data intact) if
  the cap is hit.

## Testing approach

There's no committed test runner; logic is validated by loading the real `app.js`
in a stubbed `vm` context and exercising the actual functions without a DOM:

1. Stub `localStorage` / `document` / `window` / `fetch` / `crypto`.
2. Strip the trailing `boot();`, append `globalThis.__t = { …exports }`.
3. `vm.runInNewContext(...)`, then call the exported functions.

Use it to check the sync pull/push decision in every direction, the v2→v3
migration, tombstone handling, and tie/commutativity of `mergeStates`. Pair with
`node --check public/app.js` for syntax and a `json.load` over the data files.
(`node --check` is not a runtime check — the `vm` harness is what catches logic
regressions.) Recreate similar checks when changing `app.js` / `src/index.js`.
