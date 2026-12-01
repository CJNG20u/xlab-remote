<h1 align="center">xlab-remote</h1>

<p align="center">
  <img src="public/icon.svg" width="120" alt="xlab-remote logo">
</p>

<p align="center"><b>Control your Fedora TV PC from your phone.</b></p>

<p align="center"><a href="#why-xlab-remote">Why xlab-remote?</a> · <a href="#features">Features</a> · <a href="#how-it-works">How it works</a> · <a href="#install">Install</a> · <a href="#upgrade">Upgrade</a> · <a href="#uninstall">Uninstall</a> · <a href="#troubleshooting">Troubleshooting</a></p>

xlab-remote turns your phone into a remote for one or more home theater PCs running Fedora KDE with Plasma Bigscreen. One installable web app (PWA) on your phone controls every TV in the house, and can power them on with Wake-on-LAN.

<img width="380" height="793" alt="image" src="https://github.com/user-attachments/assets/5c20200c-f346-49a1-8381-a97541d4766a" />


## Why xlab-remote?

- **Navigate from the couch.** Use a D-pad for TV menus, a touchpad or gyro air mouse for desktop apps, and your phone keyboard for typing.
- **Manage the HTPC from the same app.** Install apps, transfer files, or open a terminal when you need to work on the machine.
- **Use the remote at the login screen.** The login helper keeps keyboard and mouse input available before you sign in to Plasma.
- **Every TV in one app.** Switch between TVs from the top bar and turn them on from your phone.

## Features

