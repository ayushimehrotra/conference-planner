#!/usr/bin/env python3
"""Enrich public/data/schedule.json with data that requires a logged-in CVPR
virtual-site session:

  - tutorials / workshops / keynotes -> `homepage` (the organizers' "Project Page")
  - oral sessions -> `talks` [{title, url, start, end}]  (times converted PDT->MDT)

Auth: pass the path to a Netscape cookie jar from an authenticated session via
$CVPR_COOKIES (default /tmp/cj.txt). No credentials are stored in this file.
Run AFTER scripts/extract.py.
"""
import json, os, re, subprocess, time, sys
from bs4 import BeautifulSoup

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCHED = os.path.join(ROOT, "public", "data", "schedule.json")
COOKIES = os.environ.get("CVPR_COOKIES", "/tmp/cj.txt")
BASE = "https://cvpr.thecvf.com"

def fetch(url):
    out = subprocess.run(["curl", "-sS", "-b", COOKIES, url], capture_output=True, text=True)
    return out.stdout

def project_page(soup):
    for a in soup.find_all("a", href=True):
        if a.get_text(strip=True).lower() in ("project page", "homepage", "website"):
            h = a["href"]
            if h.startswith("http") and "thecvf.com" not in h:
                return h
    return None

def bump_hour(hhmm):  # PDT -> America/Denver (+1h)
    h, m = (int(x) for x in hhmm.split(":"))
    h = (h + 1) % 24
    return f"{h:02d}:{m:02d}"

def parse_talks(soup):
    talks = []
    for card in soup.select("div.track-schedule-card"):
        a = card.select_one("h5 a[href]")
        if not a:
            continue
        title = a.get_text(" ", strip=True)
        href = a["href"]
        idm = re.search(r"/(oral|poster|tutorial|workshop)/(\d+)", href)
        tid = f"{idm.group(1)}-{idm.group(2)}" if idm else None
        txt = card.get_text(" ", strip=True)
        m = re.search(r"(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})", txt)
        start = end = None
        if m:
            start = bump_hour(f"{int(m.group(1)):02d}:{m.group(2)}")
            end = bump_hour(f"{int(m.group(3)):02d}:{m.group(4)}")
        talks.append({"id": tid, "title": title, "url": BASE + href, "start": start, "end": end})
    return talks

def main():
    sch = json.load(open(SCHED))
    items = sch["items"]
    todo = [i for i in items if i["type"] in ("tutorial", "workshop", "keynote", "oral")]
    print(f"enriching {len(todo)} items…", file=sys.stderr)
    sample_printed = False
    for n, it in enumerate(todo, 1):
        html = fetch(it["url"])
        if not html:
            continue
        soup = BeautifulSoup(html, "lxml")
        if it["type"] == "oral":
            talks = parse_talks(soup)
            if talks:
                it["talks"] = talks
                if not sample_printed:
                    print("SAMPLE oral talks for", it["title"], file=sys.stderr)
                    for t in talks[:4]:
                        print("   ", t["start"], t["end"], t["title"][:50], file=sys.stderr)
                    sample_printed = True
        else:
            hp = project_page(soup)
            if hp:
                it["homepage"] = hp
        if n % 25 == 0:
            print(f"  {n}/{len(todo)}", file=sys.stderr)
        time.sleep(0.12)
    json.dump(sch, open(SCHED, "w"), ensure_ascii=False)
    hp = sum(1 for i in items if i.get("homepage"))
    tk = sum(1 for i in items if i.get("talks"))
    print(f"done. homepages: {hp} | oral sessions with talks: {tk}", file=sys.stderr)

if __name__ == "__main__":
    main()
