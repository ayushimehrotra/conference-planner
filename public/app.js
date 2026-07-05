// Personal conference planner — vanilla JS, no build step.
// Conference-specific branding/UX lives in /config.js (window.CONF); the data
// it renders lives in /data/*.json. See docs/DATA_FORMAT.md for the schema.

/* conference config (set by /config.js, with safe fallbacks) */
const CONF = Object.assign(
  {
    id: "conf",
    shortName: "Conf",
    brandTitle: "My Agenda",
    brandSub: "",
    docTitle: "My Agenda",
    description: "",
    timezoneLabel: "local time",
    defaultBrowseDate: null,
  },
  (typeof window !== "undefined" && window.CONF) || {}
);

/* Paint the conference branding onto the static shell. */
function applyBranding() {
  if (typeof document === "undefined") return;
  document.title = CONF.docTitle;
  const set = (id, txt) => {
    const el = document.getElementById(id);
    if (el && txt != null) el.textContent = txt;
  };
  set("brandBadge", CONF.shortName);
  set("brandTitle", CONF.brandTitle);
  set("brandSub", CONF.brandSub);
  const desc = document.querySelector('meta[name="description"]');
  if (desc && CONF.description) desc.setAttribute("content", CONF.description);
}

/* ------------------------------------------------------------------ theme */
function getEffectiveTheme() {
  const saved = localStorage.getItem("theme");
  if (saved === "light" || saved === "dark") return saved;
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}
function applyTheme() {
  const theme = getEffectiveTheme();
  const saved = localStorage.getItem("theme");
  if (saved) document.documentElement.setAttribute("data-theme", theme);
  else document.documentElement.removeAttribute("data-theme");
  const btn = document.getElementById("themeBtn");
  if (btn) btn.textContent = theme === "dark" ? "☀︎" : "☾";
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  metas.forEach(m => m.setAttribute("content", theme === "dark" ? "#121212" : "#f5f3ef"));
}
function toggleTheme() {
  const next = getEffectiveTheme() === "dark" ? "light" : "dark";
  localStorage.setItem("theme", next);
  applyTheme();
}
// Apply immediately to avoid flash
if (typeof document !== "undefined") applyTheme();

/* ------------------------------------------------------------------ config */
const TYPE = {
  tutorial: { label: "Tutorial", color: "#6366f1" },
  workshop: { label: "Workshop", color: "#7c3aed" },
  oral: { label: "Oral", color: "#c026d3" },
  keynote: { label: "Keynote", color: "#d97706" },
  "poster-session": { label: "Posters", color: "#059669" },
  talk: { label: "Talk", color: "#db2777", icon: "🎤" },
  panel: { label: "Panel", color: "#0891b2" },
  art: { label: "Art", color: "#9333ea" },
  demo: { label: "Demo", color: "#0284c7" },
  mentorship: { label: "Mentorship", color: "#0d9488" },
  social: { label: "Social", color: "#e11d48" },
  ceremony: { label: "Ceremony", color: "#b45309" },
  break: { label: "Break", color: "#78716c" },
  registration: { label: "Info", color: "#78716c" },
  session: { label: "Session", color: "#78716c" },
  party: { label: "Party", color: "#e11d48", icon: "🎉" },
  booth: { label: "Booth", color: "#c2410c", icon: "🧑‍💼" },
  networking: { label: "Networking", color: "#059669", icon: "🤝" },
  meeting: { label: "Meeting", color: "#4f46e5", icon: "📌" },
  meal: { label: "Meal", color: "#ca8a04", icon: "🍽️" },
  travel: { label: "Travel", color: "#7c3aed", icon: "✈️" },
  other: { label: "Event", color: "#78716c", icon: "•" },
};
const meta = (t) => TYPE[t] || TYPE.other;

/* default browse filter excludes low-signal logistics */
const HIDDEN_BROWSE_DEFAULT = new Set(["break", "registration"]);

/* ------------------------------------------------------------------ state */
const LS_STATE = `${CONF.id}.state`;
const LS_PASS = `${CONF.id}.passcode`;
const LS_EXPLODE = `${CONF.id}.ui.explodeTalks`; // Browse view pref (local-only, not synced)

function emptyTravel() {
  return {
    arrive: { date: "", time: "", airport: "", sub: "" },
    depart: { date: "", time: "", airport: "", sub: "" },
  };
}
// Travel is per-user and lives in `state` (synced per-passcode), not hardcoded —
// so sharing the app doesn't share your itinerary. Older states stored a `flights`
// array baked from one person's trip; fold any such legacy data into `travel`.
function migrateTravel(s) {
  if (!s.travel || typeof s.travel !== "object") {
    const legacy = Array.isArray(s.flights) ? s.flights : [];
    const fin = legacy.find((f) => f.id === "flight-in") || legacy[0];
    const fout = legacy.find((f) => f.id === "flight-out") || legacy[1];
    const leg = (f) => f
      ? { date: f.date || "", time: f.start || "", airport: f.room || "", sub: f.sub || "" }
      : { date: "", time: "", airport: "", sub: "" };
    s.travel = { arrive: leg(fin), depart: leg(fout) };
  } else {
    const blank = { date: "", time: "", airport: "", sub: "" };
    s.travel.arrive = Object.assign({}, blank, s.travel.arrive);
    s.travel.depart = Object.assign({}, blank, s.travel.depart);
  }
  delete s.flights;
  return s;
}
function travelComplete() {
  const t = state.travel || {};
  return !!(t.arrive && t.arrive.date && t.arrive.time && t.depart && t.depart.date && t.depart.time);
}
// The 0–2 pinned flight cards, derived from the user's travel.
function flightCards() {
  const t = state.travel || emptyTravel();
  const cards = [];
  if (t.arrive && t.arrive.date && t.arrive.time)
    cards.push({ id: "flight-in", type: "travel", title: "Arrive — flight in",
      sub: t.arrive.sub || "", date: t.arrive.date, start: t.arrive.time, end: "",
      room: t.arrive.airport || "", fixed: true });
  if (t.depart && t.depart.date && t.depart.time)
    cards.push({ id: "flight-out", type: "travel", title: "Depart — flight out",
      sub: t.depart.sub || "", date: t.depart.date, start: t.depart.time, end: "",
      room: t.depart.airport || "", fixed: true });
  return cards;
}

function freshState() {
  return {
    // updatedAt 0 (not Date.now()): a brand-new/empty device must always LOSE to
    // real data already in the cloud, so first sync pulls instead of clobbering.
    // v3 adds `meta` (per-key last-modified timestamps) so devices merge edit-by-edit
    // instead of whole-document clobbering. updatedAt is just max(meta) (sync-dot + the
    // empty-device first-pull shortcut); merge resolution always uses `meta`, never it.
    v: 3, updatedAt: 0,
    selected: {}, notes: {}, extraLinks: {}, removedLinks: {},
    custom: [], travel: emptyTravel(), meta: {},
  };
}

/* ---- per-key Last-Write-Wins metadata (schema v3) -----------------------------------
 * `state.meta` maps a namespaced key -> epoch-ms of that unit's last change. Deletions are
 * in-place tombstones carried WITH a timestamp, so a delete on one device survives a stale
 * push from another instead of being resurrected:
 *   selected[id] = false   note[id] = ""   custom/_extraLink _del:true
 * Key forms: sel:<id>  note:<id>  cust:<id>  xlink:<id>\n<url>  rmlink:<id>\n<url>
 *            trav:arrive  trav:depart  robot
 * urls can't contain a newline, so \n is a safe composite-key separator. */
const nowMs = () => Date.now();
const META_SEP = "\n";
function touch(key, t = nowMs()) {
  state.meta[key] = t;
  if (t > state.updatedAt) state.updatedAt = t;
}
const mts = (s, k) => (s.meta && s.meta[k]) || 0;

// Upgrade any stored/fetched state to v3 in place: ensure maps exist, fold legacy travel,
// and (for pre-v3 data) backfill ONE timestamp per existing unit. The backfill value is the
// old document updatedAt, or 1 — strictly > the empty-state 0 (so real content always beats
// a blank device) yet < any fresh Date.now() edit (so new edits always win over legacy data).
function ensureV3(s) {
  if (!s || typeof s !== "object") return freshState();
  for (const k of ["selected", "notes", "extraLinks", "removedLinks"]) s[k] = s[k] || {};
  s.custom = s.custom || [];
  migrateTravel(s);
  s.meta = s.meta || {};
  if (s.v !== 3) {
    const t0 = s.updatedAt && s.updatedAt > 0 ? s.updatedAt : 1;
    const set = (k) => { if (!(k in s.meta)) s.meta[k] = t0; };
    for (const id in s.selected) if (s.selected[id]) set("sel:" + id);
    for (const id in s.notes) if (s.notes[id]) set("note:" + id);
    for (const c of s.custom) if (c && c.id) set("cust:" + c.id);
    for (const id in s.extraLinks) for (const l of (s.extraLinks[id] || [])) set("xlink:" + id + META_SEP + l.url);
    for (const id in s.removedLinks) for (const u of (s.removedLinks[id] || [])) set("rmlink:" + id + META_SEP + u);
    const tv = s.travel || {};
    if (tv.arrive && tv.arrive.date) set("trav:arrive");
    if (tv.depart && tv.depart.date) set("trav:depart");
    if ((s.robotPicks || []).length) set("robot");
    s.v = 3;
  }
  let mx = 0; for (const k in s.meta) if (s.meta[k] > mx) mx = s.meta[k];
  s.updatedAt = mx;
  return s;
}
// Has the user actually put anything in this state? Used to refuse to overwrite a
// non-empty cloud bucket with a blank local one (and vice-versa).
function isEmptyState(s) {
  if (!s) return true;
  const t = s.travel || {};
  return Object.keys(s.selected || {}).length === 0 &&
    Object.keys(s.notes || {}).length === 0 &&
    Object.keys(s.extraLinks || {}).length === 0 &&
    (s.custom || []).length === 0 &&
    (s.robotPicks || []).length === 0 &&
    !((t.arrive && t.arrive.date) || (t.depart && t.depart.date));
}

