"""
Open apps ("recents") for the remote: list, switch to, close one, close all.

KWin (Wayland) doesn't offer a D-Bus call that lists windows, so we load a
tiny KWin script that collects the windows and calls back into a D-Bus
service this backend owns (org.xlab.Remote). Needs python3-dbus and
python3-gobject, both already on Fedora KDE.
"""

from __future__ import annotations

import asyncio
import configparser
import json
import logging
import os
import re
import secrets
import shutil
import threading
from pathlib import Path

from aiohttp import web

log = logging.getLogger("xlab-remote.windows")

HOME = Path.home()
BUS_NAME = "org.xlab.Remote"
STATE_DIR = Path(os.environ.get("XDG_STATE_HOME", HOME / ".local/state")) / "xlab-remote"
ID_RE = re.compile(r"^[A-Za-z0-9{}\-]+$")

_loop: asyncio.AbstractEventLoop | None = None
_waiters: dict[str, asyncio.Future] = {}
_bridge_ok = False
_bridge_error = ""


# --------------------------------------------------------------------------
# D-Bus service (runs a GLib main loop in a thread)
# --------------------------------------------------------------------------


def _deliver(token: str, payload: str) -> None:
    fut = _waiters.pop(token, None)
    if fut and not fut.done():
        fut.set_result(payload)


def _bridge_thread() -> None:
    global _bridge_ok, _bridge_error
    try:
        import dbus
        import dbus.service
        from dbus.mainloop.glib import DBusGMainLoop
        from gi.repository import GLib
    except ImportError as exc:
        _bridge_error = f"missing python3-dbus / python3-gobject ({exc})"
        log.error("open apps disabled: %s", _bridge_error)
        return

    DBusGMainLoop(set_as_default=True)

    class Service(dbus.service.Object):
        @dbus.service.method(BUS_NAME, in_signature="ss", out_signature="")
        def Report(self, token, payload):  # noqa: N802 (D-Bus name)
            if _loop:
                _loop.call_soon_threadsafe(_deliver, str(token), str(payload))

    try:
        bus = dbus.SessionBus()
        name = dbus.service.BusName(BUS_NAME, bus, replace_existing=True, allow_replacement=True)
        Service(name, "/")
        _bridge_ok = True
        log.info("D-Bus bridge ready (%s)", BUS_NAME)
        GLib.MainLoop().run()
    except Exception as exc:  # pragma: no cover
        _bridge_error = str(exc)
        log.error("D-Bus bridge failed: %s", exc)


def start(loop: asyncio.AbstractEventLoop, session_env: dict) -> None:
    global _loop
    _loop = loop
    for k in ("DBUS_SESSION_BUS_ADDRESS", "XDG_RUNTIME_DIR"):
        if session_env.get(k):
            os.environ.setdefault(k, session_env[k])
    threading.Thread(target=_bridge_thread, name="dbus-bridge", daemon=True).start()


# --------------------------------------------------------------------------
# KWin scripts
# --------------------------------------------------------------------------

JS_PRELUDE = r"""
const all = workspace.windowList ? workspace.windowList() : workspace.clientList();
const active = workspace.activeWindow !== undefined ? workspace.activeWindow : workspace.activeClient;
function apps() {
    const out = [];
    for (let i = 0; i < all.length; i++) {
        const w = all[i];
        if (!w.normalWindow || w.skipTaskbar || w.skipSwitcher) continue;
        out.push(w);
    }
    return out;
}
function wid(w) { return String(w.internalId); }
"""

JS_LIST = r"""
const list = apps().map(function (w) {
    return {
        id: wid(w),
        title: String(w.caption || ""),
        appId: String(w.desktopFileName || w.resourceClass || ""),
        resourceClass: String(w.resourceClass || ""),
        minimized: !!w.minimized,
        active: w === active,
        pid: w.pid || 0
    };
});
callDBus("org.xlab.Remote", "/", "org.xlab.Remote", "Report", "__TOKEN__", JSON.stringify(list));
"""

JS_ACTIVATE = r"""
apps().forEach(function (w) {
    if (wid(w) === "__ID__") {
        w.minimized = false;
        if (workspace.activeWindow !== undefined) { workspace.activeWindow = w; } else { workspace.activeClient = w; }
    }
});
callDBus("org.xlab.Remote", "/", "org.xlab.Remote", "Report", "__TOKEN__", "ok");
"""

