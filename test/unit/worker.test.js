// Unit tests for the Cloudflare Worker sync API (src/index.js).
// Runs the real fetch handler against an in-memory KV stub — no wrangler, no network.
import { test } from "node:test";
import assert from "node:assert/strict";
import worker from "../../src/index.js";

// Minimal Workers-KV stand-in.
function kv() {
  const m = new Map();
  return { async get(k) { return m.has(k) ? m.get(k) : null; },
           async put(k, v) { m.set(k, v); }, _map: m };
}
const env = (over = {}) => ({ CONF_NS: "test", AGENDA_KV: kv(), ...over });

const req = (method, { pass, body } = {}) => {
  const headers = {};
  if (pass !== undefined) headers["X-Passcode"] = pass;
  if (body !== undefined) headers["content-type"] = "application/json";
  return new Request("https://x.dev/api/state", {
    method, headers, body: body === undefined ? undefined : JSON.stringify(body),
  });
};
const PASS = "super-secret-passcode";

test("GET without a KV binding → 501", async () => {
  const r = await worker.fetch(req("GET", { pass: PASS }), { CONF_NS: "test" });
  assert.equal(r.status, 501);
});

test("GET with too-short passcode → 400", async () => {
  const r = await worker.fetch(req("GET", { pass: "abc" }), env());
  assert.equal(r.status, 400);
});

test("GET on an empty bucket → 204", async () => {
  const r = await worker.fetch(req("GET", { pass: PASS }), env());
  assert.equal(r.status, 204);
});

test("PUT then GET round-trips the state and preserves updatedAt", async () => {
  const e = env();
  const state = { v: 3, selected: { "poster-1": true }, meta: { "sel:poster-1": 123 } };
  const put = await worker.fetch(req("PUT", { pass: PASS, body: { state, updatedAt: 123 } }), e);
  assert.equal(put.status, 200);
  assert.equal((await put.json()).ok, true);

  const got = await worker.fetch(req("GET", { pass: PASS }), e);
  assert.equal(got.status, 200);
  const data = await got.json();
  assert.deepEqual(data.state, state);
  assert.equal(data.updatedAt, 123);
});

test("PUT without a state field → 400", async () => {
  const r = await worker.fetch(req("PUT", { pass: PASS, body: { updatedAt: 1 } }), env());
  assert.equal(r.status, 400);
});

test("PUT with invalid JSON body → 400", async () => {
  const bad = new Request("https://x.dev/api/state", {
    method: "PUT", headers: { "X-Passcode": PASS, "content-type": "application/json" },
    body: "{not json",
  });
  assert.equal((await worker.fetch(bad, env())).status, 400);
});

test("each passcode is its own private bucket (isolation)", async () => {
  const e = env();
  await worker.fetch(req("PUT", { pass: PASS, body: { state: { v: 3, tag: "mine" } } }), e);
  const other = await worker.fetch(req("GET", { pass: "a-different-passcode" }), e);
  assert.equal(other.status, 204, "a different passcode sees an empty bucket");
});

test("unsupported method on /api/state → 405", async () => {
  const r = await worker.fetch(req("DELETE", { pass: PASS }), env());
  assert.equal(r.status, 405);
});

test("unknown path → 404", async () => {
  const r = await worker.fetch(new Request("https://x.dev/nope"), env());
  assert.equal(r.status, 404);
});
