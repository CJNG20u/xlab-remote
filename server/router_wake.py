"""Loopback-only VPS wake service; Caddy must authenticate every route."""
import os, re, subprocess, hmac, json, ipaddress, tempfile, secrets
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Lock

DEVICES = {}
WAKE_DEVICE = ""
MACS = {}
IFACES = {}
if os.environ.get("XLAB_DEVICES", "").strip():
    from gateway_devices import device_status, load_devices, load_macs

    DEVICES, WAKE_DEVICE = load_devices()
    MACS = load_macs()
    IFACES = {e["id"]: e["iface"] for e in json.loads(os.environ["XLAB_DEVICES"])
              if isinstance(e, dict) and isinstance(e.get("iface"), str)
              and re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,31}", e["iface"])}
MAC_RE = re.compile(r"(?:[0-9A-Fa-f]{2}:){5}[0-9A-Fa-f]{2}")
IFACE_RE = re.compile(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,31}")

WAKE_LOCK = Lock()

TOKEN = os.environ["XLAB_WOL_TOKEN"]
if len(TOKEN) < 32:
    raise ValueError("Invalid token")
STATE = Path("/var/lib/xlab-router-wake")
ACTIVE = STATE / "active.json"
DRAFT = STATE / "draft.json"
DEVICE_MACS = STATE / "device-macs.json"   # MACs saved per TV from the app


def device_wake_targets():
    """{tv: {"mac": ..., "iface": ...}} from XLAB_DEVICES "mac"/"iface", overridden
    by values saved in the app. iface None = use the router setup's interface."""
    targets = {k: {"mac": v, "iface": IFACES.get(k)} for k, v in MACS.items()}
    try:
        saved = json.loads(DEVICE_MACS.read_text())
    except (OSError, ValueError):
        saved = {}
    for k, v in (saved.items() if isinstance(saved, dict) else []):
        if k not in DEVICES:
            continue
        if isinstance(v, str):  # older format: MAC only
            v = {"mac": v}
        if isinstance(v, dict) and MAC_RE.fullmatch(str(v.get("mac", ""))):
            iface = v.get("iface")
            targets[k] = {"mac": v["mac"].upper(),
                          "iface": iface if isinstance(iface, str) and IFACE_RE.fullmatch(iface) else None}
    return targets


def device_macs():
    return {k: t["mac"] for k, t in device_wake_targets().items()}


def wakeable():
    """TVs that can be woken: the router-setup TV plus every TV with a MAC.
    They all share the one saved router setup (same router, same SSH key)."""
    return frozenset(([WAKE_DEVICE] if WAKE_DEVICE else []) + list(device_macs()))

def write(path, data):
    fd, name = tempfile.mkstemp(dir=STATE)
    with os.fdopen(fd, "w") as f:
        json.dump(data, f)
    os.replace(name, path)

def load(path):
    return json.loads(path.read_text())

def validate(d):
    host = str(ipaddress.IPv4Address(d["host"]))
    mac, iface, pin = d["mac"], d["iface"], d["pin"]
    if not re.fullmatch(r"(?:[0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}", mac):
        raise ValueError()
    if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.-]*", iface):
        raise ValueError()
    if not re.fullmatch(r"SHA256:[A-Za-z0-9+/]{43}", pin):
        raise ValueError()
    return dict(host=host, mac=mac, iface=iface, pin=pin)

def run(args):
    return subprocess.check_output(args, timeout=12, stderr=subprocess.DEVNULL, text=True)

