#!/usr/bin/env bash
# Re-download the raw source material the data files are generated from, using
# the URLs in conference.json. Large binaries (PDFs, the multi-MB calendar HTML)
# are intentionally NOT committed; run this, then `python3 scripts/extract.py`,
# to regenerate public/data/*.json.
#
# Reusable across EventHosts-platform conferences: edit conference.json, not this.
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"
CONF="$ROOT/conference.json"
mkdir -p sources

# Pull values out of conference.json with python3 (always available where extract.py runs).
read_json() { python3 -c "import json,sys; print(json.load(open('$CONF'))$1)"; }

CAL_URL="$(read_json "['platform']['calendarUrl']")"
echo "Fetching virtual calendar… ($CAL_URL)"
curl -sSL "$CAL_URL" -o sources/calendar.html

# Optional program-guide PDFs (abstracts/organizers). Skipped cleanly if none listed.
python3 - "$CONF" <<'PY'
import json, sys, subprocess, os
conf = json.load(open(sys.argv[1]))
for g in conf.get("programGuides", []):
    out = os.path.join("sources", g["file"])
    print(f"Fetching program guide {g['file']}… ({g['url']})")
    subprocess.run(["curl", "-sSL", g["url"], "-o", out], check=False)
PY

echo "Done. Now run: pip install pymupdf beautifulsoup4 lxml && python3 scripts/extract.py"
