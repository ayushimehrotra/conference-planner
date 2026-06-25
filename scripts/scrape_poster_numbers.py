#!/usr/bin/env python3
"""Add the physical poster board location/number to public/data/posters.json.

Each CVPR virtual poster page carries a location pill (the map-marker in the hero
card), e.g. "ExHall A & F 350" / "ExHall F 324" / "ExHall A 1" — the hall plus the
board number you walk to. That isn't in the calendar HTML extract.py parses, so it's
scraped here, one page per poster. It is PUBLIC (no login needed).

Writes two fields onto each poster:
  - location     : full pill text, e.g. "ExHall A & F 350"  (hall + board)
  - posterNumber : the trailing board number as an int, e.g. 350  (for sorting/labels)

Resumable: results are cached to $CACHE (default /tmp/poster_locations.jsonl), one
JSON object per line; a re-run only fetches ids not already cached. Run AFTER
scripts/extract.py.

Usage:
  python3 scripts/scrape_poster_numbers.py [--workers 12] [--limit N]
"""
import argparse, concurrent.futures as cf, html, json, os, re, sys, time
import requests
from bs4 import BeautifulSoup

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POSTERS = os.path.join(ROOT, "public", "data", "posters.json")
CACHE = os.environ.get("POSTER_LOC_CACHE", "/tmp/poster_locations.jsonl")
UA = "Mozilla/5.0 (compatible; cvpr-agenda-poster-loc/1.0)"

_session = requests.Session()
_session.headers["User-Agent"] = UA


def parse_location(page_html):
    """Return (full_location_string, board_number_int) or (None, None)."""
    soup = BeautifulSoup(page_html, "lxml")
    icon = soup.select_one("i.fa-map-marker-alt")
    if not icon or not icon.parent:
        return None, None
    loc = icon.parent.get_text(" ", strip=True)
    loc = html.unescape(re.sub(r"\s+", " ", loc)).strip()
    if not loc:
        return None, None
    m = re.search(r"(\d+)\s*$", loc)  # trailing board number
    return loc, (int(m.group(1)) if m else None)


def fetch(pid, url, retries=4):
    for attempt in range(retries):
        try:
            r = _session.get(url, timeout=45)
            if r.status_code == 200:
                loc, num = parse_location(r.text)
                return {"id": pid, "location": loc, "posterNumber": num}
            # transient 5xx -> back off and retry; hard 4xx -> give up
            if r.status_code < 500:
                return {"id": pid, "location": None, "posterNumber": None}
        except requests.RequestException:
            pass
        time.sleep(2 ** attempt * 0.5)
    return {"id": pid, "location": None, "posterNumber": None, "error": "fetch-failed"}


def load_cache():
    done = {}
    if os.path.exists(CACHE):
        for ln in open(CACHE):
            ln = ln.strip()
            if not ln:
                continue
            try:
                rec = json.loads(ln)
                done[rec["id"]] = rec
            except json.JSONDecodeError:
                continue
    return done


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--workers", type=int, default=12)
    ap.add_argument("--limit", type=int, default=0, help="cap ids fetched this run (0 = all)")
    a = ap.parse_args()

    posters = json.load(open(POSTERS))
    cache = load_cache()
    todo = [p for p in posters if p["id"] not in cache]
    if a.limit:
        todo = todo[: a.limit]
    print(f"{len(posters)} posters, {len(cache)} cached, {len(todo)} to fetch", flush=True)

    n_ok = n_no = n_err = 0
    with open(CACHE, "a") as cf_out, cf.ThreadPoolExecutor(max_workers=a.workers) as ex:
        futs = [ex.submit(fetch, p["id"], p["url"]) for p in todo]
        for k, fut in enumerate(cf.as_completed(futs), 1):
            rec = fut.result()
            cache[rec["id"]] = rec
            cf_out.write(json.dumps(rec) + "\n")
            cf_out.flush()
            if rec.get("error"):
                n_err += 1
            elif rec.get("location"):
                n_ok += 1
            else:
                n_no += 1
            if k % 100 == 0:
                print(f"  {k}/{len(todo)}  ok={n_ok} noloc={n_no} err={n_err}", flush=True)

    # fold cached locations back into posters.json
    got = 0
    for p in posters:
        rec = cache.get(p["id"])
        if rec and rec.get("location"):
            p["location"] = rec["location"]
            if rec.get("posterNumber") is not None:
                p["posterNumber"] = rec["posterNumber"]
            got += 1
        else:
            p.pop("location", None)
            p.pop("posterNumber", None)
    json.dump(posters, open(POSTERS, "w"), ensure_ascii=False)
    print(f"DONE  ok={n_ok} noloc={n_no} err={n_err} | posters with location: {got}/{len(posters)}")
    if n_err:
        print("  (some fetches failed — re-run to retry just those)", file=sys.stderr)


if __name__ == "__main__":
    main()
