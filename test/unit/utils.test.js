// Unit tests for the pure presentation/util helpers in app.js.
import { test } from "node:test";
import assert from "node:assert/strict";
import { loadApp } from "../helpers/loadApp.js";

const app = loadApp();

test("fmtTime: 24h → friendly am/pm", () => {
  assert.equal(app.fmtTime("09:00"), "9a");
  assert.equal(app.fmtTime("09:15"), "9:15a");
  assert.equal(app.fmtTime("13:30"), "1:30p");
  assert.equal(app.fmtTime("00:00"), "12a", "midnight is 12a");
  assert.equal(app.fmtTime("12:00"), "12p", "noon is 12p");
  assert.equal(app.fmtTime(""), "");
});

test("timeRange: start–end, or just start, or empty", () => {
  assert.equal(app.timeRange("09:00", "10:30"), "9a–10:30a");
  assert.equal(app.timeRange("13:00", ""), "1p");
  assert.equal(app.timeRange("", ""), "");
});

test("esc escapes all five HTML-significant characters", () => {
  assert.equal(app.esc(`<a href="x" & 'y'>`), "&lt;a href=&quot;x&quot; &amp; &#39;y&#39;&gt;");
  assert.equal(app.esc(""), "");
  assert.equal(app.esc(null), "", "nullish → empty string, never throws");
});

test("minutes: HH:MM → minute-of-day; missing sorts last", () => {
  assert.equal(app.minutes("00:00"), 0);
  assert.equal(app.minutes("10:30"), 630);
  assert.equal(app.minutes(""), 9999);
});

test("cmp orders by date, then start time, then poster board number, then title", () => {
  const items = [
    { date: "2026-06-05", start: "09:00", title: "B" },
    { date: "2026-06-04", start: "15:00", title: "Z", _posterNum: 2 },
    { date: "2026-06-04", start: "15:00", title: "A", _posterNum: 1 },
    { date: "2026-06-04", start: "09:00", title: "Keynote" },
  ];
  const order = [...items].sort(app.cmp).map((i) => i.title);
  assert.deepEqual(order, ["Keynote", "A", "Z", "B"]);
});

test("cmp: same slot without board numbers falls back to title", () => {
  const items = [
    { date: "2026-06-04", start: "10:00", title: "Beta" },
    { date: "2026-06-04", start: "10:00", title: "Alpha" },
  ];
  assert.deepEqual([...items].sort(app.cmp).map((i) => i.title), ["Alpha", "Beta"]);
});

test("travel helpers read module state via setState", () => {
  // No travel set → not complete, nothing pinned, nothing flagged out-of-window.
  app.setState(app.freshState());
  assert.equal(app.travelComplete(), false);
  assert.equal(app.flightCards().length, 0);
  assert.equal(app.outsideTravel("2026-06-04", "09:00"), false, "no window ⇒ never flagged");

  // Set a full travel window.
  const s = app.freshState();
  s.travel = {
    arrive: { date: "2026-06-04", time: "10:00", airport: "DEN", sub: "" },
    depart: { date: "2026-06-07", time: "19:00", airport: "DEN", sub: "" },
  };
  app.setState(s);
  assert.equal(app.travelComplete(), true);
  assert.equal(app.flightCards().length, 2, "arrive + depart pinned");

  // Inside the window: fine. Before arrival or after departure: flagged.
  assert.equal(app.outsideTravel("2026-06-05", "12:00"), false);
  assert.equal(app.outsideTravel("2026-06-04", "08:00"), true, "before arrival time");
  assert.equal(app.outsideTravel("2026-06-08", "09:00"), true, "after departure day");
});
