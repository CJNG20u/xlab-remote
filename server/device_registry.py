"""Gateway device registry. No network requests or credentials in this module."""
import ipaddress
import json
import os
import re
import tempfile
from pathlib import Path

DEVICE_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,47}")
LAN_RANGES = tuple(ipaddress.ip_network(n) for n in
                   ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"))

def validate_device(value):
    ident = value["id"]
    name = value["name"]
    if not isinstance(ident, str) or not DEVICE_ID.fullmatch(ident):
        raise ValueError("Invalid device ID")
    if not isinstance(name, str) or not name.strip() or len(name) > 80:
        raise ValueError("Invalid device name")
    host = ipaddress.IPv4Address(value["host"])
    if not any(host in network for network in LAN_RANGES):
        raise ValueError("Only private LAN IPv4 addresses are supported")
    port = value.get("port", 8765)
    if type(port) is not int or not 1 <= port <= 65535:
        raise ValueError("Invalid port")
    return dict(id=ident, name=name.strip(), host=str(host), port=port)

class DeviceRegistry:
    def __init__(self, state, default_host, default_port=8765):
        self.state = Path(state)
        self.path = self.state / "devices.json"
        self.default = validate_device(dict(id="default", name="TV",
                                            host=default_host, port=default_port))

    def load(self):
        if not self.path.exists():
            return [self.default.copy()]
        values = [validate_device(d) for d in json.loads(self.path.read_text())]
        ids = [d["id"] for d in values]
        if len(ids) != len(set(ids)) or "default" not in ids:
            raise ValueError("Invalid device registry")
        return values

    def save(self, devices):
        values = [validate_device(d) for d in devices]
        ids = [d["id"] for d in values]
        if len(ids) != len(set(ids)) or "default" not in ids or len(ids) > 32:
            raise ValueError("Invalid device registry")
        self.state.mkdir(mode=0o700, parents=True, exist_ok=True)
        fd, tmp = tempfile.mkstemp(dir=self.state)
        try:
            with os.fdopen(fd, "w") as stream:
                json.dump(values, stream)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(tmp, self.path)
        finally:
            Path(tmp).unlink(missing_ok=True)

    def get(self, ident):
        for device in self.load():
            if device["id"] == ident:
                return device
        raise KeyError("Unknown device")

    def wake_directory(self, ident):
        self.get(ident)
        # Keep the existing active.json and key paths for the original TV.
        return self.state if ident == "default" else self.state / "devices" / ident
