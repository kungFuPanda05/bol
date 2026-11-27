#!/bin/zsh
set -eu

cd "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

fail() {
  print -u2 -- "Bol could not start. $1"
  exit 1
}

command -v node >/dev/null && command -v npm >/dev/null || fail "Install Node.js 22 or newer and reopen this launcher."
node -e 'process.exit(Number(process.versions.node.split(".")[0]) < 22 ? 1 : 0)' || fail "Install Node.js 22 or newer."
command -v docker >/dev/null && docker compose version >/dev/null 2>&1 || fail "Install Docker Desktop with Docker Compose."

if [[ ! -f .env ]]; then
  node --input-type=module -e '
    import { randomBytes } from "node:crypto";
    import { readFileSync, writeFileSync } from "node:fs";
    const password = randomBytes(24).toString("hex");
    const config = readFileSync(".env.example", "utf8").replace("bol_local_dev", password);
    writeFileSync(".env", config, { flag: "wx", mode: 0o600 });
  '
fi

dashboard=$(node --env-file=.env -e '
  let host = process.env.HOST || "127.0.0.1";
  if (host === "0.0.0.0") host = "127.0.0.1";
  if (host === "::") host = "::1";
  if (host.includes(":")) host = "[" + host + "]";
  const port = Number(process.env.PORT || 8000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) process.exit(1);
  console.log("http://" + host + ":" + port);
') || fail "Check HOST and PORT in the .env file."

app_ready() {
  /usr/bin/curl -fs --noproxy '*' --max-time 2 "$dashboard/health" |
    /usr/bin/grep -q '"service":"bol","status":"ok"'
}

open_dashboard() {
  print -- "Bol is ready at $dashboard"
  /usr/bin/open "$dashboard" || print -- "Open $dashboard in your browser."
}

if app_ready; then
  open_dashboard
  exit 0
fi

if ! docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then
  print -- "Starting Docker Desktop…"
  /usr/bin/open -a Docker || fail "Open Docker Desktop and try again."
  for attempt in {1..60}; do
    if docker info --format '{{.ServerVersion}}' >/dev/null 2>&1; then break; fi
    sleep 2
  done
  docker info --format '{{.ServerVersion}}' >/dev/null 2>&1 || fail "Docker Desktop is still starting. Complete any setup it requests and try again."
fi

if [[ ! -f node_modules/.package-lock.json || package-lock.json -nt node_modules/.package-lock.json ]] || ! npm ls --depth=0 --omit=dev >/dev/null 2>&1; then
  print -- "Installing Node.js dependencies…"
  npm ci --no-fund || fail "The dependency install failed. Check your internet connection and try again."
fi

print -- "Starting MySQL…"
docker compose up -d --wait --wait-timeout 90 || fail "MySQL did not start. Check the Docker Compose output above."

node --env-file=.env src/server.js &
app_pid=$!
cleanup() {
  kill -TERM "$app_pid" 2>/dev/null || true
  wait "$app_pid" 2>/dev/null || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP

for attempt in {1..60}; do
  if app_ready; then
    open_dashboard
    print -- "Leave this window open while using Bol. Press Control+C to stop the app."
    wait "$app_pid"
    exit $?
  fi
  kill -0 "$app_pid" 2>/dev/null || fail "The app exited. Check the error above."
  sleep 0.5
done

fail "The app did not respond at $dashboard."
