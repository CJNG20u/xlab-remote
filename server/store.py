"""
Store tab backend: browse, install, uninstall, update and launch Flathub apps.

Apps install into the *user* Flatpak installation (no root/password needed)
and show up in Plasma Bigscreen like any other app. App names, summaries and
icons come from Flathub's appstream data cached on the HTPC.
"""

from __future__ import annotations

import asyncio
import gzip
import logging
import os
import platform
import re
import shutil
import time
import xml.etree.ElementTree as ET
from pathlib import Path

from aiohttp import web

log = logging.getLogger("xlab-remote.store")

FLATHUB_REPO = "https://dl.flathub.org/repo/flathub.flatpakrepo"
HOME = Path.home()
ARCH = {"x86_64": "x86_64", "aarch64": "aarch64", "arm64": "aarch64"}.get(
    platform.machine(), platform.machine()
)
ID_RE = re.compile(r"^[A-Za-z0-9_.-]+$")
XML_LANG = "{http://www.w3.org/XML/1998/namespace}lang"

# Curated TV-friendly picks. IDs not found on Flathub are hidden automatically.
FEATURED: list[tuple[str, list[str]]] = [
    ("Movies & TV", [
        "com.stremio.Stremio", "tv.kodi.Kodi", "tv.plex.PlexHTPC", "tv.plex.PlexDesktop",
        "com.github.iwalton3.jellyfin-media-player", "org.jellyfin.JellyfinDesktop",
        "io.freetubeapp.FreeTube", "app.grayjay.Grayjay", "io.github.hypnotix.Hypnotix",
    ]),
    ("Games", [
        "com.valvesoftware.Steam", "com.heroicgameslauncher.hgl", "net.lutris.Lutris",
        "com.usebottles.bottles", "org.libretro.RetroArch", "org.DolphinEmu.dolphin-emu",
        "net.pcsx2.PCSX2", "net.rpcs3.RPCS3", "org.ppsspp.PPSSPP", "io.github.ryubing.Ryujinx",
        "net.kuribo64.melonDS", "org.supertuxproject.SuperTux", "net.supertuxkart.SuperTuxKart",
        "org.openttd.OpenTTD", "io.github.antimicrox.antimicrox",
    ]),
    ("Game streaming", [
        "com.moonlight_stream.Moonlight", "dev.lizardbyte.app.Sunshine",
        "com.parsecgaming.parsec", "com.steamlink.SteamLink",
    ]),
    ("Music & radio", [
        "com.spotify.Client", "de.haeckerfelix.Shortwave", "org.strawberrymusicplayer.strawberry",
        "com.github.KRTirtho.Spotube", "io.github.nate_xyz.Resonance",
    ]),
    ("Video players", [
        "org.videolan.VLC", "io.mpv.Mpv", "org.kde.haruna",
        "io.github.celluloid_player.Celluloid",
    ]),
    ("Browsers & chat", [
        "com.google.Chrome", "org.mozilla.firefox", "com.brave.Browser",
        "com.discordapp.Discord", "org.kde.aura.browser",
    ]),
]


async def _run(cmd: list[str], timeout: float = 30) -> tuple[int, str]:
    if not shutil.which(cmd[0]):
        return 127, ""
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT
        )
        out, _ = await asyncio.wait_for(proc.communicate(), timeout)
        return proc.returncode or 0, out.decode("utf-8", "replace")
    except (asyncio.TimeoutError, OSError):
        return 1, ""


def _appstream_dirs() -> list[Path]:
    """Active appstream folders for flathub, user first then system."""
    out = []
    for base in (HOME / ".local/share/flatpak", Path("/var/lib/flatpak")):
        d = base / "appstream" / "flathub" / ARCH / "active"
        if d.exists():
            out.append(d)
    return out


def _text(el: ET.Element, tag: str) -> str:
    for child in el.findall(tag):
        if child.get(XML_LANG) in (None, "C", "en", "en_US"):
            return (child.text or "").strip()
    return ""