let state = loadLocal();
let SCHEDULE = null, ITEMS = [], POSTERS = [], AUTHORS = [], ITEM_BY_ID = {}, SESSION_BY_ID = {};
let POSTER_BY_ID = {}, TALK_BY_ID = {}, AUTHOR_BY_ID = {};
// Robot Picks live in the user's private synced state (state.robotPicks), delivered via an
// import file — never shipped in /public, so the feature merges to main without leaking anyone's
// picks. The tab stays hidden until something is imported.
const robotPicks = () => state.robotPicks || [];

function loadLocal() {
  try {
    const s = JSON.parse(localStorage.getItem(LS_STATE));
    if (s && s.selected) return ensureV3(s);
  } catch {}
  return freshState();
}

const SAVE_DEBOUNCE = 2500; // ms — coalesce rapid edits into a single KV write
let saveTimer = null;
function persist({ remote = true } = {}) {
  // updatedAt is derived from the per-key timestamps (set by touch() in each mutation),
  // NOT a fresh whole-document stamp — that was the clobber footgun (a stale tab's tiny
  // edit looked "newest" and overwrote everything).
  let mx = 0; for (const k in state.meta) if (state.meta[k] > mx) mx = state.meta[k];
  state.updatedAt = mx;
  localStorage.setItem(LS_STATE, JSON.stringify(state));
  if (remote && getPass()) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => { saveTimer = null; pushRemote(); }, SAVE_DEBOUNCE);
  } else if (!getPass()) {
    setSync("local");
  }
}
// Flush a pending debounced save right away (e.g. when the tab is hidden/closed)
// so a quick edit-then-leave still syncs without waiting out the debounce.
function flushSave() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; pushRemote(); }
}

/* ------------------------------------------------------------------ sync */
const getPass = () => localStorage.getItem(LS_PASS) || "";
const syncDot = () => document.getElementById("syncDot");
function setSync(cls, title) {
  const d = syncDot();
  d.className = "sync-dot " + (cls || "");
  if (title) d.title = title;
}

let lastPullAt = 0;
async function pullRemote() {
  const pass = getPass();
  if (!pass) { setSync("local", "Local only — set a sync passcode in ⚙︎"); return; }
  lastPullAt = nowMs();
  setSync("busy", "Syncing…");
  try {
    const r = await fetch("/api/state", { headers: { "X-Passcode": pass } });
    if (r.status === 204) { if (!isEmptyState(state)) await pushRemote(); else setSync("ok", "Synced"); return; }
    if (r.status === 501) { setSync("err", "Sync backend not configured (KV)"); return; }
    if (!r.ok) throw new Error("HTTP " + r.status);
    const data = await r.json();
    const remote = data.state ? ensureV3(data.state) : null;
    const remoteEmpty = !remote || isEmptyState(remote);
    const localEmpty = isEmptyState(state);
    // Never let an empty cloud bucket wipe local data; push up instead.
    if (remoteEmpty) { if (!localEmpty) await pushRemote(); else setSync("ok", "Synced"); return; }
    // A brand-new/empty device takes the cloud wholesale (nothing local to merge or lose).
    if (localEmpty) {
      state = remote;
      localStorage.setItem(LS_STATE, JSON.stringify(state));
      lastSyncedSig = stateSig(state);
      render();
      toast("Loaded your agenda from the cloud");
      setSync("ok", "Synced");
      return;
    }
    // Both sides have data: merge per key (newest-wins, tombstone-aware) instead of the old
    // whole-document newest-wins. Neither device's edits are lost.
    const before = stateSig(state);
    state = mergeStates(state, remote);
    localStorage.setItem(LS_STATE, JSON.stringify(state));
    if (stateSig(state) !== before) renderKeepingFocus();
    // Push only if the merge holds something the cloud still lacks; otherwise we're already
    // in sync — seed the signature and skip the write (no wasted KV write on every open).
    if (stateSig(mergeStates(remote, state)) !== stateSig(remote)) await pushRemote();
    else lastSyncedSig = stateSig(state);
    setSync("ok", "Synced");
  } catch (e) {
    setSync("err", "Sync error: " + e.message);
  }
}

// Signature of the meaningful data only (no updatedAt / transient UI state), so we
// can skip a KV write when an edit nets out to no actual change.
function stateSig(s) {
  return JSON.stringify({ selected: s.selected, notes: s.notes, extraLinks: s.extraLinks,
    removedLinks: s.removedLinks, custom: s.custom, travel: s.travel, robotPicks: s.robotPicks || [] });
}
let lastSyncedSig = null;
async function pushRemote() {
  const pass = getPass();
  if (!pass) return;
  if (stateSig(state) === lastSyncedSig) { setSync("ok", "Synced"); return; } // unchanged — no write
  setSync("busy", "Saving…");
  try {
    // PULL-BEFORE-PUSH: fetch the current cloud copy and merge it in first, so this tab can
    // never overwrite edits another device made while we were open (the clobber bug).
    const r = await fetch("/api/state", { headers: { "X-Passcode": pass } });
    if (r.status === 501) { setSync("err", "Sync backend not configured (KV)"); return; }
    if (r.status !== 204) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      const data = await r.json();
      const remote = data.state ? ensureV3(data.state) : null;
      if (remote && !isEmptyState(remote)) {
        const before = stateSig(state);
        state = mergeStates(state, remote);
        if (stateSig(state) !== before) { localStorage.setItem(LS_STATE, JSON.stringify(state)); renderKeepingFocus(); }
      }
    }
    const sig = stateSig(state);
    if (sig === lastSyncedSig) { setSync("ok", "Synced"); return; } // merge nets no change vs cloud
    const w = await fetch("/api/state", {
      method: "PUT", headers: { "X-Passcode": pass, "content-type": "application/json" },
      body: JSON.stringify({ state, updatedAt: state.updatedAt }),
    });
    if (!w.ok) throw new Error("HTTP " + w.status);
    lastSyncedSig = sig;
    setSync("ok", "Synced");
  } catch (e) {
    setSync("err", "Sync error: " + e.message);
  }
}

// Merge two v3 states into a NEW one, taking the newer side per key (Last-Write-Wins),
// tombstones included. Pure & commutative over (value, ts) pairs: repeated merges converge,
// so the cloud and every device reach the same union even when two writes race (KV has no
// compare-and-swap). On an exact-ts tie, the larger JSON serialization wins — deterministic
// on both devices, so they converge in one step.
function mergeStates(a, b) {
  a = ensureV3(a); b = ensureV3(b);
  const out = freshState();
  const M = out.meta;
  const stamp = (k, t) => { if (t) { M[k] = t; if (t > out.updatedAt) out.updatedAt = t; } };
  const J = (x) => JSON.stringify(x === undefined ? null : x);
  // value for key k from whichever side has the newer ts (tie -> JSON-larger)
  const pick = (k, av, bv) => {
    const at = mts(a, k), bt = mts(b, k);
    stamp(k, Math.max(at, bt));
    if (bt > at) return bv;
    if (at > bt) return av;
    return J(av) >= J(bv) ? av : bv;
  };
  const keys = (x, y) => new Set([...Object.keys(x || {}), ...Object.keys(y || {})]);

  for (const id of keys(a.selected, b.selected)) {            // true | false tombstone
    const v = pick("sel:" + id, a.selected[id], b.selected[id]);
    if (v !== undefined) out.selected[id] = v;
  }
  for (const id of keys(a.notes, b.notes)) {                  // string | "" tombstone
    const v = pick("note:" + id, a.notes[id], b.notes[id]);
    if (v !== undefined) out.notes[id] = v;
  }
  const idx = (arr) => { const m = {}; for (const c of (arr || [])) if (c && c.id) m[c.id] = c; return m; };
  const ca = idx(a.custom), cb = idx(b.custom);              // array, by id; _del tombstone
  for (const id of keys(ca, cb)) {
    const v = pick("cust:" + id, ca[id], cb[id]);
    if (v) out.custom.push(v);
  }
  for (const id of keys(a.extraLinks, b.extraLinks)) {        // [{label,url,_del?}] by url
    const byA = {}, byB = {};
    for (const l of (a.extraLinks[id] || [])) byA[l.url] = l;
    for (const l of (b.extraLinks[id] || [])) byB[l.url] = l;
    const arr = [];
    for (const url of keys(byA, byB)) {
      const v = pick("xlink:" + id + META_SEP + url, byA[url], byB[url]);
      if (v) arr.push(v);
    }
    if (arr.length) out.extraLinks[id] = arr;
  }
  for (const id of keys(a.removedLinks, b.removedLinks)) {    // [url] set-union, max ts
    const urls = new Set([...(a.removedLinks[id] || []), ...(b.removedLinks[id] || [])]);
    for (const u of urls) { const k = "rmlink:" + id + META_SEP + u; stamp(k, Math.max(mts(a, k), mts(b, k))); }
    if (urls.size) out.removedLinks[id] = [...urls];
  }
  out.travel = emptyTravel();                                // per leg, whole-leg LWW
  for (const leg of ["arrive", "depart"]) {
    const v = pick("trav:" + leg, a.travel && a.travel[leg], b.travel && b.travel[leg]);
    if (v) out.travel[leg] = v;
  }
  const rp = pick("robot", a.robotPicks, b.robotPicks);      // curated set, whole-array LWW
  if (rp && rp.length) out.robotPicks = rp;

  return out;
}

// Used by full (non-partial) import: bring an arbitrary backup blob up to a valid v3 state.
function normalize(s) {
  return ensureV3(s);
}

