// Load public/app.js in a stubbed Node `vm` context and return its internal
// functions for unit testing — without a browser, a DOM, or a build step.
//
// app.js is a classic (non-module) browser script whose ONLY top-level side
// effects are `let state = loadLocal()` (reads localStorage) and a trailing
// `boot()` (touches the DOM + network). We stub localStorage/window, strip
// `boot()`, and append an export of the pure internals to `globalThis.__app`.
// This is the harness described in docs/ARCHITECTURE.md → "Testing approach".
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import vm from "node:vm";

const HERE = dirname(fileURLToPath(import.meta.url));
const APP = join(HERE, "..", "..", "public", "app.js");

// The internals we expose to tests. Adding a name here is the only step needed
// to test a new function; a typo fails loudly (undefined) rather than silently.
const EXPORTS = [
  "freshState", "ensureV3", "isEmptyState", "mergeStates", "normalize",
  "migrateTravel", "stateSig", "emptyTravel", "travelComplete", "outsideTravel",
  "flightCards", "fmtTime", "timeRange", "esc", "minutes", "cmp",
];

export function loadApp({ conf = {} } = {}) {
  let src = readFileSync(APP, "utf8");
  // Drop the browser bootstrap; keep everything else verbatim.
  src = src.replace(/\bboot\(\);\s*$/, "");
  // Expose internals + a live accessor for the module-scoped `state`.
  src += `
;globalThis.__app = {
  ${EXPORTS.join(", ")},
  getState: () => state,
  setState: (v) => { state = v; },
  CONF,
};`;

  const store = new Map();
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
    clear: () => store.clear(),
  };
  const el = () => ({
    className: "", title: "", textContent: "", value: "", checked: false,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    style: {}, dataset: {}, setAttribute() {}, getAttribute: () => null,
    addEventListener() {}, removeEventListener() {}, appendChild() {},
    querySelector: () => null, querySelectorAll: () => [], focus() {}, click() {},
  });
  const sandbox = {
    console,
    window: {
      CONF: Object.assign({ id: "test", defaultBrowseDate: "2026-06-04" }, conf),
      addEventListener() {}, removeEventListener() {},
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      scrollTo() {}, location: { href: "http://localhost/", reload() {} },
    },
    document: {
      getElementById: () => el(), querySelector: () => null,
      querySelectorAll: () => [], addEventListener() {}, createElement: () => el(),
      body: el(), title: "",
    },
    localStorage,
    navigator: { userAgent: "node-test" },
    location: { href: "http://localhost/", reload() {} },
    fetch: async () => ({ ok: true, status: 204, json: async () => ({}) }),
    setTimeout: () => 0, clearTimeout: () => {},
    crypto: globalThis.crypto, URL: globalThis.URL,
  };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(src, sandbox, { filename: "app.js" });
  return sandbox.__app;
}

// Build a v3 state with a set of {metaKey: [value, ts]} entries for merge tests.
// e.g. mkState(app, { "sel:poster-1": [true, 100], "note:poster-1": ["hi", 50] })
export function mkState(app, entries = {}) {
  const s = app.freshState();
  for (const [key, [val, ts]] of Object.entries(entries)) {
    s.meta[key] = ts;
    if (ts > s.updatedAt) s.updatedAt = ts;
    const [ns, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
    if (ns === "sel") s.selected[id] = val;
    else if (ns === "note") s.notes[id] = val;
    else if (ns === "cust") s.custom.push(val);
    else if (ns === "trav") s.travel[id] = val;
    else if (ns === "robot") s.robotPicks = val;
  }
  return s;
}
