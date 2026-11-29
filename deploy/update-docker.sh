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
if docker compose build && docker compose up -d --no-build --force-recreate && sleep 3 && docker compose exec -T frontend wget -q -O /dev/null http://127.0.0.1:8080/ && docker compose exec -T wake python -c 'import urllib.request,os; r=urllib.request.Request("http://127.0.0.1:8766/api/wake/config/status",data=b"{}",headers={"Authorization":"Bearer "+os.environ["XLAB_WOL_TOKEN"]}); urllib.request.urlopen(r,timeout=5).read()'; then
  exit 0
fi
echo "Update failed; restoring previous images" >&2
git reset --keep "$old"
docker image tag xlab-remote-frontend:rollback xlab-remote-frontend
docker image tag xlab-remote-wake:rollback xlab-remote-wake
docker compose up -d --no-build --force-recreate
exit 1
