"""Run on the always-on VPS, behind authenticated Caddy."""
import os
import re
import subprocess
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer
import ipaddress

HOST = str(ipaddress.IPv4Address(os.environ["XLAB_ROUTER_IP"]))
MAC = os.environ["XLAB_WOL_MAC"]
IFACE = os.environ.get("XLAB_WOL_INTERFACE", "br-lan")
TOKEN = os.environ["XLAB_WOL_TOKEN"]
if not re.fullmatch(r"(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", MAC):
    raise ValueError("Invalid MAC")
if not re.fullmatch(r"[a-zA-Z0-9_.-]+", IFACE) or IFACE.startswith("-") or len(TOKEN) < 32:
    raise ValueError("Invalid configuration")

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/api/wake":
            self.send_error(404)
            return
        if not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + TOKEN):
            self.send_error(403)
            return
        try:
            subprocess.run(["/usr/bin/ssh", "-F", "/dev/null", "-o", "BatchMode=yes",
                "-o", "StrictHostKeyChecking=yes", "-o", "IdentitiesOnly=yes",
                "-o", "UserKnownHostsFile=/etc/xlab-router-wake/known_hosts",
                "-o", "ConnectTimeout=5", "-i", "/etc/xlab-router-wake/id_ed25519",
                "root@" + HOST, "/usr/bin/etherwake", "-i", IFACE, MAC],
                timeout=12, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except (OSError, subprocess.SubprocessError):
            self.send_error(503, "Router wake failed")
            return
        self.send_response(204)
        self.end_headers()

HTTPServer(("127.0.0.1", 8766), Handler).serve_forever()
