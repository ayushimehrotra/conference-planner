// Functional test for the privileged Robot Picks tab — loads the real app.js in a
// stubbed vm context (no DOM), drives import/star/agenda, asserts behavior.
// Run: node triage/scripts/test_robot_tab.js
const fs = require("fs"), vm = require("vm"), path = require("path"), assert = require("assert");

const ROOT = path.resolve(__dirname, "../..");
let src = fs.readFileSync(path.join(ROOT, "public/app.js"), "utf8");
src = src.replace(/\nboot\(\);\s*$/, "\n"); // don't auto-run boot
src += `\nglobalThis.__t = {
  get state(){return state}, set state(v){state=v},
  get view(){return view}, set view(v){view=v},
  mergeState, robotPicks, updateRobotTab, renderRobot, toggleStar, agendaEntries, render, loadData,
};`;

// --- DOM / env stubs ---
const nodes = {};
function fakeNode(id) {
  return nodes[id] || (nodes[id] = {
    id, hidden: false, innerHTML: "", value: "", dataset: {}, className: "",
    classList: { _s: new Set(), add(c){this._s.add(c)}, remove(c){this._s.delete(c)},
      toggle(c,f){f?this._s.add(c):this._s.delete(c)}, contains(c){return this._s.has(c)} },
    addEventListener() {}, focus() {}, setSelectionRange() {},
  });
}
const store = {};
const document = {
  getElementById: (id) => fakeNode(id),
  querySelectorAll: () => [], querySelector: () => null,
  addEventListener() {}, createElement: () => ({ click() {}, style:{}, setAttribute(){} }),
  get activeElement() { return null; },
};
// minimal data the app fetches
const SCHED = { days: [{ date: "2026-06-05", label: "Fri Jun 5", weekday: "Friday" }],
  items: [{ id: "session-s1", type: "poster-session", title: "Poster Session 1",
            date: "2026-06-05", start: "10:00", end: "11:30", room: "Hall A" }] };
const POS = [{ id: "poster-40521", title: "MADrive", url: "u1", sessionId: "session-s1", date: "2026-06-05" }];
const ctx = {
  document, window: { addEventListener() {} },
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } },
  fetch: (u) => Promise.resolve({ ok: true, status: 200,
    json: () => Promise.resolve(u.includes("schedule") ? SCHED : POS) }),
  crypto: { subtle: {} }, console, setTimeout, clearTimeout, CSS: { escape: (s) => s },
};
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(src, ctx);
const t = ctx.__t;

(async () => {
  await t.loadData();

  // 1. Tab hidden before any import.
  t.updateRobotTab();
  assert.strictEqual(nodes.robotTab.hidden, true, "tab should be hidden before import");
  assert.strictEqual(t.robotPicks().length, 0, "no picks before import");

  // 2. Import a curated picks file -> unlocks tab, loads picks, stars nothing.
  const payload = { _partialImport: true, robotPicks: [
    { id: "poster-40521", title: "MADrive", url: "u1", score: 88, band: "core",
      reason: "strong topical match", basis: "web", oral: false, track: "main" }] };
  t.mergeState(payload);
  t.updateRobotTab();
  assert.strictEqual(t.robotPicks().length, 1, "picks loaded from import");
  assert.strictEqual(nodes.robotTab.hidden, false, "tab visible after import");
  assert.strictEqual(Object.keys(t.state.selected).length, 0, "import must NOT auto-star");

  // 3. Render the tab -> produces a card with the score and reason.
  t.view = "robot"; t.renderRobot();
  const html = nodes.main.innerHTML;
  assert.ok(html.includes("MADrive") && html.includes("88") && html.includes("strong topical match"),
    "rendered card shows title/score/reason");
  assert.ok(html.includes('data-action="star" data-id="poster-40521"'), "card has a star button");

  // 4. Star a pick -> it lands on the agenda (placed at its session time).
  t.toggleStar("poster-40521");
  assert.strictEqual(t.state.selected["poster-40521"], true, "pick is starred");
  const onAgenda = t.agendaEntries().some((e) => e.id === "poster-40521" && e._kind === "poster");
  assert.ok(onAgenda, "starred pick appears on the agenda at its session time");

  // 5. Clearing picks hides the tab again and bounces off the view.
  delete t.state.robotPicks; t.view = "robot"; t.render();
  assert.strictEqual(nodes.robotTab.hidden, true, "tab hidden after picks cleared");
  assert.strictEqual(t.view, "agenda", "view falls back to agenda when picks gone");

  console.log("ALL ROBOT-TAB TESTS PASSED");
})().catch((e) => { console.error("TEST FAILED:", e.message); process.exit(1); });
