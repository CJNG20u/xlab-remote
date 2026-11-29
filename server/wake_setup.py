"""One-time VPS connectivity check and staging of a Wake-on-LAN Caddy fragment."""
import asyncio
import base64
import hashlib
import hmac
import io
import ipaddress
import os
import re
from aiohttp import web

def stage(data):
    import paramiko
    host = str(ipaddress.ip_address(data["host"]))
    lxc = str(ipaddress.IPv4Address(data["lxc"]))
    user = data["user"]
    origin = data["origin"]
    token = data["token"]
    fingerprint = data["fingerprint"]
    port = int(data.get("port", 22))
    if not re.fullmatch(r"[a-zA-Z_][a-zA-Z0-9_-]*", user):
        raise ValueError()
    if not re.fullmatch(r"https://[a-zA-Z0-9.-]+", origin):
        raise ValueError()
    if not re.fullmatch(r"[a-fA-F0-9]{64}", token) or not 1 <= port <= 65535:
        raise ValueError()
    if not re.fullmatch(r"SHA256:[A-Za-z0-9+/]{43}", fingerprint):
        raise ValueError()
    class Pinned(paramiko.MissingHostKeyPolicy):
        def missing_host_key(self, client, hostname, key):
            actual = "SHA256:" + base64.b64encode(hashlib.sha256(key.asbytes()).digest()).decode().rstrip("=")
            if not hmac.compare_digest(actual, fingerprint):
                raise paramiko.SSHException("Host key mismatch")
    key = None
    for cls in (paramiko.Ed25519Key, paramiko.RSAKey, paramiko.ECDSAKey):
        try:
            key = cls.from_private_key(io.StringIO(data["key"]), password=data.get("passphrase") or None)
            break
        except (paramiko.SSHException, ValueError):
            pass
    if key is None:
        raise ValueError()
    fragment = (
        "@wake {\n    path /api/wake\n    method POST\n    header Origin " + origin +
        "\n}\nhandle @wake {\n    reverse_proxy " + lxc + ":8766 {\n"
        '        header_up Authorization "Bearer ' + token + '"\n'
        "    }\n}\nhandle /api/wake {\n    respond 403\n}\n"
    )
    with paramiko.SSHClient() as client:
        client.set_missing_host_key_policy(Pinned())
        client.connect(host, port=port, username=user, pkey=key, look_for_keys=False,
                       allow_agent=False, timeout=8, banner_timeout=8, auth_timeout=8)
        with client.open_sftp() as sftp:
            sftp.get_channel().settimeout(10)
            # Exclusive creation: never overwrite an existing configuration.
            with sftp.open("xlab-wake.caddy", "wx") as f:
                sftp.chmod("xlab-wake.caddy", 0o600)
                f.write(fragment)
    return {"ok": True, "message": "SSH verified; xlab-wake.caddy staged in VPS home. Review and import it into the authenticated Caddy site."}

async def setup_h(request):
    # Explicit opt-in and fixed target prevent this becoming a general SSH proxy.
    if os.environ.get("XLAB_WAKE_SETUP") != "1":
        return web.json_response({"error": "Enable XLAB_WAKE_SETUP=1 on the TV first"}, status=403)
    if request.headers.get("Origin") != os.environ.get("XLAB_WAKE_SETUP_ORIGIN") or not request.headers.get("Origin"):
        raise web.HTTPForbidden()
    if request.content_length is None or request.content_length > 32768:
        raise web.HTTPRequestEntityTooLarge(max_size=32768, actual_size=request.content_length or 0)
    try:
        data = await request.json()
        if str(ipaddress.ip_address(data["host"])) != os.environ.get("XLAB_WAKE_SETUP_HOST"):
            raise ValueError()
        return web.json_response(await asyncio.to_thread(stage, data))
    except ImportError:
        return web.json_response({"error": "Install python3-paramiko on the TV"}, status=503)
    except Exception:
        return web.json_response({"error": "Setup failed: verify credentials, host fingerprint, address and that the staging file does not already exist."}, status=400)