/* ------------------------------------------------------------------ utils */
function fmtTime(t) {
  if (!t) return "";
  const [h, m] = t.split(":").map(Number);
  const ap = h < 12 ? "a" : "p";
  let hh = h % 12; if (hh === 0) hh = 12;
  return m ? `${hh}:${String(m).padStart(2, "0")}${ap}` : `${hh}${ap}`;
}
function timeRange(s, e) {
  if (s && e) return `${fmtTime(s)}–${fmtTime(e)}`;
  if (s) return fmtTime(s);
  return "";
}
const esc = (s) => (s || "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const minutes = (t) => { if (!t) return 9999; const [h, m] = t.split(":").map(Number); return h * 60 + m; };
const cmp = (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 :
  minutes(a.start) - minutes(b.start) ||
  // posters sharing a time slot go in board-number order, so adjacent agenda rows
  // walk down the poster row; everything else keeps the title tiebreak.
  (a._posterNum != null && b._posterNum != null ? a._posterNum - b._posterNum : 0) ||
  (a.title || "").localeCompare(b.title || ""));

function outsideTravel(date, start) {
  if (!travelComplete()) return false;
  const t = state.travel;
  const key = (d, tm) => d + "T" + (tm || "00:00");
  const at = key(date, start || "00:00");
  return at < key(t.arrive.date, t.arrive.time) ||
         at > key(t.depart.date, t.depart.time);
}

function toast(msg) {
  const t = document.getElementById("toast");
  t.textContent = msg; t.classList.remove("hidden");
  clearTimeout(t._tm); t._tm = setTimeout(() => t.classList.add("hidden"), 2200);
}

/* ------------------------------------------------------------------ data load */
async function loadData() {
  const [sch, pos, auth] = await Promise.all([
    fetch("/data/schedule.json").then((r) => r.json()),
    fetch("/data/posters.json").then((r) => r.json()).catch(() => []),
    fetch("/data/authors.json").then((r) => r.json()).catch(() => []),
  ]);
  SCHEDULE = sch; ITEMS = sch.items; POSTERS = pos; AUTHORS = auth;
  ITEMS.forEach((i) => {
    ITEM_BY_ID[i.id] = i;
    if (i.type === "poster-session") SESSION_BY_ID[i.id] = i;
    (i.talks || []).forEach((t) => {
      if (t.id) TALK_BY_ID[t.id] = { ...t, parentId: i.id, parentTitle: i.title,
        parentUrl: i.url, parentHomepage: i.homepage || "", parentType: i.type, date: i.date, room: i.room };
    });
  });
  POSTERS.forEach((p) => (POSTER_BY_ID[p.id] = p));
  AUTHORS.forEach((a) => (AUTHOR_BY_ID[a.id] = a));
}

/* ------------------------------------------------------------------ views */
let view = "agenda";
let browseDay = null, postersQuery = "", browseQuery = "", peopleQuery = "";
let postersSession = null, robotSession = null; // null => all poster sessions
let peopleFilter = "all"; // "all" | "coffee"
let peopleInterestFilter = ""; // empty or a specific interest string
let peopleAffiliationFilter = ""; // empty or a specific affiliation string
const browseFilter = new Set(); // empty => default set
let browseExplodeTalks = (() => { try { return localStorage.getItem(LS_EXPLODE) === "1"; } catch { return false; } })();
const main = () => document.getElementById("main");

function render() {
  if (view === "robot" && !robotPicks().length) view = "agenda"; // privileged view vanished
  updateRobotTab();
  setActiveTab();
  if (view === "agenda") renderAgenda();
  else if (view === "browse") renderBrowse();
  else if (view === "robot") renderRobot();
  else if (view === "people") renderPeople();
  else renderPosters();
}

// render(), but restore focus + caret to a notes textarea the user is mid-edit in (a
// background sync-merge can re-render under them). Notes textareas key off data-notes, not id.
function renderKeepingFocus() {
  const ae = document.activeElement;
  const notesId = ae && ae.dataset ? ae.dataset.notes : undefined;
  const pos = ae ? ae.selectionStart : null;
  render();
  if (notesId !== undefined && notesId !== null) {
    const n = document.querySelector(`[data-notes="${CSS.escape(notesId)}"]`);
    if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} }
  }
}

/* ---- agenda ---- */
function agendaEntries() {
  const out = [];
  for (const id in state.selected) {
    if (!state.selected[id]) continue;
    const it = ITEM_BY_ID[id];
    if (it) out.push({ ...it, _kind: "item" });
  }
  // starred posters -> placed at their session's time
  for (const id in state.selected) {
    if (!state.selected[id] || !id.startsWith("poster-")) continue;
    const p = POSTER_BY_ID[id];
    if (!p) continue;
    const sess = SESSION_BY_ID[p.sessionId];
    out.push({
      id: p.id, type: "poster", title: p.title, url: p.url, _kind: "poster",
      date: p.date, start: sess ? sess.start : "", end: sess ? sess.end : "",
      // poster board location ("ExHall A & F 350") is more specific than the session
      // room — use it when scraped, else fall back to the session room.
      room: p.location || (sess ? sess.room : ""), _session: sess ? sess.title : "",
      _posterNum: typeof p.posterNumber === "number" ? p.posterNumber : null,
    });
  }
  // individually-starred talks (e.g. oral talks), placed at their own time
  for (const id in state.selected) {
    if (!state.selected[id]) continue;
    const t = TALK_BY_ID[id];
    if (!t) continue;
    out.push({
      id: t.id, type: "talk", title: t.title, url: t.url, _kind: "talk",
      date: t.date, start: t.start, end: t.end, room: t.room, _session: t.parentTitle,
      _speaker: t.speaker || "",
      _parentId: t.parentId, _parentUrl: t.parentUrl, _parentHomepage: t.parentHomepage, _parentType: t.parentType,
    });
  }
  for (const c of state.custom) if (!c._del) out.push({ ...c, _kind: "custom" });
  for (const f of flightCards()) out.push({ ...f, _kind: "flight" });
  return out;
}