class Catalog:
    def __init__(self) -> None:
        self.apps: dict[str, dict] = {}
        self.loaded_from: tuple[str, float] | None = None
        self.refreshed_at = 0.0
        self._lock = asyncio.Lock()

    def _parse(self, path: Path) -> dict[str, dict]:
        opener = gzip.open if path.suffix == ".gz" else open
        apps: dict[str, dict] = {}
        with opener(path, "rb") as fh:
            for _, el in ET.iterparse(fh, events=("end",)):
                if el.tag != "component":
                    continue
                if el.get("type") not in ("desktop-application", "desktop", "console-application"):
                    el.clear()
                    continue
                app_id = (el.findtext("id") or "").strip()
                if app_id.endswith(".desktop"):
                    app_id = app_id[: -len(".desktop")]
                bundle = el.find("bundle")
                if bundle is not None and bundle.text and bundle.get("type") == "flatpak":
                    parts = bundle.text.strip().split("/")
                    if len(parts) >= 2:
                        app_id = parts[1]
                if not app_id:
                    el.clear()
                    continue
                cats = [c.text for c in el.findall("categories/category") if c.text]
                dev = el.find("developer")
                developer = _text(dev, "name") if dev is not None else _text(el, "developer_name")
                apps[app_id] = {
                    "id": app_id,
                    "name": _text(el, "name") or app_id,
                    "summary": _text(el, "summary"),
                    "developer": developer,
                    "categories": cats,
                }
                el.clear()
        return apps

    async def load(self) -> None:
        for d in _appstream_dirs():
            for name in ("appstream.xml.gz", "appstream.xml"):
                p = d / name
                if p.is_file():
                    key = (str(p), p.stat().st_mtime)
                    if key == self.loaded_from:
                        return
                    try:
                        self.apps = await asyncio.to_thread(self._parse, p)
                        self.loaded_from = key
                        log.info("store catalog: %d apps from %s", len(self.apps), p)
                    except Exception as exc:
                        log.warning("could not parse %s: %s", p, exc)
                    return

    async def ensure(self, force_refresh: bool = False) -> None:
        async with self._lock:
            stale = time.time() - self.refreshed_at > 6 * 3600
            if force_refresh or stale or not self.apps:
                await _run(["flatpak", "remote-add", "--user", "--if-not-exists",
                            "flathub", FLATHUB_REPO], timeout=60)
                code, _ = await _run(["flatpak", "update", "--user", "--appstream",
                                      "-y", "flathub"], timeout=180)
                if code == 0:
                    self.refreshed_at = time.time()
            await self.load()


catalog = Catalog()


async def installed_apps() -> dict[str, dict]:
    code, out = await _run(
        ["flatpak", "list", "--app",
         "--columns=application,name,version,installation,origin"], timeout=20
    )
    apps = {}
    if code != 0:
        return apps
    for line in out.splitlines():
        cols = line.split("\t")
        if len(cols) < 4 or not ID_RE.match(cols[0]):
            continue
        apps[cols[0]] = {
            "id": cols[0],
            "name": cols[1] or cols[0],
            "version": cols[2],
            "installation": cols[3],
            "origin": cols[4] if len(cols) > 4 else "",
        }
    return apps


async def updates_available() -> set[str]:
    out_ids: set[str] = set()
    for scope in ("--user", "--system"):
        code, out = await _run(
            ["flatpak", "remote-ls", scope, "--updates", "--app", "--columns=application"],
            timeout=60,
        )
        if code == 0:
            out_ids |= {l.strip() for l in out.splitlines() if ID_RE.match(l.strip())}
    return out_ids


def app_view(app_id: str, installed: dict[str, dict]) -> dict:
    meta = catalog.apps.get(app_id, {})
    inst = installed.get(app_id)
    return {
        "id": app_id,
        "name": meta.get("name") or (inst or {}).get("name") or app_id,
        "summary": meta.get("summary", ""),
        "developer": meta.get("developer", ""),
        "installed": inst is not None,
        "installation": (inst or {}).get("installation"),
        "version": (inst or {}).get("version"),
        "job": jobs.state_for(app_id),
    }


# --------------------------------------------------------------------------
# Bigscreen Favourites: drop tiles whose app no longer exists
# --------------------------------------------------------------------------

FAVS_PATH = HOME / ".config" / "bigscreen-favs"
DESKTOP_DIRS = [
    HOME / ".local/share/flatpak/exports/share/applications",
    Path("/var/lib/flatpak/exports/share/applications"),
    HOME / ".local/share/applications",
    Path("/usr/local/share/applications"),
    Path("/usr/share/applications"),
]
# app ids like com.stremio.Stremio, optionally "applications:" / ".desktop"
APP_TOKEN_RE = re.compile(r"(?:applications:)?([A-Za-z][A-Za-z0-9_\-]*(?:\.[A-Za-z0-9_\-]+)+?)(?:\.desktop)?$")


