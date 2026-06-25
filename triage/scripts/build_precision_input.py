#!/usr/bin/env python3
"""Turn recall keeps + OCR cache into precision-pass chunk files.

Reads results/<prefix>_recall.json (the kept papers from the recall sweep) and,
for main papers, checks which have OCR text. Writes chunk files the precision
workflow consumes:
  results/pchunks/<prefix>_NNN.json  -> [{id,title,oral,recallTier,cats,ocr}]
where `ocr` is true if triage/ocr/<id>.txt exists (else precision falls back to title).

Usage: python3 build_precision_input.py --prefix main [--chunk 12]
"""
import argparse, json, os

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
T = os.path.join(ROOT, "triage")
RES = os.path.join(T, "results")
OCR = os.path.join(T, "ocr")

def has_ocr(pid):
    return os.path.exists(os.path.join(OCR, f"{pid.split('-')[-1]}.txt"))

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--prefix", required=True)
    ap.add_argument("--chunk", type=int, default=12)
    ap.add_argument("--ids", help="optional file of ids to restrict to (e.g. the OCR selection)")
    a = ap.parse_args()
    recall = json.load(open(os.path.join(RES, f"{a.prefix}_recall.json")))
    kept = recall["kept"]
    if a.ids:
        keep_ids = {ln.strip() for ln in open(a.ids) if ln.strip()}
        kept = [k for k in kept if k["id"] in keep_ids]
    out = os.path.join(RES, "pchunks")
    os.makedirs(out, exist_ok=True)
    for f in os.listdir(out):
        if f.startswith(f"{a.prefix}_"):
            os.remove(os.path.join(out, f))
    recs = [{
        "id": k["id"], "title": k["title"], "oral": k["oral"],
        "recallTier": k.get("tier", ""), "cats": k.get("cats", []),
        "ocr": has_ocr(k["id"]),
    } for k in kept]
    nb = 0
    for i in range(0, len(recs), a.chunk):
        json.dump(recs[i:i + a.chunk], open(os.path.join(out, f"{a.prefix}_{nb:03d}.json"), "w"))
        nb += 1
    n_ocr = sum(1 for r in recs if r["ocr"])
    print(f"{a.prefix}: {len(recs)} kept -> {nb} chunks ; {n_ocr} with OCR, {len(recs)-n_ocr} title-only")

if __name__ == "__main__":
    main()