/* ---- .ics export ---- */
function exportICS() {
  const entries = agendaEntries().filter(e => e._kind !== "flight" && e.date && e.start);
  if (!entries.length) return alert("Nothing to export — star some items first.");

  const pad = n => String(n).padStart(2, "0");
  function toICSDate(date, time) {
    // date = "2026-07-07", time = "09:00"
    const [y, m, d] = date.split("-");
    const [h, mi] = (time || "00:00").split(":");
    return `${y}${pad(m)}${pad(d)}T${pad(h)}${pad(mi)}00`;
  }
  function icsEscape(s) {
    return (s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
  }
  function foldLine(line) {
    // iCalendar spec: lines > 75 octets must be folded
    const parts = [];
    while (line.length > 75) { parts.push(line.slice(0, 75)); line = " " + line.slice(75); }
    parts.push(line);
    return parts.join("\r\n");
  }

  const events = entries.map(e => {
    const dtStart = toICSDate(e.date, e.start);
    const dtEnd = e.end ? toICSDate(e.date, e.end) : toICSDate(e.date, e.start);
    const uid = `${e.id}-${CONF.id}@conference-planner`;
    const summary = icsEscape(e.title || "");
    const location = icsEscape(e.room || "");
    let desc = "";
    if (e._kind === "poster" && e._session) desc += e._session;
    if (e._kind === "talk" && e._speaker) desc += "Speaker: " + e._speaker;
    if (e.url) desc += (desc ? "\\n" : "") + e.url;

    const lines = [
      "BEGIN:VEVENT",
      foldLine(`DTSTART;TZID=Asia/Seoul:${dtStart}`),
      foldLine(`DTEND;TZID=Asia/Seoul:${dtEnd}`),
      foldLine(`SUMMARY:${summary}`),
    ];
    if (location) lines.push(foldLine(`LOCATION:${location}`));
    if (desc) lines.push(foldLine(`DESCRIPTION:${icsEscape(desc)}`));
    lines.push(foldLine(`UID:${uid}`));
    lines.push("END:VEVENT");
    return lines.join("\r\n");
  });

  const cal = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ConferencePlanner//EN",
    `X-WR-CALNAME:${icsEscape(CONF.docTitle)}`,
    "X-WR-TIMEZONE:Asia/Seoul",
    "BEGIN:VTIMEZONE",
    "TZID:Asia/Seoul",
    "BEGIN:STANDARD",
    "DTSTART:19700101T000000",
    "TZOFFSETFROM:+0900",
    "TZOFFSETTO:+0900",
    "END:STANDARD",
    "END:VTIMEZONE",
    ...events,
    "END:VCALENDAR",
  ].join("\r\n");

  const blob = new Blob([cal], { type: "text/calendar;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${CONF.id}-agenda.ics`;
  a.click();
  URL.revokeObjectURL(a.href);
}

function renderAgenda() {
  const entries = agendaEntries();
  const byDay = {};
  for (const e of entries) (byDay[e.date] = byDay[e.date] || []).push(e);

  const tv = state.travel || emptyTravel();
  const trip = travelComplete()
    ? `<strong>Your trip:</strong> arrive <b>${esc(tv.arrive.airport || "")} ${fmtTime(tv.arrive.time)}</b> ${dayLabel(tv.arrive.date)} ·
       depart <b>${esc(tv.depart.airport || "")} ${fmtTime(tv.depart.time)}</b> ${dayLabel(tv.depart.date)}.
       Items outside this window are flagged ⚠︎. <button class="linklike" data-action="edit-travel">Edit travel</button>`
    : `<strong>Set your travel</strong> to pin your flights and flag sessions outside your window —
       <button class="linklike" data-action="edit-travel">add arrival &amp; departure</button>. It's saved only to your synced bucket.`;
  const total = entries.length - flightCards().length;
  let html = `<div class="section-intro">
    ${trip}
    Tap ☆ on any item in <b>Browse</b> or <b>Papers</b> to add it here. Use ＋ for parties, booths, meetups.
    ${total > 0 ? ' <button class="btn ghost" data-action="export-ics">📅 Export to Calendar</button>' : ""}
  </div>`;

  // Coffee chat people
  const coffeeAuthors = AUTHORS.filter((a) => state.selected[a.id]);
  if (coffeeAuthors.length) {
    html += `<div class="section-intro"><strong>☕ Coffee chats (${coffeeAuthors.length}):</strong> `;
    html += coffeeAuthors.map((a) => {
      const note = state.notes[a.id] ? ` <span style="color:var(--muted-2);font-size:12px">— ${esc(state.notes[a.id])}</span>` : "";
      return `<span style="font-weight:600">${esc(a.name)}</span>${a.affiliation ? ` <span style="color:var(--muted-2)">(${esc(a.affiliation)})</span>` : ""}${note}`;
    }).join(", ");
    html += `</div>`;
  }
  if (total <= 0) {
    html += `<div class="empty"><div class="big">🗓️</div>
      Your agenda is empty. Head to <b>Browse</b> to pick sessions, or tap <b>＋</b> to add your own event.</div>`;
    // still show flights
  }

  for (const d of SCHEDULE.days) {
    const list = (byDay[d.date] || []).sort(cmp);
    if (!list.length) continue;
    html += `<div class="day-head"><h3>${d.label}</h3><span class="sub">${list.length} item${list.length !== 1 ? "s" : ""}</span></div>`;
    for (const e of list) {
      if (e._kind === "flight") html += travelCard(e);
      else html += card(e, { agenda: true });
    }
  }
  main().innerHTML = html;
}

function travelCard(e) {
  return `<div class="travel" data-id="${e.id}">
    <div class="ico">✈️</div>
    <div style="flex:1">
      <div class="t">${esc(e.title)} · ${fmtTime(e.start)}</div>
      <div class="s">${esc(e.sub || "")}${e.room ? " · " + esc(e.room) : ""}</div>
      ${state.notes[e.id] ? `<div class="s" style="margin-top:4px">📝 ${esc(state.notes[e.id])}</div>` : ""}
    </div>
    <button class="btn ghost" data-action="open-detail" data-id="${e.id}">Edit</button>
  </div>`;
}

/* ---- browse ---- */
function activeFilter() { return browseFilter.size ? browseFilter : null; }
function visibleInBrowse(it) {
  const f = activeFilter();
  const type = it._filterType || it.type; // talk cards filter by their parent's type
  if (f) return f.has(type);
  return !HIDDEN_BROWSE_DEFAULT.has(type);
}
// "Explode" sessions into their individual talks as standalone top-level cards,
// carrying their parent's date/room/type so they sort, filter and search naturally.
function talkCardsFor(items) {
  const out = [];
  for (const it of items) {
    for (const t of (it.talks || [])) {
      if (!t.id) continue;
      out.push({
        id: t.id, type: "talk", _kind: "talk", title: t.title, url: t.url || "",
        date: it.date, start: t.start, end: t.end, room: it.room,
        _session: it.title, _speaker: t.speaker || "", _filterType: it.type,
        _parentId: it.id, _parentUrl: it.url, _parentHomepage: it.homepage || "", _parentType: it.type,
      });
    }
  }
  return out;
}

function renderBrowse() {
  if (!browseDay) browseDay = CONF.defaultBrowseDate || (SCHEDULE.days[0] && SCHEDULE.days[0].date);
  const types = [...new Set(ITEMS.map((i) => i.type))]
    .sort((a, b) => mosImportance(b) - mosImportance(a));

  let chips = `<button class="chip ${browseFilter.size === 0 ? "active" : ""}" data-action="filter" data-type="">All</button>`;
  for (const t of types) {
    chips += `<button class="chip ${browseFilter.has(t) ? "active" : ""}" data-action="filter" data-type="${t}"
      style="${browseFilter.has(t) ? `border-color:${meta(t).color}` : ""}">${meta(t).label}</button>`;
  }

  let days = "";
  for (const d of SCHEDULE.days) {
    const cnt = ITEMS.filter((i) => i.date === d.date && visibleInBrowse(i) &&
      (!browseQuery || matchText(i, browseQuery))).length;
    days += `<button class="daypill ${d.date === browseDay ? "active" : ""}" data-action="day" data-date="${d.date}">
      ${d.weekday.slice(0, 3)} <span class="cnt">${cnt}</span></button>`;
  }

  let pool = ITEMS.filter((i) => i.date === browseDay);
  if (browseExplodeTalks) pool = pool.concat(talkCardsFor(pool)); // add talks as their own cards
  const list = pool.filter((it) => visibleInBrowse(it) &&
    (!browseQuery || matchText(it, browseQuery))).sort(cmp);

  let cards = "";
  if (!list.length) cards = `<div class="empty">No items match.</div>`;
  let lastBlock = "";
  for (const it of list) {
    const block = it.start ? fmtTime(it.start) : "TBA";
    if (block !== lastBlock) { cards += `<div class="count-note">${block}</div>`; lastBlock = block; }
    cards += card(it, {});
  }

  main().innerHTML = `
    <div class="filterbar">
      <input class="search" id="browseSearch" placeholder="Search titles, organizers, speakers, rooms…" value="${esc(browseQuery)}" />
      <div class="chips">${chips}</div>
      <label class="talk-toggle"><input type="checkbox" id="explodeTalks" ${browseExplodeTalks ? "checked" : ""} />
        Show individual talks in the list</label>
    </div>
    <div class="daynav">${days}</div>
    ${cards}`;
}
function mosImportance(t) {
  const order = ["oral", "keynote", "poster-session", "workshop", "tutorial", "panel", "social", "art", "demo", "mentorship", "ceremony", "session", "registration", "break"];
  const i = order.indexOf(t); return i < 0 ? 0 : order.length - i;
}
function matchText(it, q) {
  q = q.toLowerCase();
  return (it.title || "").toLowerCase().includes(q) ||
    (it.organizers || "").toLowerCase().includes(q) ||
    (it._speaker || "").toLowerCase().includes(q) ||
    (it.room || "").toLowerCase().includes(q) ||
    (it.summary || "").toLowerCase().includes(q);
}

/* ---- posters / papers ---- */
// Order papers within a single session by physical board number (papers without one
// sort last), so the list walks down the poster row; title breaks ties.
const byBoard = (a, b) =>
  ((a.posterNumber == null ? Infinity : a.posterNumber) -
   (b.posterNumber == null ? Infinity : b.posterNumber)) ||
  a.title.localeCompare(b.title);

function renderPosters() {
  const q = postersQuery.trim().toLowerCase();
  const sf = postersSession; // sessionId or null
  const starred = POSTERS.filter((p) => state.selected[p.id]);

  let results, note = "", capped = false;
  if (q.length >= 2) {
    results = [];
    for (const p of POSTERS) {
      if (sf && p.sessionId !== sf) continue;
      if (p.title.toLowerCase().includes(q) ||
          (p.authors || []).some(a => a.toLowerCase().includes(q)) ||
          (p.affiliations || []).some(a => a.toLowerCase().includes(q)) ||
          (p.workshop || "").toLowerCase().includes(q) ||
          (p.keywords || []).some(k => k.toLowerCase().includes(q)) ||
          (p.location || "").toLowerCase().includes(q)) results.push(p);
      if (results.length >= 400) { capped = true; break; }
    }
    if (sf) results.sort(byBoard); // within one session, walk the row by board number
    note = `${results.length}${capped ? "+" : ""} result(s)${sf ? " in this session" : ""} — refine to narrow down`;
  } else if (sf) {
    // Browse a whole session: every paper in it in board-number order, so you can
    // walk down the poster row.
    results = POSTERS.filter((p) => p.sessionId === sf).sort(byBoard);
    const sess = SESSION_BY_ID[sf];
    const nstar = results.filter((p) => state.selected[p.id]).length;
    note = `${results.length} paper(s) — ${esc(sess ? sess.title : "this session")}${nstar ? ` · ★ ${nstar} starred` : ""}`;
  } else {
    results = starred;
    if (starred.length) note = `★ ${starred.length} starred paper(s)`;
  }

  let cards = "";
  if (q.length < 2 && !sf && !starred.length) {
    cards = `<div class="empty"><div class="big">🔎</div>Search ${POSTERS.length.toLocaleString()} papers by title, author, affiliation, keyword, or workshop name.<br>Pick a poster session to browse it. Starred papers show here and on your agenda.</div>`;
  } else {
    if (note) cards += `<div class="count-note">${note}</div>`;
    if (!results.length) cards += `<div class="empty">No papers match.</div>`;
    for (const p of results) cards += posterCard(p);
  }

  main().innerHTML = `
    <div class="filterbar">
      <input class="search" id="postersSearch" placeholder="Search ${POSTERS.length.toLocaleString()} papers by title, author, affiliation, keyword, or workshop…" value="${esc(postersQuery)}" />
      <div class="chips">${sessionChips(sf, "posters-session")}</div>
    </div>${cards}`;
}

function authorsLine(p) {
  if (!p.authors || !p.authors.length) return "";
  const parts = p.authors.map((name, i) => {
    const aff = p.affiliations && p.affiliations[i] ? ` <span class="affil">(${esc(p.affiliations[i])})</span>` : "";
    return esc(name) + aff;
  });
  return parts.join(", ");
}

function posterCard(p) {
  const on = !!state.selected[p.id];
  const sess = SESSION_BY_ID[p.sessionId];
  const open = state._open === p.id;
  // Prefer the poster's own board location ("ExHall A & F 350") — that's the number you
  // walk to — falling back to the session room when it wasn't scraped.
  const where = p.location || (sess && sess.room) || "";
  const isWS = !!p.workshop;
  const sub = isWS
    ? `Workshop: ${esc(p.workshop)}`
    : sess ? `${dayLabel(p.date)} · ${timeRange(sess.start, sess.end)}${where ? " · 📍 " + esc(where) : ""}` : dayLabel(p.date);
  const typeColor = isWS ? meta("workshop").color : meta("poster-session").color;
  return `<div class="card ${on ? "sel" : ""}" style="--type-color:${typeColor}" data-id="${p.id}">
    <div class="card-top">
      <div class="card-body">
        <div class="card-title">${esc(p.title)}</div>
        ${p.authors ? `<div class="card-authors">${authorsLine(p)}</div>` : ""}
        <div class="meta-row"><span class="meta">${sub}</span></div>
        <button class="expand-btn" data-action="toggle-detail" data-id="${p.id}">${open ? "Hide" : "Notes & link"}</button>
        <div class="detail ${open ? "open" : ""}">
          ${linksBlock(p.id, [{ label: "Open paper page", url: p.url }])}
          ${notesBlock(p.id)}
        </div>
      </div>
      <button class="star ${on ? "on" : ""}" data-action="star" data-id="${p.id}">${on ? "★" : "☆"}</button>
    </div></div>`;
}
function dayLabel(date) { const d = SCHEDULE.days.find((x) => x.date === date); return d ? d.weekday + " " + date.slice(8) : date; }
function wd3(date) { const d = SCHEDULE.days.find((x) => x.date === date); return d ? d.weekday.slice(0, 3) : date; }

/* ---- poster-session filtering (shared by Papers + Robot Picks) ---- */
// Poster sessions that actually contain papers, in chronological order, each with a paper count.
function posterSessions() {
  const counts = {};
  for (const p of POSTERS) counts[p.sessionId] = (counts[p.sessionId] || 0) + 1;
  return Object.keys(counts)
    .map((id) => SESSION_BY_ID[id]).filter(Boolean)
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))
    .map((s) => ({ ...s, count: counts[s.id] }));
}
// Compact chip label, e.g. "Fri 10:45 · Session 1" / "Sat 07:30 · Findings 2".
function sessionChipLabel(s) {
  const findings = /findings/i.test(s.title);
  const m = s.title.match(/Session\s+(\d+)/i);
  const name = (findings ? "Findings " : "Session ") + (m ? m[1] : "");
  return `${wd3(s.date)} ${s.start} · ${name}`;
}
// Resolve the poster session a paper / robot pick belongs to (picks carry only an id).
function sessionIdOf(p) { return p.sessionId || (POSTER_BY_ID[p.id] || {}).sessionId || null; }
// Render the "All sessions" + per-session chip row. `counts` (optional) restricts the list to
// sessions present in a subset (e.g. robot picks) and shows those subset counts instead.
function sessionChips(active, action, counts) {
  let sessions = posterSessions();
  if (counts) sessions = sessions.filter((s) => counts[s.id]);
  let html = `<button class="chip ${!active ? "active" : ""}" data-action="${action}" data-val="">All sessions</button>`;
  for (const s of sessions) {
    const c = counts ? counts[s.id] : s.count;
    html += `<button class="chip ${active === s.id ? "active" : ""}" data-action="${action}" data-val="${s.id}">${esc(sessionChipLabel(s))} <span class="cnt">${c}</span></button>`;
  }
  return html;
}

