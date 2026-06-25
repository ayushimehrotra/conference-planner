# paper-triage — flagging CVPR 2026 papers worth your time

High-recall sweep + precision pass over all **5,027** CVPR 2026 papers, tuned to a
configurable reader profile (you define the rubric — see below). Cheap agents do
recall; an OCR'd-poster precision pass + human review provide precision.

## Why it's built this way (what signal each paper actually exposes)

Investigated empirically (see git history). The CVPR virtual site is sparse:

| Set | Title+authors | CVPR keyword | Poster image | Abstract |
|-----|:---:|:---:|:---:|:---:|
| **Main** (4,071) | ✅ | ❌ | ✅ ~82% (`/media/PosterPDFs/…/<id>.png`) | ❌ nowhere |
| **Findings** (956) | ✅ | ✅ all | ❌ | ❌ nowhere |

- Abstracts are **not published** on the platform for anyone, and CVPR 2026 is too new
  to be on arXiv yet. So for **main** papers the richest free signal is the **poster image**,
  read via local **OCR** (full-res tesseract → text → cheap text model). Cheaper than a
  vision model and catches small text a downscaled image would lose.
- **Findings** have no poster — only a coarse subject-area **keyword**. They are the
  lower-tier track; survivors of the title+keyword filter get a targeted web lookup.

## Pipeline (main first, then Findings — so quota spent on higher value first)

```
build_data.py              -> data/papers.json, data/batches/{main,findings}_NNN.json
scrape_findings_keywords.py-> data/findings_keywords.json   (956 subject-area tags)

STAGE A — MAIN (4,071)
  A1 recall sweep (Haiku, titles)        -> results/main_recall.json     (keeps)
  A2 fetch_ocr.py (download+OCR keeps)   -> ocr/<id>.txt  (+ .nopost markers)
  A3 precision (text model over OCR)     -> results/main_precision.json
  A4 synthesis                           -> results/main_shortlist.md, results/import.json

STAGE B — FINDINGS (956)
  B1 recall sweep (Haiku, title+keyword) -> results/findings_recall.json (keeps)
  B2 web-enrich survivors                -> results/findings_enriched.json
  B3 precision                           -> results/findings_precision.json
  B4 synthesis (merge)                   -> updates shortlist + import.json
```

## Resumability / cost safety

- `ocr/<id>.txt` and `ocr/<id>.nopost` are the expensive cache — re-running `fetch_ocr.py`
  only works ids that aren't done. The OCR text and the chunked `data/batches/` are
  **gitignored** regenerable run caches; poster PNGs too (multi-GB, re-downloadable).
- LLM stages are run via the Workflow tool (journaled, resumable) and their structured
  output is written to `results/*.json` immediately after each stage.
- Each stage is committed before the next begins, so review/rollback is per-stage.

## Layout

```
data/      papers.json, findings_keywords.json, batches/ (batches/ gitignored)
posters/   downloaded poster PNGs            (gitignored)
ocr/       <id>.txt OCR text, <id>.nopost    (gitignored cache)
results/   *_recall.json, *_precision.json, *_shortlist.md, import.json
scripts/   build_data.py, scrape_findings_keywords.py, fetch_ocr.py
```

## Rubric (relevance × quality) — EDIT THIS

This is the one part you make your own: describe what the reader cares about and
map topics to score bands. The personal rubric used for the reference run lived
here; replace it with yours. A neutral template:

CORE (85-100): the reader's primary research area — papers worth crossing the hall for.
HIGH (65-84): methods/areas they actively follow.
MED (45-64): relevant but tangential.
LOW (25-44): their broad field but low personal interest.
DROP (0-24): out of scope.
Quality: oral +8, findings −5; reward clear method+results, penalize vague/incremental.

Deliverable: `results/import.json` — a `_partialImport` file (keyed by `poster-<id>`, with
per-paper notes) for the agenda app's Papers tab (⚙︎ → Import).
