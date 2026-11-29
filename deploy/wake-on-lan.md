# Wake-on-LAN deployment

Keep the existing authenticated Caddy site. Do not expose either backend directly to the internet.

## WireGuard LXC

Copy server/wake_helper.py to /opt/xlab-wake/wake_helper.py and server/xlab-wake.service to /etc/systemd/system/xlab-wake.service. Install Python 3. Create /etc/xlab-wake.env (root owned, mode 0600):

```ini
XLAB_WOL_MAC=AA:BB:CC:DD:EE:FF
XLAB_WOL_BROADCAST=192.168.1.255
XLAB_WOL_BIND=10.0.0.2
XLAB_WOL_TOKEN=REPLACE_WITH_RANDOM_SECRET
```

Replace every example with your actual Ethernet MAC, LAN subnet broadcast, LXC WireGuard IP and a random secret (openssl rand -hex 32). Restrict TCP 8766 to the VPS WireGuard IP using the LXC firewall. Run sudo systemctl daemon-reload and sudo systemctl enable --now xlab-wake. The LXC must be able to send broadcasts on the TV's Ethernet LAN.

## VPS

Build the frontend with npm install and npm run build on a trusted machine, then copy dist/ to /srv/xlab-remote/ on the VPS. Refresh these files on every frontend update. Preserve existing TLS/client authentication and authorization for ALL routes. Adapt the following routing inside the authenticated Caddy site, replacing example addresses and secret. Keep the secret server-side only, in a restricted Caddy environment file.

```caddy
@wake {
    path /api/wake
    method POST
    header Origin https://remote.xlabserver.com
}
handle @wake {
    reverse_proxy 10.0.0.2:8766 {
        header_up Authorization "Bearer {$XLAB_WOL_TOKEN}"
    }
}
handle /api/wake {
    respond 403
}
@backend path /api/* /ws/*
handle @backend {
    reverse_proxy 192.168.1.50:8765
}
handle {
    root * /srv/xlab-remote
    try_files {path} /index.html
    file_server
}
```

Validate Caddy before reloading. Use the real site origin in the matcher. Use same-origin backend settings in the remote. Confirm an unauthenticated request is rejected and that the frontend loads with the TV off. A 204 means a packet was sent, not that the PC has booted.

## Fedora

Check Ethernet wake support with ethtool and enable magic-packet wake in the active NetworkManager Ethernet profile if needed. Test from the LXC first. BIOS support alone does not guarantee wake from shutdown.

## Optional SSH setup wizard

Install python3-paramiko in the TV backend's Python environment. Set these environment variables for the user service temporarily:
```ini
XLAB_WAKE_SETUP=1
XLAB_WAKE_SETUP_HOST=YOUR_VPS_IP
XLAB_WAKE_SETUP_ORIGIN=https://YOUR_REMOTE_HOSTNAME
```
Restart the user service. Only enable this on an authenticated HTTPS site with direct backend access restricted to trusted peers. Obtain the VPS SSH host fingerprint independently from its console (ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub). Use a dedicated temporary SSH key if possible. In Settings > Wake-on-LAN setup, paste the key, enter the verified fingerprint and the LXC address and matching 64-character hex wake token. The wizard stages xlab-wake.caddy in the VPS SSH user's home, without overwriting an existing file. It does not install the LXC service, deploy the frontend, or modify/reload Caddy. Review the fragment privately (it contains the token), move it to a restricted location readable by Caddy, import it inside the existing authenticated site, validate and reload Caddy. Remove the staging copy. Disable XLAB_WAKE_SETUP and restart the TV service immediately after setup. Revoke the temporary SSH key. Test the Power On button from shutdown. Never paste private keys into logs or GitHub.
