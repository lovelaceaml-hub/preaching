#!/bin/bash
# Install the private Preaching Companion as an always-on, loopback-only
# LaunchAgent and expose only its dedicated port through Tailscale Serve.
set -euo pipefail

PROJECT="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="$PROJECT/data"
RUNTIME_ENV="$DATA_DIR/private-pilot.runtime.env"
AGENTS_DIR="$HOME/Library/LaunchAgents"
LABEL="com.anthony.preaching-companion"
PLIST="$AGENTS_DIR/$LABEL.plist"
GUI_DOMAIN="gui/$(id -u)"
LOCAL_ORIGIN="http://127.0.0.1:3012"
TAILSCALE_PORT="10000"
PILOT_AGE_GROUP_ID="age_11111111111111111111111111111111"

log() {
  printf '[Preaching Companion] %s\n' "$*"
}

fail() {
  printf '[Preaching Companion] ERROR: %s\n' "$*" >&2
  exit 1
}

discover_node() {
  local nvm_root="${NVM_DIR:-$HOME/.nvm}/versions/node"
  local candidate=""

  if [ -d "$nvm_root" ]; then
    candidate="$(
      find "$nvm_root" -path '*/bin/node' -type f -perm -111 -print 2>/dev/null |
        sort -V |
        tail -1
    )"
  fi

  if [ -z "$candidate" ]; then
    candidate="$(command -v node 2>/dev/null || true)"
  fi

  [ -n "$candidate" ] && [ -x "$candidate" ] ||
    fail "Could not find an absolute Node.js executable."
  case "$candidate" in
    /*) ;;
    *) fail "Node.js did not resolve to an absolute path." ;;
  esac
  printf '%s' "$candidate"
}

discover_tailscale() {
  local candidate="${TAILSCALE_BIN:-}"
  if [ -z "$candidate" ] && [ -x "$HOME/.local/bin/tailscale" ]; then
    candidate="$HOME/.local/bin/tailscale"
  fi
  if [ -z "$candidate" ]; then
    candidate="$(command -v tailscale 2>/dev/null || true)"
  fi
  [ -n "$candidate" ] && [ -x "$candidate" ] ||
    fail "Tailscale is required for private iPhone access."
  case "$candidate" in
    /*) ;;
    *) fail "Tailscale did not resolve to an absolute path." ;;
  esac
  printf '%s' "$candidate"
}

read_runtime_value() {
  local key="$1"
  [ -f "$RUNTIME_ENV" ] || return 0
  awk -v key="$key" '
    index($0, key "=") == 1 {
      print substr($0, length(key) + 2)
      exit
    }
  ' "$RUNTIME_ENV"
}

random_hex() {
  "$NODE_BIN" -e \
    'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex"))'
}

random_base64() {
  "$NODE_BIN" -e \
    'process.stdout.write(require("node:crypto").randomBytes(32).toString("base64"))'
}

assert_safe_env_value() {
  local name="$1"
  local value="$2"
  [ -n "$value" ] || fail "$name cannot be empty."
  case "$value" in
    *$'\n'*|*$'\r'*) fail "$name contains an invalid line break." ;;
  esac
}

wait_for_url() {
  local url="$1"
  local attempts="$2"
  local count=0
  until curl -fsS --max-time 5 "$url" >/dev/null 2>&1; do
    count=$((count + 1))
    if [ "$count" -ge "$attempts" ]; then
      return 1
    fi
    sleep 1
  done
}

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

assert_private_serve_mapping() {
  SERVE_JSON="$1" EXPECTED_HOST="$2" "$NODE_BIN" <<'NODE'
const config = JSON.parse(process.env.SERVE_JSON);
const host = process.env.EXPECTED_HOST;
if (config.TCP?.["10000"]?.HTTPS !== true) {
  throw new Error("Tailscale HTTPS port 10000 is not enabled.");
}
const handler = config.Web?.[`${host}:10000`]?.Handlers?.["/"];
if (handler?.Proxy !== "http://127.0.0.1:3012") {
  throw new Error("Tailscale port 10000 is not mapped to the loopback pilot.");
}
NODE
}

assert_private_serve_port_available() {
  SERVE_JSON="$1" EXPECTED_HOST="$2" "$NODE_BIN" <<'NODE'
const config = JSON.parse(process.env.SERVE_JSON);
const host = process.env.EXPECTED_HOST;
const tcp = config.TCP?.["10000"];
const webEntries = Object.entries(config.Web || {})
  .filter(([key]) => key.endsWith(":10000"));

if (tcp === undefined && webEntries.length === 0) {
  process.exit(0);
}

const tcpIsCompanion = tcp?.HTTPS === true &&
  Object.keys(tcp).every((key) => key === "HTTPS");
const expectedKey = `${host}:10000`;
const expectedEntry = webEntries.find(([key]) => key === expectedKey);
const handlers = expectedEntry?.[1]?.Handlers || {};
const root = handlers["/"];
const webIsCompanion = webEntries.length === 1 &&
  Object.keys(handlers).length === 1 &&
  root?.Proxy === "http://127.0.0.1:3012" &&
  Object.keys(root).every((key) => key === "Proxy");

if (!tcpIsCompanion || !webIsCompanion) {
  throw new Error(
    "Tailscale Serve port 10000 already belongs to another service; it was left untouched.",
  );
}
NODE
}

NODE_BIN="$(discover_node)"
NODE_DIR="$(dirname "$NODE_BIN")"
NODE_MAJOR="$("$NODE_BIN" --version | sed -E 's/^v([0-9]+).*/\1/')"
[ "$NODE_MAJOR" -ge 20 ] ||
  fail "Node.js 20 or newer is required; found $("$NODE_BIN" --version)."