/* ---- robot picks (AI-surfaced papers) ---- */
let robotBand = null, robotTrack = null; // null => all
const BAND = { core: { label: "Core", color: "#059669" }, high: { label: "High", color: "#6366f1" } };
const BASIS = {
  poster: { icon: "🖼", title: "Judged from the paper's poster" },
  web: { icon: "🌐", title: "Judged from a web abstract / project page" },
  title: { icon: "📄", title: "Judged from title only (lower confidence)" },
};
function robotShown() {
  return robotPicks().filter((p) =>
    (!robotBand || p.band === robotBand) &&
    (!robotTrack || p.track === robotTrack) &&
    (!robotSession || sessionIdOf(p) === robotSession));
}
/* ---- People tab ---- */
// Compute interest/affiliation pools filtered by the OTHER active filter,
// so counts reflect the intersection.
function filteredInterests() {
  const c = {};
  for (const a of AUTHORS) {
    if (peopleAffiliationFilter && (a.affiliation || "") !== peopleAffiliationFilter) continue;
    for (const i of (a.interests || [])) c[i] = (c[i] || 0) + 1;
  }
  return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, count: v }));
}
function filteredAffils() {
  const c = {};
  for (const a of AUTHORS) {
    if (peopleInterestFilter && !(a.interests || []).some((i) => i === peopleInterestFilter)) continue;
    if (a.affiliation) c[a.affiliation] = (c[a.affiliation] || 0) + 1;
  }
  return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, count: v }));
}

function matchesPeopleFilters(a) {
  if (peopleInterestFilter && !(a.interests || []).some((i) => i === peopleInterestFilter)) return false;
  if (peopleAffiliationFilter && (a.affiliation || "") !== peopleAffiliationFilter) return false;
  return true;
}

function renderPeople() {
  const q = peopleQuery.trim().toLowerCase();
  const coffeeList = AUTHORS.filter((a) => state.selected[a.id]);
  const hasActiveFilter = peopleInterestFilter || peopleAffiliationFilter;

  let results, note = "", capped = false;
  if (peopleFilter === "coffee") {
    results = coffeeList.filter(matchesPeopleFilters);
    note = `${results.length} person(s) on your coffee chat list`;
  } else if (q.length >= 2 || hasActiveFilter) {
    results = [];
    for (const a of AUTHORS) {
      if (!matchesPeopleFilters(a)) continue;
      if (q.length >= 2) {
        const match = a.name.toLowerCase().includes(q) ||
          (a.affiliation || "").toLowerCase().includes(q) ||
          (a.interests || []).some((i) => i.toLowerCase().includes(q));
        if (!match) continue;
      }
      results.push(a);
      if (results.length >= 300) { capped = true; break; }
    }
    note = `${results.length}${capped ? "+" : ""} result(s)`;
    if (hasActiveFilter) note += " (filtered)";
    if (q.length >= 2) note += " — refine to narrow down";
  } else {
    results = coffeeList;
    if (coffeeList.length) note = `${coffeeList.length} person(s) on your coffee chat list`;
  }

  const coffeeCount = coffeeList.length;
  let filterHtml = `<div class="chips">
    <button class="chip ${peopleFilter === "all" ? "active" : ""}" data-action="people-filter" data-val="all">All</button>
    <button class="chip ${peopleFilter === "coffee" ? "active" : ""}" data-action="people-filter" data-val="coffee">☕ Coffee list${coffeeCount ? ` (${coffeeCount})` : ""}</button>
  </div>`;

  // Autocomplete filter for interests
  filterHtml += `<div class="filter-section"><span class="filter-label">Interest</span><div class="ac-wrap">
    ${peopleInterestFilter
      ? `<div class="ac-active"><span>${esc(peopleInterestFilter)}</span><button class="ac-clear" data-action="people-interest" data-val="">✕</button></div>`
      : `<input class="ac-input" id="interestAC" placeholder="Filter by interest…" autocomplete="off" /><div class="ac-drop" id="interestACDrop"></div>`}
  </div></div>`;

  // Autocomplete filter for affiliations
  filterHtml += `<div class="filter-section"><span class="filter-label">Affiliation</span><div class="ac-wrap">
    ${peopleAffiliationFilter
      ? `<div class="ac-active"><span>${esc(peopleAffiliationFilter)}</span><button class="ac-clear" data-action="people-affiliation" data-val="">✕</button></div>`
      : `<input class="ac-input" id="affiliationAC" placeholder="Filter by affiliation…" autocomplete="off" /><div class="ac-drop" id="affiliationACDrop"></div>`}
  </div></div>`;

  let cards = "";
  if (q.length < 2 && !hasActiveFilter && peopleFilter !== "coffee" && !coffeeList.length) {
    cards = `<div class="empty"><div class="big">👋</div>Search ${AUTHORS.length.toLocaleString()} authors by name, affiliation, or interest.<br>Use the filters below, or mark people for coffee chats.</div>`;
  } else {
    if (note) cards += `<div class="count-note">${note}</div>`;
    if (!results.length) cards += `<div class="empty">No people match.</div>`;
    for (const a of results) cards += personCard(a);
  }

  main().innerHTML = `
    <div class="filterbar">
      <input class="search" id="peopleSearch" placeholder="Search ${AUTHORS.length.toLocaleString()} authors by name, affiliation, or interest…" value="${esc(peopleQuery)}" />
      ${filterHtml}
    </div>${cards}`;

  // Wire up autocomplete inputs — pools are filtered by the OTHER active filter
  setupAutocomplete("interestAC", "interestACDrop", filteredInterests(), (val) => {
    peopleInterestFilter = val; render();
  });
  setupAutocomplete("affiliationAC", "affiliationACDrop", filteredAffils(), (val) => {
    peopleAffiliationFilter = val; render();
  });
}

function setupAutocomplete(inputId, dropId, pool, onSelect) {
  const input = document.getElementById(inputId);
  const drop = document.getElementById(dropId);
  if (!input || !drop) return;

  let hlIdx = -1;

  function showDrop(q) {
    const lq = q.toLowerCase();
    const matches = lq
      ? pool.filter((p) => p.label.toLowerCase().includes(lq)).slice(0, 10)
      : pool.slice(0, 10);
    if (!matches.length) { drop.innerHTML = ""; drop.classList.remove("open"); return; }
    drop.innerHTML = matches.map((m, i) =>
      `<div class="ac-item${i === hlIdx ? " hl" : ""}" data-val="${esc(m.label)}">${esc(m.label)} <span class="cnt">${m.count}</span></div>`
    ).join("");
    drop.classList.add("open");
  }

  input.addEventListener("input", () => { hlIdx = -1; showDrop(input.value); });
  input.addEventListener("focus", () => { showDrop(input.value); });

  input.addEventListener("keydown", (e) => {
    const items = drop.querySelectorAll(".ac-item");
    if (e.key === "ArrowDown") { e.preventDefault(); hlIdx = Math.min(hlIdx + 1, items.length - 1); showDrop(input.value); }
    else if (e.key === "ArrowUp") { e.preventDefault(); hlIdx = Math.max(hlIdx - 1, 0); showDrop(input.value); }
    else if (e.key === "Enter" && hlIdx >= 0 && items[hlIdx]) { e.preventDefault(); onSelect(items[hlIdx].dataset.val); }
    else if (e.key === "Escape") { drop.innerHTML = ""; drop.classList.remove("open"); }
  });

  drop.addEventListener("click", (e) => {
    const item = e.target.closest(".ac-item");
    if (item) onSelect(item.dataset.val);
  });

  // Hide dropdown on outside click (with delay so click on item registers)
  input.addEventListener("blur", () => { setTimeout(() => { drop.innerHTML = ""; drop.classList.remove("open"); }, 200); });
}

