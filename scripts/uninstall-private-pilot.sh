#!/bin/bash
# Stop only the private Preaching Companion service and its dedicated
# Tailscale Serve port. Preserve its runtime environment, database, and logs.
set -euo pipefail

PROJECT="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="$PROJECT/data"
RUNTIME_ENV="$DATA_DIR/private-pilot.runtime.env"
AGENTS_DIR="$HOME/Library/LaunchAgents"
LABEL="com.anthony.preaching-companion"
PLIST="$AGENTS_DIR/$LABEL.plist"
GUI_DOMAIN="gui/$(id -u)"
TAILSCALE_PORT="10000"

log() {
  printf '[Preaching Companion] %s\n' "$*"
}

fail() {
  printf '[Preaching Companion] ERROR: %s\n' "$*" >&2
  exit 1
}

NODE_BIN=""
NVM_ROOT="${NVM_DIR:-$HOME/.nvm}/versions/node"
if [ -d "$NVM_ROOT" ]; then
  NODE_BIN="$(
    find "$NVM_ROOT" -path '*/bin/node' -type f -perm -111 -print 2>/dev/null |
      sort -V |
      tail -1
  )"
fi
if [ -z "$NODE_BIN" ]; then
  NODE_BIN="$(command -v node 2>/dev/null || true)"
fi
[ -n "$NODE_BIN" ] && [ -x "$NODE_BIN" ] ||
  fail "Node.js is required to verify the remaining private services."

TAILSCALE_BIN="${TAILSCALE_BIN:-}"
if [ -z "$TAILSCALE_BIN" ] && [ -x "$HOME/.local/bin/tailscale" ]; then
  TAILSCALE_BIN="$HOME/.local/bin/tailscale"
fi
if [ -z "$TAILSCALE_BIN" ]; then
  TAILSCALE_BIN="$(command -v tailscale 2>/dev/null || true)"
fi
[ -n "$TAILSCALE_BIN" ] && [ -x "$TAILSCALE_BIN" ] ||
  fail "Tailscale is required to remove only port 10000 safely."

assert_protected_tailscale_ports_unchanged() {
  BEFORE_SERVE_JSON="$1" AFTER_SERVE_JSON="$2" "$NODE_BIN" <<'NODE'
const before = JSON.parse(process.env.BEFORE_SERVE_JSON);
const after = JSON.parse(process.env.AFTER_SERVE_JSON);

function snapshot(config, port) {
  const web = Object.fromEntries(
    Object.entries(config.Web || {})
      .filter(([key]) => key.endsWith(`:${port}`))
      .sort(([left], [right]) => left.localeCompare(right)),
  );
  return JSON.stringify({ tcp: config.TCP?.[port] ?? null, web });
}

for (const port of ["443", "8443"]) {
  if (snapshot(before, port) !== snapshot(after, port)) {
    throw new Error(`Tailscale Serve port ${port} changed unexpectedly.`);
  }
}
NODE
}

has_private_port() {
  SERVE_JSON="$1" "$NODE_BIN" <<'NODE'
const config = JSON.parse(process.env.SERVE_JSON);
const hasTcp = Object.hasOwn(config.TCP || {}, "10000");
const hasWeb = Object.keys(config.Web || {}).some((key) => key.endsWith(":10000"));
process.exit(hasTcp || hasWeb ? 0 : 1);
NODE
}

private_serve_mapping_owned() {
  SERVE_JSON="$1" EXPECTED_HOST="$2" "$NODE_BIN" <<'NODE'
const config = JSON.parse(process.env.SERVE_JSON);
const host = process.env.EXPECTED_HOST;
const tcp = config.TCP?.["10000"];
const webEntries = Object.entries(config.Web || {})
  .filter(([key]) => key.endsWith(":10000"));
const expectedEntry = webEntries.find(([key]) => key === `${host}:10000`);
const handlers = expectedEntry?.[1]?.Handlers || {};
const root = handlers["/"];
const owned = tcp?.HTTPS === true &&
  Object.keys(tcp).every((key) => key === "HTTPS") &&
  webEntries.length === 1 &&
  Object.keys(handlers).length === 1 &&
  root?.Proxy === "http://127.0.0.1:3012" &&
  Object.keys(root).every((key) => key === "Proxy");
process.exit(owned ? 0 : 1);
NODE
}

if ! SERVE_BEFORE="$("$TAILSCALE_BIN" serve status --json 2>/dev/null)"; then
  fail "Tailscale Serve status could not be verified; Companion was left installed."
fi
TAILSCALE_HOST="$(
  awk '
    index($0, "PREACHING_PRIVATE_PILOT_TAILSCALE_HOST=") == 1 {
      print substr($0, length("PREACHING_PRIVATE_PILOT_TAILSCALE_HOST=") + 1)
      exit
    }
  ' "$RUNTIME_ENV" 2>/dev/null || true
)"

PORT_STATE="absent"
if has_private_port "$SERVE_BEFORE"; then
  [ -n "$TAILSCALE_HOST" ] ||
    fail "Tailscale Serve port 10000 exists, but Companion ownership cannot be verified."
  case "$TAILSCALE_HOST" in
    *.ts.net) ;;
    *) fail "The saved Companion Tailscale hostname is invalid; port 10000 was left untouched." ;;
  esac
  private_serve_mapping_owned "$SERVE_BEFORE" "$TAILSCALE_HOST" ||
    fail "Tailscale Serve port 10000 belongs to another service; it was left untouched."
  PORT_STATE="owned"
fi

log "Stopping only the Preaching Companion LaunchAgent."
launchctl bootout "$GUI_DOMAIN/$LABEL" 2>/dev/null || true

if [ -f "$PLIST" ]; then
  ARCHIVE_DIR="$DATA_DIR/uninstalled"
  mkdir -p "$ARCHIVE_DIR"
  chmod 700 "$ARCHIVE_DIR"
  ARCHIVED_PLIST="$ARCHIVE_DIR/$LABEL.$(date +%Y%m%d-%H%M%S).$$.plist"
  mv "$PLIST" "$ARCHIVED_PLIST"
  chmod 600 "$ARCHIVED_PLIST"
  log "Archived the LaunchAgent configuration under the gitignored data folder."
else
  log "The LaunchAgent configuration was already absent."
fi

if [ "$PORT_STATE" = "owned" ]; then
  "$TAILSCALE_BIN" serve --https="$TAILSCALE_PORT" off
  log "Removed Companion's verified Tailscale Serve port 10000."
else
  log "Tailscale Serve port 10000 was already absent."
fi

if ! SERVE_AFTER="$("$TAILSCALE_BIN" serve status --json 2>/dev/null)"; then
  fail "Tailscale Serve could not be verified after removing Companion's mapping."
fi
assert_protected_tailscale_ports_unchanged "$SERVE_BEFORE" "$SERVE_AFTER"
if has_private_port "$SERVE_AFTER"; then
  fail "Tailscale Serve port 10000 is still configured."
fi

log "Uninstalled. The private database, runtime keys, logs, and ports 443/8443 remain untouched."