- **Remote**: circular D-pad (OK = Enter), Back / Home / Menu, Minimize and Close app, volume, media keys, now-playing card, and power (Screen off, Sleep, Restart, Shut down).
- **Input**: laptop-style touchpad gestures (tap, double tap, drag-and-drop, right click, two-finger scroll, pinch zoom, three-finger swipes), gyroscope air mouse, live keyboard, shortcut chips and two-way clipboard.
- **Store**: browse, search, install, update, uninstall and open Flathub apps on the TV: Stremio, Kodi, Plex, Jellyfin, Steam, Heroic, RetroArch, emulators, Moonlight, Spotify and more. Apps install for your user, so no password is needed.
- **Files**: browse, upload, download, rename, delete, and open files on the TV.
- **Multi-TV**: pick a TV from the top bar; each shows a green (online) or red (offline) dot. Terminal sessions and settings are kept per TV.
- **Wake-on-LAN**: Power On for every TV through your OpenWrt router, set up from the app.
- **Terminal**: a real shell on the HTPC that keeps running when your phone disconnects (tmux under the hood), with Android copy and paste.
  It has the same built-in Dev keyboard as xlab-bash (big keys, sticky Ctrl/Alt/Shift, 123 and #+= pages, hold-to-repeat, swipe the space bar to move the cursor) with a quick bar and snippets row above it, so the Android keyboard never gets in the way. Switch between Dev, Phone and Hidden from the terminal toolbar or in Settings.

## How it works

xlab-remote has two parts:

| Part | Runs on | How many | What it does |
|---|---|---|---|
| **Gateway** | An always-on Docker host (e.g. a Proxmox LXC) | **One** for the whole house | Serves the phone app, keeps the list of TVs, routes each request to the right TV, and sends Wake-on-LAN through the router |
| **Agent** | Each TV's Fedora PC | **One per TV** | Does the actual work on that TV: keyboard and mouse, media keys, clipboard, files, terminal, Store, power |

```text
Phone (PWA)
    │  HTTPS + mTLS
    ▼
Caddy
    │
    ▼
Gateway (Docker, always on, :8080) ── serves the app + list of TVs
    ├──> Agent on Living Room TV  (Fedora, :8765)
    ├──> Agent on Bedroom TV      (Fedora, :8765)
    ├──> Agent on …               (one per TV)
    └──> OpenWrt router (SSH) ──> Wake-on-LAN magic packet
```

The phone only ever talks to the **gateway**, so the app keeps loading and lets you pick or wake a TV even while that TV is off. Each TV's agent runs as a systemd **user** service inside its Plasma session, because typing, clipboard and power actions on Wayland need the real desktop session.

> **Just one TV and no Wake-on-LAN?** You can skip the gateway and point Caddy straight at the TV's agent. See [Single TV without the gateway](#single-tv-without-the-gateway).

## Install

The order is: **① gateway** (once) → **② agent on each TV** → **③ Caddy** → **④ phone**.

### ① Gateway (Docker)

Run it on something that is always on, such as a Debian LXC on Proxmox with Docker. In Proxmox an unprivileged CT works when **Options → Features** has `nesting=1,keyctl=1`.

```bash
sudo git clone https://github.com/CJNG20u/xlab-remote /opt/xlab-remote
cd /opt/xlab-remote
umask 077
nano .env
```

Put this in `.env`, using your own addresses:

```ini
# Gateway's own LAN address (it listens on port 8080 there)
XLAB_BIND_IP=192.168.1.10

# Shared secret between Caddy and the gateway's wake service: openssl rand -hex 32
XLAB_WOL_TOKEN=paste-a-64-character-random-hex-string

# Your TVs: id (short, lowercase), name (shown in the app), url (that TV's agent)
XLAB_DEVICES='[{"id":"living","name":"Living Room","url":"http://192.168.1.20:8765"},{"id":"bedroom","name":"Bedroom","url":"http://192.168.1.21:8765"}]'

# TV whose Wake-on-LAN router setup is saved (see Wake-on-LAN below)
XLAB_WAKE_DEVICE=bedroom
```

> Keep the whole `XLAB_DEVICES` value on **one line inside single quotes**, and make sure the line doesn't start with `#`.

Start it and check it sees your TVs:

```bash
chmod 600 .env
docker compose up -d --build
curl -s http://192.168.1.10:8080/api/devices; echo
```

You should get a JSON list of your TVs with `"online": true` for the ones that are on (their agents come in step ②). Any time you change `.env`, apply it with `docker compose up -d --force-recreate`.

### ② Agent on each TV

Do this on **every** TV PC.

**Fresh Fedora KDE Plasma install?** Set up the TV side first:

1. **Install [fedoratv](https://github.com/CJNG20u/fedoratv).** It notices that Plasma Bigscreen is missing, offers to install it (say yes) and sets up the homescreen:

   ```bash
   sudo dnf install -y git
   git clone https://github.com/CJNG20u/fedoratv.git && cd fedoratv && ./install.sh
   ```

2. **Log out and pick the Plasma Bigscreen session** on the login screen.
3. **Turn on auto-login into that session** in System Settings → Login Screen (SDDM) → Behavior, and add `Relogin=true` so a manual log-out logs you straight back in instead of stopping at the password screen:

   ```bash
   sudo mkdir -p /etc/sddm.conf.d
   printf '[Autologin]\nRelogin=true\n' | sudo tee /etc/sddm.conf.d/zz-relogin.conf
   ```

4. **Give the TV a fixed IP** with a DHCP reservation on your router, so the gateway's TV list keeps working. Use **Ethernet** if you want Wake-on-LAN.
5. Optional: give each TV its own name, which the app shows: `sudo hostnamectl set-hostname living-room-tv`.

**Install the agent** from inside the Bigscreen session, as the desktop user (the installer asks for `sudo` when it needs it):

```bash
sudo git clone https://github.com/CJNG20u/xlab-remote /opt/xlab-remote
cd /opt/xlab-remote
./install.sh
```

The installer:

- installs `python3-aiohttp python3-evdev wl-clipboard tmux playerctl flatpak python3-dbus python3-gobject nodejs npm`
- allows the virtual keyboard/mouse (`/dev/uinput` udev rule, adds you to the `input` group)
- creates `.env` from `.env.example`
- builds the web app into `dist/`
- opens port 8765 in firewalld
- installs and starts the `xlab-remote` user service
- installs the **login-screen helper**, a small root service that gives the remote keyboard, mouse and Restart / Shut down while nobody is logged in, so you can type your password. It steps aside as soon as you log in. (Installed before this existed? Run `./install-login-helper.sh` once.)

If it says you were added to the `input` group, log out and back in once. Then check the agent from the **gateway**:

```bash
curl -s http://<tv-ip>:8765/api/health; echo
```

> The agent only accepts connections from LAN ranges by default. To lock it to the gateway only, set `XLAB_ALLOW_FROM=127.0.0.1,<gateway-ip>` in `/opt/xlab-remote/.env` on the TV and run `systemctl --user restart xlab-remote`.

### ③ Caddy

HTTPS is required for the air mouse and clipboard on the phone. Point your remote's hostname at the **gateway** (port 8080), not at a TV. The app can control input and open files and a terminal on your TVs, so keep it behind mTLS or another strong login.

```caddy
remote.example.com {
    # your mTLS / authentication import here

    @wake {
        path /api/wake /api/wake/config/status /api/wake/config/prepare /api/wake/config/test /api/wake/config/save /api/wake/config/reset
        method POST
        header Origin https://remote.example.com
    }

    @wake_blocked {
        path /api/wake /api/wake/*
    }

    route {
        handle @wake {
            reverse_proxy 192.168.1.10:8080 {
                header_up Authorization "Bearer {$XLAB_WOL_TOKEN}"
            }
        }

        handle @wake_blocked {
            respond 403
        }

        handle {
            reverse_proxy 192.168.1.10:8080
        }
    }
}
```

- `header Origin https://remote.example.com` must be **one line** with your exact hostname.
- Caddy needs `XLAB_WOL_TOKEN` in its environment, with the **same value** as the gateway's `.env`.
- Check and reload: `caddy validate --config /etc/caddy/Caddyfile && systemctl reload caddy`.

More detail (firewalling the gateway, update timer): [Docker and Wake-on-LAN deployment](deploy/wake-on-lan.md).

### ④ Phone

Open `https://remote.example.com` in Chrome and choose **⋮ → Add to Home screen → Install**. In the app's **Settings**, leave **Backend URL** empty so it goes through the gateway. Tap the TV name in the top bar to switch TVs.

### Add another TV

1. Prepare the TV and install the agent (step ②).
2. Add it to `XLAB_DEVICES` in the gateway's `.env`, then `docker compose up -d --force-recreate`.
3. Fully close and reopen the app. The new TV appears in the top-bar picker.
4. For Power On, enter its MAC under **Settings → Wake-on-LAN** on that TV (see below).

### Wake-on-LAN

The gateway wakes TVs by logging into your **OpenWrt** router (for example a GL.iNet) over SSH and running `etherwake`. Install it on the router once: `opkg update && opkg install etherwake`.

**On each TV:** turn on Wake-on-LAN in the BIOS (on Dell: *Power Management → Wake on LAN → LAN Only*, and *Deep Sleep Control → Disabled*) and in Fedora:

```bash
nmcli -t -f NAME,TYPE connection show --active | grep ethernet
sudo nmcli connection modify "<that connection name>" 802-3-ethernet.wake-on-lan magic
```

**Router setup (once):** pick the TV named in `XLAB_WAKE_DEVICE` in the app, open **Settings → OpenWrt Wake-on-LAN** and follow the wizard: router address, the TV's MAC, the router interface (usually `br-lan`), the router's SSH fingerprint, then add the generated key to the router and test.

**Every other TV** reuses that router setup. Pick the TV, open **Settings → Wake-on-LAN**, enter its **MAC** and, if it is on a different router port than the first TV, its **router interface** (e.g. `br-lan`), tap **Save**, then **Test Wake-on-LAN**. You can also put `"mac"` and `"iface"` in that TV's `XLAB_DEVICES` entry instead.

> To check a TV's MAC and interface by hand, run `etherwake -b -i br-lan AA:BB:CC:DD:EE:FF` on the router while the TV is off. If that wakes it, enter the same values in the app.

Power On is in each TV's **power menu** on the Remote tab. It wakes the PC; turning the TV screen itself on needs HDMI-CEC. Full details, including locking the router key down to waking only: [deploy/wake-on-lan.md](deploy/wake-on-lan.md).

### Single TV without the gateway

For one TV and no Wake-on-LAN, install only the agent (step ②) and point Caddy straight at it:

```caddy
remote.example.com {
    reverse_proxy <tv-ip>:8765
}
```

The agent serves the app itself. You can add the gateway later without reinstalling anything on the TV.

## Settings

**Agent** (on each TV): edit `/opt/xlab-remote/.env`, then `systemctl --user restart xlab-remote`.

| Setting | Default | What it does |
|---|---|---|
| `XLAB_PORT` | `8765` | Agent port |
| `XLAB_ALLOW_FROM` | loopback + LAN ranges | IPs/CIDRs allowed to connect. Set to the gateway's IP to lock it down |
| `XLAB_FILES_ROOT` | `/` | Highest folder the file browser can reach |
| `XLAB_SHOW_HIDDEN` | `false` | Show dotfiles |
| `XLAB_MOUSE_SPEED` | `1.0` | Pointer speed multiplier |
| `XLAB_SCROLL_UNIT` | `30` | Scroll step (120 = one wheel notch) |
| `XLAB_KEY_BACK` | `KEY_ESC` | Key sent by Back |
| `XLAB_HOME_ACTION` | `show_desktop` | Home: go to the home screen with your apps (or a key/combo like `meta+d`) |
| `XLAB_MENU_KEY` | `KEY_LEFTMETA` | Menu: opens the Bigscreen side panel |
| `XLAB_MEDIA_PLAYPAUSE_KEY` / `NEXT` / `PREVIOUS` | `space` / `right` / `left` | Keys sent to apps that aren't media players (e.g. Nuvio) |
| `XLAB_STORE_ADD_TO_FAVORITES` | `true` | Store installs land in the Bigscreen Favourites row |
| `XLAB_FAVORITES_LABEL` | `Apps` | Name of that row (empty = Bigscreen's own "Favorites") |
| `XLAB_AUTO_UPDATE` | `true` | Install new versions from GitHub automatically |

**Gateway**: edit `/opt/xlab-remote/.env` on the Docker host, then `docker compose up -d --force-recreate`.

| Setting | Required | What it does |
|---|---|---|
| `XLAB_BIND_IP` | yes | Gateway's LAN address; it listens on port 8080 there |
| `XLAB_WOL_TOKEN` | yes | Shared secret with Caddy for wake requests (`openssl rand -hex 32`) |
| `XLAB_DEVICES` | for multiple TVs | JSON list of TVs: `id`, `name`, `url`, optional `mac` and `iface` |
| `XLAB_WAKE_DEVICE` | for Wake-on-LAN | `id` of the TV whose router setup is saved in the app |
| `XLAB_HTPC_HOST` / `XLAB_HTPC_PORT` | single-TV gateway only | Used only when `XLAB_DEVICES` is not set |

## Upgrade

**Agents (TVs):** from your phone, pick a TV and use **Settings → Updates → Update now**. With **Auto-update** on (the default), each TV checks GitHub every 10 minutes and updates itself. To update by hand on a TV:

```bash
cd /opt/xlab-remote && ./update.sh
```

**Gateway:** it serves the phone app, so update it too when the app changes:

```bash
cd /opt/xlab-remote && git pull && docker compose up -d --build
```

Or run `bash deploy/update-docker.sh`, which checks for updates, rebuilds and rolls back if the health check fails. Then fully close and reopen the app on your phone.

The version shown in **Settings → Updates** is the selected TV's agent; check the gateway with `git log --oneline -1` in its folder.

## Uninstall

**Agent (on a TV)**, as the desktop user who installed it. This stops both services and removes their service files and the uinput rule:

```bash
cd /opt/xlab-remote && ./uninstall.sh
cd ~ && sudo rm -rf /opt/xlab-remote
sudo firewall-cmd --permanent --remove-port=8765/tcp && sudo firewall-cmd --reload
```

Back up `/opt/xlab-remote/.env` first if you want to keep its settings. Remove the TV from the gateway's `XLAB_DEVICES` too.

**Gateway:**

```bash
cd /opt/xlab-remote && docker compose down
cd ~ && sudo rm -rf /opt/xlab-remote
```

`docker compose down` keeps the saved Wake-on-LAN setup (the `wake-state` volume). Only add `-v` if you want to delete it, and then also remove its key from the router.

## Logs

```bash
journalctl --user -u xlab-remote -f        # agent, on a TV
docker compose logs -f                      # gateway, in its folder
journalctl -u caddy -n 50                    # Caddy
```

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| No TV picker, or the app only works while one TV is on | The phone isn't going through the gateway. Point Caddy at `<gateway-ip>:8080`, leave **Backend URL** empty in Settings, and fully reopen the app. |
| `curl …:8080/api/devices` returns **404** | `XLAB_DEVICES` is empty in the container: the line is missing, commented out with `#`, has no `=`, or isn't in single quotes. Fix it and run `docker compose up -d --force-recreate`. |
| A TV shows a **red dot** | The gateway can't reach that agent. Check `curl http://<tv-ip>:8765/api/health` from the gateway, the TV's fixed IP and its `XLAB_ALLOW_FROM`. |
| Wake: **"HTTP 403 instead of JSON"** | Caddy blocked it. The `header Origin` line must be one line with your exact `https://` hostname. Validate and reload Caddy. |
| Wake: **"Forbidden"** | Caddy's `XLAB_WOL_TOKEN` doesn't match the gateway's. |
| Wake: **"Wake is unavailable for this device"** | That TV isn't in `XLAB_DEVICES`, or `XLAB_WAKE_DEVICE` names a different TV. |
| Wake is "sent" but the PC doesn't boot | Wrong MAC or **router interface** for that TV (test with `etherwake` on the router), BIOS Wake-on-LAN off, Deep Sleep on, `wake-on-lan magic` not set in NetworkManager, or the TV is on Wi-Fi. |
| No Wake-on-LAN section in Settings | The gateway has no `XLAB_WAKE_DEVICE`. Set it and recreate the gateway. |

## Development

```bash
npm install
npm run backend   # agent on :8765
npm run dev       # web app on :3000, proxies /api and /ws to the agent
```

Production build output goes to `dist/`, which the agent serves. `tests/gateway-smoke.sh` runs two agents behind a local gateway.