JS_CLOSE = r"""
apps().forEach(function (w) {
    if (wid(w) === "__ID__") { w.closeWindow(); }
});
callDBus("org.xlab.Remote", "/", "org.xlab.Remote", "Report", "__TOKEN__", "ok");
"""

JS_ACTIVE = r"""
const w = active;
if (w && w.normalWindow) {
    if ("__ACTION__" === "maximize") {
        const full = w.maximizeMode === 3;
        w.setMaximize(!full, !full);
    } else if ("__ACTION__" === "fullscreen") {
        w.fullScreen = !w.fullScreen;
    }
}
callDBus("org.xlab.Remote", "/", "org.xlab.Remote", "Report", "__TOKEN__", w ? "ok" : "none");
"""

JS_CLOSE_ALL = r"""
apps().forEach(function (w) { w.closeWindow(); });
callDBus("org.xlab.Remote", "/", "org.xlab.Remote", "Report", "__TOKEN__", "ok");
"""


async def _cmd(*args: str, env: dict, timeout: float = 4) -> tuple[int, str]:
    if not shutil.which(args[0]):
        return 127, ""
    try:
        proc = await asyncio.create_subprocess_exec(
            *args, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT, env=env
        )
        out, _ = await asyncio.wait_for(proc.communicate(), timeout)
        return proc.returncode or 0, out.decode("utf-8", "replace")
    except (asyncio.TimeoutError, OSError):
        return 1, ""


def _dbus(path: str, method: str, *args: str) -> list[str]:
    return ["dbus-send", "--session", "--print-reply", "--type=method_call",
            "--dest=org.kde.KWin", path, method, *args]


_script_lock = asyncio.Lock()


async def run_kwin(body: str, env: dict, wait: bool = True, **subs: str) -> str | None:
    """Load + run a KWin script; return what it Report()s (or None)."""
    token = secrets.token_hex(6)
    src = JS_PRELUDE + body.replace("__TOKEN__", token)
    for k, v in subs.items():
        src = src.replace(f"__{k.upper()}__", v)
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    path = STATE_DIR / f"kwin-{token}.js"
    path.write_text(src)
    name = f"xlab-remote-{token}"
    fut: asyncio.Future = asyncio.get_running_loop().create_future()
    _waiters[token] = fut
    try:
        async with _script_lock:
            code, out = await _cmd(*_dbus("/Scripting", "org.kde.kwin.Scripting.loadScript",
                                          f"string:{path}", f"string:{name}"), env=env)
            m = re.search(r"int32\s+(-?\d+)", out)
            if code != 0 or not m or int(m.group(1)) < 0:
                log.warning("kwin loadScript failed: %s", out.strip()[:200])
                return None
            sid = m.group(1)
            for p in (f"/Scripting/Script{sid}", f"/{sid}"):
                rc, _ = await _cmd(*_dbus(p, "org.kde.kwin.Script.run"), env=env)
                if rc == 0:
                    break
            try:
                return await asyncio.wait_for(fut, 2.5) if wait and _bridge_ok else None
            except asyncio.TimeoutError:
                log.warning("kwin script did not report back")
                return None
            finally:
                await _cmd(*_dbus("/Scripting", "org.kde.kwin.Scripting.unloadScript",
                                  f"string:{name}"), env=env)
    finally:
        _waiters.pop(token, None)
        path.unlink(missing_ok=True)


async def active_window(action: str, env: dict) -> bool:
    """Toggle maximize / fullscreen on the app that's on screen."""
    if action not in ("maximize", "fullscreen") or not _bridge_ok:
        return False
    return (await run_kwin(JS_ACTIVE, env, action=action)) is not None


# --------------------------------------------------------------------------
# Icons (.desktop lookup)
# --------------------------------------------------------------------------

DESKTOP_DIRS = [
    HOME / ".local/share/flatpak/exports/share/applications",
    Path("/var/lib/flatpak/exports/share/applications"),
    HOME / ".local/share/applications",
    Path("/usr/local/share/applications"),
    Path("/usr/share/applications"),
]
ICON_BASES = [
    HOME / ".local/share/flatpak/exports/share/icons",
    Path("/var/lib/flatpak/exports/share/icons"),
    HOME / ".local/share/icons",
    Path("/usr/share/icons"),
]
ICON_SIZES = ["256x256", "512x512", "128x128", "96x96", "64x64", "48x48", "scalable"]
_icon_cache: dict[str, Path | None] = {}


