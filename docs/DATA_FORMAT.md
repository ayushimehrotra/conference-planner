# Data format

The front-end is data-driven: it renders whatever is in two JSON files, plus an
optional import format for shared/synced state. **If you can produce these two
files for your conference, the app works** — regardless of how you scraped them.

```
public/data/schedule.json   # days + top-level selectable items (sessions, talks, workshops…)
public/data/posters.json    # every individual paper/poster
```

Both are produced by `scripts/extract.py` for the EventHosts platform (see
[SCRAPING.md](SCRAPING.md)), but nothing stops you from generating them by hand
or from another source. The schemas below are the contract.

---

## `schedule.json`

```jsonc
{
  "generated": "2026-06-03T16:59:49Z",        // ISO timestamp, informational
  "source": "CVPR 2026 virtual calendar …",   // free text, informational
  "days": [
    { "date": "2026-06-02", "weekday": "Tuesday", "label": "Tuesday, June 2" }
    // …one per conference day, in order
  ],
  "items": [ /* see below */ ]
}
```

### `days[]`

| field     | type   | required | notes                                                |
|-----------|--------|:--------:|------------------------------------------------------|
| `date`    | string |    ✓     | ISO `YYYY-MM-DD`. Must match the `date` on items.    |
| `weekday` | string |    ✓     | e.g. `"Tuesday"`. Display only.                       |
| `label`   | string |    ✓     | Day header text, e.g. `"Tuesday, June 2"`.            |

### `items[]` — every top-level, starrable thing

A session, oral block, workshop, tutorial, keynote, poster session, break, etc.
Individual posters do **not** go here (they live in `posters.json`); individual
talks go in the nested `talks[]` array.

| field        | type    | required | notes                                                                 |
|--------------|---------|:--------:|-----------------------------------------------------------------------|
| `id`         | string  |    ✓     | **Globally unique, stable.** Convention `"<kind>-<num>"`, e.g. `"workshop-35982"`, `"session-40513"`. Used as the selection key and in import files. |
| `type`       | string  |    ✓     | One of the known types below (drives color/label/icon). Unknown → "Event". |
| `title`      | string  |    ✓     | Display title.                                                        |
| `date`       | string  |    ✓     | ISO `YYYY-MM-DD`; must equal one `days[].date`.                       |
| `start`      | string  |    –     | `"HH:MM"` 24-h, conference-local. Missing → sorts to end of day.      |
| `end`        | string  |    –     | `"HH:MM"` 24-h.                                                       |
| `room`       | string  |    –     | e.g. `"ExHall A"`. Display only.                                      |
| `url`        | string  |    –     | Canonical page for the item (pre-filled as a default link).          |
| `organizers` | string  |    –     | Free text (workshops/tutorials).                                     |
| `summary`    | string  |    –     | Abstract/description, shown in the item's details.                    |
| `homepage`   | string  |    –     | External project page (added by `enrich.py`).                        |
| `talks`      | array   |    –     | Individual talks inside this item (orals, workshop schedules). Below. |

### `items[].talks[]` — individually starrable sub-talks

| field     | type   | required | notes                                                                              |
|-----------|--------|:--------:|------------------------------------------------------------------------------------|
| `id`      | string |    ✓     | Globally unique, stable. Orals use `"oral-<num>"`; scraped workshop talks use `"wtalk-<parentnum>-<n>"`. |
| `title`   | string |    ✓     | Talk title.                                                                        |
| `speaker` | string |    –     | Presenter.                                                                          |
| `url`     | string |    –     | Talk page.                                                                          |
| `start`   | string |    –     | `"HH:MM"` 24-h. A starred talk lands on the agenda at its own time.                 |
| `end`     | string |    –     | `"HH:MM"` 24-h.                                                                     |

### Known `type` values

`tutorial`, `workshop`, `oral`, `keynote`, `poster-session`, `talk`, `panel`,
`art`, `demo`, `mentorship`, `social`, `ceremony`, `break`, `registration`,
`session`. (The user-added types `party`, `booth`, `networking`, `meeting`,
`meal`, `travel`, `other` also exist but are created in-app, not scraped.)

Each maps to a color/label/icon in `public/app.js` (`TYPE`). Add a type there if
you need one; unknown types fall back to a generic "Event" pill, so a wrong/extra
type never breaks rendering. `break` and `registration` are hidden from Browse by
default (low-signal logistics).

---

## `posters.json`

A flat array — one object per paper/poster. These are searched and starred in the
**Papers** tab; a starred paper appears on the agenda under its poster session.

```jsonc
[
  {
    "id": "poster-40516",                 // unique, stable, "poster-<num>"
    "title": "BLMT-Stereo: Breaking the Local Minima Trap …",
    "url": "https://…/virtual/2026/poster/40516",
    "sessionId": "session-40513",         // id of the poster-session item it belongs to (or null)
    "date": "2026-06-05",                 // ISO; must match a day
    "location": "ExHall A 1",             // optional: full board-location pill text
    "posterNumber": 1                     // optional: trailing board number (int), for sorting
  }
]
```

| field          | type        | required | notes                                                              |
|----------------|-------------|:--------:|--------------------------------------------------------------------|
| `id`           | string      |    ✓     | Unique, stable. Convention `"poster-<num>"`.                       |
| `title`        | string      |    ✓     | Searched by the Papers tab.                                        |
| `url`          | string      |    –     | Paper page (default link).                                         |
| `sessionId`    | string/null |    ✓     | Links to a `poster-session` item's `id`; groups the paper on the agenda. `null` if unknown. |
| `date`         | string      |    ✓     | ISO `YYYY-MM-DD`.                                                  |
| `location`     | string      |    –     | Physical board location (added by `scrape_poster_numbers.py`).     |
| `posterNumber` | int         |    –     | Board number; used to sort starred papers in walking order.        |

> Field names are case-sensitive and must match exactly. Times are 24-hour and in
> the conference's local timezone (the app does no timezone conversion — it shows
> what you give it, labeled by `config.js` → `timezoneLabel`).

---

## Import / share format (`_partialImport`)

Used by ⚙︎ → Import to merge a curated set of picks into a user's synced state
(e.g. an AI-generated shortlist, or shared Zoom links). Additive: a file with
`"_partialImport": true` only merges the keys it contains; without that flag it's
treated as a full backup restore.

```jsonc
{
  "_partialImport": true,
  "selected": {
    "session-40406": true,   // a whole oral session
    "oral-40271":   true,    // one talk inside it
    "poster-40516": true,    // one paper
    "workshop-35982": true   // a workshop
  },
  "notes":      { "oral-40271": "why this matters to you" },
  "extraLinks": { "workshop-35982": [{ "label": "Zoom", "url": "https://…" }] },
  "custom": [
    { "id": "custom-abc", "type": "networking", "title": "Coffee w/ X",
      "date": "2026-06-05", "start": "12:00", "end": "12:30", "room": "ExHall" }
  ],
  "travel": {
    "arrive": { "date": "2026-06-04", "time": "08:35", "airport": "DEN", "sub": "SFO → DEN" },
    "depart": { "date": "2026-06-07", "time": "19:24", "airport": "DEN", "sub": "DEN → SFO" }
  }
}
```

All keys are optional under `_partialImport`. The `selected`/`notes`/`extraLinks`
keys reference the same `id`s as `schedule.json`/`posters.json` (and `talks[].id`).
The Robot Picks recommendation pipeline emits a richer variant of this — see
[ROBOT_PICKS_GUIDE.md](../ROBOT_PICKS_GUIDE.md).
