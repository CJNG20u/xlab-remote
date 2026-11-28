#!/usr/bin/env bash
# Pull the latest xlab-remote, rebuild the front end and restart the backend.
# Also run by the Update button / auto-update in the app's Settings.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
echo "Updating xlab-remote from $(git rev-parse --short HEAD)"
# npm can leave an untracked lock file that would block the pull
if [[ -f package-lock.json ]] && ! git ls-files --error-unmatch package-lock.json >/dev/null 2>&1; then
  rm -f package-lock.json
fi
git pull --ff-only
echo "Now at $(git rev-parse --short HEAD)"
npm install --no-fund --no-audit
npm run build
echo "Restarting service"
systemctl --user restart xlab-remote.service
echo "xlab-remote updated."