log "Using supervised Node.js $("$NODE_BIN" --version) from the nvm-compatible absolute path."

TAILSCALE_BIN="$(discover_tailscale)"
TAILSCALE_STATUS="$("$TAILSCALE_BIN" status --json)"
TAILSCALE_HOST="$(
  printf '%s' "$TAILSCALE_STATUS" |
    "$NODE_BIN" -e '
      let input = "";
      process.stdin.on("data", (chunk) => { input += chunk; });
      process.stdin.on("end", () => {
        const status = JSON.parse(input);
        process.stdout.write(String(status.Self?.DNSName || "").replace(/\.$/, ""));
      });
    '
)"
TAILSCALE_LOGIN="$(
  printf '%s' "$TAILSCALE_STATUS" |
    "$NODE_BIN" -e '
      let input = "";
      process.stdin.on("data", (chunk) => { input += chunk; });
      process.stdin.on("end", () => {
        const status = JSON.parse(input);
        const user = status.User?.[String(status.Self?.UserID)] || {};
        process.stdout.write(String(user.LoginName || ""));
      });
    '
)"
assert_safe_env_value "Tailscale host" "$TAILSCALE_HOST"
assert_safe_env_value "Tailscale login" "$TAILSCALE_LOGIN"
case "$TAILSCALE_HOST" in
  *.ts.net) ;;
  *) fail "Tailscale did not report a private .ts.net hostname." ;;
esac

if [ -n "${PREACHING_PRIVATE_PILOT_TAILSCALE_HOST:-}" ] &&
  [ "$PREACHING_PRIVATE_PILOT_TAILSCALE_HOST" != "$TAILSCALE_HOST" ]; then
  fail "The requested Tailscale hostname does not match this Mac."
fi
if [ -n "${PREACHING_PRIVATE_PILOT_TAILSCALE_LOGIN:-}" ] &&
  [ "$PREACHING_PRIVATE_PILOT_TAILSCALE_LOGIN" != "$TAILSCALE_LOGIN" ]; then
  fail "The requested Tailscale login does not match the signed-in owner."
fi

mkdir -p "$DATA_DIR" "$AGENTS_DIR"
chmod 700 "$DATA_DIR"
umask 077

MINISTRY_KEY="$(read_runtime_value PARTNER_MINISTRY_ENCRYPTION_KEY_V1)"
ADMIN_PASSCODE="$(read_runtime_value ADMIN_PASSCODE)"
RECIPIENT_HASH_KEY="$(read_runtime_value PARTNER_RECIPIENT_HASH_KEY)"
RATE_LIMIT_KEY="$(read_runtime_value PARTNER_RATE_LIMIT_KEY)"
PIN_PEPPER="$(read_runtime_value PARTNER_PIN_PEPPER)"
[ -n "$MINISTRY_KEY" ] || MINISTRY_KEY="$(random_base64)"
[ -n "$ADMIN_PASSCODE" ] || ADMIN_PASSCODE="$(random_hex)"
[ -n "$RECIPIENT_HASH_KEY" ] || RECIPIENT_HASH_KEY="$(random_hex)"
[ -n "$RATE_LIMIT_KEY" ] || RATE_LIMIT_KEY="$(random_hex)"
[ -n "$PIN_PEPPER" ] || PIN_PEPPER="$(random_hex)"

