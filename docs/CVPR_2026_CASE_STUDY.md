# Case study: how the CVPR 2026 agenda was built

This is the concrete, end-to-end account of building the reference deployment —
the planner at the root of this repo, for **CVPR 2026** (Denver, June 2–7). Use
it as a worked example of the [generic process](SCRAPING.md); your conference
will differ in the details, not the shape.

## 1. Pin down the sources

CVPR 2026 runs on the EventHosts platform, so the canonical schedule is one
server-rendered page:

- **Virtual calendar** — `https://cvpr.thecvf.com/virtual/2026/calendar`
  (every session/oral/workshop/poster, with canonical links, times, rooms, days).

CVPR also publishes two **program-guide PDFs**, which the platform page does *not*
expose inline — they carry workshop/tutorial **abstracts and organizers**:

- Workshops & Tutorials guide, Main Conference guide (URLs in `conference.json`
  → `programGuides`, hosted on `media.eventhosts.cc`).

These three are downloaded by `scripts/fetch_sources.sh` (they're large and
regenerable, so they're gitignored, not committed).

## 2. Configure

`conference.json` captures everything CVPR-specific for the pipeline:

```json
{
  "id": "cvpr2026",
  "year": 2026,
  "platform": { "base": "https://cvpr.thecvf.com", "virtualPath": "/virtual/2026",
                "calendarUrl": "https://cvpr.thecvf.com/virtual/2026/calendar" },
  "days": { "1": "2026-06-02", … "6": "2026-06-07" },
  "programGuides": [ … ]
}
```

`public/config.js` captures the branding (badge `CVPR`, `2026 · My Agenda`,
`Denver, CO · June 2–7`, timezone `Denver local (Mountain)`).

## 3. Build the base data

```bash
bash scripts/fetch_sources.sh
pip install pymupdf beautifulsoup4 lxml
python3 scripts/extract.py
```

This produced:

- `public/data/schedule.json` — **256** top-level items (sessions, orals,
  workshops, tutorials, keynotes, poster sessions, breaks…).
- `public/data/posters.json` — **5,027** papers/posters, each linked to its
  poster session.

`extract.py` parses the calendar HTML (the structure described in
[SCRAPING.md](SCRAPING.md)) and folds workshop/tutorial **abstracts + organizers**
out of the PDFs by matching titles (font-size heuristics pick out titles vs body;
a normalized token-overlap fuzzy match links a PDF entry to its calendar item).

### A wrinkle worth knowing

CVPR 2026's platform **does not publish paper abstracts** for anyone, and the
papers were too new to be on arXiv at build time. So the calendar gives you
titles + authors + (for ~82% of main papers) a poster image, but no abstract.
That constraint is what drove the OCR-based triage below — see
[triage/README.md](../triage/README.md).

## 4. Enrichment passes

Each adds optional fields the app shows when present:

- **Poster board numbers** (`scripts/scrape_poster_numbers.py`) — public,
  one page per poster, threaded + resumable. Reads the map-marker location pill
  (e.g. `ExHall A & F 350`) and writes `location` + `posterNumber`, so the app
  can show *where to walk* and sort starred papers in board order.

- **Project pages + oral talk lists** (`scripts/enrich.py`) — needs a
  logged-in CVPR session. Adds each workshop/tutorial's external `homepage` and
  each oral session's `talks[]` (times converted PDT→MDT). Point it at a Netscape
  cookie jar via `CVPR_COOKIES=…`. No credentials are stored in the repo.

- **Workshop talk schedules** (`scripts/merge_scraped.py`) — the hard one. These
  aren't on the CVPR platform; each workshop's talk list lives on its *own*
  homepage, and all ~170 of those are different bespoke sites (hand-made tables,
  Google Docs, JS-rendered apps, PDFs). There's no common selector, so instead of
  a fixed parser we ran a **dynamic agent workflow**: fan out one subagent per
  workshop, each reading whatever markup it lands on (its homepage + the authed
  CVPR page for the Zoom link) and returning a **structured record** against a
  fixed schema — talks, speakers, normalized times, Zoom URL, and flags for
  anything unresolved. Cheaper model in parallel, with an Opus correction pass
  over the timezone/AM-PM outliers. The harness is the same one used for the
  Robot Picks triage (`triage/scripts/*_workflow.js`). Its output —
  `wf_results.json` — is then folded in by `merge_scraped.py` as `talks[]`
  (stable `wtalk-<id>-<n>` ids); the private **Zoom** links go to a
  `_partialImport` file that's deliberately **not committed** (the site is
  public) and delivered via ⚙︎ → Import. The technique and the `wf_results.json`
  contract are written up in
  [SCRAPING.md → Bespoke linked pages](SCRAPING.md#bespoke-linked-pages--dynamic-agent-workflows).

## 5. Robot Picks — an AI-curated shortlist

With 5,027 papers and no abstracts, the interesting part was a recommendation
pipeline tuned to one attendee's research interests (you supply the rubric). A
cheap→expensive funnel — Haiku title sweep → OCR'd-poster
precision pass → web-enrich the survivors → human review — produced **137 picks**
that import into a private **🤖 Picks** tab.

The full, reusable recipe (rubric, funnel, cost-safety, the import schema) is in
[ROBOT_PICKS_GUIDE.md](../ROBOT_PICKS_GUIDE.md); the actual pipeline and its
intermediates live in [triage/](../triage/). The picks payload itself is private
(a user's curated selections) — gitignored, never served from `/public`, loaded
into passcode-synced state.

## 6. Deploy

A single Cloudflare Worker serves the static site and the `/api/state` sync API,
backed by one KV namespace. See [HOSTING.md](HOSTING.md). Cross-device sync is one
passcode set in ⚙︎ Settings.

## 7. What's reusable vs CVPR-specific

| Reusable as-is | CVPR-specific (expect to adapt) |
|----------------|---------------------------------|
| Whole front-end (`public/`), driven by `config.js` + `/data/*.json` | The branding values in `config.js` |
| Sync Worker (`src/index.js`), namespaced by `CONF_NS` | — |
| Calendar parser core in `extract.py` | `classify()` keywords; PDF font-size heuristics |
| `scrape_poster_numbers.py` (EventHosts location pill) | The exact pill selector if markup differs |
| The Robot Picks *method* | The rubric, and the OCR workaround for missing abstracts |

For a different conference, most of this is a `conference.json` + `config.js` edit
plus a sanity check on `classify()`. See the checklist in
[SCRAPING.md](SCRAPING.md#adapting-to-a-new-conference--checklist).
