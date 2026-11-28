#!/usr/bin/env bash
# Remove the xlab-remote service and system tweaks (leaves the repo folder).
set -euo pipefail
systemctl --user disable --now xlab-remote.service 2>/dev/null || true
sudo systemctl disable --now xlab-remote-login.service 2>/dev/null || true
sudo rm -f /etc/systemd/system/xlab-remote-login.service
sudo systemctl daemon-reload
rm -f "$HOME/.config/systemd/user/xlab-remote.service"
systemctl --user daemon-reload
tmux -L xlab-remote kill-server 2>/dev/null || true
sudo rm -f /etc/udev/rules.d/60-xlab-remote-uinput.rules /etc/modules-load.d/xlab-remote-uinput.conf
sudo udevadm control --reload-rules
echo "xlab-remote removed. Delete the folder with: sudo rm -rf $(cd "$(dirname "$0")" && pwd)"