RUNTIME_ENV_TEMP="$RUNTIME_ENV.tmp.$$"
trap 'rm -f "$RUNTIME_ENV_TEMP"' EXIT
{
  printf 'NODE_ENV=production\n'
  printf 'NEXT_TELEMETRY_DISABLED=1\n'
  printf 'DATABASE_URL=\n'
  printf 'VERCEL=\n'
  printf 'VERCEL_ENV=\n'
  printf 'SQLITE_PATH=%q\n' "$DATA_DIR/private-pilot.sqlite"
  printf 'ADMIN_PASSCODE=%q\n' "$ADMIN_PASSCODE"
  printf 'PARTNER_RECIPIENT_HASH_KEY=%q\n' "$RECIPIENT_HASH_KEY"
  printf 'PARTNER_RATE_LIMIT_KEY=%q\n' "$RATE_LIMIT_KEY"
  printf 'PARTNER_PIN_PEPPER=%q\n' "$PIN_PEPPER"
  printf 'PARTNER_MINISTRY_ENCRYPTION_KEY_V1=%q\n' "$MINISTRY_KEY"
  printf 'PREACHING_PRIVATE_PILOT_AUTO_ADMIN=true\n'
  printf 'PREACHING_COMPANION_ENABLED=true\n'
  printf 'PREACHING_COMPANION_PILOT_AGE_GROUP_ID=%q\n' "$PILOT_AGE_GROUP_ID"
  printf 'PREACHING_PRIVATE_PILOT_PORT=3012\n'
  printf 'PREACHING_PRIVATE_PILOT_TAILSCALE_HOST=%q\n' "$TAILSCALE_HOST"
  printf 'PREACHING_PRIVATE_PILOT_TAILSCALE_LOGIN=%q\n' "$TAILSCALE_LOGIN"
  printf 'NEXT_PUBLIC_APP_URL=%q\n' "https://$TAILSCALE_HOST:$TAILSCALE_PORT"
  printf 'PARTNER_WEBAUTHN_ORIGIN=%q\n' "https://$TAILSCALE_HOST:$TAILSCALE_PORT"
  printf 'PARTNER_WEBAUTHN_RP_ID=%q\n' "$TAILSCALE_HOST"
} >"$RUNTIME_ENV_TEMP"
chmod 600 "$RUNTIME_ENV_TEMP"
mv "$RUNTIME_ENV_TEMP" "$RUNTIME_ENV"
chmod 600 "$RUNTIME_ENV"
trap - EXIT
log "Stored the private runtime identity and keys in the gitignored data folder (mode 600)."

NPM_BIN="$NODE_DIR/npm"
if [ ! -x "$PROJECT/node_modules/next/dist/bin/next" ]; then
  [ -x "$NPM_BIN" ] || fail "npm was not found beside the selected Node.js binary."
  log "Installing locked dependencies."
  PATH="$NODE_DIR:/usr/bin:/bin:/usr/sbin:/sbin" \
    npm_config_cache="${TMPDIR:-/tmp}/preaching-companion-npm-cache" \
    "$NPM_BIN" ci
fi

log "Building the production app."
set -a
# The runtime file is generated above from validated values and is owner-only.
# shellcheck disable=SC1090
. "$RUNTIME_ENV"
set +a
"$NODE_BIN" "$PROJECT/node_modules/next/dist/bin/next" build

PLIST_TEMP="$PLIST.tmp.$$"
trap 'rm -f "$PLIST_TEMP"' EXIT
sed \
  -e "s|__NODE__|$NODE_BIN|g" \
  -e "s|__PROJECT__|$PROJECT|g" \
  -e "s|__ENV__|$RUNTIME_ENV|g" \
  "$PROJECT/setup/$LABEL.plist.template" >"$PLIST_TEMP"