def _desktop_exists(app_id: str) -> bool:
    return any((d / f"{app_id}.desktop").is_file() for d in DESKTOP_DIRS)


def _dead_token(tok: str, removed: str | None) -> bool:
    t = tok.strip().strip('"\'')
    if not t:
        return False
    if "=" in t:  # key=value line: judge the value
        t = t.split("=", 1)[1].strip().strip('"\'')
    m = APP_TOKEN_RE.match(t)
    if not m:
        return False
    app_id = m.group(1)
    if removed and app_id.lower() == removed.lower():
        return True
    # only touch entries that clearly point at a .desktop app that's gone
    return (t.endswith(".desktop") or t.startswith("applications:")) and not _desktop_exists(app_id)


def clean_favorites(removed: str | None = None) -> int:
    """Remove dead app entries from Bigscreen's favourites. Keeps a .bak copy."""
    p = FAVS_PATH
    if not p.is_file():
        return 0
    try:
        original = p.read_text()
    except OSError:
        return 0
    out_lines, dropped = [], 0
    # JSON list of ids/desktop files
    try:
        import json as _json
        data = _json.loads(original)
    except ValueError:
        data = None
    if isinstance(data, list) and all(isinstance(x, str) for x in data):
        keep = [x for x in data if not _dead_token(x, removed)]
        dropped = len(data) - len(keep)
        if dropped:
            p.with_name(p.name + ".bak").write_text(original)
            p.write_text(_json.dumps(keep) + "\n")
            log.info("favourites: removed %d dead entries", dropped)
        return dropped
    for line in original.splitlines(keepends=True):
        body = line.rstrip("\n")
        sep = "," if "," in body else (";" if ";" in body else None)
        if sep and "=" in body:  # key=a,b,c  -> filter the list
            key, val = body.split("=", 1)
            items = val.split(sep)
            keep = [i for i in items if not _dead_token(i, removed)]
            dropped += len(items) - len(keep)
            out_lines.append(f"{key}={sep.join(keep)}" + ("\n" if line.endswith("\n") else ""))
        elif sep:
            items = body.split(sep)
            keep = [i for i in items if not _dead_token(i, removed)]
            dropped += len(items) - len(keep)
            out_lines.append(sep.join(keep) + ("\n" if line.endswith("\n") else ""))
        elif _dead_token(body, removed):
            dropped += 1
        else:
            out_lines.append(line)
    if dropped:
        try:
            p.with_name(p.name + ".bak").write_text(original)
            p.write_text("".join(out_lines))
            log.info("favourites: removed %d dead entr%s", dropped, "y" if dropped == 1 else "ies")
        except OSError as exc:
            log.warning("could not update %s: %s", p, exc)
            return 0
    return dropped


# --------------------------------------------------------------------------
# Jobs (one flatpak operation at a time, queued)
# --------------------------------------------------------------------------

PCT_RE = re.compile(r"(\d{1,3})%")