function personCard(a) {
  const on = !!state.selected[a.id];
  const open = state._open === a.id;
  const noteText = state.notes[a.id] || "";
  const paperCount = a.papers.length;
  const affLine = a.affiliation ? `<span class="person-affil">${esc(a.affiliation)}</span>` : "";
  const interests = a.interests || [];
  const interestTags = interests.length
    ? `<div class="interest-tags">${interests.map((i) =>
        `<button class="interest-tag" data-action="people-interest" data-val="${esc(i)}">${esc(i)}</button>`
      ).join("")}</div>` : "";

  let papersList = "";
  if (open) {
    const pItems = a.papers.map((p) => {
      const poster = POSTER_BY_ID[p.id];
      const url = poster ? poster.url : "";
      return `<li class="person-paper">${url ? `<a href="${esc(url)}" target="_blank">${esc(p.title)}</a>` : esc(p.title)}</li>`;
    }).join("");
    papersList = `<ul class="person-papers">${pItems}</ul>`;
  }

  const links = [];
  if (a.homepage) links.push({ label: "Homepage", url: a.homepage });
  links.push({ label: "OpenReview", url: `https://openreview.net/search?term=${encodeURIComponent(a.name)}&content=authors` });
  links.push({ label: "Google Scholar", url: a.gscholar || `https://scholar.google.com/scholar?q=author:"${encodeURIComponent(a.name)}"` });
  links.push({ label: "DBLP", url: a.dblp || `https://dblp.org/search?q=${encodeURIComponent(a.name)}` });
  if (a.linkedin) links.push({ label: "LinkedIn", url: a.linkedin });

  return `<div class="card person-card ${on ? "sel" : ""}" style="--type-color:var(--accent)" data-id="${a.id}">
    <div class="card-top">
      <div class="card-body">
        <div class="card-title">${esc(a.name)}</div>
        ${affLine ? `<div class="person-meta">${affLine}</div>` : ""}
        ${interestTags}
        <div class="meta-row"><span class="meta">${paperCount} paper${paperCount !== 1 ? "s" : ""} at ICML 2026</span></div>
        <button class="expand-btn" data-action="toggle-detail" data-id="${a.id}">${open ? "Hide" : "Papers & links"}</button>
        <div class="detail ${open ? "open" : ""}">
          <div class="field-label">Papers</div>
          ${papersList}
          <div class="field-label">Profiles</div>
          <div class="person-links">${links.map((l) => `<a href="${esc(l.url)}" target="_blank" class="person-link">${esc(l.label)}</a>`).join("")}</div>
          <div class="field-label">Notes</div>
          <textarea class="notes" data-notes-id="${a.id}" placeholder="e.g. Ask about their RL paper, discuss collaboration…">${esc(noteText)}</textarea>
        </div>
      </div>
      <button class="star coffee-btn ${on ? "on" : ""}" data-action="star" data-id="${a.id}" title="${on ? "Remove from coffee list" : "Add to coffee list"}">☕</button>
    </div></div>`;
}

// Show/hide the privileged tab based on whether picks have been imported.
function updateRobotTab() {
  const tab = document.getElementById("robotTab");
  if (tab) tab.hidden = robotPicks().length === 0;
}
function renderRobot() {
  const picks = robotPicks();
  if (!picks.length) {
    main().innerHTML = `<div class="empty"><div class="big">🤖</div>No picks imported. Use ⚙︎ → Import to load a curated picks file.</div>`;
    return;
  }
  const shown = robotShown();
  const starred = picks.filter((p) => state.selected[p.id]).length;
  const nCore = picks.filter((p) => p.band === "core").length;
  const nFind = picks.filter((p) => p.track === "findings").length;
  const allShownOn = shown.length > 0 && shown.every((p) => state.selected[p.id]);

  const chip = (active, action, val, label) =>
    `<button class="chip ${active ? "active" : ""}" data-action="${action}" data-val="${val}">${label}</button>`;
  const bandChips =
    chip(!robotBand, "robot-band", "", `All ${picks.length}`) +
    chip(robotBand === "core", "robot-band", "core", `🟢 Core ${nCore}`) +
    chip(robotBand === "high", "robot-band", "high", `🔵 High ${picks.length - nCore}`);
  const trackChips =
    chip(!robotTrack, "robot-track", "", "All tracks") +
    chip(robotTrack === "main", "robot-track", "main", `Main ${picks.length - nFind}`) +
    chip(robotTrack === "findings", "robot-track", "findings", `Findings ${nFind}`);
  // Per-session pick counts, so the session chips only list sessions that have picks.
  const sessCounts = {};
  for (const p of picks) { const sid = sessionIdOf(p); if (sid) sessCounts[sid] = (sessCounts[sid] || 0) + 1; }
  const sessionChipRow = sessionChips(robotSession, "robot-session", sessCounts);

  let cards = "";
  let lastBand = "";
  for (const p of shown) {
    if (p.band !== lastBand) {
      cards += `<div class="count-note">${BAND[p.band].label} — ${shown.filter((x) => x.band === p.band).length}</div>`;
      lastBand = p.band;
    }
    cards += robotCard(p);
  }
  if (!shown.length) cards = `<div class="empty">No picks match this filter.</div>`;

  main().innerHTML = `
    <div class="section-intro">
      <strong>🤖 Robot picks.</strong> ${picks.length} papers an AI sweep surfaced as most
      relevant for your interests, ranked by relevance × quality and read from the
      paper's poster (🖼) or a web abstract (🌐) where possible. Tap ☆ to add one to <b>My Agenda</b>.
      <span class="meta">${starred} starred so far.</span>
    </div>
    <div class="filterbar">
      <div class="chips">${bandChips}</div>
      <div class="chips">${trackChips}</div>
      <div class="chips">${sessionChipRow}</div>
      <button class="btn ${allShownOn ? "" : "primary"}" data-action="robot-star-all">
        ${allShownOn ? "Unstar these" : `★ Add all ${shown.length} shown`}</button>
    </div>
    ${cards}`;
}
function robotCard(p) {
  const on = !!state.selected[p.id];
  const c = BAND[p.band].color;
  const b = BASIS[p.basis] || BASIS.title;
  const open = state._open === p.id;
  return `<div class="card robotpick ${on ? "sel" : ""}" style="--type-color:${c}" data-id="${p.id}">
    <div class="card-top">
      <div class="robot-score" style="background:${c}" title="relevance × quality score">${p.score}</div>
      <div class="card-body">
        <div class="card-title"><a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.title)}</a></div>
        <div class="meta-row">
          ${p.oral ? `<span class="badge" style="background:${meta("oral").color}">🎤 Oral</span>` : ""}
          ${p.track === "findings" ? `<span class="badge" style="background:#94a3b8">Findings</span>` : ""}
          <span class="meta" title="${b.title}">${b.icon}</span>
          <span class="meta robot-reason">${esc(p.reason)}</span>
        </div>
        <button class="expand-btn" data-action="toggle-detail" data-id="${p.id}">${open ? "Hide" : "Notes & link"}</button>
        <div class="detail ${open ? "open" : ""}">
          ${linksBlock(p.id, [{ label: "Open paper page", url: p.url }])}
          ${notesBlock(p.id)}
        </div>
      </div>
      <button class="star ${on ? "on" : ""}" data-action="star" data-id="${p.id}">${on ? "★" : "☆"}</button>
    </div></div>`;
}
function robotStarAll() {
  const shown = robotShown();
  if (!shown.length) return;
  const allOn = shown.every((p) => state.selected[p.id]);
  for (const p of shown) {
    state.selected[p.id] = allOn ? false : true; // false = tombstone
    touch("sel:" + p.id);
  }
  persist(); render();
  toast(allOn ? "Removed from agenda" : `Added ${shown.length} to your agenda`);
}

