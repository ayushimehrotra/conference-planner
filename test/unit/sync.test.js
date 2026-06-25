// Unit tests for the conflict-free sync core (per-key LWW, schema v3).
// See docs/ARCHITECTURE.md for the design these tests pin down.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp, mkState } from "../helpers/loadApp.js";

const app = loadApp();
const sig = (s) => app.stateSig(s);
// app.js runs in a vm realm, so objects it returns have a foreign prototype —
// normalize through JSON before deep-comparing in this realm.
const plain = (o) => JSON.parse(JSON.stringify(o));
const content = (s) => plain({ selected: s.selected, notes: s.notes, custom: s.custom,
  extraLinks: s.extraLinks, removedLinks: s.removedLinks, travel: s.travel });

test("freshState is empty and loses to real data (updatedAt 0)", () => {
  const s = app.freshState();
  assert.equal(s.v, 3);
  assert.equal(s.updatedAt, 0);
  assert.ok(app.isEmptyState(s));
});

test("isEmptyState: a single selection makes it non-empty", () => {
  const s = mkState(app, { "sel:poster-1": [true, 100] });
  assert.equal(app.isEmptyState(s), false);
});

test("isEmptyState: a tombstone-bearing device is NOT empty (keeps its deletes)", () => {
  // unstarring leaves selected[id] = false — that's a delete the device must not lose.
  const s = mkState(app, { "sel:poster-1": [false, 100] });
  assert.equal(app.isEmptyState(s), false);
});

test("ensureV3 upgrades a v2 blob: backfills meta, sets v3, derives updatedAt", () => {
  const v2 = { selected: { "poster-1": true }, notes: { "oral-2": "hi" }, updatedAt: 4242 };
  const s = app.ensureV3(v2);
  assert.equal(s.v, 3);
  assert.equal(s.meta["sel:poster-1"], 4242, "backfills the old updatedAt as the unit ts");
  assert.equal(s.meta["note:oral-2"], 4242);
  assert.equal(s.updatedAt, 4242, "updatedAt becomes max(meta)");
});

test("ensureV3 backfills ts=1 when no updatedAt (beats empty 0, loses to fresh edits)", () => {
  const s = app.ensureV3({ selected: { "poster-1": true } });
  assert.equal(s.meta["sel:poster-1"], 1);
});

test("mergeStates: newer timestamp wins per key", () => {
  const a = mkState(app, { "sel:poster-1": [true, 100] });
  const b = mkState(app, { "sel:poster-1": [false, 200] });
  const m = app.mergeStates(a, b);
  assert.equal(m.selected["poster-1"], false, "ts 200 (unstar) beats ts 100 (star)");
  assert.equal(m.meta["sel:poster-1"], 200);
});

test("mergeStates: a tombstone survives a STALE star push (the resurrection bug)", () => {
  const deleted = mkState(app, { "sel:poster-1": [false, 300] }); // user unstarred at t=300
  const stale = mkState(app, { "sel:poster-1": [true, 100] });    // a tab still holding the old star
  const m = app.mergeStates(stale, deleted);
  assert.equal(m.selected["poster-1"], false, "the newer delete must win, not be resurrected");
});

test("mergeStates: note '' tombstone clears a stale note", () => {
  const cleared = mkState(app, { "note:oral-1": ["", 300] });
  const stale = mkState(app, { "note:oral-1": ["old text", 100] });
  const m = app.mergeStates(stale, cleared);
  assert.equal(m.notes["oral-1"], "");
});

test("mergeStates is commutative (order-independent) — devices converge", () => {
  const a = mkState(app, { "sel:p1": [true, 100], "note:p1": ["x", 150] });
  const b = mkState(app, { "sel:p1": [false, 200], "note:p2": ["y", 120] });
  // Content converges regardless of merge order (the JSON key order may differ,
  // which only ever costs one redundant write — never a wrong value).
  assert.deepEqual(content(app.mergeStates(a, b)), content(app.mergeStates(b, a)));
});

test("mergeStates is idempotent — re-merging the cloud nets no change", () => {
  const a = mkState(app, { "sel:p1": [true, 100] });
  const b = mkState(app, { "sel:p2": [true, 200] });
  const once = app.mergeStates(a, b);
  const twice = app.mergeStates(once, b);
  assert.equal(sig(twice), sig(once));
});

test("mergeStates: exact-ts tie breaks deterministically (same on both devices)", () => {
  const a = mkState(app, { "note:p1": ["aaa", 100] });
  const b = mkState(app, { "note:p1": ["zzz", 100] });
  assert.equal(sig(app.mergeStates(a, b)), sig(app.mergeStates(b, a)));
});

test("mergeStates: travel legs merge independently, newest leg wins", () => {
  const arrive = { date: "2026-06-04", time: "08:00", airport: "DEN", sub: "" };
  const depart = { date: "2026-06-07", time: "19:00", airport: "DEN", sub: "" };
  const a = mkState(app, { "trav:arrive": [arrive, 100] });
  const b = mkState(app, { "trav:depart": [depart, 200] });
  const m = app.mergeStates(a, b);
  assert.deepEqual(plain(m.travel.arrive), arrive);
  assert.deepEqual(plain(m.travel.depart), depart);
});

test("migrateTravel folds a legacy flights[] array into travel", () => {
  const s = {
    selected: {},
    flights: [
      { id: "flight-in", date: "2026-06-04", start: "08:35", room: "DEN", sub: "SFO→DEN" },
      { id: "flight-out", date: "2026-06-07", start: "19:24", room: "DEN", sub: "DEN→SFO" },
    ],
  };
  app.migrateTravel(s);
  assert.equal(s.travel.arrive.date, "2026-06-04");
  assert.equal(s.travel.arrive.time, "08:35");
  assert.equal(s.travel.depart.airport, "DEN");
  assert.equal(s.flights, undefined, "legacy field removed");
});

test("normalize brings an arbitrary backup blob up to a valid v3 state", () => {
  const s = app.normalize({ selected: { "poster-9": true } });
  assert.equal(s.v, 3);
  assert.ok(s.meta && s.custom && s.travel);
});
