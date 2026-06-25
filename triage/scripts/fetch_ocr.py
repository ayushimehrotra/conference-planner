#!/usr/bin/env python3
"""Resumable poster download + OCR cache for paper-triage.

For each paper id given, fetch its CVPR poster PNG and OCR it to text.
This is the expensive-to-recompute intermediate, so it is fully cached:
re-running only does work for ids that aren't done yet.

Cache layout (triage/):
  posters/<id>.png        downloaded poster (gitignored; re-downloadable)
  ocr/<id>.txt            OCR text  (committed — the valuable artifact)
  ocr/<id>.nopost         marker: no poster uploaded (404)  (committed)

Usage:
  python3 fetch_ocr.py --ids triage/results/recall_keeps.txt [--workers 8] [--keep-png]
  python3 fetch_ocr.py --ids -          # read ids from stdin, one per line

Reads auth session from triage/.cookies.txt (gitignored).
ids may be "poster-40516" or "40516".
"""
import argparse, concurrent.futures as cf, os, subprocess, sys
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
T = os.path.join(ROOT, "triage")
COOKIES = os.path.join(T, ".cookies.txt")
POSTERS = os.path.join(T, "posters")
OCR = os.path.join(T, "ocr")
PNG_URL = "https://cvpr.thecvf.com/media/PosterPDFs/CVPR%202026/{num}.png"

def num(pid):
    return pid.split("-")[-1].strip()

def done(pid):
    n = num(pid)
    txt = os.path.join(OCR, f"{n}.txt")
    nop = os.path.join(OCR, f"{n}.nopost")
    return (os.path.exists(txt) and os.path.getsize(txt) > 0) or os.path.exists(nop)

def process(pid, keep_png):
    n = num(pid)
    png = os.path.join(POSTERS, f"{n}.png")
    txt = os.path.join(OCR, f"{n}.txt")
    nop = os.path.join(OCR, f"{n}.nopost")
    if done(pid):
        return (pid, "cached")
    # download (curl: follow redirects, auth cookie)
    r = subprocess.run(
        ["curl", "-sL", "-b", COOKIES, "-A", "Mozilla/5.0", "--max-time", "90",
         "-w", "%{http_code} %{content_type}", "-o", png, PNG_URL.format(num=n)],
        capture_output=True, text=True)
    info = r.stdout.strip()
    if not info.startswith("200") or "image" not in info:
        open(nop, "w").write(info)
        if os.path.exists(png):
            os.remove(png)
        return (pid, "nopost")
    # OCR (grayscale full-res; tesseract psm 3 = auto page segmentation)
    try:
        Image.open(png).convert("L").save(png)  # grayscale in place
        out = subprocess.run(["tesseract", png, "stdout", "--psm", "3"],
                             capture_output=True, text=True, timeout=180).stdout
    except Exception as e:
        return (pid, f"ocr-error:{e}")
    open(txt, "w").write(out)
    if not keep_png and os.path.exists(png):
        os.remove(png)  # OCR text is what we keep; PNG re-downloadable
    return (pid, f"ocr:{len(out)}c")

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ids", required=True, help="file with one id per line, or - for stdin")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--keep-png", action="store_true", help="keep poster PNGs after OCR")
    a = ap.parse_args()
    os.makedirs(POSTERS, exist_ok=True)
    os.makedirs(OCR, exist_ok=True)
    src = sys.stdin if a.ids == "-" else open(a.ids)
    ids = [ln.strip() for ln in src if ln.strip()]
    todo = [i for i in ids if not done(i)]
    print(f"{len(ids)} ids, {len(ids)-len(todo)} already cached, {len(todo)} to do", flush=True)
    n_ok = n_no = n_err = 0
    with cf.ThreadPoolExecutor(max_workers=a.workers) as ex:
        for k, (pid, st) in enumerate(ex.map(lambda i: process(i, a.keep_png), todo), 1):
            if st.startswith("ocr:"): n_ok += 1
            elif st == "nopost": n_no += 1
            elif st.startswith("ocr-error"): n_err += 1; print(f"  ERR {pid}: {st}", flush=True)
            if k % 50 == 0:
                print(f"  {k}/{len(todo)}  ocr={n_ok} nopost={n_no} err={n_err}", flush=True)
    print(f"DONE  ocr={n_ok} nopost={n_no} err={n_err} (cached skipped {len(ids)-len(todo)})")

if __name__ == "__main__":
    main()
