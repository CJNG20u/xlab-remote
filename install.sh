#!/usr/bin/env bash
# xlab-remote installer for Fedora KDE / Plasma Bigscreen.
# Run as your normal desktop user (NOT with sudo) from the repo folder:
#   cd /opt/xlab-remote && ./install.sh
set -euo pipefail

INSTALL_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PORT_DEFAULT=8765
ME="$(id -un)"

if [[ $EUID -eq 0 ]]; then
  echo "Run this as your desktop user, not root (it will ask for sudo when needed)." >&2
  exit 1
fi

step() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }

step "Making sure $INSTALL_DIR belongs to $ME"
if [[ ! -w "$INSTALL_DIR" ]]; then
  sudo chown -R "$ME":"$ME" "$INSTALL_DIR"
fi

step "Installing packages"
sudo dnf install -y python3-aiohttp python3-evdev wl-clipboard tmux playerctl flatpak python3-dbus python3-gobject nodejs npm

step "Allowing virtual keyboard/mouse (uinput)"
sudo install -m 0644 "$INSTALL_DIR/server/60-xlab-remote-uinput.rules" /etc/udev/rules.d/60-xlab-remote-uinput.rules
echo uinput | sudo tee /etc/modules-load.d/xlab-remote-uinput.conf >/dev/null
sudo modprobe uinput
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=uinput || true
if ! id -nG "$ME" | grep -qw input; then
  sudo usermod -aG input "$ME"
  NEED_RELOGIN=1
fi

step "Config"
if [[ ! -f "$INSTALL_DIR/.env" ]]; then
  cp "$INSTALL_DIR/.env.example" "$INSTALL_DIR/.env"
  echo "Created .env (edit XLAB_ALLOW_FROM to your Caddy host if you like)"
fi
# shellcheck disable=SC1091
PORT="$(grep -E '^XLAB_PORT=' "$INSTALL_DIR/.env" | cut -d= -f2 | tr -d '"' || true)"
PORT="${PORT:-$PORT_DEFAULT}"

step "Building the front end"
cd "$INSTALL_DIR"
npm install --no-fund --no-audit
npm run build

step "Opening port $PORT in the firewall"
if command -v firewall-cmd >/dev/null && sudo firewall-cmd --state >/dev/null 2>&1; then
  sudo firewall-cmd --permanent --add-port="$PORT/tcp" >/dev/null
  sudo firewall-cmd --reload >/dev/null
fi

step "Installing the user service"
mkdir -p "$HOME/.config/systemd/user"
sed "s#@INSTALL_DIR@#$INSTALL_DIR#g" "$INSTALL_DIR/server/xlab-remote.service" \
  > "$HOME/.config/systemd/user/xlab-remote.service"
systemctl --user daemon-reload
systemctl --user enable xlab-remote.service
systemctl --user restart xlab-remote.service || true

step "Installing the login-screen helper (keyboard/mouse while logged out)"
sed -e "s#@INSTALL_DIR@#$INSTALL_DIR#g" -e "s#@USER@#$ME#g" \
  "$INSTALL_DIR/server/xlab-remote-login.service" \
  | sudo tee /etc/systemd/system/xlab-remote-login.service >/dev/null
sudo systemctl daemon-reload
sudo systemctl enable --now xlab-remote-login.service

IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
echo
echo "Done. Backend: http://${IP:-<htpc-ip>}:$PORT  (health check: /api/health)"
echo "Point Caddy at it, then open the HTTPS address on your phone."
if [[ "${NEED_RELOGIN:-0}" == 1 ]]; then
  echo
  echo "You were added to the 'input' group: log out and back in (or reboot) once"
  echo "so the remote can type and move the mouse."
fi