class Jobs:
    def __init__(self) -> None:
        self.items: list[dict] = []
        self.queue: asyncio.Queue[dict] = asyncio.Queue()
        self.worker: asyncio.Task | None = None

    def state_for(self, app_id: str) -> dict | None:
        for j in reversed(self.items):
            if j["appId"] == app_id and (j["state"] in ("queued", "running") or
                                         time.time() - j["finished"] < 30):
                return {k: j[k] for k in ("action", "state", "progress", "message")}
        return None

    def public(self) -> list[dict]:
        cutoff = time.time() - 300
        self.items = [j for j in self.items if j["state"] in ("queued", "running")
                      or j["finished"] > cutoff]
        return [{k: v for k, v in j.items() if k != "cmd"} for j in self.items]

    def add(self, app_id: str, action: str, cmd: list[str]) -> dict:
        for j in self.items:
            if j["appId"] == app_id and j["state"] in ("queued", "running"):
                return j
        job = {"appId": app_id, "action": action, "state": "queued", "progress": 0,
               "message": "Waiting…", "finished": 0.0, "cmd": cmd}
        self.items.append(job)
        self.queue.put_nowait(job)
        if self.worker is None or self.worker.done():
            self.worker = asyncio.create_task(self._work())
        return job

    async def _work(self) -> None:
        while not self.queue.empty():
            job = await self.queue.get()
            job["state"] = "running"
            job["message"] = "Starting…"
            try:
                ok, msg = await self._exec(job)
                job["state"] = "done" if ok else "failed"
                if ok and job["action"] == "uninstall":
                    clean_favorites(removed=job["appId"])
                if ok and job["action"] in ("install", "uninstall"):
                    # Let Plasma/Bigscreen see the new app without logging out
                    for tool in ("kbuildsycoca6", "kbuildsycoca5"):
                        if shutil.which(tool):
                            await _run([tool], timeout=60)
                            break
                job["message"] = msg
                job["progress"] = 100 if ok else job["progress"]
            except Exception as exc:
                job["state"] = "failed"
                job["message"] = str(exc)
            job["finished"] = time.time()
            log.info("store %s %s: %s", job["action"], job["appId"], job["state"])

    async def _exec(self, job: dict) -> tuple[bool, str]:
        proc = await asyncio.create_subprocess_exec(
            *job["cmd"], stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT,
            env={**os.environ, "LANG": "C.UTF-8"},
        )
        buf = b""
        last = ""
        assert proc.stdout
        while True:
            chunk = await proc.stdout.read(512)
            if not chunk:
                break
            buf += chunk
            parts = re.split(rb"[\r\n]", buf)
            buf = parts.pop()
            for raw in parts:
                line = raw.decode("utf-8", "replace").strip()
                line = re.sub(r"\x1b\[[0-9;?]*[A-Za-z]", "", line)
                if not line:
                    continue
                last = line
                m = PCT_RE.findall(line)
                if m:
                    job["progress"] = min(99, int(m[-1]))
                job["message"] = line[:160]
        code = await proc.wait()
        if code == 0:
            return True, {"install": "Installed", "uninstall": "Uninstalled",
                          "update": "Updated"}.get(job["action"], "Done")
        hint = last or f"flatpak exited with {code}"
        if "Not allowed" in hint or "authoriz" in hint.lower():
            hint = "Needs admin rights (system app) — remove it from the terminal with sudo"
        return False, hint[:200]


jobs = Jobs()


# --------------------------------------------------------------------------
# HTTP handlers
# --------------------------------------------------------------------------


def _err(status: int, msg: str) -> web.Response:
    return web.json_response({"error": msg}, status=status)


def _need_flatpak() -> web.Response | None:
    if not shutil.which("flatpak"):
        return _err(500, "flatpak is not installed (sudo dnf install flatpak)")
    return None


async def _body_id(request: web.Request) -> str:
    try:
        data = await request.json()
    except Exception:
        raise web.HTTPBadRequest(text="Expected JSON")
    app_id = str(data.get("id", "")).strip()
    if not ID_RE.match(app_id):
        raise web.HTTPBadRequest(text="Bad app id")
    return app_id


async def featured_h(request: web.Request) -> web.Response:
    if (e := _need_flatpak()):
        return e
    await catalog.ensure(force_refresh=request.query.get("refresh") == "1")
    installed = await installed_apps()
    cats = []
    for name, ids in FEATURED:
        apps = [app_view(i, installed) for i in ids if i in catalog.apps or i in installed]
        if apps:
            cats.append({"name": name, "apps": apps})
    return web.json_response({"ready": bool(catalog.apps), "categories": cats})


async def search_h(request: web.Request) -> web.Response:
    if (e := _need_flatpak()):
        return e
    q = request.query.get("q", "").strip().lower()
    if len(q) < 2:
        return web.json_response({"apps": []})
    await catalog.ensure()
    installed = await installed_apps()
    scored = []
    for app in catalog.apps.values():
        name = app["name"].lower()
        hay = f'{app["id"]} {app["summary"]} {app["developer"]} {" ".join(app["categories"])}'.lower()
        if name == q:
            s = 0
        elif name.startswith(q):
            s = 1
        elif q in name:
            s = 2
        elif q in hay:
            s = 3
        else:
            continue
        scored.append((s, name, app["id"]))
    scored.sort()
    return web.json_response({"apps": [app_view(i, installed) for _, _, i in scored[:50]]})


async def installed_h(request: web.Request) -> web.Response:
    if (e := _need_flatpak()):
        return e
    if not catalog.apps:
        await catalog.load()
    installed = await installed_apps()
    upd = await updates_available() if request.query.get("updates") == "1" else set()
    apps = []
    for app_id in sorted(installed, key=lambda i: app_view(i, installed)["name"].lower()):
        v = app_view(app_id, installed)
        v["updateAvailable"] = app_id in upd
        apps.append(v)
    return web.json_response({"apps": apps, "updates": len(upd)})


