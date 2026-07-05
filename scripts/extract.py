#!/usr/bin/env python3
"""Build the CVPR 2026 schedule data files used by the planner front-end.

Sources (downloaded next to this script, see scripts/fetch_sources.sh):
  - calendar.html  : server-rendered virtual calendar (canonical links, times, rooms, days)
  - workshops.pdf  : Workshops & Tutorials program guide (abstracts + organizers)
  - mainconf.pdf   : Main Conference program guide (kept for reference)

Outputs:
  - public/data/schedule.json : days + top-level selectable items (no individual posters)
  - public/data/posters.json  : every poster {id,title,url,sessionId,date}
"""
import re, json, unicodedata, sys, os, datetime
from bs4 import BeautifulSoup

try:
    import fitz  # PyMuPDF — only needed if you enrich from program-guide PDFs
except ImportError:
    fitz = None

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(ROOT, "scripts", "sources")
OUT = os.path.join(ROOT, "public", "data")

# All conference-specific knobs come from conference.json at the repo root, so
# this script is reusable for any EventHosts-platform conference (CVPR, NeurIPS,
# ICML, ICLR, ECCV …) that exposes /virtual/<year>/calendar.
CONF = json.load(open(os.path.join(ROOT, "conference.json")))
BASE = CONF["platform"]["base"].rstrip("/")
YEAR = CONF["year"]
VYEAR = CONF["platform"]["virtualPath"].strip("/").split("/")[-1]  # e.g. "2026"
DAY_DATE = {int(k): v for k, v in CONF["days"].items()}  # container2 day-N -> ISO date
# /virtual/<year>/<kind>/<num>  (kind = oral|poster|workshop|tutorial|session|…)
EVENT_RE = re.compile(r"/virtual/" + re.escape(VYEAR) + r"/([a-z-]+)/(\d+)")

# ----------------------------------------------------------------------------
# 1. Tutorial / workshop abstracts from the Workshops & Tutorials PDF
# ----------------------------------------------------------------------------
def norm(s):
    s = unicodedata.normalize("NFKD", s)
    return re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()

def dehyph(lines):
    out = ""
    for ln in lines:
        ln = ln.rstrip()
        if out and (out.endswith("­") or out.endswith("-")):
            out = out[:-1] + ln.strip()
        elif out:
            out = out + " " + ln.strip()
        else:
            out = ln.strip()
    return re.sub(r"\s+", " ", out.replace("­", "")).strip()

def parse_pdf_details(path):
    doc = fitz.open(path)
    blocks, cur_title, cur_body = [], None, []

    def flush():
        nonlocal cur_title, cur_body
        if cur_title is not None:
            blocks.append((cur_title, cur_body))
        cur_title, cur_body = None, []

    for pi in range(9, doc.page_count):
        for b in doc[pi].get_text("dict")["blocks"]:
            for l in b.get("lines", []):
                txt = "".join(s["text"] for s in l["spans"]).rstrip()
                if not txt.strip():
                    continue
                size = max((round(s["size"], 1) for s in l["spans"]), default=0)
                if size >= 10.5:  # title (font 11.0)
                    if cur_title is not None and not cur_body:
                        cur_title += " " + txt.strip()
                        continue
                    flush()
                    cur_title = txt.strip()
                elif 9.7 <= size < 10.4:  # "TUTORIALS"/"WORKSHOPS" section header
                    continue
                elif size < 9.0 and ("PROGRAM GUIDE" in txt or "CVPR 2026" in txt
                                     or re.match(r"^\d+\s*\|", txt)):
                    continue
                else:
                    if cur_title is not None:
                        cur_body.append(txt)
    flush()

    details = {}
    for title, body in blocks:
        raw = dehyph(body)
        if "Organizers:" not in raw:
            continue

        def field(name, nxts):
            pat = re.escape(name) + r"\s*(.*?)(?=" + "|".join(re.escape(n) for n in nxts) + r"|$)"
            m = re.search(pat, raw)
            return m.group(1).strip(" :") if m else None

        clean = lambda s: re.sub(r"[\x00-\x1f\x7f]", "", s).strip() if s else s
        title = clean(re.sub(r"\s+", " ", title.replace("­", "")))
        title = re.sub(r"^(TUTORIALS|WORKSHOPS)\s+", "", title)
        details[norm(title)] = {
            "title": title,
            "organizers": clean(field("Organizers:", ["Date:", "Time:", "Location:", "Summary:"])),
            "summary": clean(field("Summary:", ["Organizers:"])),
        }
    return details

