#!/usr/bin/env python3
"""Fixed-target Wake-on-LAN endpoint; deploy behind authenticated Caddy."""
import os
import socket
import re
import hmac
from http.server import BaseHTTPRequestHandler, HTTPServer

mac = os.environ["XLAB_WOL_MAC"]
if not re.fullmatch(r"(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", mac):
    raise ValueError("Invalid MAC")
packet = b"\xff" * 6 + bytes.fromhex(mac.replace(":", "")) * 16
broadcast = os.environ["XLAB_WOL_BROADCAST"]
token = os.environ["XLAB_WOL_TOKEN"]
if len(token) < 32:
    raise ValueError("Use a random token of at least 32 characters")

class Handler(BaseHTTPRequestHandler):
    def do_POST(self):
        if self.path != "/api/wake":
            self.send_error(404)
            return
        if not hmac.compare_digest(self.headers.get("Authorization", ""), "Bearer " + token):
            self.send_error(403)
            return
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_BROADCAST, 1)
                sock.sendto(packet, (broadcast, 9))
        except OSError:
            self.send_error(503, "Wake packet failed")
            return
        self.send_response(204)
        self.end_headers()

HTTPServer((os.environ["XLAB_WOL_BIND"], 8766), Handler).serve_forever()
