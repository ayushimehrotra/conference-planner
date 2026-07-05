#!/usr/bin/env python3
"""Fetch workshop papers from OpenReview and add them to posters.json.

Also pulls in any main-conference papers from papers.html that are missing
from the calendar extract (spotlight, position, journal track papers).

Requires OpenReview credentials (same as scrape_authors.py).

Usage:
  OPENREVIEW_USERNAME=x OPENREVIEW_PASSWORD=y python3 scripts/scrape_workshops.py
"""
import argparse, json, os, re, sys
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CONF = json.load(open(os.path.join(ROOT, "conference.json")))
POSTERS = os.path.join(ROOT, "public", "data", "posters.json")
BASE = CONF["platform"]["base"].rstrip("/")


def norm(t):
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", "", t.lower())).strip()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--username", default=os.environ.get("OPENREVIEW_USERNAME", ""))
    ap.add_argument("--password", default=os.environ.get("OPENREVIEW_PASSWORD", ""))
    a = ap.parse_args()

    if not a.username or not a.password:
        print("ERROR: OpenReview credentials required.", file=sys.stderr)
        sys.exit(1)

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

    # Load existing posters
    posters = json.load(open(POSTERS))
    existing_ids = set(p["id"] for p in posters)
    existing_titles = set(norm(p["title"]) for p in posters)
    print(f"Existing posters: {len(posters)}")

    # --- Step 1: Fetch missing main-conf papers from papers.html ---
    print("\nFetching papers.html for missing main-conference papers…")
    from bs4 import BeautifulSoup
    import requests
    resp = requests.get(f"{BASE}/virtual/2026/papers.html", timeout=60)
    soup = BeautifulSoup(resp.text, "lxml")
    new_main = 0
    # Use the last poster session date as default for unscheduled papers
    last_date = max(p["date"] for p in posters)
    for atag in soup.select('a[href*="/virtual/2026/poster/"]'):
        m = re.search(r"/poster/(\d+)", atag["href"])
        if not m:
            continue
        pid = "poster-" + m.group(1)
        if pid in existing_ids:
            continue
        title = atag.get_text(" ", strip=True)
        posters.append({
            "id": pid,
            "title": title,
            "url": BASE + atag["href"],
            "sessionId": None,
            "date": last_date,
        })
        existing_ids.add(pid)
        new_main += 1
    print(f"  → {new_main} missing main-conf papers added")

    # --- Step 2: Discover workshop venues on OpenReview ---
    print("\nDiscovering workshop venues…")
    groups = client.get_all_groups(prefix="ICML.cc/2026/Workshop")
    workshops = set()
    for g in groups:
        parts = g.id.split("/")
        if len(parts) >= 4:
            workshops.add("/".join(parts[:4]))
    print(f"  → {len(workshops)} workshop groups found")

    # --- Step 3: Fetch papers from each workshop ---
    print("Fetching workshop papers…")
    all_author_ids = set()
    workshop_papers = []
    title_map = {}  # for author enrichment

    for venue_id in sorted(workshops):
        short = venue_id.split("/")[-1]
        try:
            notes = client.get_all_notes(content={"venueid": venue_id})
        except Exception as e:
            print(f"  SKIP {short}: {e}")
            continue
        if not notes:
            continue

        for note in notes:
            c = note.content
            title = c["title"]["value"]
            nt = norm(title)
            if nt in existing_titles:
                continue  # already in main conf

            authors = c.get("authors", {})
            if isinstance(authors, dict):
                authors = authors.get("value", [])
            authorids = c.get("authorids", {})
            if isinstance(authorids, dict):
                authorids = authorids.get("value", [])
            keywords = c.get("keywords", {})
            if isinstance(keywords, dict):
                keywords = keywords.get("value", [])
            primary_area = c.get("primary_area", {})
            if isinstance(primary_area, dict):
                primary_area = primary_area.get("value", "")

            pid = f"workshop-{short}-{note.id}" if note.id else f"workshop-{short}-{hash(title) % 100000}"
            paper = {
                "id": pid,
                "title": title,
                "url": "",  # workshop papers don't always have virtual pages
                "sessionId": None,
                "date": CONF["days"].get("5", CONF["days"].get("6", "")),  # workshops are last 2 days
                "workshop": short,
                "authors": authors,
                "keywords": keywords or [],
            }
            if primary_area:
                paper["primary_area"] = primary_area

            title_map[nt] = {
                "authors": authors,
                "authorids": authorids,
                "keywords": keywords,
                "primary_area": primary_area or "",
            }
            all_author_ids.update(aid for aid in authorids if aid and aid.startswith("~"))
            workshop_papers.append(paper)
            existing_titles.add(nt)

        if notes:
            print(f"  {short}: {len(notes)} papers")

    print(f"\n  → {len(workshop_papers)} total workshop papers")
    print(f"  → {len(all_author_ids)} unique workshop author IDs")

    # --- Step 4: Fetch author profiles for affiliations ---
    print("Fetching workshop author profiles…")
    profiles_list = openreview.tools.get_profiles(client, list(all_author_ids))
    print(f"  → {len(profiles_list)} profiles retrieved")

    affil_map = {}
    profile_map = {}
    for profile in profiles_list:
        c = profile.content
        history = c.get("history", [])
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

        pdata = {}
        for field in ("homepage", "gscholar", "dblp", "linkedin"):
            val = c.get(field, "")
            if val:
                pdata[field] = val
        expertise_kws = []
        for entry in c.get("expertise", []):
            if isinstance(entry, dict):
                for kw in entry.get("keywords", []):
                    if kw and kw not in expertise_kws:
                        expertise_kws.append(kw)
        if expertise_kws:
            pdata["expertise"] = expertise_kws

        if pdata:
            profile_map[profile.id] = pdata
        for n in c.get("names", []):
            uid = n.get("username", "")
            if uid:
                if name:
                    affil_map[uid] = name
                if pdata:
                    profile_map[uid] = pdata

    # --- Step 5: Enrich workshop papers with affiliations + profiles ---
    for paper in workshop_papers:
        nt = norm(paper["title"])
        info = title_map.get(nt)
        if info:
            affiliations = [affil_map.get(aid, "") for aid in info["authorids"]]
            if any(affiliations):
                paper["affiliations"] = affiliations
            author_profiles = [profile_map.get(aid, {}) for aid in info["authorids"]]
            if any(author_profiles):
                paper["author_profiles"] = author_profiles

    # --- Step 6: Also enrich the newly added main-conf papers ---
    # (These need author data from the main conf OpenReview venue)
    print("\nEnriching missing main-conf papers from OpenReview…")
    main_venue = f"ICML.cc/{CONF['year']}/Conference"
    main_notes = client.get_all_notes(content={"venueid": main_venue})
    main_title_map = {}
    main_author_ids = set()
    for note in main_notes:
        c = note.content
        title = c["title"]["value"]
        authors = c.get("authors", {})
        if isinstance(authors, dict): authors = authors.get("value", [])
        authorids = c.get("authorids", {})
        if isinstance(authorids, dict): authorids = authorids.get("value", [])
        keywords = c.get("keywords", {})
        if isinstance(keywords, dict): keywords = keywords.get("value", [])
        primary_area = c.get("primary_area", {})
        if isinstance(primary_area, dict): primary_area = primary_area.get("value", "")
        main_title_map[norm(title)] = {
            "authors": authors, "authorids": authorids,
            "keywords": keywords, "primary_area": primary_area,
        }

    enriched_main = 0
    for p in posters:
        if p.get("authors"):
            continue  # already enriched
        nt = norm(p["title"])
        info = main_title_map.get(nt)
        if info:
            p["authors"] = info["authors"]
            affiliations = [affil_map.get(aid, "") for aid in info["authorids"]]
            if any(affiliations):
                p["affiliations"] = affiliations
            author_profiles = [profile_map.get(aid, {}) for aid in info["authorids"]]
            if any(author_profiles):
                p["author_profiles"] = author_profiles
            if info["keywords"]:
                p["keywords"] = info["keywords"]
            if info["primary_area"]:
                p["primary_area"] = info["primary_area"]
            enriched_main += 1
    print(f"  → {enriched_main} main-conf papers enriched with authors")

    # --- Step 7: Merge and save ---
    posters.extend(workshop_papers)
    json.dump(posters, open(POSTERS, "w"), ensure_ascii=False)
    print(f"\nDONE  Total posters: {len(posters)}")
    print(f"  Main conference: {len(posters) - len(workshop_papers)}")
    print(f"  Workshop: {len(workshop_papers)}")


if __name__ == "__main__":
    main()
