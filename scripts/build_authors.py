#!/usr/bin/env python3
"""Build public/data/authors.json from posters.json.

Deduplicates authors across papers, groups their papers, aggregates
interests (keywords + primary areas + profile expertise), and includes
affiliations and profile links. Run AFTER scrape_authors.py.

Usage:
  python3 scripts/build_authors.py
"""
import json, os, re, hashlib
from collections import Counter

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POSTERS = os.path.join(ROOT, "public", "data", "posters.json")
OUT = os.path.join(ROOT, "public", "data", "authors.json")

def slug(name):
    """Stable, collision-resistant id from a name."""
    n = re.sub(r"\s+", " ", name.strip().lower())
    return "author-" + hashlib.md5(n.encode()).hexdigest()[:10]

def pretty_area(raw):
    """'deep_learning->generative_models_and_autoencoders' -> 'Generative Models'"""
    if not raw:
        return ""
    part = raw.split("->")[-1] if "->" in raw else raw
    return part.replace("_", " ").strip().title()

def main():
    posters = json.load(open(POSTERS))

    authors = {}
    for p in posters:
        if not p.get("authors"):
            continue
        paper_keywords = p.get("keywords", [])
        paper_area = p.get("primary_area", "")
        author_profiles = p.get("author_profiles", [])

        for i, name in enumerate(p["authors"]):
            key = name.strip().lower()
            profile = author_profiles[i] if i < len(author_profiles) else {}

            if key not in authors:
                aff = ""
                if p.get("affiliations") and i < len(p["affiliations"]):
                    aff = p["affiliations"][i]
                authors[key] = {
                    "id": slug(name),
                    "name": name.strip(),
                    "affiliation": aff,
                    "homepage": "",
                    "gscholar": "",
                    "dblp": "",
                    "linkedin": "",
                    "papers": [],
                    "_keywords": Counter(),
                    "_areas": Counter(),
                    "_expertise": Counter(),
                }

            a = authors[key]
            # Update affiliation if we didn't have one before
            if not a["affiliation"] and p.get("affiliations") and i < len(p["affiliations"]):
                a["affiliation"] = p["affiliations"][i]
            # Update profile links (first non-empty wins)
            for field in ("homepage", "gscholar", "dblp", "linkedin"):
                if not a[field] and profile.get(field):
                    a[field] = profile[field]
            # Aggregate expertise from profile
            for kw in profile.get("expertise", []):
                a["_expertise"][kw] += 1

            a["papers"].append({"id": p["id"], "title": p["title"]})
            for kw in paper_keywords:
                a["_keywords"][kw] += 1
            if paper_area:
                a["_areas"][pretty_area(paper_area)] += 1

    # Build a global canonical-casing map: for each keyword seen across all
    # authors, pick the capitalisation variant that appears most often.
    global_kw = Counter()  # raw keyword -> total count
    for a in authors.values():
        for kw, n in (a["_keywords"] + a["_areas"] + a["_expertise"]).items():
            global_kw[kw] += n
    # Group by lower-case, keep the variant with the highest count
    canon = {}  # lowercase -> best variant
    for kw, n in global_kw.items():
        lk = kw.lower()
        if lk not in canon or n > global_kw[canon[lk]]:
            canon[lk] = kw

    # Finalize interests and clean up
    for a in authors.values():
        # Merge counters, normalising to canonical casing
        merged = Counter()
        for kw, n in (a["_keywords"] + a["_areas"] + a["_expertise"]).items():
            merged[canon[kw.lower()]] += n
        a["interests"] = [kw for kw, _ in merged.most_common(8)]
        del a["_keywords"], a["_areas"], a["_expertise"]
        # Remove empty profile fields to keep JSON compact
        for field in ("homepage", "gscholar", "dblp", "linkedin"):
            if not a[field]:
                del a[field]

    result = sorted(authors.values(), key=lambda a: a["name"].lower())

    all_interests = Counter()
    all_affiliations = Counter()
    has_homepage = has_scholar = 0
    for a in result:
        for i in a["interests"]:
            all_interests[i] += 1
        if a.get("affiliation"):
            all_affiliations[a["affiliation"]] += 1
        if a.get("homepage"): has_homepage += 1
        if a.get("gscholar"): has_scholar += 1

    json.dump(result, open(OUT, "w"), ensure_ascii=False)
    print(f"DONE  {len(result)} unique authors")
    print(f"  with homepage: {has_homepage}, with Google Scholar: {has_scholar}")
    print(f"  Top interests: {[k for k, _ in all_interests.most_common(15)]}")
    print(f"  Top affiliations: {[k for k, _ in all_affiliations.most_common(10)]}")

if __name__ == "__main__":
    main()