def wake(d):
    subprocess.run(["/usr/bin/ssh", "-F", "/dev/null", "-o", "BatchMode=yes",
        "-o", "StrictHostKeyChecking=yes", "-o", "IdentitiesOnly=yes",
        "-o", "UserKnownHostsFile="+d["known"], "-o", "ConnectTimeout=5",
        "-i", d["key"], "root@"+d["host"], "/usr/bin/etherwake", "-b", "-i", d["iface"], d["mac"]],
        timeout=12, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

def public(d):
    return {k:d[k] for k in ("host","mac","iface","pin","public","tested")}

class Handler(BaseHTTPRequestHandler):
    def reply(self, data, status=200, headers=None):
        self.send_response(status)
        self.send_header("Content-Type","application/json")
        self.send_header("Cache-Control","no-store")
        for key, value in (headers or {}).items():
            self.send_header(key, value)
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())
    def do_GET(self):
        if self.path == "/api/devices" and DEVICES:
            self.reply(device_status(DEVICES, wakeable()), headers={"X-XLAB-Wake-Device": WAKE_DEVICE})
        else:
            self.reply({"error": "Not found"}, 404)

    def do_POST(self):
        if not hmac.compare_digest(self.headers.get("Authorization",""), "Bearer "+TOKEN):
            self.reply({"error":"Forbidden"},403)
            return
        target = self.headers.get("X-XLAB-Wake-Device")
        self.target = target
        if DEVICES:
            if target not in DEVICES:
                self.reply({"error": "Wake is unavailable for this device"}, 403)
                return
            if target != WAKE_DEVICE:
                # Other TVs: wake + their own MAC settings (reusing the routes
                # Caddy already allows: config/status and config/save).
                with WAKE_LOCK:
                    self.handle_device()
                return
        with WAKE_LOCK:
            self.handle_wake()

    def handle_device(self):
        """Wake-on-LAN for a TV that shares the router setup of WAKE_DEVICE."""
        route, dev = self.path, self.target
        targets = device_wake_targets()
        mine = targets.get(dev) or {}
        try:
            if route == "/api/wake/config/status":
                active = load(ACTIVE) if ACTIVE.exists() else None
                self.reply({
                    "shared": True,
                    "routerDevice": WAKE_DEVICE or None,
                    "router": {"host": active["host"], "iface": active["iface"]} if active else None,
                    "mac": mine.get("mac"),
                    "iface": mine.get("iface"),
                    "fromEnv": dev in MACS and dev not in json.loads(DEVICE_MACS.read_text() if DEVICE_MACS.exists() else "{}"),
                })
            elif route == "/api/wake/config/save":
                n = int(self.headers.get("Content-Length", "0"))
                if not 0 < n <= 4096:
                    raise ValueError()
                body = json.loads(self.rfile.read(n))
                mac = str(body.get("mac", "")).strip().upper()
                iface = str(body.get("iface", "") or "").strip()
                saved = json.loads(DEVICE_MACS.read_text()) if DEVICE_MACS.exists() else {}
                if mac:
                    if not MAC_RE.fullmatch(mac):
                        self.reply({"error": "MAC must look like AA:BB:CC:DD:EE:FF"}, 400)
                        return
                    if iface and not IFACE_RE.fullmatch(iface):
                        self.reply({"error": "Interface must be a name like br-lan or lan2"}, 400)
                        return
                    saved[dev] = {"mac": mac, "iface": iface or None}
                else:
                    saved.pop(dev, None)
                write(DEVICE_MACS, saved)
                t = device_wake_targets().get(dev) or {}
                self.reply({"ok": True, "mac": t.get("mac"), "iface": t.get("iface")})
            elif route == "/api/wake":
                mac = mine.get("mac")
                if not mac:
                    self.reply({"error": "No MAC address saved for this TV"}, 400)
                    return
                if not ACTIVE.exists():
                    self.reply({"error": "Set up the router first (on " + (WAKE_DEVICE or "the router TV") + ")"}, 400)
                    return
                active = load(ACTIVE)
                wake(dict(active, mac=mac, iface=mine.get("iface") or active["iface"]))
                self.send_response(204)
                self.end_headers()
            else:
                self.reply({"error": "Router setup is managed on " + (WAKE_DEVICE or "the router TV")}, 403)
        except Exception:
            self.reply({"error": "Wake failed. Check the router setup and this TV's MAC."}, 400)

    def handle_wake(self):
        try:
            route = self.path
            if route == "/api/wake":
                d = load(ACTIVE) if ACTIVE.exists() else dict(host=str(ipaddress.IPv4Address(os.environ["XLAB_ROUTER_IP"])),mac=os.environ["XLAB_WOL_MAC"],iface=os.environ.get("XLAB_WOL_INTERFACE","br-lan"),known="/etc/xlab-router-wake/known_hosts",key="/etc/xlab-router-wake/id_ed25519")
                t = device_wake_targets().get(getattr(self, "target", None) or "")
                if t:
                    d = dict(d, mac=t["mac"], iface=t.get("iface") or d["iface"])
                wake(d)
                self.send_response(204)
                self.end_headers()
                return
            if route == "/api/wake/config/status":
                self.reply({"draft":public(load(DRAFT)) if DRAFT.exists() else None,"active":public(load(ACTIVE)) if ACTIVE.exists() else None})
            elif route == "/api/wake/config/reset":
                DRAFT.unlink(missing_ok=True)
                self.reply({"ok":True})
            elif route == "/api/wake/config/prepare":
                n = int(self.headers.get("Content-Length","0"))
                if not 0 < n <= 32768:
                    raise ValueError()
                payload = json.loads(self.rfile.read(n))
                d = validate(payload)
                folder = Path(tempfile.mkdtemp(dir=STATE))
                key = str(folder/"key")
                known = str(folder/"known_hosts")
                scan = run(["/usr/bin/ssh-keyscan","-T","5","-t","ed25519",d["host"]])
                Path(known).write_text(scan)
                fingerprint = run(["/usr/bin/ssh-keygen","-lf",known]).split()[1]
                if not hmac.compare_digest(fingerprint,d["pin"]):
                    raise ValueError()
                existing = payload.get("privateKey", "")
                if existing:
                    if not isinstance(existing, str) or len(existing) > 16000 or not existing.startswith("-----BEGIN OPENSSH PRIVATE KEY-----"):
                        raise ValueError()
                    fd = os.open(key, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                    with os.fdopen(fd, "w") as f:
                        f.write(existing.strip()+"\n")
                    pub = run(["/usr/bin/ssh-keygen","-y","-P","","-f",key]).strip()
                    if not pub.startswith("ssh-ed25519 "):
                        raise ValueError()
                else:
                    run(["/usr/bin/ssh-keygen","-q","-t","ed25519","-N","","-f",key])
                    pub = Path(key+".pub").read_text().strip()
                d.update(key=key,known=known,tested=False,public='command="/usr/bin/etherwake -b -i '+d["iface"]+' '+d["mac"]+'",no-port-forwarding,no-agent-forwarding,no-X11-forwarding,no-pty '+pub)
                write(DRAFT,d)
                self.reply(public(d))
            elif route == "/api/wake/config/test":
                d = load(DRAFT)
                d["tested"] = False
                write(DRAFT,d)
                wake(d)
                d["tested"] = True
                write(DRAFT,d)
                self.reply(public(d))
            elif route == "/api/wake/config/save":
                d = load(DRAFT)
                if not d["tested"]:
                    raise ValueError()
                write(ACTIVE,d)
                DRAFT.unlink()
                self.reply({"ok":True})
            else:
                self.reply({"error":"Not found"},404)
        except Exception:
            self.reply({"error":"Operation failed. Verify router address, host fingerprint, authorized key and wake command."},400)

ThreadingHTTPServer(("127.0.0.1",8766),Handler).serve_forever()
