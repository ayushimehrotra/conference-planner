# Scraping a conference

## The shared platform

Most large CS conferences run their virtual program on **one common platform**,
operated by the **EventHosts** team ([wiki.eventhosts.cc](https://wiki.eventhosts.cc/)).
It is the production descendant of the open-source **MiniConf** framework
([paper](https://arxiv.org/abs/2007.12238),
[code](https://github.com/Mini-Conf/Mini-Conf)) that came out of ICLR 2020, and
today it powers (at least):

- **CVPR / ICCV / ECCV / WACV** — `…thecvf.com/virtual/<year>/…`
- **NeurIPS** — `nips.cc/virtual/<year>/…`
- **ICML** — `icml.cc/virtual/<year>/…`
- **ICLR** — `iclr.cc/virtual/<year>/…`
- and many ACL/EMNLP/AAAI-family events.

They all share the same **URL grammar and server-rendered HTML**, which is what
makes this planner portable. The signatures to look for:

```
https://<host>/virtual/<year>/calendar          # the whole schedule, one page
https://<host>/virtual/<year>/poster/<id>        # one paper/poster
https://<host>/virtual/<year>/oral/<id>          # one oral block
https://<host>/virtual/<year>/workshop/<id>      # a workshop  (also tutorial/session/…)
```

If your target conference's schedule lives at `…/virtual/<year>/calendar`, this
repo's `scripts/extract.py` is likely to work with only `conference.json` edits.
If it's on a different platform (Whova, Sched, CVENT's native app, a bespoke
site), you'll write your own scraper — but you only have to hit the
[data format](DATA_FORMAT.md), and everything downstream is reusable.

> Be a good citizen: the calendar is a single static page, so one request
> rebuilds the whole schedule. The per-poster passes fan out to thousands of
> pages — they're rate-limited and resumable. Respect the site's robots/ToS and
> don't hammer it.

## Anatomy of the calendar page

`scripts/extract.py` parses the server-rendered `calendar` HTML with
BeautifulSoup. The structure it relies on (stable across EventHosts conferences):

```html
<div class="container2 day-1">            <!-- day-N → mapped to a date via conference.json -->
  <div class="timebox">
    <div class="time">9 a.m.</div>          <!-- AM/PM anchor for the slot -->
    <div class="eventsession hdr room-exhall-a">   <!-- a session header -->
      <a href="/virtual/2026/session/40513">Poster Session 1</a>
      <span class="sessiontime">[9:15-10:30]</span>
    </div>
    <div class="content poster">            <!-- a poster under the current session -->
      <a href="/virtual/2026/poster/40516">BLMT-Stereo: …</a>
    </div>
    <div class="eventsession workshop room-101">   <!-- a standalone event -->
      <a href="/virtual/2026/workshop/35982">Workshop on …</a>
      <span class="end-time">(ends 5 p.m.)</span>
    </div>
  </div>
</div>
```

Key conventions the parser uses:

- **Day** comes from the `day-N` class on `div.container2`; `conference.json.days`
  maps `N → ISO date`.
- **Type** comes first from the event's CSS class (`tutorial`, `workshop`,
  `break`, `invited-talk` → keynote, …); headers without a type class are
  classified from the title (`"oral session"`, `"keynote"`, `"poster session"`…).
  See `classify()` in `extract.py` — tune the keyword map for your conference.
- **Times** are recovered from the `.time` slot label plus a `[9:15-10:30]`
  range or an `(ends 5 p.m.)` hint, with AM/PM inference. Output is 24-hour,
  conference-local. No timezone conversion is done — set the display label in
  `config.js`.
- **Room** comes from a `room-*` class, prettified.
- **Posters** (`div.content.poster`) are attached to the most recent
  `poster-session` header seen in that timebox.

If a conference's markup differs (class names, time format), the changes are
localized to `parse_calendar()` / `classify()` / `to24()` — the rest of the
pipeline and the whole front-end are untouched.

## The pipeline

```bash
# 0. one-time: point conference.json at your conference (host, year, day→date map)

# 1. download raw sources listed in conference.json
bash scripts/fetch_sources.sh

# 2. build the two data files from the calendar (+ optional program-guide PDFs)
pip install beautifulsoup4 lxml          # + pymupdf only if you use PDFs
python3 scripts/extract.py               # → public/data/schedule.json + posters.json
```

That's the **minimum** — a complete schedule + paper list. The rest are optional
enrichment passes, each writing extra fields the front-end shows if present:

| script | adds | needs | notes |
|--------|------|-------|-------|
| `scripts/scrape_poster_numbers.py` | `location`, `posterNumber` on posters | public, one page/poster | resumable, threaded; board/walking order |
| `scripts/enrich.py` | `homepage` on workshops/tutorials, `talks[]` on orals | a **logged-in** session cookie jar (`CVPR_COOKIES=`) | per-item fetch |
| `scripts/merge_scraped.py` | `talks[]` on workshops/tutorials, private Zoom links | a `wf_results.json` (see below) | folds **bespoke external** workshop schedules in |

The program-guide **PDF** enrichment (abstracts/organizers) in `extract.py` is
CVPR-shaped (font-size heuristics in `parse_pdf_details`) and entirely optional —
omit `programGuides` from `conference.json` and you simply get no abstracts. Most
conferences won't need it (some publish abstracts on the platform itself).

## Bespoke linked pages → dynamic agent workflows

The platform calendar gives you the **top-level** schedule cleanly. But the
finer-grained content — the **talk schedule inside each workshop/tutorial**, and
attendee Zoom links — is usually **not on the platform at all**. It lives on each
workshop's *own* homepage, and every one of those is a different bespoke site:
different HTML, hand-made tables, a Google Doc, a PDF, a JS-rendered React app,
times in whatever timezone the organizers felt like. There is no common selector
to write a parser against.

The approach that scales here is **not** a fixed scraper but a **dynamic agent
workflow**: fan out one LLM agent per page, each of which reads whatever bespoke
markup it lands on and returns a **structured record against a fixed schema**.
The heterogeneity is absorbed by the agent's reading comprehension; your code only
ever sees clean JSON. (The same harness drove the Robot Picks paper triage — see
the `triage/scripts/*_workflow.js` drivers for the exact fan-out/`agent()`/
`parallel()`/`schema` pattern.)

For CVPR 2026 this was one subagent per workshop. Each was given the item's CVPR
page (for the authed Zoom link) and its external homepage URL, and told to extract
the talk list + Zoom link, normalize times, and flag anything it couldn't resolve.
The harness ran them in parallel with a cheaper model and an Opus correction pass
over the timezone/AM-PM outliers.

### The contract: `wf_results.json`

Whatever you use to drive the agents — the workflow harness here, your own
script, a batch of one-off prompts — the **only thing `merge_scraped.py` cares
about** is a JSON array of these records (one per schedule item):

```jsonc
[
  {
    "id": "workshop-35982",          // matches a schedule.json item id
    "homepageReachable": true,
    "scheduleFound": true,
    "talks": [
      { "title": "Opening remarks", "speaker": "Jane Doe",
        "start": "09:00", "end": "09:15", "url": "https://…" }
    ],
    "zoomUrl": "https://zoom.us/j/…", // optional; → private _partialImport, never committed
    "zoomSource": "cvpr-page",        // provenance, informational
    "timezoneNote": "page times were PT, converted to MT",
    "notes": "schedule was a Google Doc"
  }
]
```

`merge_scraped.py` then: (a) attaches cleaned `talks[]` with stable
`wtalk-<id>-<n>` ids to the workshop/tutorial items in `schedule.json` (public,
committed), and (b) writes the Zoom links to a private `_partialImport` file that
is **gitignored** (the deployed site is public). Re-run it after a re-scrape.

> Why agents instead of per-site parsers: with ~170 workshops each on a unique
> page, hand-writing and maintaining 170 parsers is intractable, and they rot the
> moment an organizer edits their site. An agent reads the page the way a human
> would. The trade-off is cost, non-determinism, and the need for a verification
> pass — keep the output schema strict and spot-check the outliers (timezones and
> AM/PM are the usual culprits).



## Adapting to a new conference — checklist

1. Edit `conference.json`: `id`, `name`, `year`, `platform.base`,
   `platform.virtualPath`, `platform.calendarUrl`, and the `days` map. Remove or
   replace `programGuides`.
2. Edit `public/config.js`: branding, `id` (must match), `timezoneLabel`,
   `defaultBrowseDate`. (Optionally update the static `<title>`/`<meta
   description>` in `public/index.html` — config.js overrides them at runtime, but
   those are the pre-JS fallback crawlers/link-unfurls see.)
3. Run `fetch_sources.sh` + `extract.py`. Eyeball the printed counts
   (`items: … posters: …  by type: {…}`) — they should look plausible.
4. If types/times/rooms look off, tweak `classify()` / `to24()` /
   `pretty_room()` in `extract.py`.
5. (Optional) run the enrichment passes. For talk schedules that live on bespoke
   external pages, use a dynamic agent workflow targeting the `wf_results.json`
   contract above, not a per-site parser.
6. Deploy — see [HOSTING.md](HOSTING.md).