# ----------------------------------------------------------------------------
# 2. Calendar HTML  ->  structured schedule
# ----------------------------------------------------------------------------
def pretty_room(cls):
    for c in cls:
        if c.startswith("room-"):
            r = c[5:]
            if not r:
                return None
            words = r.split("-")
            out = []
            for w in words:
                if w in ("exhall",):
                    out.append("ExHall")
                elif any(ch.isdigit() for ch in w):
                    out.append(w.upper())  # 1ab, 3a, 4cd, 4ef
                elif len(w) <= 2:
                    out.append(w.upper())
                else:
                    out.append(w.capitalize())
            return " ".join(out)
    return None

def to24(label):
    """'7 a.m.' / '10:45 a.m.' / '1 p.m.' / 'noon' -> 'HH:MM'."""
    if not label:
        return None
    s = label.lower().replace(".", "").strip()
    if "noon" in s:
        return "12:00"
    m = re.match(r"(\d{1,2})(?::(\d{2}))?\s*(am|pm)", s)
    if not m:
        return None
    h = int(m.group(1)); mn = int(m.group(2) or 0); ap = m.group(3)
    if ap == "pm" and h != 12:
        h += 12
    if ap == "am" and h == 12:
        h = 0
    return f"{h:02d}:{mn:02d}"

def range_times(rng, start_label):
    """'[9:15-10:30]' + timebox label -> (start24, end24) with AM/PM inference."""
    m = re.search(r"(\d{1,2}):(\d{2})\s*-\s*(\d{1,2}):(\d{2})", rng)
    if not m:
        return None, None
    sh, sm, eh, em = (int(x) for x in m.groups())
    base = to24(start_label)
    if base:  # trust timebox label for the start hour's AM/PM
        start = base
        sh = int(base[:2])
    else:
        if sh < 7:
            sh += 12
        start = f"{sh:02d}:{sm:02d}"
    # end: bump into PM until it is after start
    while eh * 60 + em < sh * 60 + sm and eh < 12:
        eh += 12
    return start, f"{eh:02d}:{em:02d}"

def end_time_span(text):
    m = re.search(r"ends\s+(.*?)\)", text)
    return to24(m.group(1)) if m else None

def classify(type_classes, title):
    # Trust the explicit event class first (reliable for standalone events);
    # only oral/keynote/poster-session headers lack a type class.
    cmap = {
        "tutorial": "tutorial", "workshop": "workshop", "break": "break",
        "registration": "registration", "registration-desk": "registration",
        "demonstration": "demo", "expo-demonstration": "demo",
        "mentorship": "mentorship", "invited-talk": "keynote",
        "remarks": "ceremony", "reception": "social",
        "expo-talk-panel": "panel", "expo-workshop": "workshop",
        "affinity-event": "social", "affinity-poster-session": "poster-session",
        "test-of-time": "keynote", "town-hall": "panel",
    }
    for c in type_classes:
        if c in cmap:
            return cmap[c]
    t = title.lower()
    if "oral session" in t or re.match(r"oral\s+\d", t):
        return "oral"
    if "keynote" in t:
        return "keynote"
    if "poster session" in t or "findings poster" in t:
        return "poster-session"
    if "art " in t or "art exhibition" in t or "gallery" in t or "art panel" in t:
        return "art"
    if "panel" in t:
        return "panel"
    if "mentorship" in t:
        return "mentorship"
    if "reception" in t or "banquet" in t or "social" in t:
        return "social"
    if "demo" in t:
        return "demo"
    if "welcome" in t or "awards" in t or "remarks" in t or "closing" in t:
        return "ceremony"
    return "session"

