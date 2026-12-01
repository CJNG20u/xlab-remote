# Docker gateway and Wake-on-LAN

The optional always-on gateway hosts the PWA and a loopback-only Python wake service. The Fedora desktop backend remains on the HTPC. Use an authenticated HTTPS proxy over a private network or WireGuard. Never expose the gateway or Fedora backend directly to the internet.

## Deploy

Install Docker Engine and Compose on a trusted always-on Linux host. Clone the repository:

```sh
git clone https://github.com/CJNG20u/xlab-remote.git
cd xlab-remote
umask 077
nano .env
```

Set these local values (replace placeholders):

```ini
XLAB_BIND_IP=YOUR_GATEWAY_LAN_ADDRESS
XLAB_HTPC_HOST=YOUR_HTPC_LAN_ADDRESS
XLAB_HTPC_PORT=8765
XLAB_WOL_TOKEN=YOUR_RANDOM_SECRET
```

Generate the token locally with `openssl rand -hex 32`. Use the same token in the reverse proxy's protected environment file. Never commit .env.

```sh
chmod 600 .env
docker compose up -d --build
docker compose ps
```

Set `XLAB_HTPC_HOST` for a single TV, or set `XLAB_DEVICES` for [multiple TVs](../README.md#add-a-second-tv). When using the registry, `XLAB_WAKE_DEVICE` links the existing wake configuration to one registered TV. Leave it unset if you do not use Wake-on-LAN. The wake-state volume retains saved configuration and SSH credentials. Never use docker compose down -v unless intentionally deleting them.

## Network security

Restrict gateway TCP 8080 to the authenticated proxy's actual source address (check for VPN NAT). Prefer an upstream or Proxmox CT firewall so protection applies even during Docker startup. With Docker's iptables backend, DOCKER-USER can also enforce this restriction; persist rules using your host's firewall tooling. Restrict Fedora port 8765 to trusted gateway traffic, accounting for NAT. Test that unauthorized LAN clients cannot access either backend.

## Caddy

The following is a routing fragment, not a complete public site. Install it inside a site with verified client certificates and authorization enforced BEFORE every proxy handler. Replace the hostname and gateway address placeholders. Load the token into Caddy's service environment from a root-protected file.

```caddy
@wake {
    path /api/wake /api/wake/config/status /api/wake/config/prepare /api/wake/config/test /api/wake/config/save /api/wake/config/reset
    method POST
    header Origin https://remote.example.com
}
@wake_blocked path /api/wake /api/wake/*
route {
    # Enforce your existing authentication and authorization here first.
    handle @wake {
        reverse_proxy GATEWAY_LAN_ADDRESS:8080 {
            header_up Authorization "Bearer {$XLAB_WOL_TOKEN}"
        }
    }
    handle @wake_blocked {
        respond 403
    }
    handle {
        reverse_proxy GATEWAY_LAN_ADDRESS:8080
    }
}
```

The catch-all proxy also forwards `/api/devices` and each TV’s `/d/<id>/api/*` and `/d/<id>/ws/*` paths. Preserve these paths when forwarding to nginx.

Validate and reload Caddy. Confirm unauthorized clients are rejected, including clients with unauthorized certificates. WebSockets are proxied automatically.

## Wake configuration

Enable Ethernet magic-packet wake in firmware and the active NetworkManager profile. Check shutdown wake support with ethtool. Install etherwake on OpenWrt and identify the actual Ethernet interface leading to the HTPC.

In the remote's Wake-on-LAN settings, enter your router address, HTPC MAC, interface and independently verified router Ed25519 host fingerprint. Generate a dedicated key in the wizard. Authorize only the generated restricted public key in OpenWrt's /etc/dropbear/authorized_keys. Do not authorize an unrestricted duplicate. Test SSH and Wake-on-LAN, then save the configuration and test the saved configuration. Never share private keys, tokens or personal network details in GitHub.

Shut down the HTPC, reopen the remote and press Power On. A successful wake response confirms command execution, not that the PC has booted. Verify automatic reconnection.

## Waking more than one TV

The router setup (address, fingerprint, SSH key) is saved once, for the TV named in `XLAB_WAKE_DEVICE`. Every other TV reuses it and only needs its MAC: pick that TV in the app and enter it under **Settings → Wake-on-LAN** (saved in the gateway's wake-state volume), or add a `"mac"` (and, if it sits on a different router interface, `"iface"`) to its entry in `XLAB_DEVICES`, e.g.

```ini
XLAB_DEVICES='[{"id":"living","name":"Living Room","url":"http://LIVING_TV_IP:8765","mac":"AA:BB:CC:DD:EE:01"},{"id":"bedroom","name":"Bedroom","url":"http://BEDROOM_TV_IP:8765"}]'
```

then `docker compose up -d --build --force-recreate`. Power On appears for every TV with a MAC (and for `XLAB_WAKE_DEVICE`).

The key on the router is locked to one MAC by its forced command, so on OpenWrt switch it to the allow-list helper once:

```sh
# on the router
scp deploy/openwrt-xlab-wake.sh root@ROUTER:/usr/bin/xlab-wake   # or paste it with vi
chmod 755 /usr/bin/xlab-wake
printf '%s\n' AA:BB:CC:DD:EE:01 AA:BB:CC:DD:EE:02 > /etc/xlab-wake.macs   # every TV's MAC
sed -i 's#command="/usr/bin/etherwake[^"]*"#command="/usr/bin/xlab-wake"#' /etc/dropbear/authorized_keys
```

The helper only runs `etherwake` for MACs listed in `/etc/xlab-wake.macs`, so the key still can't do anything else.

## Updates

Manual: git pull followed by docker compose up -d --build. Alternatively run bash deploy/update-docker.sh from the checkout to check for updates, build and perform basic health checks with attempted image rollback. Test this path before enabling unattended updates.

For automatic checks, create a systemd oneshot service with ExecStart=/bin/bash /PATH/TO/xlab-remote/deploy/update-docker.sh, After=docker.service network-online.target and Requires=docker.service. Create a matching timer with OnBootSec=5min, OnUnitActiveSec=10min and WantedBy=timers.target. Enable the timer with systemctl enable --now. Fedora's existing updater runs independently when online; versions may briefly differ.

## Migration from a standalone wake service

Keep the old service until the Docker gateway passes a shutdown wake test. Then disable and remove the old service, revoke its dedicated SSH key and remove obsolete private credentials. Preserve the reverse proxy's token environment file. Back up the Docker wake-state volume securely if needed.
