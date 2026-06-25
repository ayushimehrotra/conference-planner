#!/usr/bin/env python3
"""Merge workflow-scraped workshop/tutorial data into the app.

Input:  /tmp/wf_results.json  — a JSON list of per-item objects:
          {id, homepageReachable, zoomUrl, zoomSource, talks:[{title,speaker,start,end,url}],
           scheduleFound, timezoneNote, notes}
Outputs:
  1) public/data/schedule.json  — attaches talks[] (with stable ids) to workshop/tutorial
     items. Talk titles/speakers/times are public info, safe to commit. Existing oral
     `talks` are left untouched.
  2) cvpr2026-zoom-links.json   — a private `_partialImport` file with extraLinks (Zoom).
     PRIVACY: attendee-only zoom links — NOT committed (repo/site are public). gitignored.

Run after the scrape workflow returns; dump its `results` array to /tmp/wf_results.json first.
"""
import json, os, re, sys, html

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCHED = os.path.join(ROOT, "public", "data", "schedule.json")
RESULTS = os.environ.get("WF_RESULTS", "/tmp/wf_results.json")
ZOOM_OUT = os.path.join(ROOT, "cvpr2026-zoom-links.json")


def talk_id(item_id, idx):
    # workshop-36006 -> wtalk-36006-1  (stable, globally unique, starrable)
    num = item_id.split("-")[-1]
    return f"wtalk-{num}-{idx}"


def clean_time(t):
    if not t:
        return None
    m = re.match(r"^\s*(\d{1,2}):(\d{2})\s*$", str(t))
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if not (0 <= h < 24 and 0 <= mi < 60):
        return None
    return f"{h:02d}:{mi:02d}"


def main():
    results = json.load(open(RESULTS))
    by_id = {r["id"]: r for r in results if r.get("id")}

    sched = json.load(open(SCHED))
    extra_links = {}
    n_talks = n_items_talks = n_zoom = 0

    for it in sched["items"]:
        r = by_id.get(it["id"])
        if not r:
            continue
        # ---- talks ----
        talks = r.get("talks") or []
        clean = []
        for idx, t in enumerate(talks, 1):
            title = html.unescape((t.get("title") or "").strip())
            if not title:
                continue
            spk = t.get("speaker")
            spk = html.unescape(spk.strip()) if spk and spk.strip() else None
            clean.append({
                "id": talk_id(it["id"], idx),
                "title": title,
                "speaker": spk,
                "url": (t.get("url") or None),
                "start": clean_time(t.get("start")),
                "end": clean_time(t.get("end")),
            })
        if clean:
            it["talks"] = clean
            n_talks += len(clean)
            n_items_talks += 1
        # ---- zoom -> extraLinks ----
        if r.get("zoomUrl"):
            extra_links[it["id"]] = [{"label": "Zoom", "url": r["zoomUrl"]}]
            n_zoom += 1

    json.dump(sched, open(SCHED, "w"), ensure_ascii=False)

    zoom_file = {"_partialImport": True, "extraLinks": extra_links}
    json.dump(zoom_file, open(ZOOM_OUT, "w"), ensure_ascii=False, indent=2)

    print(f"schedule.json: attached {n_talks} talks across {n_items_talks} items")
    print(f"{ZOOM_OUT}: {n_zoom} zoom links (PRIVATE _partialImport — do not commit)")


if __name__ == "__main__":
    main()
