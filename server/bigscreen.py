"""
Plasma Bigscreen homescreen helpers.

* Favourites live in ~/.config/bigscreen-favs as KConfig groups:
      [Favs][0]
      name=Ark
      icon=ark
      storageId=org.kde.ark.desktop
      desktopPath=/usr/share/applications/org.kde.ark.desktop
      ...
  The Store adds a group when it installs an app and removes it on uninstall,
  and tiles whose app is gone are cleaned up at startup.

* The "Favorites" row label can be renamed (default "Apps") by installing a
  user copy of the homescreen package in ~/.local/share/plasma/plasmoids/,
  which Plasma prefers over the system one. The copy is refreshed whenever
  Fedora updates Bigscreen, and removed again if the label is set empty.

Bigscreen only reads these at start, so plasmashell is restarted (stop ->
write -> start, so it can't overwrite our change on exit).
"""

from __future__ import annotations

import asyncio
import configparser
import hashlib
import json
import logging
import os
import re
import shutil
from pathlib import Path

log = logging.getLogger("xlab-remote.bigscreen")

HOME = Path.home()
FAVS = HOME / ".config" / "bigscreen-favs"
PKG_NAME = "org.kde.bigscreen.homescreen"
SYS_PKG = Path("/usr/share/plasma/plasmoids") / PKG_NAME
USER_PKG = HOME / ".local/share/plasma/plasmoids" / PKG_NAME
MARKER = ".xlab-remote.json"
LABEL = os.environ.get("XLAB_FAVORITES_LABEL", "Apps").strip()
AUTO_FAV = os.environ.get("XLAB_STORE_ADD_TO_FAVORITES", "true").lower() in ("1", "true", "yes")
SHELL_UNIT = "plasma-plasmashell.service"

DESKTOP_DIRS = [
    HOME / ".local/share/flatpak/exports/share/applications",
    Path("/var/lib/flatpak/exports/share/applications"),
    HOME / ".local/share/applications",
    Path("/usr/local/share/applications"),
    Path("/usr/share/applications"),
]

_lock = asyncio.Lock()
_env_fn = None  # set by setup(): returns the session environment


async def _run(*cmd: str, timeout: float = 20) -> int:
    if not shutil.which(cmd[0]):
        return 127
    try:
        p = await asyncio.create_subprocess_exec(
            *cmd, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
            env=_env_fn() if _env_fn else None,
        )
        return await asyncio.wait_for(p.wait(), timeout)
    except (asyncio.TimeoutError, OSError):
        return 1


async def _shell_active() -> bool:
    if not shutil.which("systemctl"):
        return False
    p = await asyncio.create_subprocess_exec(
        "systemctl", "--user", "is-active", SHELL_UNIT,
        stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        env=_env_fn() if _env_fn else None,
    )
    out, _ = await p.communicate()
    return out.decode().strip() == "active"


async def with_shell_stopped(change) -> None:
    """Stop plasmashell, apply `change()`, start it again (if it was running)."""
    running = await _shell_active()
    if running:
        await _run("systemctl", "--user", "stop", SHELL_UNIT)
    try:
        change()
    finally:
        if running:
            await _run("systemctl", "--user", "start", SHELL_UNIT)


# --------------------------------------------------------------------------
# Favourites file
# --------------------------------------------------------------------------

GROUP_RE = re.compile(r"^\[Favs\]\[(\d+)\]\s*$")


def read_favs() -> list[dict[str, str]]:
    """Return favourites in order, each as {key: value}."""
    try:
        text = FAVS.read_text(encoding="utf-8")
    except OSError:
        return []
    favs: list[tuple[int, dict[str, str]]] = []
    cur: dict[str, str] | None = None
    for line in text.splitlines():
        m = GROUP_RE.match(line.strip())
        if m:
            cur = {}
            favs.append((int(m.group(1)), cur))
            continue
        if line.startswith("["):
            cur = None  # some other group: ignore
            continue
        if cur is not None and "=" in line:
            k, v = line.split("=", 1)
            cur[k.strip()] = v
    favs.sort(key=lambda t: t[0])
    return [f for _, f in favs]


def write_favs(favs: list[dict[str, str]]) -> None:
    out = []
    for i, f in enumerate(favs):
        out.append(f"[Favs][{i}]")
        for k in sorted(f):
            out.append(f"{k}={f[k]}")
        out.append("")
    FAVS.parent.mkdir(parents=True, exist_ok=True)
    if FAVS.exists():
        shutil.copy2(FAVS, FAVS.with_name(FAVS.name + ".bak"))
    tmp = FAVS.with_name(FAVS.name + ".xlab-tmp")
    tmp.write_text("\n".join(out), encoding="utf-8")
    tmp.replace(FAVS)


def _desktop_file(app_id: str) -> Path | None:
    for d in DESKTOP_DIRS:
        p = d / f"{app_id}.desktop"
        if p.is_file():
            return p
    return None


