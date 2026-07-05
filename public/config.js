// Front-end branding / UX configuration for the planner.
//
// This is the ONLY file you must edit to re-skin the app for a different
// conference. The data-pipeline (scraper) reads the sibling `conference.json`
// at the repo root; keep `id` here identical to `id` there — it namespaces
// both browser storage and the sync API bucket, so changing it starts a clean
// slate (and must match the worker's CONF_NS var in wrangler.toml).
//
// Loaded as a plain (non-module) script before app.js, so `window.CONF` is
// available by the time the module runs.
window.CONF = {
  // Namespace for localStorage keys, export filenames, and the sync API.
  // MUST match conference.json "id" and wrangler.toml [vars] CONF_NS.
  id: "icml2026",

  // Header brand.
  shortName: "ICML",                    // square badge
  brandTitle: "2026 · My Agenda",       // line 1
  brandSub: "Seoul · July 6–11",        // line 2

  // Browser tab + meta.
  docTitle: "ICML 2026 — My Agenda",
  description:
    "Personal ICML 2026 planner — pick sessions, tutorials, workshops, papers; add your own events; sync across devices.",

  // Shown on the agenda ("Times shown in …").
  timezoneLabel: "Seoul local (KST)",

  // Day Browse opens to by default (an ISO date present in schedule.json).
  defaultBrowseDate: "2026-07-07",
};