/* ------------------------------------------------------------------ card */
function card(it, { agenda = false } = {}) {
  const on = !!state.selected[it.id];
  const m = meta(it.type);
  const open = state._open === it.id;
  const isCustom = it._kind === "custom";
  const warn = agenda && it._kind !== "flight" && outsideTravel(it.date, it.start);
  const time = timeRange(it.start, it.end);
  let defLinks = [];
  if (it.url) defLinks.push({ label: linkLabel(it.type), url: it.url });
  if (it.homepage) defLinks.push({ label: "Project / workshop website", url: it.homepage });
  // For an individual talk, surface its parent event's links — session page, project
  // site, and any extra links on the parent (e.g. Zoom) — so you can jump there fast.
  if (it._kind === "talk" && it._parentId) {
    if (it._parentUrl) defLinks.push({ label: linkLabel(it._parentType), url: it._parentUrl });
    if (it._parentHomepage) defLinks.push({ label: "Project / workshop website", url: it._parentHomepage });
    for (const l of (state.extraLinks[it._parentId] || [])) defLinks.push({ label: l.label || l.url, url: l.url });
  }
  // de-dup by URL (a talk's own link may coincide with a parent link)
  const seenUrl = new Set();
  defLinks = defLinks.filter((l) => l.url && !seenUrl.has(l.url) && seenUrl.add(l.url));
  const zoom = zoomLink(it);

  return `<div class="card ${on ? "sel" : ""} ${warn ? "warn-outside" : ""}" style="--type-color:${m.color}" data-id="${it.id}">
    <div class="card-top">
      <div class="card-time"><span class="t1">${time ? fmtTime(it.start) : "TBA"}</span>${it.end ? "–" + fmtTime(it.end) : ""}</div>
      <div class="card-body">
        <div class="card-title">${it.url && !isCustom ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.title)}</a>` : esc(it.title)}</div>
        <div class="meta-row">
          <span class="badge" style="background:${m.color}">${m.icon ? m.icon + " " : ""}${m.label}</span>
          ${zoom ? `<a class="zoom-chip" href="${esc(zoom)}" target="_blank" rel="noopener" title="Join on Zoom">📹 Zoom</a>` : ""}
          ${it.room ? `<span class="meta room">${esc(it.room)}</span>` : ""}
          ${it._speaker ? `<span class="meta">🎤 ${esc(it._speaker)}</span>` : ""}
          ${it._session ? `<span class="meta">in ${esc(it._session)}</span>` : ""}
          ${warn ? `<span class="meta" style="color:var(--warn)">⚠︎ outside travel window</span>` : ""}
        </div>
        <button class="expand-btn" data-action="toggle-detail" data-id="${it.id}">${open ? "Hide details" : "Details, notes & links"}</button>
        <div class="detail ${open ? "open" : ""}">
          ${it.summary ? `<p class="summary">${esc(it.summary)}</p>` : ""}
          ${it.organizers ? `<div class="org"><b>Organizers:</b> ${esc(it.organizers)}</div>` : ""}
          ${it.talks && it.talks.length ? talksBlock(it.talks) : ""}
          ${it.sub ? `<div class="org">${esc(it.sub)}</div>` : ""}
          ${linksBlock(it.id, defLinks)}
          ${notesBlock(it.id)}
          ${isCustom ? `<div class="btn-row"><button class="btn" data-action="edit-custom" data-id="${it.id}">Edit event</button>
            <button class="btn danger" data-action="del-custom" data-id="${it.id}">Delete</button></div>` : ""}
        </div>
      </div>
      ${it._kind === "flight" ? "" :
        `<button class="star ${on ? "on" : ""}" data-action="star" data-id="${it.id}">${on ? "★" : "☆"}</button>`}
    </div></div>`;
}
// A Zoom URL for this item, if any — from its own extra links, or (for a talk)
// its parent event's. Drives the "viewable on Zoom" pill.
function zoomLink(it) {
  const isZoom = (l) => /zoom\.us|zoom-x\.de/i.test(l.url || "") || /\bzoom\b/i.test(l.label || "");
  const ids = [it.id];
  if (it._kind === "talk" && it._parentId) ids.push(it._parentId);
  for (const id of ids) {
    const hit = (state.extraLinks[id] || []).find((l) => !l._del && isZoom(l));
    if (hit) return hit.url;
  }
  return null;
}
function linkLabel(t) {
  if (t === "talk") return "Talk page";
  if (t === "tutorial" || t === "workshop") return "Workshop / tutorial page";
  if (t === "oral" || t === "keynote" || t === "panel") return "Session page";
  if (t === "poster-session") return "Poster session page";
  return "Open page";
}

function linksBlock(id, defaults) {
  const removed = state.removedLinks[id] || [];
  const def = defaults.filter((l) => !removed.includes(l.url));
  const extra = (state.extraLinks[id] || []).filter((l) => !l._del);
  const all = [...def.map((l) => ({ ...l, def: true })), ...extra];
  let rows = all.map((l, i) => `<div class="linkrow">
      <a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label || l.url)}</a>
      <button class="del" data-action="del-link" data-id="${id}" data-url="${esc(l.url)}" data-def="${l.def ? 1 : 0}">remove</button>
    </div>`).join("");
  return `<div class="field-label">Links</div>
    <div class="links">${rows || `<span class="meta">No links yet.</span>`}</div>
    <div class="addlink">
      <input data-link-label="${id}" placeholder="Label (e.g. Zoom, Slides, PDF)" />
      <input data-link-url="${id}" placeholder="https://…" />
      <button class="btn" data-action="add-link" data-id="${id}">Add</button>
    </div>`;
}

function talksBlock(talks) {
  const rows = talks.map((t) => {
    const on = t.id && !!state.selected[t.id];
    const titleHtml = t.url
      ? `<a href="${esc(t.url)}" target="_blank" rel="noopener">${esc(t.title)}</a>`
      : `<span>${esc(t.title)}</span>`;
    const speaker = t.speaker ? `<div class="talk-speaker">${esc(t.speaker)}</div>` : "";
    return `<div class="linkrow talkrow">
      ${t.id ? `<button class="ministar ${on ? "on" : ""}" data-action="star" data-id="${t.id}" title="Add this talk to my agenda">${on ? "★" : "☆"}</button>` : ""}
      <span class="meta talk-time">${t.start ? fmtTime(t.start) : ""}</span>
      <div class="talk-main">${titleHtml}${speaker}</div>
    </div>`;
  }).join("");
  return `<div class="field-label">Talks & presentations (${talks.length}) — tap ★ to add one to your agenda</div><div class="links">${rows}</div>`;
}

function notesBlock(id) {
  return `<div class="field-label">My notes</div>
    <textarea class="notes" data-notes="${id}" placeholder="Private notes — booth #, who to meet, why this matters…">${esc(state.notes[id] || "")}</textarea>`;
}

/* ------------------------------------------------------------------ events */
function onClick(e) {
  const t = e.target.closest("[data-action]");
  if (!t) return;
  const a = t.dataset.action, id = t.dataset.id;
  switch (a) {
    case "star": toggleStar(id); break;
    case "toggle-detail": state._open = state._open === id ? null : id; render(); break;
    case "open-detail": state._open = id; view = "agenda"; render(); break;
    case "day": browseDay = t.dataset.date; render(); window.scrollTo({ top: 0, behavior: "smooth" }); break;
    case "filter": toggleFilter(t.dataset.type); break;
    case "add-link": addLink(id); break;
    case "del-link": delLink(id, t.dataset.url, t.dataset.def === "1"); break;
    case "edit-custom": openCustom(id); break;
    case "del-custom": delCustom(id); break;
    case "edit-travel": openTravel(); break;
    case "export-ics": exportICS(); break;
    case "robot-band": robotBand = t.dataset.val || null; render(); window.scrollTo({ top: 0, behavior: "smooth" }); break;
    case "robot-track": robotTrack = t.dataset.val || null; render(); window.scrollTo({ top: 0, behavior: "smooth" }); break;
    case "robot-session": robotSession = t.dataset.val || null; render(); window.scrollTo({ top: 0, behavior: "smooth" }); break;
    case "posters-session": postersSession = t.dataset.val || null; render(); window.scrollTo({ top: 0, behavior: "smooth" }); break;
    case "robot-star-all": robotStarAll(); break;
    case "people-filter": peopleFilter = t.dataset.val || "all"; render(); window.scrollTo({ top: 0, behavior: "smooth" }); break;
    case "people-interest": peopleInterestFilter = t.dataset.val || ""; render(); window.scrollTo({ top: 0, behavior: "smooth" }); break;
    case "people-affiliation": peopleAffiliationFilter = t.dataset.val || ""; render(); window.scrollTo({ top: 0, behavior: "smooth" }); break;
  }
}
function toggleStar(id) {
  state.selected[id] = state.selected[id] ? false : true; // false = tombstone (reads as un-starred)
  touch("sel:" + id);
  persist(); render();
}
function toggleFilter(type) {
  if (!type) browseFilter.clear();
  else if (browseFilter.has(type)) browseFilter.delete(type);
  else browseFilter.add(type);
  render();
}
function addLink(id) {
  const lab = document.querySelector(`[data-link-label="${CSS.escape(id)}"]`);
  const url = document.querySelector(`[data-link-url="${CSS.escape(id)}"]`);
  let u = (url.value || "").trim();
  if (!u) return;
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  const arr = (state.extraLinks[id] = state.extraLinks[id] || []);
  const ex = arr.find((l) => l.url === u);
  const label = (lab.value || "").trim();
  // Re-adding a url that was tombstoned just revives it (avoids a dup row + keeps merge clean).
  if (ex) { delete ex._del; if (label) ex.label = label; }
  else arr.push({ label: label || u, url: u });
  touch("xlink:" + id + META_SEP + u);
  persist(); render();
}
function delLink(id, url, isDef) {
  if (isDef) {
    const rm = (state.removedLinks[id] = state.removedLinks[id] || []);
    if (!rm.includes(url)) rm.push(url);
    touch("rmlink:" + id + META_SEP + url);
  } else {
    const ex = (state.extraLinks[id] || []).find((l) => l.url === url);
    if (ex) ex._del = true; // tombstone in place (not filtered out) so the delete syncs
    touch("xlink:" + id + META_SEP + url);
  }
  persist(); render();
}

function onInput(e) {
  const el = e.target;
  if (el.dataset.notes !== undefined) {
    const id = el.dataset.notes;
    state.notes[id] = el.value || ""; // "" = tombstone (reads as no note)
    touch("note:" + id);
    persist();
  } else if (el.id === "browseSearch") { browseQuery = el.value; debouncedRerender(); }
  else if (el.id === "postersSearch") { postersQuery = el.value; debouncedRerender(); }
  else if (el.id === "peopleSearch") { peopleQuery = el.value; debouncedRerender(); }
  else if (el.id === "explodeTalks") {
    browseExplodeTalks = el.checked;
    try { localStorage.setItem(LS_EXPLODE, el.checked ? "1" : ""); } catch {}
    render();
  }
}
let rerenderTimer = null;
function debouncedRerender() {
  clearTimeout(rerenderTimer);
  rerenderTimer = setTimeout(() => {
    const active = document.activeElement;
    const id = active && active.id; const pos = active && active.selectionStart;
    render();
    if (id) { const n = document.getElementById(id); if (n) { n.focus(); try { n.setSelectionRange(pos, pos); } catch {} } }
  }, 180);
}

/* ------------------------------------------------------------------ custom events */
function openCustom(id) {
  const ev = id ? state.custom.find((c) => c.id === id && !c._del) : null;
  const body = document.getElementById("sheetBody");
  document.getElementById("sheetTitle").textContent = ev ? "Edit event" : "Add personal event";
  const days = SCHEDULE.days.map((d) =>
    `<option value="${d.date}" ${ev && ev.date === d.date ? "selected" : ""}>${d.label}</option>`).join("");
  const typeOpts = ["party", "booth", "networking", "meeting", "meal", "travel", "other"].map((t) =>
    `<option value="${t}" ${ev && ev.type === t ? "selected" : ""}>${meta(t).icon} ${meta(t).label}</option>`).join("");
  body.innerHTML = `
    <label>Title</label><input id="c_title" value="${esc(ev ? ev.title : "")}" placeholder="e.g. NVIDIA party / Booth shift" />
    <div class="row2">
      <div><label>Type</label><select id="c_type">${typeOpts}</select></div>
      <div><label>Day</label><select id="c_date">${days}</select></div>
    </div>
    <div class="row2">
      <div><label>Start</label><input id="c_start" type="time" value="${ev ? ev.start || "" : ""}" /></div>
      <div><label>End</label><input id="c_end" type="time" value="${ev ? ev.end || "" : ""}" /></div>
    </div>
    <label>Location</label><input id="c_room" value="${esc(ev ? ev.room || "" : "")}" placeholder="Room / venue / address" />
    <label>Link (optional)</label><input id="c_link" value="${esc(ev && ev.url ? ev.url : "")}" placeholder="https://…" />
    <label>Notes</label><textarea id="c_notes" placeholder="Details…">${esc(ev ? state.notes[ev.id] || "" : "")}</textarea>
    <div class="btn-row">
      <button class="btn primary" data-action="save-custom">${ev ? "Save" : "Add to agenda"}</button>
      ${ev ? `<button class="btn danger" data-action="del-custom" data-id="${ev.id}">Delete</button>` : ""}
      <button class="btn ghost" data-close>Cancel</button>
    </div>`;
  body.dataset.editId = ev ? ev.id : "";
  openSheet();
}
function saveCustom() {
  const g = (i) => document.getElementById(i).value;
  const title = g("c_title").trim();
  if (!title) { toast("Give it a title"); return; }
  const editId = document.getElementById("sheetBody").dataset.editId;
  let url = g("c_link").trim(); if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
  const ev = {
    id: editId || "custom-" + Math.random().toString(36).slice(2, 9),
    type: g("c_type"), title, date: g("c_date"), start: g("c_start"), end: g("c_end"),
    room: g("c_room").trim(), url, custom: true,
  };
  const notes = g("c_notes").trim();
  state.notes[ev.id] = notes; touch("note:" + ev.id); // "" = tombstone
  const i = state.custom.findIndex((c) => c.id === ev.id);
  if (i >= 0) state.custom[i] = ev; else { state.custom.push(ev); state.selected[ev.id] = true; touch("sel:" + ev.id); }
  touch("cust:" + ev.id);
  persist(); closeSheet(); view = "agenda"; setActiveTab(); render();
  toast(editId ? "Event updated" : "Added to your agenda");
}
function delCustom(id) {
  const c = state.custom.find((x) => x.id === id);
  if (c) c._del = true; // tombstone in place so the deletion syncs (not just dropped locally)
  touch("cust:" + id);
  state.notes[id] = ""; touch("note:" + id);
  state.selected[id] = false; touch("sel:" + id);
  persist(); closeSheet(); render();
}

/* ------------------------------------------------------------------ travel */
function openTravel() {
  const t = state.travel || emptyTravel();
  document.getElementById("sheetTitle").textContent = "Your travel";
  const body = document.getElementById("sheetBody");
  body.dataset.editId = "";
  const dayOpts = (sel) => `<option value="">— day —</option>` + SCHEDULE.days.map((d) =>
    `<option value="${d.date}" ${sel === d.date ? "selected" : ""}>${d.label}</option>`).join("");
  const leg = (k, lbl, l) => `
    <div class="field-label">${lbl}</div>
    <div class="row2">
      <div><label>Day</label><select id="t_${k}date">${dayOpts(l.date)}</select></div>
      <div><label>Time</label><input id="t_${k}time" type="time" value="${l.time || ""}" /></div>
    </div>
    <div class="row2">
      <div><label>Airport / hub</label><input id="t_${k}air" value="${esc(l.airport)}" placeholder="DEN" /></div>
      <div><label>Detail (optional)</label><input id="t_${k}sub" value="${esc(l.sub)}" placeholder="e.g. SFO 5:00a PT → DEN 8:35a MT" /></div>
    </div>`;
  body.innerHTML = `
    <div class="section-intro" style="margin:0 0 8px">Private to your synced bucket — sharing the app doesn't share your trip.
      Items scheduled outside this window get a ⚠︎ flag. Leave blank to not track it.</div>
    ${leg("a", "Arrive", t.arrive)}
    ${leg("d", "Depart", t.depart)}
    <div class="btn-row">
      <button class="btn primary" data-action="save-travel">Save travel</button>
      <button class="btn" data-action="clear-travel">Clear</button>
      <button class="btn ghost" data-close>Cancel</button>
    </div>`;
  openSheet();
}
function saveTravel() {
  const g = (i) => document.getElementById(i).value;
  const leg = (k) => ({ date: g(`t_${k}date`), time: g(`t_${k}time`),
    airport: g(`t_${k}air`).trim(), sub: g(`t_${k}sub`).trim() });
  state.travel = { arrive: leg("a"), depart: leg("d") };
  touch("trav:arrive"); touch("trav:depart");
  persist(); closeSheet(); view = "agenda"; setActiveTab(); render();
  toast("Travel saved");
}
function clearTravel() {
  state.travel = emptyTravel();
  touch("trav:arrive"); touch("trav:depart");
  persist(); closeSheet(); render();
  toast("Travel cleared");
}

/* ------------------------------------------------------------------ settings sheet */
function openSettings() {
  document.getElementById("sheetTitle").textContent = "Settings & sync";
  const pass = getPass();
  const body = document.getElementById("sheetBody");
  body.dataset.editId = "";
  body.innerHTML = `
    <div class="section-intro" style="margin:0 0 4px">
      <strong>Cross-device sync.</strong> Choose a long, private passcode and use the same one on every
      device. Your picks are stored in Cloudflare KV keyed by a hash of the passcode.</div>
    <label>Sync passcode</label>
    <input id="s_pass" value="${esc(pass)}" placeholder="at least 6 characters" autocomplete="off" />
    <div class="hint">Anyone with this passcode can see/edit your agenda. Make it unguessable.</div>
    <div class="btn-row">
      <button class="btn primary" data-action="save-pass">Save &amp; sync now</button>
      <button class="btn ghost" data-action="sync-now">Sync now</button>
    </div>
    <hr style="border-color:var(--line);margin:16px 0" />
    <label>Travel</label>
    <div class="btn-row">
      <button class="btn" data-action="edit-travel">Edit arrival &amp; departure</button>
    </div>
    <div class="hint">${travelComplete()
      ? `${esc((state.travel.arrive.airport || "arrival"))} ${fmtTime(state.travel.arrive.time)} → ${esc((state.travel.depart.airport || "departure"))} ${fmtTime(state.travel.depart.time)}. Private to your synced bucket.`
      : "Not set. Add your flights so out-of-window items are flagged. Private to your synced bucket — not shared with others."}</div>
    <hr style="border-color:var(--line);margin:16px 0" />
    <label>Backup</label>
    <div class="btn-row">
      <button class="btn" data-action="export">Export JSON</button>
      <button class="btn" data-action="import">Import JSON</button>
      <button class="btn danger" data-action="reset">Reset all</button>
    </div>
    <div class="hint">Times shown in ${esc(CONF.timezoneLabel)}.</div>`;
  openSheet();
}
function settingsAction(a) {
  if (a === "save-pass") {
    const v = document.getElementById("s_pass").value.trim();
    if (v && v.length < 6) { toast("Passcode must be ≥ 6 chars"); return; }
    if (v) localStorage.setItem(LS_PASS, v); else localStorage.removeItem(LS_PASS);
    closeSheet();
    if (v) pullRemote(); else setSync("local", "Local only");
    toast(v ? "Sync enabled" : "Sync disabled (local only)");
  } else if (a === "sync-now") { closeSheet(); pullRemote(); }
  else if (a === "export") exportJSON();
  else if (a === "import") importJSON();
  else if (a === "reset") {
    if (confirm("Erase your agenda on this device? (cloud copy stays unless you sync again)")) {
      state = freshState(); localStorage.setItem(LS_STATE, JSON.stringify(state)); closeSheet(); render();
    }
  }
}
function exportJSON() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = `${CONF.id}-agenda.json`; a.click();
}
function mergeState(inc) {
  // Additive partial import; stamp every imported unit "now" so it participates in LWW sync
  // (newest-wins) rather than being indistinguishable from legacy/backfilled data.
  for (const k of ["selected", "notes", "removedLinks"]) Object.assign(state[k], inc[k] || {});
  for (const id in (inc.selected || {})) touch("sel:" + id);
  for (const id in (inc.notes || {})) touch("note:" + id);
  for (const id in (inc.extraLinks || {})) {
    const cur = state.extraLinks[id] = state.extraLinks[id] || [];
    for (const l of inc.extraLinks[id]) if (!cur.some((x) => x.url === l.url)) { cur.push(l); touch("xlink:" + id + META_SEP + l.url); }
  }
  for (const id in (inc.removedLinks || {})) for (const u of inc.removedLinks[id]) touch("rmlink:" + id + META_SEP + u);
  for (const c of (inc.custom || [])) if (!state.custom.some((x) => x.id === c.id)) { state.custom.push(c); touch("cust:" + c.id); }
  if (inc.travel) { state.travel = migrateTravel({ travel: inc.travel }).travel; touch("trav:arrive"); touch("trav:depart"); }
  else if (inc.flights && inc.flights.length) { state.travel = migrateTravel({ flights: inc.flights }).travel; touch("trav:arrive"); touch("trav:depart"); }
  // A curated picks file unlocks the privileged Robot Picks tab (replace, not merge —
  // it's a single curated set). Importing only loads them; the user stars from the tab.
  if (Array.isArray(inc.robotPicks)) { state.robotPicks = inc.robotPicks; touch("robot"); }
}
function importJSON() {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "application/json";
  inp.onchange = () => {
    const f = inp.files[0]; if (!f) return;
    const fr = new FileReader();
    fr.onload = () => {
      try {
        const data = JSON.parse(fr.result);
        // Partial add-on files (e.g. shared Zoom links) merge into your picks;
        // a full backup restores exactly.
        if (data._partialImport) mergeState(data);
        else state = normalize(data);
        persist(); closeSheet(); render();
        toast(data._partialImport ? "Links merged in" : "Imported");
      } catch { toast("Bad file"); }
    };
    fr.readAsText(f);
  };
  inp.click();
}

/* ------------------------------------------------------------------ sheet helpers */
const sheet = () => document.getElementById("sheet");
function openSheet() { sheet().classList.remove("hidden"); }
function closeSheet() { sheet().classList.add("hidden"); }

/* ------------------------------------------------------------------ tabs */
function setActiveTab() {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
}

/* ------------------------------------------------------------------ boot */
async function boot() {
  applyBranding();
  await loadData();

  document.getElementById("tabs").addEventListener("click", (e) => {
    const b = e.target.closest(".tab"); if (!b) return;
    view = b.dataset.view; setActiveTab(); render(); window.scrollTo(0, 0);
  });
  document.getElementById("addFab").addEventListener("click", () => openCustom(null));
  document.getElementById("themeBtn").addEventListener("click", toggleTheme);
  document.getElementById("settingsBtn").addEventListener("click", openSettings);

  main().addEventListener("click", onClick);
  document.addEventListener("input", onInput);
  // Flush a pending debounced save when the user backgrounds/closes the tab.
  // Hidden: flush a pending save. Visible again: pull + merge so a tab left open catches up
  // on the other device's edits (a read; throttled so rapid alt-tabbing can't hammer it).
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSave();
    else if (document.visibilityState === "visible" && getPass() && nowMs() - lastPullAt > 3000) pullRemote();
  });
  window.addEventListener("pagehide", flushSave);
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]") || e.target === sheet()) closeSheet();
    const sa = e.target.closest("[data-action]");
    if (sa && sa.closest("#sheetBody")) {
      const a = sa.dataset.action;
      if (a === "save-custom") saveCustom();
      else if (a === "del-custom") delCustom(sa.dataset.id);
      else if (a === "edit-travel") openTravel();
      else if (a === "save-travel") saveTravel();
      else if (a === "clear-travel") clearTravel();
      else if (["save-pass", "sync-now", "export", "import", "reset"].includes(a)) settingsAction(a);
    }
  });

  render();
  if (getPass()) pullRemote(); else setSync("local", "Local only — set a sync passcode in ⚙︎");
}

boot();
