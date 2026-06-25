#!/usr/bin/env python3
"""Synthesize precision results into a shortlist + an app import file.

Merges results/<prefix>_precision.json with paper metadata and writes:
  results/<prefix>_shortlist.md   human-readable, grouped by tier, ranked by score
  results/import.json             _partialImport for the agenda app (merged across prefixes)

The import selects papers at score >= SELECT_THRESHOLD; notes carry score/tier/
flags/reason so they can be pruned in-app. Re-running merges into import.json.

Usage: python3 build_shortlist.py --prefix main [--select 65]
"""
import argparse, json, os
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
T = os.path.join(ROOT, "triage")
RES = os.path.join(T, "results")
TIER_ORDER = ["core", "high", "med", "low", "drop"]
TIER_LABEL = {"core": "🟢 CORE", "high": "🔵 HIGH", "med": "🟡 MED", "low": "🟠 LOW", "drop": "⚪ DROP"}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prefix", required=True)
    ap.add_argument("--select", type=int, default=65)
    a = ap.parse_args()
    papers = {p["id"]: p for p in json.load(open(os.path.join(T, "data", "papers.json")))}
    scored = json.load(open(os.path.join(RES, f"{a.prefix}_precision.json")))["scored"]
    for s in scored:
        p = papers[s["id"]]
        s["title"], s["url"], s["oral"], s["findings"] = p["title"], p["url"], p["oral"], p["findings"]
    scored.sort(key=lambda s: -s["score"])

    # --- shortlist.md ---
    by_tier = defaultdict(list)
    for s in scored:
        by_tier[s["tier"]].append(s)
    lines = [f"# {a.prefix.title()} shortlist — CVPR 2026 (per the configured reader profile)", ""]
    lines.append(f"{len(scored)} papers scored. Selected for import: score ≥ {a.select} "
                 f"({sum(1 for s in scored if s['score'] >= a.select)}).")
    lines.append("Flags: 🎤 oral · 📄 title-only (no poster, lower confidence).\n")
    for t in TIER_ORDER:
        rows = by_tier.get(t, [])
        if not rows:
            continue
        lines.append(f"## {TIER_LABEL[t]} ({len(rows)})\n")
        for s in rows:
            flag = ("🎤" if s["oral"] else "") + ("📄" if s["basis"] == "title" else "")
            lines.append(f"- **{s['score']}** {flag} [{s['title']}]({s['url']})  \n  {s['reason']}")
        lines.append("")
    open(os.path.join(RES, f"{a.prefix}_shortlist.md"), "w").write("\n".join(lines))

    # --- import.json (merge across prefixes) ---
    imp_path = os.path.join(RES, "import.json")
    imp = json.load(open(imp_path)) if os.path.exists(imp_path) else {"_partialImport": True, "selected": {}, "notes": {}}
    sel = [s for s in scored if s["score"] >= a.select]
    for s in sel:
        imp["selected"][s["id"]] = True
        tags = []
        if s["oral"]: tags.append("oral")
        if s["findings"]: tags.append("findings")
        if s["basis"] == "title": tags.append("title-only")
        tag = (" · " + ", ".join(tags)) if tags else ""
        imp["notes"][s["id"]] = f"[{s['score']}/100 · {s['tier']}{tag}] {s['reason']}"
    json.dump(imp, open(imp_path, "w"), indent=1)
    print(f"{a.prefix}: shortlist {len(scored)} rows; import selects {len(sel)} "
          f"(total in import.json: {len(imp['selected'])})")

if __name__ == "__main__":
    main()
