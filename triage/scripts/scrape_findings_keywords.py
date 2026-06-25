#!/usr/bin/env python3
"""Scrape the CVPR subject-area keyword for every Findings paper.

Findings papers have no poster/abstract, but their virtual page exposes a
single curated keyword (the ~30-category CVPR subject area). That keyword is
the only structured signal beyond the title, so we cache it.

Writes triage/data/findings_keywords.json : {"poster-40516": "3D from Multi-View and Sensors", ...}
Resumable: merges into any existing file; only fetches missing ids.
Needs triage/.cookies.txt (works unauthenticated too, but cookie is harmless).
"""
import concurrent.futures as cf, json, os, re, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
T = os.path.join(ROOT, "triage")
COOKIES = os.path.join(T, ".cookies.txt")
OUT = os.path.join(T, "data", "findings_keywords.json")
KW_RE = re.compile(r"Keywords:\s*(.+?)\s+(?:Chat is not|Log in|Successful|Contact)")

def fetch(p):
    h = subprocess.run(["curl", "-sL", "-b", COOKIES, "-A", "Mozilla/5.0",
                        "--max-time", "30", p["url"]], capture_output=True, text=True).stdout
    t = re.sub(r"<[^>]+>", " ", re.sub(r"<(script|style).*?</\1>", "", h, flags=re.S))
    t = re.sub(r"\s+", " ", t)
    m = KW_RE.search(t)
    return p["id"], (m.group(1).strip() if m else "")

def main():
    papers = json.load(open(os.path.join(T, "data", "papers.json")))
    findings = [p for p in papers if p["findings"]]
    have = json.load(open(OUT)) if os.path.exists(OUT) else {}
    todo = [p for p in findings if not have.get(p["id"])]
    print(f"{len(findings)} findings, {len(findings)-len(todo)} cached, {len(todo)} to fetch", flush=True)
    n = 0
    with cf.ThreadPoolExecutor(max_workers=12) as ex:
        for pid, kw in ex.map(fetch, todo):
            have[pid] = kw
            n += 1
            if n % 100 == 0:
                json.dump(have, open(OUT, "w"), indent=0)  # checkpoint
                print(f"  {n}/{len(todo)}", flush=True)
    json.dump(have, open(OUT, "w"), indent=0)
    missing = sum(1 for p in findings if not have.get(p["id"]))
    print(f"DONE: {len(have)} keywords cached, {missing} still blank")

if __name__ == "__main__":
    main()
