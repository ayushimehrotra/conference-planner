#!/usr/bin/env python3
"""Emit the PRIVATE Robot Picks import file (gitignored) — the payload that unlocks
the privileged Robot Picks tab when imported (⚙︎ → Import).

The picks are NOT shipped in /public and NOT committed (they're the user's curated
selections). The app loads them into private, passcode-synced state.robotPicks; the
tab appears only once they're imported. Joins main + findings precision results, keeps
the selected set (score >= SELECT). Band derives from score (core >=85, else high).
"""
import json, os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
T = os.path.join(ROOT, "triage")
RES = os.path.join(T, "results")
OUT = os.path.join(RES, "robot-picks-import.json")  # gitignored
SELECT = 65

def main():
    papers = {p["id"]: p for p in json.load(open(os.path.join(T, "data", "papers.json")))}
    picks = []
    for track in ("main", "findings"):
        for s in json.load(open(os.path.join(RES, f"{track}_precision.json")))["scored"]:
            if s["score"] < SELECT:
                continue
            p = papers[s["id"]]
            picks.append({
                "id": s["id"], "title": p["title"], "url": p["url"],
                "score": s["score"], "band": "core" if s["score"] >= 85 else "high",
                "reason": s["reason"], "basis": s["basis"],
                "oral": p["oral"], "track": track,
            })
    picks.sort(key=lambda x: (-x["score"], x["title"]))
    out = {"_partialImport": True, "generated": "2026-06-03", "robotPicks": picks}
    json.dump(out, open(OUT, "w"), indent=1)
    nb = {"core": sum(1 for p in picks if p["band"] == "core"),
          "high": sum(1 for p in picks if p["band"] == "high")}
    print(f"robot-picks-import.json: {len(picks)} picks (core {nb['core']} / high {nb['high']}) -> {OUT}")

if __name__ == "__main__":
    main()
