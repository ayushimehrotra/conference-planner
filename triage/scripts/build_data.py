#!/usr/bin/env python3
"""Build the enriched paper list + recall batches for paper-triage.

Reads the committed CVPR data (public/data/{posters,schedule}.json), enriches
each paper with two deterministic quality signals, and writes:
  triage/data/papers.json              [{id,title,url,findings,oral}]  (5027)
  triage/data/batches/main_NNN.json     main-paper recall input   {id,title,oral}
  triage/data/batches/findings_NNN.json findings recall input     {id,title,oral,keyword}

Main and Findings are batched separately so the pipeline can run main fully
(recall -> OCR -> precision) before touching Findings (higher value first).

Signals:
  findings = paper's poster session title contains "Findings" (lower-tier venue)
  oral     = paper title exactly matches an oral talk title (top-tier signal)
  keyword  = CVPR subject area (Findings only; from findings_keywords.json if present)

Idempotent: safe to re-run.
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA = os.path.join(ROOT, "public", "data")
OUT = os.path.join(ROOT, "triage", "data")
BATCHDIR = os.path.join(OUT, "batches")
BATCH = 50

def main():
    posters = json.load(open(os.path.join(DATA, "posters.json")))
    items = json.load(open(os.path.join(DATA, "schedule.json")))["items"]
    sess = {x["id"]: x for x in items}
    oral_titles = {
        t["title"].strip().lower()
        for x in items if x.get("type") == "oral"
        for t in x.get("talks", [])
    }
    enr = []
    for p in posters:
        stitle = sess.get(p["sessionId"], {}).get("title", "")
        enr.append({
            "id": p["id"],
            "title": p["title"],
            "url": p["url"],
            "findings": "Findings" in stitle,
            "oral": p["title"].strip().lower() in oral_titles,
        })
    os.makedirs(BATCHDIR, exist_ok=True)
    json.dump(enr, open(os.path.join(OUT, "papers.json"), "w"), indent=0)
    # clear stale batches
    for f in os.listdir(BATCHDIR):
        if f.endswith(".json"):
            os.remove(os.path.join(BATCHDIR, f))
    # optional findings keyword cache
    kwf = os.path.join(OUT, "findings_keywords.json")
    kw = json.load(open(kwf)) if os.path.exists(kwf) else {}

    def write_batches(rows, prefix, withkw):
        nb = 0
        for i in range(0, len(rows), BATCH):
            chunk = []
            for e in rows[i:i + BATCH]:
                rec = {"id": e["id"], "title": e["title"], "oral": e["oral"]}
                if withkw:
                    rec["keyword"] = kw.get(e["id"], "")
                chunk.append(rec)
            json.dump(chunk, open(os.path.join(BATCHDIR, f"{prefix}_{nb:03d}.json"), "w"))
            nb += 1
        return nb

    main = [e for e in enr if not e["findings"]]
    find = [e for e in enr if e["findings"]]
    nm = write_batches(main, "main", False)
    nf = write_batches(find, "findings", True)
    print(f"papers={len(enr)} oral={sum(e['oral'] for e in enr)} "
          f"main={len(main)} ({nm} batches) findings={len(find)} ({nf} batches)")

if __name__ == "__main__":
    main()
