#!/bin/bash
# SessionStart hook for Claude Code on the web.
# Prepares the dev/test environment so `npm test` and the Playwright e2e/screenshot
# tests work out of the box. Runs synchronously (the session waits for it).
#
# The app itself has NO build step — this only sets up the *test* tooling:
#   1. npm install (Playwright, the only dependency)
#   2. a Chromium browser for Playwright — with a fallback that works around the
#      web sandbox's egress proxy, which 307-redirects browser downloads to
#      Google Storage and cuts the large transfer mid-stream.
#
# Idempotent and safe to re-run. Browser install is best-effort: if it can't be
# had, the hook still succeeds — the unit tests (`npm test`) need no browser.
set -euo pipefail

# Web/remote only; locally `npx playwright install chromium` just works.
if [ "${CLAUDE_CODE_REMOTE:-}" != "true" ]; then
  exit 0
fi

cd "${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel)}"

# The agent proxy re-terminates TLS; tools must trust its CA bundle. Export it for
# this script and persist it for the session (npm / node fetch / playwright).
CA="/root/.ccr/ca-bundle.crt"
if [ -f "$CA" ]; then
  export NODE_EXTRA_CA_CERTS="$CA"
  if [ -n "${CLAUDE_ENV_FILE:-}" ]; then
    grep -q NODE_EXTRA_CA_CERTS "$CLAUDE_ENV_FILE" 2>/dev/null \
      || echo "export NODE_EXTRA_CA_CERTS=$CA" >> "$CLAUDE_ENV_FILE"
  fi
fi

echo "[setup] npm install…"
npm install --no-audit --no-fund

# ---------------------------------------------------------------------------
# Playwright Chromium — try the normal install; on failure (proxy cuts the big
# download), mirror the artifacts locally with resumable curl and install from
# there so Playwright still does its own extraction/placement.
# ---------------------------------------------------------------------------
install_browser_via_mirror() {
  command -v python3 >/dev/null 2>&1 || { echo "[setup] python3 missing; cannot mirror"; return 1; }
  local mirror port pid manifest tmp
  mirror="$(mktemp -d)"; port=8099; manifest="$(mktemp)"; tmp="$(mktemp)"; pid=""
  # One cleanup path for every exit (success, failure, or set -e): stop the mirror
  # server and remove all temp files/dirs.
  trap 'kill "${pid:-}" 2>/dev/null || true; rm -rf "$mirror" "$manifest" "$tmp"' RETURN

  echo "[setup] mirroring browser artifacts (resumable)…"
  # Parse `--dry-run` into a manifest: one line per artifact, TAB-separated as
  #   <primary-path>\t<source-url-1>\t<source-url-2>...   (primary + fallbacks).
  # `python3 -c` (not a heredoc) so the piped dry-run output reaches sys.stdin.
  npx playwright install --dry-run chromium 2>/dev/null | python3 -c '
import sys, urllib.parse
prim=None; urls=[]
def flush():
    if prim and urls: print(urllib.parse.urlparse(prim).path+"\t"+"\t".join(urls))
for line in sys.stdin:
    s=line.strip()
    if s.startswith("Download url:"): flush(); prim=s.split(":",1)[1].strip(); urls=[prim]
    elif s.startswith("Download fallback"): urls.append(s.split(":",1)[1].strip())
flush()
' > "$manifest" || return 1
  [ -s "$manifest" ] || { echo "[setup]   empty manifest"; return 1; }

  local ppath rest tmp ok url final p nohost
  tmp="$(mktemp)"
  while IFS=$'\t' read -r ppath rest; do
    [ -n "$ppath" ] || continue
    ok=0
    # Download the artifact's bytes once, trying each candidate source URL.
    for url in $rest; do
      : > "$tmp"   # fresh start per URL so `-C -` only ever resumes THIS artifact
      final="$(curl -sIL --connect-timeout 20 ${CA:+--cacert "$CA"} -o /dev/null -w '%{url_effective}' "$url" 2>/dev/null || echo "$url")"
      [ -n "$final" ] || final="$url"
      for _ in $(seq 1 60); do
        curl -s -C - -L --connect-timeout 20 ${CA:+--cacert "$CA"} -o "$tmp" "$final" || true
        if unzip -tq "$tmp" >/dev/null 2>&1; then ok=1; break; fi
      done
      [ "$ok" = 1 ] && break
    done
    [ "$ok" = 1 ] || { echo "[setup]   FAILED ${ppath##*/}"; rm -rf "$mirror" "$tmp"; return 1; }
    # Place the same bytes at EVERY candidate path — Playwright picks a different
    # path per artifact when DOWNLOAD_HOST is set (e.g. ffmpeg uses a fallback path).
    for url in $rest; do
      nohost="${url#*://}"; p="$mirror/${nohost#*/}"
      mkdir -p "$(dirname "$p")"; cp -f "$tmp" "$p"
    done
    echo "[setup]   ok ${ppath##*/}"
  done < "$manifest"
  rm -f "$tmp"

  python3 -m http.server "$port" --directory "$mirror" >/dev/null 2>&1 &
  pid=$!
  trap 'kill "$pid" 2>/dev/null || true; rm -rf "$mirror"' RETURN
  sleep 1
  PLAYWRIGHT_DOWNLOAD_HOST="http://127.0.0.1:$port" npx playwright install chromium
}

echo "[setup] installing Playwright Chromium…"
if npx playwright install chromium >/dev/null 2>&1; then
  echo "[setup] Chromium ready."
elif install_browser_via_mirror; then
  echo "[setup] Chromium ready (via local mirror)."
else
  echo "[setup] WARNING: Chromium not installed — unit tests still work; for e2e run"
  echo "[setup]          'NODE_EXTRA_CA_CERTS=$CA npx playwright install chromium'."
fi

echo "[setup] done."
