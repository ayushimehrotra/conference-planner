#!/usr/bin/env python3
"""Add authors and affiliations to public/data/posters.json via the OpenReview API.

Uses the openreview-py client (authenticated) to:
  1. Fetch all accepted ICML 2026 papers with author names + IDs
  2. Batch-fetch author profiles for affiliations
  3. Match papers to posters.json entries by title and write back

Requires a free OpenReview account. Set credentials via environment variables:
  OPENREVIEW_USERNAME=you@example.com
  OPENREVIEW_PASSWORD=yourpassword

Or pass --username / --password on the command line.

Usage:
  python3 scripts/scrape_authors.py
  python3 scripts/scrape_authors.py --username you@example.com --password pw
"""
import argparse, json, os, sys
from collections import defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONF = json.load(open(os.path.join(ROOT, "conference.json")))
POSTERS = os.path.join(ROOT, "public", "data", "posters.json")

# Derive the OpenReview venue ID from conference.json
# Convention: ShortName.cc/Year/Conference — works for ICML, ICLR, NeurIPS, etc.
VENUE_MAP = {
    "icml": "ICML.cc",
    "iclr": "ICLR.cc",
    "neurips": "NeurIPS.cc",
    "cvpr": "thecvf.com/CVPR",
    "iccv": "thecvf.com/ICCV",
    "eccv": "ecva.net/ECCV",
}

def guess_venue_id():
    short = CONF.get("shortName", "").lower()
    year = CONF.get("year", "")
    prefix = VENUE_MAP.get(short)
    if prefix:
        return f"{prefix}/{year}/Conference"
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--username", default=os.environ.get("OPENREVIEW_USERNAME", ""))
    ap.add_argument("--password", default=os.environ.get("OPENREVIEW_PASSWORD", ""))
    ap.add_argument("--venue-id", default=None,
                    help="OpenReview venue ID (auto-detected from conference.json)")
    a = ap.parse_args()

    if not a.username or not a.password:
        print("ERROR: OpenReview credentials required.", file=sys.stderr)
        print("  Set OPENREVIEW_USERNAME and OPENREVIEW_PASSWORD env vars,", file=sys.stderr)
        print("  or pass --username and --password.", file=sys.stderr)
        sys.exit(1)

    venue_id = a.venue_id or guess_venue_id()
    if not venue_id:
        print("ERROR: Could not determine OpenReview venue ID.", file=sys.stderr)
        print("  Pass --venue-id explicitly (e.g. ICML.cc/2026/Conference).", file=sys.stderr)
        sys.exit(1)

    print(f"Venue ID: {venue_id}")

    # --- Step 1: Authenticate ---
    try:
        from openreview.api import OpenReviewClient
        import openreview
    except ImportError:
        print("ERROR: pip install openreview-py", file=sys.stderr)
        sys.exit(1)

    print("Authenticating with OpenReview…")
    client = OpenReviewClient(
        baseurl="https://api2.openreview.net",
        username=a.username,
        password=a.password,
    )

    # --- Step 2: Fetch all accepted papers ---
    print("Fetching accepted papers…")
    notes = client.get_all_notes(content={"venueid": venue_id})
    print(f"  → {len(notes)} accepted papers from OpenReview")

    # Build a title → (authors, authorids) lookup.
    # Normalize titles for fuzzy matching: lowercase, strip whitespace/punctuation.
    import re
    def norm(t):
        return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", "", t.lower())).strip()

    title_map = {}
    all_author_ids = set()
    for note in notes:
        c = note.content
        title = c["title"]["value"]
        authors = c["authors"]["value"]              # list of str
        authorids = c["authorids"]["value"]           # list of str like ~Name1
        keywords = c.get("keywords", {})
        if isinstance(keywords, dict): keywords = keywords.get("value", [])
        primary_area = c.get("primary_area", {})
        if isinstance(primary_area, dict): primary_area = primary_area.get("value", "")
        title_map[norm(title)] = {
            "authors": authors,
            "authorids": authorids,
            "keywords": keywords or [],
            "primary_area": primary_area or "",
        }
        all_author_ids.update(aid for aid in authorids if aid and aid.startswith("~"))

    print(f"  → {len(title_map)} unique titles, {len(all_author_ids)} unique author IDs")

    # --- Step 3: Fetch author profiles for affiliations ---
    print("Fetching author profiles (for affiliations)…")
    profiles_list = openreview.tools.get_profiles(client, list(all_author_ids))
    print(f"  → {len(profiles_list)} profiles retrieved")

    # Build author_id → current affiliation + profile data
    affil_map = {}
    profile_map = {}  # author_id → {homepage, gscholar, dblp, linkedin, expertise}
    for profile in profiles_list:
        c = profile.content
        history = c.get("history", [])
        # Prefer entries with no "end" date (current), then most recent by "start"
        current = [h for h in history if not h.get("end")]
        if not current:
            current = sorted(history, key=lambda h: h.get("start", ""), reverse=True)
        if current:
            inst = current[0].get("institution", {})
            name = ""
            if isinstance(inst, dict):
                name = inst.get("name", "") or inst.get("domain", "")
            elif isinstance(inst, str):
                name = inst
            if name:
                affil_map[profile.id] = name

        # Extract profile links and expertise
        pdata = {}
        for field in ("homepage", "gscholar", "dblp", "linkedin"):
            val = c.get(field, "")
            if val:
                pdata[field] = val
        # Expertise: list of dicts with "keywords" lists
        expertise_raw = c.get("expertise", [])
        expertise_kws = []
        if isinstance(expertise_raw, list):
            for entry in expertise_raw:
                if isinstance(entry, dict):
                    for kw in entry.get("keywords", []):
                        if kw and kw not in expertise_kws:
                            expertise_kws.append(kw)
                elif isinstance(entry, str):
                    expertise_kws.append(entry)
        if expertise_kws:
            pdata["expertise"] = expertise_kws

        # Map by primary id and all alternate usernames
        if pdata:
            profile_map[profile.id] = pdata
        for n in c.get("names", []):
            uid = n.get("username", "")
            if uid:
                if name:
                    affil_map[uid] = name
                if pdata:
                    profile_map[uid] = pdata

    print(f"  → {len(affil_map)} authors with affiliations")
    print(f"  → {len(profile_map)} authors with profile data")

    # --- Step 4: Match to posters.json and write back ---
    posters = json.load(open(POSTERS))
    matched = 0
    for p in posters:
        key = norm(p["title"])
        info = title_map.get(key)
        if info:
            p["authors"] = info["authors"]
            # Build affiliations list aligned with authors
            affiliations = []
            author_profiles = []
            for aid in info["authorids"]:
                affiliations.append(affil_map.get(aid, ""))
                author_profiles.append(profile_map.get(aid, {}))
            # Only add if at least one affiliation found
            if any(affiliations):
                p["affiliations"] = affiliations
            if any(author_profiles):
                p["author_profiles"] = author_profiles
            if info["keywords"]:
                p["keywords"] = info["keywords"]
            if info["primary_area"]:
                p["primary_area"] = info["primary_area"]
            matched += 1
        else:
            # No match — leave poster as-is (no author data)
            pass

    json.dump(posters, open(POSTERS, "w"), ensure_ascii=False)
    print(f"DONE  matched: {matched}/{len(posters)} posters enriched with authors")
    unmatched = len(posters) - matched
    if unmatched:
        print(f"  ({unmatched} posters had no title match in OpenReview — likely non-paper events)")


if __name__ == "__main__":
    main()
