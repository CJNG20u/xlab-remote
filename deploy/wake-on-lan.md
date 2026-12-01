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

Set `XLAB_HTPC_HOST` for a single TV, or set `XLAB_DEVICES` for [multiple TVs](../README.md#add-another-tv). Wake-on-LAN is set up per TV in the app (see [Waking more than one TV](#waking-more-than-one-tv)); `XLAB_WAKE_DEVICE` is only needed to move an older single setup to a TV. The wake-state volume retains saved configuration and SSH credentials. Never use docker compose down -v unless intentionally deleting them.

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

Each TV has its own Wake-on-LAN setup (router, MAC, interface, key), saved per TV in the gateway's wake-state volume. Pick the TV in the app and open **Settings → Wake-on-LAN**. For the second and later TVs choose **Reuse router key from …** another TV: it copies that TV's tested router address, host fingerprint and SSH key, and you only enter this TV's MAC and router interface.

Upgrading from a single shared setup: on start, the gateway copies it to the TV named in `XLAB_WAKE_DEVICE`, and to any TV that had a MAC saved in the app or a `"mac"`/`"iface"` in `XLAB_DEVICES`.

If the router key is restricted to one MAC with a forced command, either authorize a separate key per TV, or switch it to the allow-list helper `deploy/openwrt-xlab-wake.sh`:

```sh
# on the router
cat > /usr/bin/xlab-wake   # paste deploy/openwrt-xlab-wake.sh, then Ctrl+D
chmod 755 /usr/bin/xlab-wake
printf '%s\n' AA:BB:CC:DD:EE:01 AA:BB:CC:DD:EE:02 > /etc/xlab-wake.macs   # every TV's MAC
sed -i 's#command="/usr/bin/etherwake[^"]*"#command="/usr/bin/xlab-wake"#' /etc/dropbear/authorized_keys
```

## Updates

Manual: git pull followed by docker compose up -d --build. Alternatively run bash deploy/update-docker.sh from the checkout to check for updates, build and perform basic health checks with attempted image rollback. Test this path before enabling unattended updates.

For automatic checks, create a systemd oneshot service with ExecStart=/bin/bash /PATH/TO/xlab-remote/deploy/update-docker.sh, After=docker.service network-online.target and Requires=docker.service. Create a matching timer with OnBootSec=5min, OnUnitActiveSec=10min and WantedBy=timers.target. Enable the timer with systemctl enable --now. Fedora's existing updater runs independently when online; versions may briefly differ.

## Migration from a standalone wake service

Keep the old service until the Docker gateway passes a shutdown wake test. Then disable and remove the old service, revoke its dedicated SSH key and remove obsolete private credentials. Preserve the reverse proxy's token environment file. Back up the Docker wake-state volume securely if needed.
