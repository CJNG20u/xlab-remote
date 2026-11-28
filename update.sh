#!/usr/bin/env bash
# Pull the latest xlab-remote, rebuild the front end and restart the backend.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
git pull --ff-only
npm install --no-fund --no-audit
npm run build
systemctl --user restart xlab-remote.service
echo "xlab-remote updated."
