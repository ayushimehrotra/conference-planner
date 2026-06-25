# Robot Picks — build an AI-curated paper shortlist for your conference

This guide lets **you (or your agent)** triage a conference's papers down to a personal
shortlist and load them into your planner as a private **🤖 Picks** tab — without touching
the app's code. Hand this whole file to an agent; everything it needs is here.

It's written to apply to **any conference you've deployed this planner for**, using
**CVPR 2026 as the running example** throughout (its ~5,000 papers, its data URLs and id
conventions). Substitute your own deployment's URL and your conference's specifics where
noted — the mechanism and the import schema are identical across conferences.

"Robot Picks" are just a JSON file you import; they live in *your own* private,
passcode-synced state and are never shown to anyone else.

---

## TL;DR (for an agent)

1. **Get the paper list** — download the app's public `…/data/posters.json` (5,027 papers with
   the exact ids you must reuse).
2. **Score them to your taste** — run any triage workflow you like (one battle-tested approach
   is in [§3](#3-a-triage-workflow-that-works-adapt-or-replace)). Decide which papers make your
   list and give each a `score` and a `band`.
3. **Emit one JSON file** in the [schema in §4](#4-the-import-json-schema) (a `robotPicks`
   array inside a `{"_partialImport": true, …}` envelope).
4. **Import it** in the app: ⚙︎ → **Import JSON** → pick the file. A **🤖 Picks** tab appears.

The only hard requirements are in §4 — the rest of the method is yours to choose.

---

## 1. What you're building

- **Input:** the public list of all CVPR 2026 papers (main conference + Findings).
- **Output:** a single `robot-picks-import.json` file you import into the app.
- **Result:** a private 🤖 Picks tab listing your curated papers, ranked, with a one-line
  reason on each. From the tab you tap ☆ to drop any pick onto **My Agenda**. Importing does
  **not** auto-star anything — it just loads the candidates.

Your picks are private: they load into `state.robotPicks` (synced to your passcode only),
never into the public site. You can re-import anytime to replace the set.

---

## 2. Step 1 — get the paper list (do this first)

Download your planner's own paper list — it is **public** and is the source of truth for the
ids your import must use. It's served at `/data/posters.json` on whatever host you deployed to:

```
https://<your-deployment>/data/posters.json
```

It's a JSON array of records (5,027 for CVPR 2026), each shaped like:

```json
{
  "id": "poster-40516",
  "title": "BLMT-Stereo: Breaking the Local Minima Trap of Iterative Stereo Matching",
  "url": "https://cvpr.thecvf.com/virtual/2026/poster/40516",
  "sessionId": "session-40513",
  "date": "2026-06-05",
  "location": "ExHall A 1",
  "posterNumber": 1
}
```

Key points:

- **Carry `id`, `title`, and `url` through verbatim** into your picks. The `id` (always
  `poster-<number>`) is how the app matches a pick to a paper; if you invent or alter ids,
  starred picks won't show up on My Agenda.
- **Main vs. Findings:** Findings papers sit in sessions whose title contains "Findings". The
  posters file doesn't label the track directly, but you can resolve it from the paper's
  `sessionId` (Findings session titles are visible in the app's `…/data/schedule.json`, or
  just from each paper's CVPR page). Use the `track` field in your output to record it.

You do **not** need any login, scraping, or access to the app's source to do this.

---

## 3. A triage workflow that works (adapt or replace)

> This is **the workflow the original author used** — shared as a worked reference, not a
> requirement. Any method that ends in the §4 JSON is valid: hand-pick a dozen papers, run a
> single big-context LLM pass, or build the full funnel below. Pick what fits your budget.

The hard part is finding enough signal per paper. **This is conference-specific** — if your
platform publishes abstracts, that's your richest signal and this step is easy. For **CVPR
2026** it was hard: no abstracts on the virtual site, and too new to be on arXiv. So the
richest free signal per paper was:

| Track | Free signal available |
|-------|-----------------------|
| **Main** | The **poster image** at `https://cvpr.thecvf.com/media/PosterPDFs/CVPR%202026/<number>.png` (where `<number>` is the id without the `poster-` prefix). Read it with OCR (e.g. `tesseract` on a full-res grayscale render — small text matters). |
| **Findings** | No poster — only the paper title and a coarse subject keyword. Do a targeted **web search/fetch** on the exact title to find an abstract or project page. |

### A cheap → expensive funnel

Spending a big model on all 5,000 papers is wasteful. Stage it:

1. **Recall sweep (cheap model, titles only).** For every paper, a fast/cheap model makes a
   keep-or-drop call from the title alone. Bias toward **keep** ("when in doubt, keep"; always
   keep papers that are oral talks). This cuts the field by ~30–50% cheaply.
2. **Enrich only the survivors.** Download + OCR poster images for surviving main papers; web
   search the surviving Findings titles. Cache the OCR text / fetched abstracts to disk so
   re-runs skip finished work — this is the expensive step to protect.
3. **Precision scoring (stronger model, full signal).** A stronger model reads the OCR
   text / abstract and scores each survivor 0–100 against **your rubric** (see below),
   emitting a short reason.
4. **Select.** Keep everything at or above a threshold; that's your pick list.

### Your rubric (you define this — keep it yours)

The workflow is generic; **the taste is yours**. Before the precision stage, write a short
rubric your scoring model follows. A neutral, fill-in-the-blank shape:

```
Profile: <one line on who you are / what you care about>
Score 0–100 = relevance to your interests × quality of the work.
  <band A, e.g. 85–100>: <topics that are bullseye for you>
  <band B, e.g. 65–84>:  <strong-but-adjacent topics>
  <band C / below>:      <topics you'd skip>
Quality nudges: e.g. +N if it's an oral; reward clear method + real results; be skeptical of vague claims.
Select papers scoring ≥ <THRESHOLD> (e.g. 65).
```

Then map each selected score to a **`band`** for the app. The app only renders two bands —
**`core`** and **`high`** — so pick a cutoff, e.g. `score ≥ 85 → "core"`, otherwise `"high"`.
(What "core" *means* is entirely your rubric's business; the app just color-codes the two.)

### Tooling note

The author ran the funnel with **Claude Code's Workflow tool** (journaled, resumable
subagents) plus its WebSearch/WebFetch tools, and plain Python/CLI for the download+OCR
(`curl` + `tesseract`, with Pillow to grayscale). **None of that is required.** Any agentic
setup works — substitute your own orchestrator and any LLM API; the download/OCR steps are
ordinary shell scripting. Just make the stages **resumable** (write each stage's output to disk
and skip ids already done) so a crash or rate-limit doesn't cost you the whole run.

---

## 4. The import JSON schema

This is the **only** part with hard rules. The app reads exactly these fields; anything else is
ignored.

### Envelope

```json
{
  "_partialImport": true,
  "robotPicks": [ /* pick objects */ ]
}
```

- `"_partialImport": true` is **required** — it tells the app to merge this file into your
  state rather than overwrite it.
- `robotPicks` **replaces** your current pick set (it's one curated list, not additive). Re-import
  to update.
- You may add a `"generated": "2026-06-03"` string; it's allowed but ignored.

### Each object in `robotPicks`

| Field | Type | Required | Allowed values / notes |
|-------|------|:---:|------------------------|
| `id` | string | ✅ | **Must be `"poster-<number>"`**, copied verbatim from `posters.json`. This is how a pick resolves to a paper and lands on My Agenda when starred. |
| `title` | string | ✅ | Paper title (card heading). |
| `url` | string | ✅ | Paper page link. |
| `score` | number | ✅ | Integer shown in the colored badge (e.g. 65–100). |
| `band` | string | ✅ | **Exactly `"core"` or `"high"`** — no other value. `core` renders green, `high` blue. (Any other string breaks the card.) |
| `reason` | string | ✅ | One line shown on the card explaining the pick. |
| `basis` | string | ✅ | How you judged it: `"poster"` (🖼), `"web"` (🌐), or `"title"` (📄, lower confidence). Unknown values fall back to 📄. |
| `oral` | boolean | ✅ | `true` adds a 🎤 Oral badge. |
| `track` | string | ✅ | `"main"` or `"findings"` (Findings gets a badge; anything else is treated as main). |

**Ordering:** the tab groups cards by `band` in array order, so **sort your array core-first,
then by `score` descending** for clean grouping.

### Minimal valid file (one pick)

```json
{
  "_partialImport": true,
  "robotPicks": [
    {
      "id": "poster-40516",
      "title": "BLMT-Stereo: Breaking the Local Minima Trap of Iterative Stereo Matching",
      "url": "https://cvpr.thecvf.com/virtual/2026/poster/40516",
      "score": 88,
      "band": "core",
      "reason": "Strong iterative stereo matching with clear results.",
      "basis": "poster",
      "oral": false,
      "track": "main"
    }
  ]
}
```

### Fuller example (two bands)

```json
{
  "_partialImport": true,
  "generated": "2026-06-03",
  "robotPicks": [
    {
      "id": "poster-40516",
      "title": "BLMT-Stereo: Breaking the Local Minima Trap of Iterative Stereo Matching",
      "url": "https://cvpr.thecvf.com/virtual/2026/poster/40516",
      "score": 90,
      "band": "core",
      "reason": "Directly on my core topic; convincing method and ablations.",
      "basis": "poster",
      "oral": true,
      "track": "main"
    },
    {
      "id": "poster-40517",
      "title": "SwiftNDC: Fast Neural Depth Correction for High-Fidelity 3D Reconstruction",
      "url": "https://cvpr.thecvf.com/virtual/2026/poster/40517",
      "score": 71,
      "band": "high",
      "reason": "Adjacent but useful; fast depth correction with real numbers.",
      "basis": "web",
      "oral": false,
      "track": "main"
    }
  ]
}
```

### Self-check before you hand off the file

- [ ] The file parses as JSON (`python3 -m json.tool yourfile.json`).
- [ ] Top level has `"_partialImport": true` and a `robotPicks` array.
- [ ] Every `id` starts with `poster-` and exists in `posters.json`.
- [ ] Every `band` is exactly `"core"` or `"high"`.
- [ ] Every `basis` is one of `"poster"`, `"web"`, `"title"`.
- [ ] Every `track` is `"main"` or `"findings"`; `oral` is a real boolean.
- [ ] Array sorted core-first, then score descending.

---

## 5. Step 4 — load it into the app

1. Open your planner in a browser.
2. Tap **⚙︎** (settings) → **Import JSON** → choose your `robot-picks-import.json`.
3. A **🤖 Picks** tab appears (it stays hidden until something is imported).
4. Browse your ranked picks; filter by band/track/session; tap **☆** on any pick to add it to
   **My Agenda**. Use "★ Add all shown" to bulk-add the current filter.
5. To sync across your devices, set a passcode in ⚙︎ first — your picks ride along with the
   rest of your private state. Re-importing replaces the pick set.

That's it. Each person's picks are their own; this guide intentionally contains nobody's actual
rubric or selections — only the mechanism and the schema.