def _fav_from_desktop(app_id: str) -> dict[str, str] | None:
    p = _desktop_file(app_id)
    if not p:
        return None
    cp = configparser.ConfigParser(interpolation=None, strict=False)
    cp.optionxform = str  # keep key case
    try:
        cp.read(p, encoding="utf-8")
        de = cp["Desktop Entry"]
    except Exception:
        return None
    cats = ",".join(c for c in de.get("Categories", "").split(";") if c)
    return {
        "categories": cats,
        "comment": de.get("Comment", ""),
        "desktopPath": str(p),
        "entryPath": de.get("Exec", ""),
        "icon": de.get("Icon", app_id),
        "name": de.get("Name", app_id),
        "startupNotify": de.get("StartupNotify", "false").lower(),
        "storageId": f"{app_id}.desktop",
    }


def _is_dead(f: dict[str, str]) -> bool:
    path = f.get("desktopPath", "")
    if path:
        return not Path(path).is_file()
    sid = f.get("storageId", "")
    return bool(sid) and _desktop_file(sid[: -len(".desktop")] if sid.endswith(".desktop") else sid) is None


async def add_favorite(app_id: str) -> bool:
    if not AUTO_FAV:
        return False
    async with _lock:
        favs = read_favs()
        sid = f"{app_id}.desktop"
        if any(f.get("storageId") == sid for f in favs):
            return False
        entry = None
        for _ in range(10):  # the .desktop export can lag the install a moment
            entry = _fav_from_desktop(app_id)
            if entry:
                break
            await asyncio.sleep(1)
        if not entry:
            log.warning("favourites: no .desktop file for %s, not adding", app_id)
            return False
        favs.append(entry)
        await with_shell_stopped(lambda: write_favs(favs))
        log.info("favourites: added %s", app_id)
        return True


async def remove_favorite(app_id: str) -> bool:
    async with _lock:
        favs = read_favs()
        sid = f"{app_id}.desktop"
        keep = [f for f in favs if f.get("storageId") != sid and not _is_dead(f)]
        if len(keep) == len(favs):
            return False
        await with_shell_stopped(lambda: write_favs(keep))
        log.info("favourites: removed %s", app_id)
        return True


async def clean_dead_favorites() -> int:
    async with _lock:
        favs = read_favs()
        keep = [f for f in favs if not _is_dead(f)]
        removed = len(favs) - len(keep)
        if removed:
            await with_shell_stopped(lambda: write_favs(keep))
            log.info("favourites: cleaned %d dead tile(s)", removed)
        return removed


# --------------------------------------------------------------------------
# Rename the "Favorites" row
# --------------------------------------------------------------------------

# Only touch the visible, translatable strings: i18n("Favorites"), qsTr("Favourites")...
LABEL_RE = re.compile(r'((?:i18nc?|i18nd|qsTr)\s*\((?:\s*"[^"]*"\s*,)?\s*)"Favou?rites"')


def _fingerprint() -> str:
    h = hashlib.sha1()
    for p in sorted(SYS_PKG.rglob("*")):
        if p.is_file():
            st = p.stat()
            h.update(f"{p.relative_to(SYS_PKG)}:{st.st_size}:{int(st.st_mtime)}".encode())
    return h.hexdigest()


def _marker() -> dict:
    try:
        return json.loads((USER_PKG / MARKER).read_text())
    except (OSError, ValueError):
        return {}


def _install_override(label: str, fp: str) -> int:
    if USER_PKG.exists():
        shutil.rmtree(USER_PKG)
    shutil.copytree(SYS_PKG, USER_PKG)
    changed = 0
    for qml in (USER_PKG / "contents").rglob("*.qml"):
        src = qml.read_text(encoding="utf-8")
        new, n = LABEL_RE.subn(lambda m: f'{m.group(1)}"{label}"', src)
        if n:
            qml.write_text(new, encoding="utf-8")
            changed += n
    if not changed:
        shutil.rmtree(USER_PKG)
        return 0
    (USER_PKG / MARKER).write_text(json.dumps({"label": label, "system": fp}))
    return changed


async def sync_label() -> None:
    """Make the row label match XLAB_FAVORITES_LABEL (empty = Bigscreen default)."""
    if not SYS_PKG.is_dir():
        return
    mine = (USER_PKG / MARKER).is_file()
    if USER_PKG.exists() and not mine:
        log.info("label: %s exists and isn't ours, leaving it alone", USER_PKG)
        return
    if not LABEL or LABEL.lower() in ("favorites", "favourites"):
        if mine:
            await with_shell_stopped(lambda: shutil.rmtree(USER_PKG))
            log.info("label: restored Bigscreen's own label")
        return
    fp = await asyncio.to_thread(_fingerprint)
    m = _marker()
    if mine and m.get("label") == LABEL and m.get("system") == fp:
        return  # already up to date
    result: dict = {}

    def change() -> None:
        result["n"] = _install_override(LABEL, fp)

    await with_shell_stopped(change)
    if result.get("n"):
        log.info("label: renamed Favorites -> %s (%d place(s))", LABEL, result["n"])
    else:
        log.warning("label: couldn't find the Favorites label in %s", SYS_PKG)


def setup(env_fn) -> None:
    global _env_fn
    _env_fn = env_fn


async def startup() -> None:
    try:
        await sync_label()
    except Exception as exc:
        log.warning("label sync failed: %s", exc)
    try:
        await clean_dead_favorites()
    except Exception as exc:
        log.warning("favourites cleanup failed: %s", exc)