def _icon_candidates(app_id: str) -> list[Path]:
    paths = []
    for d in _appstream_dirs():
        for size in ("128x128", "128x128@2", "64x64"):
            paths.append(d / "icons" / size / f"{app_id}.png")
    for base in (HOME / ".local/share/flatpak", Path("/var/lib/flatpak")):
        icons = base / "exports/share/icons/hicolor"
        for size in ("256x256", "128x128", "512x512", "64x64"):
            paths.append(icons / size / "apps" / f"{app_id}.png")
        paths.append(icons / "scalable/apps" / f"{app_id}.svg")
    return paths


async def icon_h(request: web.Request) -> web.StreamResponse:
    app_id = request.match_info["app_id"]
    if not ID_RE.match(app_id):
        raise web.HTTPNotFound()
    for p in _icon_candidates(app_id):
        if p.is_file():
            resp = web.FileResponse(p)
            resp.headers["Cache-Control"] = "public, max-age=86400"
            return resp
    raise web.HTTPNotFound()


async def install_h(request: web.Request) -> web.Response:
    if (e := _need_flatpak()):
        return e
    app_id = await _body_id(request)
    await _run(["flatpak", "remote-add", "--user", "--if-not-exists", "flathub", FLATHUB_REPO])
    job = jobs.add(app_id, "install",
                   ["flatpak", "install", "--user", "-y", "--noninteractive", "flathub", app_id])
    return web.json_response({"ok": True, "state": job["state"]})


async def uninstall_h(request: web.Request) -> web.Response:
    if (e := _need_flatpak()):
        return e
    app_id = await _body_id(request)
    inst = (await installed_apps()).get(app_id)
    if not inst:
        return _err(404, "Not installed")
    scope = "--system" if inst["installation"] == "system" else "--user"
    job = jobs.add(app_id, "uninstall",
                   ["flatpak", "uninstall", scope, "-y", "--noninteractive", app_id])
    return web.json_response({"ok": True, "state": job["state"]})


async def update_app_h(request: web.Request) -> web.Response:
    if (e := _need_flatpak()):
        return e
    app_id = await _body_id(request)
    inst = (await installed_apps()).get(app_id)
    scope = "--system" if inst and inst["installation"] == "system" else "--user"
    job = jobs.add(app_id, "update",
                   ["flatpak", "update", scope, "-y", "--noninteractive", app_id])
    return web.json_response({"ok": True, "state": job["state"]})


async def update_all_h(request: web.Request) -> web.Response:
    if (e := _need_flatpak()):
        return e
    jobs.add("__all__", "update", ["flatpak", "update", "--user", "-y", "--noninteractive"])
    return web.json_response({"ok": True})


async def jobs_h(request: web.Request) -> web.Response:
    return web.json_response({"jobs": jobs.public()})


def setup(app: web.Application, spawn_detached) -> None:
    async def launch_h(request: web.Request) -> web.Response:
        if (e := _need_flatpak()):
            return e
        app_id = await _body_id(request)
        if not spawn_detached(["flatpak", "run", app_id]):
            return _err(500, "Could not launch")
        return web.json_response({"ok": True})

    r = app.router
    r.add_get("/api/store/featured", featured_h)
    r.add_get("/api/store/search", search_h)
    r.add_get("/api/store/installed", installed_h)
    r.add_get("/api/store/icon/{app_id}", icon_h)
    r.add_get("/api/store/jobs", jobs_h)
    r.add_post("/api/store/install", install_h)
    r.add_post("/api/store/uninstall", uninstall_h)
    r.add_post("/api/store/update", update_app_h)
    r.add_post("/api/store/update-all", update_all_h)
    r.add_post("/api/store/launch", launch_h)

    async def warm(app: web.Application) -> None:
        # tidy tiles left behind by apps removed earlier
        try:
            clean_favorites()
        except Exception as exc:
            log.warning("favourites cleanup failed: %s", exc)

        async def _w():
            try:
                await catalog.ensure()
            except Exception as exc:
                log.warning("store warm-up failed: %s", exc)
        asyncio.create_task(_w())

    app.on_startup.append(warm)