def _desktop_icon_name(app_id: str) -> str:
    for d in DESKTOP_DIRS:
        f = d / f"{app_id}.desktop"
        if f.is_file():
            cp = configparser.ConfigParser(interpolation=None, strict=False)
            try:
                cp.read(f, encoding="utf-8")
                return cp.get("Desktop Entry", "Icon", fallback=app_id)
            except Exception:
                return app_id
    return app_id


def find_icon(app_id: str) -> Path | None:
    if app_id in _icon_cache:
        return _icon_cache[app_id]
    found = None
    name = _desktop_icon_name(app_id)
    if name.startswith("/") and Path(name).is_file():
        found = Path(name)
    else:
        for base in ICON_BASES:
            for theme in ("hicolor", "breeze", "Adwaita"):
                for size in ICON_SIZES:
                    for ext in ("png", "svg"):
                        for sub in ("apps", "places", "devices"):
                            p = base / theme / size / sub / f"{name}.{ext}"
                            if p.is_file():
                                found = p
                                break
                        if found:
                            break
                    if found:
                        break
                if found:
                    break
            if found:
                break
        if not found:
            for ext in ("png", "svg", "xpm"):
                p = Path("/usr/share/pixmaps") / f"{name}.{ext}"
                if p.is_file():
                    found = p
                    break
    _icon_cache[app_id] = found
    return found


def _app_name(app_id: str) -> str:
    for d in DESKTOP_DIRS:
        f = d / f"{app_id}.desktop"
        if f.is_file():
            cp = configparser.ConfigParser(interpolation=None, strict=False)
            try:
                cp.read(f, encoding="utf-8")
                return cp.get("Desktop Entry", "Name", fallback="")
            except Exception:
                return ""
    return ""


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------


def setup(app: web.Application, session_env) -> None:
    async def need_bridge() -> web.Response | None:
        if not _bridge_ok:
            return web.json_response(
                {"error": f"Open apps unavailable: {_bridge_error or 'starting up'}"}, status=503
            )
        return None

    async def list_h(request: web.Request) -> web.Response:
        if (e := await need_bridge()):
            return e
        raw = await run_kwin(JS_LIST, session_env())
        if raw is None:
            return web.json_response({"error": "KWin did not answer"}, status=502)
        try:
            wins = json.loads(raw)
        except ValueError:
            wins = []
        for w in wins:
            w["appName"] = _app_name(w.get("appId", "")) if w.get("appId") else ""
        return web.json_response({"windows": wins})

    async def body_id(request: web.Request) -> str:
        try:
            data = await request.json()
        except Exception:
            raise web.HTTPBadRequest(text="Expected JSON")
        wid = str(data.get("id", ""))
        if not ID_RE.match(wid):
            raise web.HTTPBadRequest(text="Bad window id")
        return wid

    async def activate_h(request: web.Request) -> web.Response:
        if (e := await need_bridge()):
            return e
        await run_kwin(JS_ACTIVATE, session_env(), id=await body_id(request))
        return web.json_response({"ok": True})

    async def close_h(request: web.Request) -> web.Response:
        if (e := await need_bridge()):
            return e
        await run_kwin(JS_CLOSE, session_env(), id=await body_id(request))
        return web.json_response({"ok": True})

    async def close_all_h(request: web.Request) -> web.Response:
        if (e := await need_bridge()):
            return e
        await run_kwin(JS_CLOSE_ALL, session_env())
        return web.json_response({"ok": True})

    async def icon_h(request: web.Request) -> web.StreamResponse:
        app_id = request.query.get("app", "")
        if not re.match(r"^[A-Za-z0-9_.\-]+$", app_id):
            raise web.HTTPNotFound()
        p = find_icon(app_id) or find_icon(app_id.lower())
        if not p:
            raise web.HTTPNotFound()
        resp = web.FileResponse(p)
        resp.headers["Cache-Control"] = "public, max-age=86400"
        return resp

    r = app.router
    r.add_get("/api/windows", list_h)
    r.add_post("/api/windows/activate", activate_h)
    r.add_post("/api/windows/close", close_h)
    r.add_post("/api/windows/close-all", close_all_h)
    r.add_get("/api/windows/icon", icon_h)

    async def on_start(app: web.Application) -> None:
        start(asyncio.get_running_loop(), session_env())

    app.on_startup.append(on_start)
