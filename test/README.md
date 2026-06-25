# Tests

Two layers. The app has no build step; only the tests need `npm install`.

```bash
npm install              # once — pulls Playwright (dev-only)
npm test                 # unit tests (node:test) — no browser, ~0.3s
npm run test:e2e         # e2e + screenshots (Playwright) — needs a browser
npm run shots            # regenerate docs/screenshots/ only
```

## Unit — `test/unit/`

Pure-logic tests, no browser. `helpers/loadApp.js` loads the real `public/app.js`
in a stubbed Node `vm` context (strips `boot()`, stubs `localStorage`/`window`)
and returns its internals — the harness described in
[../docs/ARCHITECTURE.md](../docs/ARCHITECTURE.md).

- `sync.test.js` — the conflict-free sync core: per-key LWW merge, `false`/`""`
  tombstones surviving stale pushes, commutativity + idempotence (convergence),
  the v2→v3 migration, and `isEmptyState` guards.
- `utils.test.js` — `fmtTime`/`timeRange`/`esc`/`minutes`/`cmp` and the
  travel-window helpers.
- `worker.test.js` — the Cloudflare Worker (`src/index.js`) fetch handler against
  an in-memory KV: 501/400/204/405/404, PUT→GET round-trip, passcode isolation.

To test another internal function, add its name to `EXPORTS` in
`helpers/loadApp.js`.

## E2E + screenshots — `test/e2e/`

Playwright at a mobile viewport (`playwright.config.js`) against `server.js` — a
zero-dependency static server that serves the real site with the small
`fixtures/` data and an in-memory `/api/state` (same contract as the Worker).

`screenshots.spec.js` asserts the real flows (browse, search, expanding a session
to its **talk agenda** + exploding talks into the list, star → agenda, importing a
curated **🤖 Picks** file via the real file chooser, settings, and a full passcode
**sync round-trip**) and writes the phone-sized PNGs in `../docs/screenshots/` that
the README embeds. Those images are committed; the
ephemeral Playwright run output (`test-results/`, `playwright-report/`) is
gitignored.

> Visual regression: these are functional tests that happen to capture
> screenshots, not pixel-diff baselines (which drift across OSes/fonts). To opt
> into true visual diffing, switch the `shot()` calls to
> `expect(page).toHaveScreenshot()` and manage baselines with
> `npm run test:e2e:update`.