plutil -lint "$PLIST_TEMP" >/dev/null ||
  fail "The rendered LaunchAgent configuration is invalid."
mv "$PLIST_TEMP" "$PLIST"
chmod 600 "$PLIST"
trap - EXIT

log "Starting the loopback-only supervised service."
launchctl bootout "$GUI_DOMAIN/$LABEL" 2>/dev/null || true

EXISTING_PIDS="$(lsof -tiTCP:3012 -sTCP:LISTEN 2>/dev/null || true)"
for existing_pid in $EXISTING_PIDS; do
  existing_cwd="$(
    lsof -a -p "$existing_pid" -d cwd -Fn 2>/dev/null |
      sed -n 's/^n//p' |
      head -1
  )"
  if [ "$existing_cwd" != "$PROJECT" ]; then
    fail "Port 3012 is already used by another app; it was left untouched."
  fi
  existing_command="$(ps -p "$existing_pid" -o command= 2>/dev/null || true)"
  existing_parent_pid="$(
    ps -p "$existing_pid" -o ppid= 2>/dev/null |
      tr -d ' '
  )"
  existing_parent_command="$(
    ps -p "$existing_parent_pid" -o command= 2>/dev/null || true
  )"
  case "$existing_command" in
    "next-server "*|"next-server") ;;
    *) fail "Port 3012 is not served by the supervised Companion; it was left untouched." ;;
  esac
  case "$existing_parent_command" in
    *"$PROJECT/scripts/start-private-pilot.mjs"*) ;;
    *) fail "Port 3012 has an unexpected parent process; it was left untouched." ;;
  esac
  kill "$existing_pid"
done

for unused in $(seq 1 10); do
  if ! lsof -tiTCP:3012 -sTCP:LISTEN >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
if lsof -tiTCP:3012 -sTCP:LISTEN >/dev/null 2>&1; then
  fail "The previous pilot process did not release port 3012."
fi

LOADED=0
for unused in $(seq 1 10); do
  if launchctl bootstrap "$GUI_DOMAIN" "$PLIST" 2>/dev/null; then
    LOADED=1
    break
  fi
  sleep 1
done
if [ "$LOADED" -ne 1 ]; then
  launchctl bootstrap "$GUI_DOMAIN" "$PLIST" ||
    fail "macOS would not load the private Companion LaunchAgent."
fi
launchctl kickstart "$GUI_DOMAIN/$LABEL" 2>/dev/null || true

wait_for_url "$LOCAL_ORIGIN/partner" 90 ||
  fail "The local app did not answer. Check $DATA_DIR/private-pilot.stderr.log."
wait_for_url "$LOCAL_ORIGIN/api/partner/me" 30 ||
  fail "The local automatic pilot identity did not answer."
find "$DATA_DIR" -maxdepth 1 -type f -name 'private-pilot.sqlite*' \
  -exec chmod 600 {} +
log "Verified the local app and automatic pilot identity."

if ! SERVE_BEFORE="$("$TAILSCALE_BIN" serve status --json 2>/dev/null)"; then
  fail "Tailscale Serve status could not be verified; port 10000 was left untouched."
fi
assert_private_serve_port_available "$SERVE_BEFORE" "$TAILSCALE_HOST"
"$TAILSCALE_BIN" serve --bg --https="$TAILSCALE_PORT" "$LOCAL_ORIGIN"
SERVE_AFTER="$("$TAILSCALE_BIN" serve status --json)"
assert_protected_tailscale_ports_unchanged "$SERVE_BEFORE" "$SERVE_AFTER"
assert_private_serve_mapping "$SERVE_AFTER" "$TAILSCALE_HOST"

TAILNET_ORIGIN="https://$TAILSCALE_HOST:$TAILSCALE_PORT"
wait_for_url "$TAILNET_ORIGIN/partner" 30 ||
  fail "Tailscale Serve is configured, but the private HTTPS page did not answer."
wait_for_url "$TAILNET_ORIGIN/api/partner/me" 30 ||
  fail "The exact Tailscale identity was not accepted by the private pilot."
log "Verified private tailnet HTTPS without changing ports 443 or 8443."
log "Installed. On Anthony's Tailscale-connected iPhone, open $TAILNET_ORIGIN/partner."
