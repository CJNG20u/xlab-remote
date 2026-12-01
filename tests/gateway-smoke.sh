#!/bin/bash
# Run from the repository root on a Linux host with Docker, aiohttp and tmux.
set -euo pipefail
tmp=$(mktemp -d)
pids=()
frontend=xlab-smoke-frontend
wake=xlab-smoke-wake
cleanup() {
  docker rm -f "$frontend" "$wake" >/dev/null 2>&1 || true
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  for tv in living bedroom; do tmux -L "xlab-smoke-$tv" kill-server 2>/dev/null || true; done
  rm -rf "$tmp"
}
trap cleanup EXIT

start_tv() {
  local tv=$1 port=$2
  mkdir -p "$tmp/$tv"
  printf '%s\n' "$tv" > "$tmp/$tv/$tv.txt"
  XLAB_HOST=127.0.0.1 XLAB_PORT="$port" XLAB_FILES_ROOT="$tmp/$tv" \
    XLAB_AUTO_UPDATE=false XLAB_STORE_ADD_TO_FAVORITES=false XLAB_FAVORITES_LABEL= \
    XLAB_TMUX_SOCKET="xlab-smoke-$tv" XDG_STATE_HOME="$tmp/$tv-state" \
    python3 server/xlab_remote_server.py &
  pids+=("$!")
  curl --fail --silent --retry 15 --retry-connrefused "http://127.0.0.1:$port/api/health"
}

check_gateway() {
  curl --fail --silent --retry 15 --retry-connrefused http://127.0.0.1:8080/ >/dev/null
  docker exec "$frontend" nginx -t
  docker exec "$frontend" nginx -T > "$tmp/nginx.conf"
  rg -F 'proxy_set_header Upgrade $http_upgrade;' "$tmp/nginx.conf"
  rg -F 'proxy_set_header Connection $connection_upgrade;' "$tmp/nginx.conf"
  rg -F 'proxy_read_timeout 3600s;' "$tmp/nginx.conf"
  rg -F 'proxy_send_timeout 3600s;' "$tmp/nginx.conf"
}

docker build -t xlab-smoke-frontend .
docker build -t xlab-smoke-wake -f deploy/Dockerfile.wake .
start_tv living 8765
start_tv bedroom 8767

docker run -d --network host --name "$frontend" -e XLAB_HTPC_HOST=127.0.0.1 xlab-smoke-frontend
check_gateway
python3 tests/gateway_smoke.py "$tmp" single
docker rm -f "$frontend"

export XLAB_DEVICES='[{"id":"living","name":"Living Room","url":"http://127.0.0.1:8765"},{"id":"bedroom","name":"Bedroom","url":"http://127.0.0.1:8767"}]'
export XLAB_WAKE_DEVICE=living
# Test credential scoped to this throwaway loopback container.
export XLAB_WOL_TOKEN="$(openssl rand -hex 32)"
docker run -d --network host --name "$wake" -e XLAB_DEVICES -e XLAB_WAKE_DEVICE -e XLAB_WOL_TOKEN xlab-smoke-wake
docker run -d --network host --name "$frontend" -e XLAB_DEVICES -e XLAB_WAKE_DEVICE xlab-smoke-frontend
check_gateway
curl --fail --silent --retry 15 --retry-all-errors http://127.0.0.1:8080/api/devices >/dev/null
python3 tests/gateway_smoke.py "$tmp" multiple
kill "${pids[1]}"
wait "${pids[1]}" || true
python3 tests/gateway_smoke.py "$tmp" offline
