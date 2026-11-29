# OpenWrt wake setup

No LXC wake service is required. The VPS must reach the router via existing WireGuard. Verify /usr/bin/etherwake and the LAN interface on OpenWrt first.

On the VPS create a dedicated system account xlab-wake (no interactive login), install Python 3 and OpenSSH client, create /etc/xlab-router-wake owned by root with group xlab-wake and mode 0750. Generate a dedicated Ed25519 key there with ssh-keygen -t ed25519 -N '' -f /etc/xlab-router-wake/id_ed25519. Make the private key owned by xlab-wake with mode 0600. Independently verify the router SSH host key from its console before placing it in known_hosts in that directory.

On OpenWrt append the public key to /etc/dropbear/authorized_keys with a forced command and forwarding restrictions, substituting the verified MAC and interface:

```
command="/usr/bin/etherwake -i br-lan AA:BB:CC:DD:EE:FF",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty ssh-ed25519 PUBLIC_KEY
```

Verify your Dropbear version enforces these options; do not proceed with an unrestricted root key. Restrict router SSH to trusted WireGuard/LAN peers. Test the dedicated key from the VPS and verify a different requested command cannot execute.

Create /etc/xlab-router-wake/config, root-owned mode 0600:
```
XLAB_ROUTER_IP=192.168.1.1
XLAB_WOL_MAC=AA:BB:CC:DD:EE:FF
XLAB_WOL_INTERFACE=br-lan
XLAB_WOL_TOKEN=REPLACE_WITH_RANDOM_HEX_TOKEN
```
Generate token with openssl rand -hex 32. Install server/router_wake.py at /opt/xlab-router-wake/router_wake.py and server/xlab-router-wake.service in /etc/systemd/system/. Run systemctl daemon-reload and systemctl enable --now xlab-router-wake.

Follow VPS static frontend and authenticated Caddy routing instructions in wake-on-lan.md, but change wake upstream to 127.0.0.1:8766 and use the matching token. Do not expose port 8766. Validate Caddy before reload. Keep authentication for all routes. Disable the legacy setup environment flags. Update VPS static frontend after each build. Test from Settings, then shut down the TV and test Power On. HTTP 204 indicates command success, not confirmed boot.
