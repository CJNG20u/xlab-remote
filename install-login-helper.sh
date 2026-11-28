#!/usr/bin/env bash
# Adds the login-screen helper: when you're logged out, the remote still
# works as a keyboard + mouse (and Restart / Shut down) so you can log back in.
# Your normal session setup is untouched; the helper steps aside on login.
# Run as your desktop user:  cd /opt/xlab-remote && ./install-login-helper.sh
set -euo pipefail
INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ME="$(id -un)"
if [[ $EUID -eq 0 ]]; then
  echo "Run this as your desktop user, not root." >&2
  exit 1
fi

# Refresh the user service (adds KillMode/StartLimit tweaks) without restarting it
mkdir -p "$HOME/.config/systemd/user"
sed "s#@INSTALL_DIR@#$INSTALL_DIR#g" "$INSTALL_DIR/server/xlab-remote.service" \
  > "$HOME/.config/systemd/user/xlab-remote.service"
systemctl --user daemon-reload

sed -e "s#@INSTALL_DIR@#$INSTALL_DIR#g" -e "s#@USER@#$ME#g" \
  "$INSTALL_DIR/server/xlab-remote-login.service" \
  | sudo tee /etc/systemd/system/xlab-remote-login.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now xlab-remote-login.service
echo "Login-screen helper installed. It only listens while $ME is logged out."
