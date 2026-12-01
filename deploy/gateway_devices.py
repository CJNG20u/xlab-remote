"""Validate the gateway registry, render nginx routes and probe TV health."""

import http.client
import json
import os
import re
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlsplit


MAC_RE = re.compile(r"(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}")


def load_macs():
    """Optional "mac" per TV in XLAB_DEVICES: {device_id: MAC} for Wake-on-LAN."""
    raw = os.environ.get("XLAB_DEVICES", "").strip()
    macs = {}
    for entry in (json.loads(raw) if raw else []):
        mac = entry.get("mac") if isinstance(entry, dict) else None
        if mac is None:
            continue
        if not isinstance(mac, str) or not MAC_RE.fullmatch(mac):
            raise ValueError("Invalid MAC for device " + str(entry.get("id")))
        macs[entry["id"]] = mac.upper()
    return macs


def load_devices():
    raw = os.environ.get("XLAB_DEVICES", "").strip()
    devices = {}
    if raw:
        entries = json.loads(raw)
        if not isinstance(entries, list) or not entries:
            raise ValueError("XLAB_DEVICES must be a non-empty JSON array when set")
        for entry in entries:
            device_id, name, url = (entry[key] for key in ("id", "name", "url"))
            if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,63}", device_id) or device_id in devices:
                raise ValueError("Invalid or duplicate device ID")
            if not isinstance(name, str) or not name.strip():
                raise ValueError("Device name is required")
            devices[device_id] = (name.strip(), parse_origin(url))
    wake_device = os.environ.get("XLAB_WAKE_DEVICE", "")
    if wake_device and wake_device not in devices:
        raise ValueError("XLAB_WAKE_DEVICE must identify a registered TV")
    return devices, wake_device


def parse_origin(url):
    origin = urlsplit(url)
    # Only origins are allowed. netloc is interpolated into the nginx config.
    if (origin.scheme not in ("http", "https") or
            not re.fullmatch(r"(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::[0-9]{1,5})?", origin.netloc) or
            origin.path not in ("", "/") or origin.query or origin.fragment or
            origin.port == 0):
        raise ValueError("Provide an HTTP(S) backend origin with an optional port")
    return origin


def proxy_routes(prefix, upstream):
    locations = []
    for endpoint in ("api", "ws"):
        uri = f"/{endpoint}/"
        settings = ("proxy_request_buffering off;\n        client_max_body_size 0;"
                    if endpoint == "api" else
                    "proxy_set_header Upgrade $http_upgrade;\n"
                    "        proxy_set_header Connection $connection_upgrade;\n"
                    "        proxy_read_timeout 3600s;\n"
                    "        proxy_send_timeout 3600s;")
        locations.append(f"""    location ^~ {prefix}{uri} {{
        proxy_pass {upstream}{uri};
        proxy_http_version 1.1;
        {settings}
    }}""")
    return "\n".join(locations)


def render(template, devices):
    if devices:
        routes = [
            "    location = /api/devices { proxy_pass http://127.0.0.1:8766; }",
            "    location /api/ { return 404; }",
            "    location /ws/ { return 404; }",
        ]
        for device_id, (_, origin) in devices.items():
            routes.append(proxy_routes(f"/d/{device_id}", f"{origin.scheme}://{origin.netloc}"))
    else:
        host = os.environ.get("XLAB_HTPC_HOST", "")
        port = os.environ.get("XLAB_HTPC_PORT", "8765")
        origin = parse_origin(f"http://{host}:{port}")
        routes = [
            "    location = /api/devices { return 404; }",
            proxy_routes("", f"http://{origin.netloc}"),
        ]
    return template.replace("# DEVICE_ROUTES", "\n".join(routes))


def probe(device, wakeable=frozenset()):
    device_id, (name, origin) = device
    result = dict(id=device_id, name=name, online=False, hostname=None, wake=device_id in wakeable)
    connection_type = http.client.HTTPSConnection if origin.scheme == "https" else http.client.HTTPConnection
    connection = connection_type(origin.hostname, origin.port, timeout=1)
    try:
        connection.request("GET", "/api/health")
        response = connection.getresponse()
        if response.status == 200:
            health = json.loads(response.read(8192))
            if isinstance(health, dict) and health.get("ok") is True:
                result["online"] = True
                result["hostname"] = health.get("hostname")
    except (OSError, http.client.HTTPException, ValueError):
        pass
    finally:
        connection.close()
    return result


def device_status(devices, wakeable=frozenset()):
    with ThreadPoolExecutor(max_workers=min(32, len(devices))) as pool:
        return list(pool.map(lambda d: probe(d, wakeable), devices.items()))


if __name__ == "__main__":
    devices, _ = load_devices()
    load_macs()  # validate
    print(render(Path(sys.argv[1]).read_text(), devices), end="")
