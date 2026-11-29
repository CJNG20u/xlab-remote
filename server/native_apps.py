"""Native desktop applications, without granting the remote sudo privileges."""
import asyncio
import os
import re
from pathlib import Path
from aiohttp import web

def entries():
    from gi.repository import Gio
    result = {}
    for app in Gio.AppInfo.get_all():
        if not app.should_show() or not isinstance(app, Gio.DesktopAppInfo):
            continue
        filename = app.get_filename()
        if not filename or "/flatpak/" in filename or app.get_string("X-Flatpak"):
            continue
        ident = app.get_id()
        if ident:
            result["native:" + ident] = app
    return result

async def package(app):
    p = await asyncio.create_subprocess_exec("rpm", "-qf", "--qf", "%{NAME}\\n",
        app.get_filename(), stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL)
    out, _ = await p.communicate()
    name = out.decode().strip()
    return name if p.returncode == 0 and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.+-]*", name) else None

async def listing():
    rows = []
    for ident, app in entries().items():
        rows.append(dict(id=ident, name=app.get_display_name(), summary=app.get_description() or "Native desktop application",
                         developer="", installed=True, installation="Native", updateAvailable=False))
    return rows

async def action(request, verb, spawn):
    if os.geteuid() == 0:
        raise web.HTTPForbidden()
    data = await request.json()
    app = entries().get(data.get("id"))
    if app is None:
        return web.json_response({"error": "Application not found"}, status=404)
    if verb == "launch":
        try:
            app.launch([], None)
        except Exception:
            return web.json_response({"error": "Could not launch application"}, status=500)
    elif verb == "uninstall":
        name = await package(app)
        allowed = set(os.environ.get("XLAB_REMOVABLE_RPMS", "").split())
        if not name or name not in allowed:
            return web.json_response({"error": "RPM removal is not enabled for this app"}, status=403)
        # No -y: the local user must authenticate and review the DNF transaction.
        if not spawn(["konsole", "--hold", "-e", "sudo", "dnf", "remove", "--", name]):
            return web.json_response({"error": "Could not open local removal prompt"}, status=500)
    else:
        return web.json_response({"error": "Unsupported native app action"}, status=400)
    return web.json_response({"ok": True})
