<h1 align="center">xlab-remote</h1>

<p align="center">
  <img src="public/icon.svg" width="120" alt="xlab-remote logo">
</p>

<p align="center"><b>Control your Fedora TV PC from your phone.</b></p>

<p align="center"><a href="#why-xlab-remote">Why xlab-remote?</a> · <a href="#features">Features</a> · <a href="#install">Install</a> · <a href="#upgrade">Upgrade</a> · <a href="#uninstall">Uninstall</a></p>

xlab-remote turns your phone into a remote for a home theater PC running Fedora KDE with Plasma Bigscreen. It runs on your HTPC and opens as an installable web app (PWA) on your phone.

<img width="380" height="793" alt="image" src="https://github.com/user-attachments/assets/5c20200c-f346-49a1-8381-a97541d4766a" />


## Why xlab-remote?

- **Navigate from the couch.** Use a D-pad for TV menus, a touchpad or gyro air mouse for desktop apps, and your phone keyboard for typing.
- **Manage the HTPC from the same app.** Install apps, transfer files, or open a terminal when you need to work on the machine.
- **Use the remote at the login screen.** The login helper keeps keyboard and mouse input available before you sign in to Plasma.

## Features

- **Remote**: circular D-pad (OK = Enter), Back / Home / Menu, Minimize and Close app, volume, media keys, now-playing card, and power (Screen off, Sleep, Restart, Shut down).
- **Input**: laptop-style touchpad gestures (tap, double tap, drag-and-drop, right click, two-finger scroll, pinch zoom, three-finger swipes), gyroscope air mouse, live keyboard, shortcut chips and two-way clipboard.
- **Store**: browse, search, install, update, uninstall and open Flathub apps on the TV: Stremio, Kodi, Plex, Jellyfin, Steam, Heroic, RetroArch, emulators, Moonlight, Spotify and more. Apps install for your user, so no password is needed.
- **Files**: browse, upload, download, rename, delete, and open files on the TV.
- **Terminal**: a real shell on the HTPC that keeps running when your phone disconnects (tmux under the hood), with Android copy and paste.
  It has the same built-in Dev keyboard as xlab-bash (big keys, sticky Ctrl/Alt/Shift, 123 and #+= pages, hold-to-repeat, swipe the space bar to move the cursor) with a quick bar and snippets row above it, so the Android keyboard never gets in the way. Switch between Dev, Phone and Hidden from the terminal toolbar or in Settings.

## How it works

```
Phone (PWA) ──HTTPS──> Caddy (mTLS) ──HTTP──> HTPC :8765  xlab-remote backend
                                                ├─ /ws/control   virtual keyboard + mouse (uinput)
                                                ├─ /api/clipboard  wl-clipboard
                                                ├─ /api/files/*    file browser
                                                ├─ /ws/terminal    tmux shell sessions
                                                └─ /               built front end (dist/)
```

The backend runs directly on the HTPC as a systemd **user** service. Typing, clipboard and power actions on Wayland use your Plasma session.

## Install

### Fresh Fedora KDE Plasma install

Starting from a clean **Fedora KDE Plasma** install, the desktop is already there. xlab-remote does not install Plasma Bigscreen itself, so set up the TV side first:

1. **Install [fedoratv](https://github.com/CJNG20u/fedoratv).** It notices that Plasma Bigscreen is missing, offers to install it (say yes) and sets up the homescreen:

   ```bash
   sudo dnf install -y git
   git clone https://github.com/CJNG20u/fedoratv.git && cd fedoratv && ./install.sh
   ```

2. **Log out and pick the Plasma Bigscreen session** on the login screen.

3. **Turn on auto-login into that session** in System Settings → Login Screen (SDDM) → Behavior. Then add `Relogin=true`, so a manual log-out logs you straight back in instead of stopping at the password screen:

   ```bash
   sudo mkdir -p /etc/sddm.conf.d
   printf '[Autologin]\nRelogin=true\n' | sudo tee /etc/sddm.conf.d/zz-relogin.conf
   ```

4. **Install xlab-remote** from inside the Bigscreen session, as shown below.

### Install xlab-remote

Run these commands on the HTPC as the desktop user who logs in to Plasma. The installer asks for `sudo` when it needs to make system changes.

```bash
sudo git clone https://github.com/CJNG20u/xlab-remote /opt/xlab-remote
cd /opt/xlab-remote
./install.sh
```

The installer:

- installs `python3-aiohttp python3-evdev wl-clipboard tmux playerctl flatpak python3-dbus python3-gobject nodejs npm`
- allows the virtual keyboard/mouse (`/dev/uinput` udev rule, adds you to the `input` group)
- creates `.env` from `.env.example`
- builds the front end into `dist/`
- opens port 8765 in firewalld
- installs and starts the `xlab-remote` user service

It also installs a small **login-screen helper** (a root system service). While nobody is logged in, for example after a manual logout, it gives the remote keyboard, mouse and Restart / Shut down so you can type your password. When you log in it steps aside and the normal backend takes over. Already installed before this existed? Run `./install-login-helper.sh` once.

If it says you were added to the `input` group, log out and back in once.

Check the backend at `http://<htpc-ip>:8765/api/health`.

### Caddy

HTTPS is required for the air mouse and clipboard on the phone, so put it behind Caddy:

```caddy
remote.example.com {
    reverse_proxy <htpc-ip>:8765
}
```

WebSockets pass through `reverse_proxy` automatically. Keep the remote on a trusted network or protect the HTTPS endpoint with client certificates (mTLS). The app can control input and access files and a terminal on the HTPC. Open the HTTPS address on your phone and choose **Add to Home screen**.

### Settings

Edit `/opt/xlab-remote/.env`, then `systemctl --user restart xlab-remote`:

| Setting | Default | What it does |
|---|---|---|
| `XLAB_PORT` | `8765` | Backend port |
| `XLAB_ALLOW_FROM` | loopback + LAN ranges | IPs/CIDRs allowed to connect. Set to your Caddy host to lock it down |
| `XLAB_FILES_ROOT` | `/` | Highest folder the file browser can reach |
| `XLAB_SHOW_HIDDEN` | `false` | Show dotfiles |
| `XLAB_MOUSE_SPEED` | `1.0` | Pointer speed multiplier |
| `XLAB_SCROLL_UNIT` | `30` | Scroll step (120 = one wheel notch) |
| `XLAB_KEY_BACK` | `KEY_ESC` | Key sent by Back |
| `XLAB_HOME_ACTION` | `show_desktop` | Home: go to the home screen with your apps (or a key/combo like `meta+d`) |
| `XLAB_MENU_KEY` | `KEY_LEFTMETA` | Menu: opens the Bigscreen side panel |

## Always-online Docker gateway (optional)

For remote power-on while the HTPC is shut down, run the gateway on an always-on Linux machine, such as a Docker-enabled Proxmox CT or VM. Fedora still hosts the desktop control backend. The gateway serves the PWA and runs the router wake service; an authenticated HTTPS reverse proxy can reach it over a private network or WireGuard.

```text
Phone -> HTTPS / mTLS reverse proxy -> private Docker gateway
                                      |-> Fedora backend (API/WebSocket)
                                      |-> OpenWrt (restricted SSH wake)
```

See [Docker and Wake-on-LAN deployment](deploy/wake-on-lan.md) for configuration, firewall restrictions, Caddy routing, key setup, updates and verification.

### Add a second TV

1. Install xlab-remote on the second TV from its Plasma session, following [Install xlab-remote](#install-xlab-remote). Check that the gateway can reach `http://<second-tv-ip>:8765/api/health`. Allow the gateway's source address in both TVs' firewalls and `XLAB_ALLOW_FROM`.
2. On the Docker gateway, add both TVs to its local `.env`. Give each TV a stable, unique ID and replace the example addresses with backend addresses the gateway can reach.

   ```ini
   XLAB_DEVICES='[{"id":"living","name":"Living Room","url":"http://living-tv.example:8765"},{"id":"bedroom","name":"Bedroom","url":"http://bedroom-tv.example:8765"}]'
   ```

3. In the gateway checkout, run `docker compose up -d --build` to rebuild and load the registry. If Caddy still points directly at the first TV, point it at the gateway and reload it using the [gateway Caddy configuration](deploy/wake-on-lan.md#caddy). Keep the existing HTTPS hostname and mTLS configuration.
4. Open the same installed PWA and tap the TV name in the top bar. The dot beside each TV shows whether its backend is reachable. The app remembers the last selection and each TV's terminal session separately.

With `XLAB_DEVICES` unset, the gateway still uses `XLAB_HTPC_HOST` and `XLAB_HTPC_PORT`. A direct single-TV install needs no registry. If you use the gateway's Wake-on-LAN wizard, set `XLAB_WAKE_DEVICE=living` (using the ID of the TV whose MAC is saved in the wizard). The gateway retains one saved wake target.

## Upgrade

From your phone: **Settings → Updates → Update now**. With **Auto-update** on (the default), the HTPC checks GitHub every 10 minutes and installs anything new pushed to `main` by itself. The app reloads when it's done.

To upgrade manually, run this on the HTPC as your desktop user. The script pulls the latest changes, rebuilds the web app, and restarts the user service.

```bash
cd /opt/xlab-remote && ./update.sh
```

## Uninstall

Run the uninstall script as the desktop user who installed xlab-remote. It stops both services and removes their service files and the xlab-remote uinput configuration.

```bash
cd /opt/xlab-remote && ./uninstall.sh
```

The checkout and `.env` remain in `/opt/xlab-remote`. Back up `.env` before deleting the folder if you want to keep your settings.

```bash
cd ~
sudo rm -rf /opt/xlab-remote
```

If the installer opened a dedicated firewalld port for xlab-remote, you can close it separately. Use your configured `XLAB_PORT` if it differs from the default.

```bash
sudo firewall-cmd --permanent --remove-port=8765/tcp
sudo firewall-cmd --reload
```

## Logs

```bash
journalctl --user -u xlab-remote -f
```

## Development

```bash
npm install
npm run backend   # backend on :8765
npm run dev       # front end on :3000, proxies /api and /ws to the backend
```

Production build output goes to `dist/`, which the backend serves.

### Verifying updates

For Docker gateway deployments, the in-app version reports the Fedora backend commit. Verify the gateway checkout separately to confirm both components are current.