def parse_calendar(path, details):
    soup = BeautifulSoup(open(path, encoding="utf-8", errors="replace").read(), "lxml")
    items, posters = [], []
    used_detail = set()

    for cont in soup.select("div.container2"):
        dayn = next((int(c[4:]) for c in cont.get("class", []) if c.startswith("day-")), None)
        date = DAY_DATE.get(dayn)
        if not date:
            continue
        for box in cont.select("div.timebox"):
            tlabel = box.find(class_="time")
            tlabel = tlabel.get_text(strip=True) if tlabel else None
            cur_session_id = None
            for ev in box.find_all("div", recursive=True):
                cls = ev.get("class") or []
                if "eventsession" not in cls:
                    continue
                a = ev.find("a")
                if not a or not a.get("href"):
                    continue
                href = a["href"]
                url = BASE + href
                m = EVENT_RE.search(href)
                if not m:
                    continue
                kind, num = m.group(1), m.group(2)
                title = a.get_text(" ", strip=True)
                title = re.sub(r"\s*\[\d.*?\]\s*$", "", title).strip()  # drop trailing [time]
                type_classes = [c for c in cls if c not in ("eventsession", "pad", "hdr")
                                and not c.startswith("room-")]
                room = pretty_room(cls)
                # If no room on this div, check parent wrapper (oral-session, poster-session, etc.)
                if not room and ev.parent:
                    room = pretty_room(ev.parent.get("class") or [])

                if "hdr" in cls:  # session header (oral / poster / keynote / etc.)
                    st = ev.find(class_="sessiontime")
                    start, end = range_times(st.get_text() if st else "", tlabel)
                    itype = classify(type_classes, title)
                    iid = f"{kind}-{num}"
                    items.append({
                        "id": iid, "type": itype, "title": title, "date": date,
                        "start": start, "end": end, "room": room, "url": url,
                    })
                    if itype == "poster-session":
                        cur_session_id = iid
                else:
                    et = ev.find(class_="end-time")
                    start = to24(tlabel)
                    end = end_time_span(et.get_text()) if et else None
                    itype = classify(type_classes, title)
                    iid = f"{kind}-{num}"
                    it = {
                        "id": iid, "type": itype, "title": title, "date": date,
                        "start": start, "end": end, "room": room, "url": url,
                    }
                    d = details.get(norm(title))
                    if not d:  # fuzzy: longest token-overlap match
                        nt = set(norm(title).split())
                        best, bn = None, 0
                        for k, v in details.items():
                            ov = len(nt & set(k.split()))
                            if ov > bn:
                                bn, best = ov, v
                        if best and bn >= max(3, len(nt) // 2):
                            d = best
                    if d:
                        used_detail.add(d["title"])
                        if d.get("organizers"):
                            it["organizers"] = d["organizers"]
                        if d.get("summary"):
                            it["summary"] = d["summary"]
                    items.append(it)

            # posters in this timebox -> attach to current poster session
            for pdiv in box.select("div.content.poster"):
                pa = pdiv.find("a")
                if not pa or not pa.get("href"):
                    continue
                pm = re.search(r"/poster/(\d+)", pa["href"])
                if not pm:
                    continue
                posters.append({
                    "id": "poster-" + pm.group(1),
                    "title": pa.get_text(" ", strip=True),
                    "url": BASE + pa["href"],
                    "sessionId": cur_session_id,
                    "date": date,
                })
    return items, posters

# ----------------------------------------------------------------------------
def main():
    # Program-guide PDFs (abstracts/organizers) are optional and CVPR-shaped.
    # Without them you still get the full schedule + posters from the calendar.
    pdf = os.path.join(SRC, "workshops.pdf")
    details = {}
    if os.path.exists(pdf) and fitz is not None:
        details = parse_pdf_details(pdf)
    elif os.path.exists(pdf) and fitz is None:
        print("note: workshops.pdf present but PyMuPDF not installed — "
              "skipping abstract/organizer enrichment (pip install pymupdf)",
              file=sys.stderr)
    items, posters = parse_calendar(os.path.join(SRC, "calendar.html"), details)

    weekday = lambda d: datetime.date.fromisoformat(d).strftime("%A")
    monthday = lambda d: datetime.date.fromisoformat(d).strftime("%B %-d")
    days = [{"date": d, "weekday": weekday(d), "label": f"{weekday(d)}, {monthday(d)}"}
            for d in sorted(DAY_DATE.values())]

    def sortkey(it):
        return (it["date"], it.get("start") or "99:99", it["title"])
    items.sort(key=sortkey)

    os.makedirs(OUT, exist_ok=True)
    schedule = {
        "generated": datetime.datetime.utcnow().isoformat() + "Z",
        "source": f"{CONF['name']} virtual calendar"
                  + (" + program guides" if details else ""),
        "days": days,
        "items": items,
    }
    json.dump(schedule, open(os.path.join(OUT, "schedule.json"), "w"), ensure_ascii=False)
    json.dump(posters, open(os.path.join(OUT, "posters.json"), "w"), ensure_ascii=False)

    from collections import Counter
    print("items:", len(items), "| posters:", len(posters))
    print("by type:", dict(Counter(i["type"] for i in items)))
    print("items w/ summary:", sum(1 for i in items if i.get("summary")))
    print("posters w/o session:", sum(1 for p in posters if not p["sessionId"]))

if __name__ == "__main__":
    main()
