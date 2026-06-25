// Minimal zero-dependency server for the e2e/screenshot tests.
//
// Serves the real static site from ../../public, but swaps /data/*.json for the
// small deterministic fixtures in ./fixtures, and implements an in-memory
// /api/state (the same GET/PUT contract as the Cloudflare Worker) so sync works
// in tests without KV. Not for production — it's a test fixture.
import http from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { dirname, join, extname, normalize } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const PUBLIC = join(HERE, "..", "..", "public");
const FIXTURES = join(HERE, "fixtures");
const PORT = Number(process.env.PORT) || 5173;

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml", ".ico": "image/x-icon",
};

// In-memory KV: passcode → JSON string. Mirrors the Worker's /api/state.
const buckets = new Map();
const readBody = (req) => new Promise((res) => {
  let b = ""; req.on("data", (c) => (b += c)); req.on("end", () => res(b));
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const send = (status, body, type = "application/json") =>
    res.writeHead(status, { "content-type": type, "cache-control": "no-store" }).end(body);

  // --- sync API (matches src/index.js) ---
  if (url.pathname === "/api/state") {
    const pass = (req.headers["x-passcode"] || "").trim();
    if (pass.length < 6) return send(400, JSON.stringify({ error: "passcode too short" }));
    if (req.method === "GET") {
      const raw = buckets.get(pass);
      return raw ? send(200, raw) : res.writeHead(204).end();
    }
    if (req.method === "PUT") {
      let body; try { body = JSON.parse(await readBody(req)); } catch { return send(400, "{}"); }
      if (!body || !body.state) return send(400, JSON.stringify({ error: "missing state" }));
      const updatedAt = body.updatedAt || Date.now();
      buckets.set(pass, JSON.stringify({ state: body.state, updatedAt }));
      return send(200, JSON.stringify({ ok: true, updatedAt }));
    }
    return send(405, JSON.stringify({ error: "method not allowed" }));
  }

  // --- static + fixtures ---
  let pathname = url.pathname === "/" ? "/index.html" : url.pathname;
  let file;
  if (pathname === "/data/schedule.json") file = join(FIXTURES, "schedule.json");
  else if (pathname === "/data/posters.json") file = join(FIXTURES, "posters.json");
  else {
    const safe = normalize(pathname).replace(/^(\.\.[/\\])+/, "");
    file = join(PUBLIC, safe);
  }
  try {
    const buf = await readFile(file);
    send(200, buf, TYPES[extname(file)] || "application/octet-stream");
  } catch {
    send(404, "Not found", "text/plain");
  }
});

server.listen(PORT, () => console.log(`test server on http://localhost:${PORT}`));
