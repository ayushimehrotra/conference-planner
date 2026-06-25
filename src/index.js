// Cloudflare Worker: serves the static planner (via the [assets] binding) and
// the cross-device persistence API at /api/state.
//
// Static assets in ./public are served automatically by the runtime *before*
// this Worker runs, so fetch() here only sees /api/* (and any non-asset path).
//
// Storage: one Workers KV namespace bound as `AGENDA_KV`.
// Auth: a user-chosen passcode. The KV key is `state:<sha256(passcode)>`, so each
// passcode is its own private bucket. Pick a long, unguessable passcode — anyone
// who knows it can read/write that bucket. (Personal planner, not multi-tenant auth.)
//
//   GET  /api/state   header X-Passcode  -> { state, updatedAt } | 204
//   PUT  /api/state   header X-Passcode  body { state, updatedAt } -> { ok, updatedAt }

const enc = new TextEncoder();

// Namespace for the hashed KV keys. Set via wrangler.toml [vars] CONF_NS so the
// same Worker code can host different conferences without their buckets
// colliding. Keep it equal to conference.json / config.js "id".
const ns = (env) => (env && env.CONF_NS) || "conf";

async function keyFor(passcode, env) {
  const buf = await crypto.subtle.digest("SHA-256", enc.encode(ns(env) + ":" + passcode));
  const hex = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return "state:" + hex;
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

const getPasscode = (request) => (request.headers.get("X-Passcode") || "").trim();

async function handleGet(request, env) {
  if (!env.AGENDA_KV) return json({ error: "KV binding AGENDA_KV not configured" }, 501);
  const passcode = getPasscode(request);
  if (passcode.length < 6) return json({ error: "passcode too short" }, 400);
  const raw = await env.AGENDA_KV.get(await keyFor(passcode, env));
  if (!raw) return new Response(null, { status: 204 });
  return new Response(raw, {
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  });
}

async function handlePut(request, env) {
  if (!env.AGENDA_KV) return json({ error: "KV binding AGENDA_KV not configured" }, 501);
  const passcode = getPasscode(request);
  if (passcode.length < 6) return json({ error: "passcode too short" }, 400);
  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "invalid JSON" }, 400);
  }
  if (!body || typeof body !== "object" || !body.state) return json({ error: "missing state" }, 400);
  const updatedAt = body.updatedAt || Date.now();
  const payload = JSON.stringify({ state: body.state, updatedAt });
  if (payload.length > 24 * 1024 * 1024) return json({ error: "state too large" }, 413);
  await env.AGENDA_KV.put(await keyFor(passcode, env), payload);
  return json({ ok: true, updatedAt });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/state") {
      if (request.method === "GET") return handleGet(request, env);
      if (request.method === "PUT") return handlePut(request, env);
      return json({ error: `method ${request.method} not allowed` }, 405);
    }
    // Static assets are served by the runtime before reaching here; anything
    // else that lands here has no matching asset.
    return new Response("Not found", { status: 404 });
  },
};
