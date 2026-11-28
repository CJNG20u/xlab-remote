<p align="center">
  <img src="public/icon.svg" width="120" alt="xlab-remote logo">
</p>

# xlab-remote

A sleek phone remote for a Linux HTPC running Fedora KDE with Plasma Bigscreen. It's an installable web app (PWA) with a round D-pad remote, a touchpad and gyro air mouse, keyboard and clipboard sync, a file browser, and a live terminal on the HTPC.

## Why xlab-remote?

KDE Connect works, but as a TV remote it's dated and patchy: no proper D-pad, no clean media/volume layout and an old-looking theme. xlab-remote is built for the couch:

- **Remote**: circular D-pad (OK = Enter), Back / Home / Menu, Minimize and Close app, volume, media keys, now-playing card, and power (Screen off, Sleep, Restart, Shut down).
- **Input**: laptop-style touchpad gestures (tap, double tap, drag-and-drop, right click, two-finger scroll, pinch zoom, three-finger swipes), gyroscope air mouse, live keyboard, shortcut chips and two-way clipboard.
- **Store**: browse, search, install, update, uninstall and open Flathub apps on the TV: Stremio, Kodi, Plex, Jellyfin, Steam, Heroic, RetroArch, emulators, Moonlight, Spotify and more. Apps install for your user, so no password is needed.
- **Files**: browse, upload, download, rename, delete, and open files on the TV.
- **Terminal**: a real shell on the HTPC that keeps running when your phone disconnects (tmux under the hood), with Android copy and paste.

## How it works

```
Phone (PWA) ──HTTPS──> Caddy (mTLS) ──HTTP──> HTPC :8765  xlab-remote backend
                                                ├─ /ws/control   virtual keyboard + mouse (uinput)
                                                ├─ /api/clipboard  wl-clipboard
                                                ├─ /api/files/*    file browser
                                                ├─ /ws/terminal    tmux shell sessions
                                                └─ /               built front end (dist/)
```

The backend runs directly on the HTPC (not Docker) as a systemd **user** service inside your Plasma session, because typing, clipboard and power actions on Wayland need the real desktop session.

## How to install

On the HTPC (Fedora KDE / Plasma Bigscreen), as your normal desktop user:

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

Check it's healthy: `http://<htpc-ip>:8765/api/health`

### Caddy

HTTPS is required for the air mouse and clipboard on the phone, so put it behind Caddy:

```caddy
remote.xlabserver.com {
    reverse_proxy <htpc-ip>:8765
}
```

WebSockets pass through `reverse_proxy` automatically. Then open the address on your phone and choose **Add to Home screen**.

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

### Update

From your phone: **Settings → Updates → Update now**. With **Auto-update** on (the default), the HTPC checks GitHub every 10 minutes and installs anything new pushed to `main` by itself. The app reloads when it's done.

Or by hand on the HTPC:

```bash
cd /opt/xlab-remote && ./update.sh
```

### Logs

```bash
journalctl --user -u xlab-remote -f
```

## How to uninstall

```bash
cd /opt/xlab-remote && ./uninstall.sh
sudo rm -rf /opt/xlab-remote
```

## Development

```bash
npm install
npm run backend   # backend on :8765
npm run dev       # front end on :3000, proxies /api and /ws to the backend
```

Production build output goes to `dist/`, which the backend serves.
