#!/bin/bash
set -euo pipefail
cd "$(dirname "$(realpath "$0")")/.."
exec 9>/run/lock/xlab-remote-update.lock
flock -n 9 || exit 0
old=$(git rev-parse HEAD)
git fetch origin main
new=$(git rev-parse origin/main)
if [ "$old" = "$new" ]; then exit 0; fi
git merge-base --is-ancestor "$old" "$new"
git diff --quiet
git diff --cached --quiet
docker image tag xlab-remote-frontend xlab-remote-frontend:rollback
docker image tag xlab-remote-wake xlab-remote-wake:rollback
git merge --ff-only "$new"
check_wake() {
  docker compose exec -T wake python - <<'PYTHON'
import os
import urllib.request

device = os.environ.get("XLAB_WAKE_DEVICE", "")
if device or not os.environ.get("XLAB_DEVICES", "").strip():
    headers = {"Authorization": "Bearer " + os.environ["XLAB_WOL_TOKEN"]}
    if device:
        headers["X-XLAB-Wake-Device"] = device
    request = urllib.request.Request(
        "http://127.0.0.1:8766/api/wake/config/status", data=b"{}", headers=headers,
    )
else:
    request = "http://127.0.0.1:8766/api/devices"
urllib.request.urlopen(request, timeout=10).read()
PYTHON
}

if docker compose build && docker compose up -d --no-build --force-recreate &&
   sleep 3 && docker compose exec -T frontend wget -q -O /dev/null http://127.0.0.1:8080/ &&
   check_wake; then
  exit 0
fi
echo "Update failed; restoring previous images" >&2
git reset --keep "$old"
docker image tag xlab-remote-frontend:rollback xlab-remote-frontend
docker image tag xlab-remote-wake:rollback xlab-remote-wake
docker compose up -d --no-build --force-recreate
exit 1
