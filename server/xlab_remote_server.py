#!/usr/bin/env python3
"""
xlab-remote backend.

Runs directly on the HTPC (Fedora KDE / Plasma Bigscreen, Wayland) as a
systemd *user* service, so it lives inside the logged-in Plasma session and
can type, click, read the clipboard, open files and run a shell as you.

  * /ws/control   -> virtual keyboard + mouse via /dev/uinput (python-evdev)
  * /api/clipboard -> wl-clipboard (wl-copy / wl-paste)
  * /api/files/*  -> file browser
  * /ws/terminal  -> persistent shell sessions inside tmux
  * /             -> serves the built front end (dist/)

Config comes from environment variables (see .env.example).
"""

from __future__ import annotations

import asyncio
import codecs
import fcntl
import ipaddress
import json
import logging
import os
import re
import secrets
import shutil
import signal
import socket
import struct
import subprocess
import termios
import time
from pathlib import Path

from aiohttp import WSMsgType, web

import bigscreen
import store
import windows

try:
    from evdev import UInput
    from evdev import ecodes as E
except ImportError:  # pragma: no cover - reported at startup
    UInput = None
    E = None

log = logging.getLogger("xlab-remote")

# --------------------------------------------------------------------------
# Config
# --------------------------------------------------------------------------

BASE_DIR = Path(__file__).resolve().parent
REPO_DIR = BASE_DIR.parent


def env(name: str, default: str) -> str:
    return os.environ.get(name, default).strip()


HOST = env("XLAB_HOST", "0.0.0.0")
# "session" (normal, runs in your Plasma session) or "login" (root helper that
# only gives keyboard/mouse/power while nobody is logged in).
MODE = env("XLAB_MODE", "session")
LOGIN_MODE = MODE == "login"
LOGIN_USER = env("XLAB_LOGIN_USER", "")
PORT = int(env("XLAB_PORT", "8765"))
DIST_DIR = Path(env("XLAB_DIST", str(REPO_DIR / "dist"))).expanduser()
HOME = Path.home()
FILES_ROOT = Path(env("XLAB_FILES_ROOT", "/")).expanduser().resolve()
SHOW_HIDDEN = env("XLAB_SHOW_HIDDEN", "false").lower() in ("1", "true", "yes")
# Comma separated IPs / CIDRs allowed to talk to the backend. Put your Caddy
# host here. Default: loopback + private LAN ranges.
ALLOW_FROM = env(
    "XLAB_ALLOW_FROM",
    "127.0.0.0/8,::1/128,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16,fd00::/8",
)
MOUSE_SPEED = float(env("XLAB_MOUSE_SPEED", "1.0"))
# Hi-res wheel units (120 = one notch) sent per scroll unit from the phone.
SCROLL_UNIT = int(env("XLAB_SCROLL_UNIT", "30"))
STATUS_INTERVAL = float(env("XLAB_STATUS_INTERVAL", "2"))
TMUX_SOCKET = env("XLAB_TMUX_SOCKET", "xlab-remote")
TMUX_CONF = Path(env("XLAB_TMUX_CONF", str(BASE_DIR / "tmux.conf")))
SHELL = env("XLAB_SHELL", os.environ.get("SHELL", "/bin/bash"))
MAX_UPLOAD_MB = int(env("XLAB_MAX_UPLOAD_MB", "20480"))

# Remote buttons -> key names (overridable, e.g. XLAB_KEY_HOME=KEY_HOMEPAGE)
REMOTE_KEYS = {
    "up": "KEY_UP",
    "down": "KEY_DOWN",
    "left": "KEY_LEFT",
    "right": "KEY_RIGHT",
    "enter": "KEY_ENTER",
    "back": env("XLAB_KEY_BACK", "KEY_ESC"),
    # Menu opens the Bigscreen side panel (Home / Search / Tasks / Settings)
    "menu": env("XLAB_MENU_KEY", "KEY_LEFTMETA"),
    "esc": "KEY_ESC",
    "tab": "KEY_TAB",
    "backspace": "KEY_BACKSPACE",
}

# Home button: "show_desktop" = minimise everything and go to the Bigscreen
# home screen with your apps; or a key name / combo like "meta+d".
HOME_ACTION = env("XLAB_HOME_ACTION", "show_desktop")

# Keys pressed in the focused window when no media player (MPRIS) is playing.
# Use key names or combos like "ctrl+right"; empty = send the media key.
MEDIA_FALLBACK = {
    "playpause": env("XLAB_MEDIA_PLAYPAUSE_KEY", "space"),
    "next": env("XLAB_MEDIA_NEXT_KEY", "right"),
    "previous": env("XLAB_MEDIA_PREVIOUS_KEY", "left"),
}

ALLOWED_NETS = []
for part in ALLOW_FROM.split(","):
    part = part.strip()
    if part:
        try:
            ALLOWED_NETS.append(ipaddress.ip_network(part, strict=False))
        except ValueError:
            log.warning("Ignoring bad XLAB_ALLOW_FROM entry: %s", part)


# --------------------------------------------------------------------------
# Session environment (Wayland / D-Bus) for helper commands
# --------------------------------------------------------------------------


def session_env() -> dict:
    e = dict(os.environ)
    uid = os.getuid()
    runtime = e.get("XDG_RUNTIME_DIR") or f"/run/user/{uid}"
    e["XDG_RUNTIME_DIR"] = runtime
    if not e.get("WAYLAND_DISPLAY"):
        try:
            socks = sorted(
                p.name for p in Path(runtime).glob("wayland-*") if not p.name.endswith(".lock")
            )
            if socks:
                e["WAYLAND_DISPLAY"] = socks[0]
        except OSError:
            pass
    e.setdefault("DBUS_SESSION_BUS_ADDRESS", f"unix:path={runtime}/bus")
    return e


async def run(cmd: list[str], stdin: bytes | None = None, timeout: float = 4.0) -> tuple[int, str]:
    """Run a helper command, return (exit code, stdout). Never raises."""
    if not shutil.which(cmd[0]):
        return 127, ""
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdin=subprocess.PIPE if stdin is not None else subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env=session_env(),
        )
        out, _ = await asyncio.wait_for(proc.communicate(stdin), timeout)
        return proc.returncode or 0, out.decode("utf-8", "replace")
    except (asyncio.TimeoutError, OSError) as exc:
        log.debug("command %s failed: %s", cmd, exc)
        return 1, ""


def spawn_detached(cmd: list[str]) -> bool:
    if not shutil.which(cmd[0]):
        return False
    subprocess.Popen(
        cmd,
        env=session_env(),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    return True


# --------------------------------------------------------------------------
# Virtual input (uinput)
# --------------------------------------------------------------------------

# US layout: char -> (key name, needs shift)
_US_SHIFTED = {
    "!": "1", "@": "2", "#": "3", "$": "4", "%": "5", "^": "6", "&": "7", "*": "8",
    "(": "9", ")": "0", "_": "MINUS", "+": "EQUAL", "{": "LEFTBRACE", "}": "RIGHTBRACE",
    "|": "BACKSLASH", ":": "SEMICOLON", '"': "APOSTROPHE", "~": "GRAVE", "<": "COMMA",
    ">": "DOT", "?": "SLASH",
}
_US_PLAIN = {
    " ": "SPACE", "-": "MINUS", "=": "EQUAL", "[": "LEFTBRACE", "]": "RIGHTBRACE",
    "\\": "BACKSLASH", ";": "SEMICOLON", "'": "APOSTROPHE", "`": "GRAVE", ",": "COMMA",
    ".": "DOT", "/": "SLASH", "\n": "ENTER", "\t": "TAB",
}

_COMBO_ALIASES = {
    "ctrl": "KEY_LEFTCTRL", "control": "KEY_LEFTCTRL",
    "alt": "KEY_LEFTALT", "shift": "KEY_LEFTSHIFT",
    "meta": "KEY_LEFTMETA", "super": "KEY_LEFTMETA", "win": "KEY_LEFTMETA", "cmd": "KEY_LEFTMETA",
    "esc": "KEY_ESC", "escape": "KEY_ESC", "return": "KEY_ENTER", "del": "KEY_DELETE",
    "pgup": "KEY_PAGEUP", "pageup": "KEY_PAGEUP", "pgdn": "KEY_PAGEDOWN", "pagedown": "KEY_PAGEDOWN",
    "ins": "KEY_INSERT", "print": "KEY_SYSRQ", "menu": "KEY_COMPOSE",
}


def key_code(name: str) -> int | None:
    if E is None:
        return None
    n = name.strip()
    if n.lower() in REMOTE_KEYS:
        n = REMOTE_KEYS[n.lower()]
    elif n.lower() in _COMBO_ALIASES:
        n = _COMBO_ALIASES[n.lower()]
    if not n.upper().startswith("KEY_"):
        n = "KEY_" + n
    return getattr(E, n.upper(), None)


def char_to_key(ch: str) -> tuple[int, bool] | None:
    if E is None:
        return None
    if "a" <= ch <= "z":
        return getattr(E, "KEY_" + ch.upper()), False
    if "A" <= ch <= "Z":
        return getattr(E, "KEY_" + ch), True
    if "0" <= ch <= "9":
        return getattr(E, "KEY_" + ch), False
    if ch in _US_PLAIN:
        return getattr(E, "KEY_" + _US_PLAIN[ch]), False
    if ch in _US_SHIFTED:
        return getattr(E, "KEY_" + _US_SHIFTED[ch]), True
    return None


class VirtualInput:
    def __init__(self) -> None:
        self.kbd = None
        self.mouse = None
        self.error = ""
        self._fx = 0.0
        self._fy = 0.0
        self._wy = 0  # hi-res wheel remainder
        self._wx = 0
        if UInput is None:
            self.error = "python3-evdev is not installed"
            return
        try:
            keys = [c for c in range(1, 0x100)]
            self.kbd = UInput({E.EV_KEY: keys}, name="xlab-remote keyboard")
            mouse_caps = {
                E.EV_KEY: [E.BTN_LEFT, E.BTN_RIGHT, E.BTN_MIDDLE],
                E.EV_REL: [
                    E.REL_X, E.REL_Y, E.REL_WHEEL, E.REL_HWHEEL,
                    E.REL_WHEEL_HI_RES, E.REL_HWHEEL_HI_RES,
                ],
            }
            self.mouse = UInput(mouse_caps, name="xlab-remote mouse")
            log.info("uinput devices ready")
        except Exception as exc:  # PermissionError, OSError ...
            self.error = f"cannot open /dev/uinput: {exc}"
            log.error("%s (did you run install.sh and log out/in?)", self.error)

    @property
    def ok(self) -> bool:
        return self.kbd is not None and self.mouse is not None

    # ---- keyboard
    def tap(self, code: int, mods: list[int] | None = None) -> None:
        if not self.kbd:
            return
        mods = mods or []
        for m in mods:
            self.kbd.write(E.EV_KEY, m, 1)
        if mods:
            self.kbd.syn()
        self.kbd.write(E.EV_KEY, code, 1)
        self.kbd.syn()
        self.kbd.write(E.EV_KEY, code, 0)
        self.kbd.syn()
        for m in reversed(mods):
            self.kbd.write(E.EV_KEY, m, 0)
        if mods:
            self.kbd.syn()

    def combo(self, names: list[str]) -> bool:
        codes = [key_code(n) for n in names]
        if not codes or any(c is None for c in codes):
            return False
        *mods, last = codes
        self.tap(last, mods)
        return True

    async def type_text(self, text: str) -> None:
        if not self.kbd:
            return
        pending_unicode = []
        for ch in text:
            mapped = char_to_key(ch)
            if mapped is None:
                pending_unicode.append(ch)
                continue
            if pending_unicode:
                await self._paste_unicode("".join(pending_unicode))
                pending_unicode = []
            code, shift = mapped
            self.tap(code, [E.KEY_LEFTSHIFT] if shift else None)
            await asyncio.sleep(0.004)
        if pending_unicode:
            await self._paste_unicode("".join(pending_unicode))

    async def _paste_unicode(self, text: str) -> None:
        # Characters a US keymap can't type (emoji, accents): clipboard + Ctrl+V.
        await clipboard_set(text)
        await asyncio.sleep(0.05)
        self.tap(E.KEY_V, [E.KEY_LEFTCTRL])

    # ---- mouse
    def move(self, dx: float, dy: float) -> None:
        if not self.mouse:
            return
        self._fx += dx * MOUSE_SPEED
        self._fy += dy * MOUSE_SPEED
        ix, iy = int(self._fx), int(self._fy)
        if ix == 0 and iy == 0:
            return
        self._fx -= ix
        self._fy -= iy
        if ix:
            self.mouse.write(E.EV_REL, E.REL_X, ix)
        if iy:
            self.mouse.write(E.EV_REL, E.REL_Y, iy)
        self.mouse.syn()

    def button(self, button: str, down: bool) -> None:
        if not self.mouse:
            return
        code = {"left": E.BTN_LEFT, "right": E.BTN_RIGHT, "middle": E.BTN_MIDDLE}.get(button)
        if code is None:
            return
        self.mouse.write(E.EV_KEY, code, 1 if down else 0)
        self.mouse.syn()

    async def click(self, button: str, count: int) -> None:
        for i in range(max(1, min(count, 3))):
            self.button(button, True)
            self.button(button, False)
            if i + 1 < count:
                await asyncio.sleep(0.06)

    def scroll(self, dx: float, dy: float) -> None:
        """dy > 0 scrolls down, dx > 0 scrolls right (phone convention)."""
        if not self.mouse:
            return
        hy = int(round(-dy * SCROLL_UNIT))
        hx = int(round(dx * SCROLL_UNIT))
        if hy:
            self.mouse.write(E.EV_REL, E.REL_WHEEL_HI_RES, hy)
            self._wy += hy
            notches = int(self._wy / 120)
            if notches:
                self._wy -= notches * 120
                self.mouse.write(E.EV_REL, E.REL_WHEEL, notches)
        if hx:
            self.mouse.write(E.EV_REL, E.REL_HWHEEL_HI_RES, hx)
            self._wx += hx
            notches = int(self._wx / 120)
            if notches:
                self._wx -= notches * 120
                self.mouse.write(E.EV_REL, E.REL_HWHEEL, notches)
        if hx or hy:
            self.mouse.syn()

    def zoom(self, direction: str) -> None:
        if not (self.kbd and self.mouse):
            return
        self.kbd.write(E.EV_KEY, E.KEY_LEFTCTRL, 1)
        self.kbd.syn()
        self.mouse.write(E.EV_REL, E.REL_WHEEL_HI_RES, 120 if direction == "in" else -120)
        self.mouse.write(E.EV_REL, E.REL_WHEEL, 1 if direction == "in" else -1)
        self.mouse.syn()
        self.kbd.write(E.EV_KEY, E.KEY_LEFTCTRL, 0)
        self.kbd.syn()

    def release_all(self) -> None:
        """Make sure nothing is left held down (e.g. phone dropped mid-drag)."""
        if self.mouse:
            for b in ("left", "right", "middle"):
                self.button(b, False)


# --------------------------------------------------------------------------
# Clipboard / status / system actions
# --------------------------------------------------------------------------


async def clipboard_get() -> str:
    code, out = await run(["wl-paste", "--no-newline", "--type", "text"])
    return out if code == 0 else ""


async def clipboard_set(text: str) -> bool:
    if not shutil.which("wl-copy"):
        return False
    try:
        proc = await asyncio.create_subprocess_exec(
            "wl-copy",
            stdin=subprocess.PIPE,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env=session_env(),
            start_new_session=True,
        )
        proc.stdin.write(text.encode())
        await proc.stdin.drain()
        proc.stdin.close()
        await asyncio.wait_for(proc.wait(), 3)
        return True
    except (asyncio.TimeoutError, OSError):
        return False


async def get_status() -> dict:
    status: dict = {"type": "status", "hostname": socket.gethostname()}
    if LOGIN_MODE:
        status["hostname"] += " · login screen"
        status["nowPlaying"] = None
        return status
    code, out = await run(["wpctl", "get-volume", "@DEFAULT_AUDIO_SINK@"], timeout=2)
    if code == 0:
        m = re.search(r"([\d.]+)", out)
        if m:
            status["volume"] = round(float(m.group(1)) * 100)
        status["muted"] = "MUTED" in out
    code, out = await run(
        ["playerctl", "metadata", "--format", "{{status}}\t{{title}}\t{{artist}}"], timeout=2
    )
    now = None
    if code == 0 and out.strip():
        parts = out.strip().split("\t")
        while len(parts) < 3:
            parts.append("")
        st, title, artist = parts[:3]
        if title and st in ("Playing", "Paused"):
            now = {"title": title, "artist": artist}
    status["nowPlaying"] = now
    return status


async def mpris_players() -> list[tuple[str, str]]:
    """[(player name, Playing|Paused|Stopped)] for every MPRIS player."""
    code, out = await run(
        ["playerctl", "-a", "status", "--format", "{{playerInstance}}\t{{status}}"], timeout=2
    )
    players = []
    for line in out.splitlines() if code == 0 else []:
        if "\t" in line:
            name, st = line.split("\t", 1)
            players.append((name.strip(), st.strip()))
    return players


KWIN_MINIMIZE_SCRIPT = BASE_DIR / "kwin" / "minimize_all.js"


def _dbus(dest: str, path: str, method: str, *args: str) -> list[str]:
    return ["dbus-send", "--session", "--print-reply", "--type=method_call",
            f"--dest={dest}", path, method, *args]


async def kwin_minimize_all() -> bool:
    """Run a tiny KWin script that minimises every app window."""
    name = "xlab-remote-home"
    await run(_dbus("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript",
                    f"string:{name}"))
    code, out = await run(_dbus("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.loadScript",
                                f"string:{KWIN_MINIMIZE_SCRIPT}", f"string:{name}"))
    m = re.search(r"int32\s+(-?\d+)", out)
    if code != 0 or not m or int(m.group(1)) < 0:
        log.warning("kwin loadScript failed (code %s): %s", code, out.strip()[:200])
        return False
    sid = m.group(1)
    ok = False
    for path in (f"/Scripting/Script{sid}", f"/{sid}"):  # KWin 6, KWin 5
        rc, _ = await run(_dbus("org.kde.KWin", path, "org.kde.kwin.Script.run"))
        if rc == 0:
            ok = True
            break
    await asyncio.sleep(0.2)
    await run(_dbus("org.kde.KWin", "/Scripting", "org.kde.kwin.Scripting.unloadScript",
                    f"string:{name}"))
    return ok


async def show_desktop(vi: "VirtualInput") -> None:
    """Go to the home screen with your apps by minimising every window."""
    if await kwin_minimize_all():
        return
    log.info("home: KWin script failed, trying showDesktop")
    code, _ = await run(
        ["dbus-send", "--session", "--print-reply", "--type=method_call", "--dest=org.kde.KWin",
         "/KWin", "org.kde.KWin.showDesktop", "boolean:true"]
    )
    if code == 0:
        return
    code, _ = await run(
        [
            "dbus-send", "--session", "--print-reply", "--type=method_call", "--dest=org.kde.kglobalaccel",
            "/component/kwin", "org.kde.kglobalaccel.Component.invokeShortcut",
            "string:Show Desktop",
        ]
    )
    if code != 0 and vi.ok:  # default shortcut Meta+D
        vi.tap(E.KEY_D, [E.KEY_LEFTMETA])


async def window_minimize(vi: VirtualInput) -> None:
    code, _ = await run(
        [
            "dbus-send", "--session", "--print-reply", "--type=method_call",
            "--dest=org.kde.kglobalaccel",
            "/component/kwin", "org.kde.kglobalaccel.Component.invokeShortcut",
            "string:Window Minimize",
        ]
    )
    if code != 0 and vi.ok:  # Plasma 6 default: Meta+PgDown
        vi.tap(E.KEY_PAGEDOWN, [E.KEY_LEFTMETA])


async def window_toggle(vi: VirtualInput, action: str) -> None:
    """Maximize or full-screen the app on screen (press again to undo)."""
    if await windows.active_window(action, session_env()):
        return
    shortcut = {"maximize": "Window Maximize", "fullscreen": "Window Fullscreen"}[action]
    code, _ = await run(
        ["dbus-send", "--session", "--print-reply", "--type=method_call",
         "--dest=org.kde.kglobalaccel", "/component/kwin",
         "org.kde.kglobalaccel.Component.invokeShortcut", f"string:{shortcut}"]
    )
    if code != 0 and vi.ok and action == "maximize":  # Plasma default Meta+PgUp
        vi.tap(E.KEY_PAGEUP, [E.KEY_LEFTMETA])


async def power(action: str) -> None:
    if action == "screen_off":
        if (await run(["kscreen-doctor", "--dpms", "off"]))[0] != 0:
            await run(
                ["dbus-send", "--session", "--type=method_call",
                 "--dest=org.kde.kglobalaccel", "/component/org_kde_powerdevil",
                 "org.kde.kglobalaccel.Component.invokeShortcut", "string:Turn Off Screen"]
            )
        return
    cmd = {"sleep": "suspend", "restart": "reboot", "shutdown": "poweroff"}.get(action)
    if cmd:
        await run(["systemctl", cmd])


# --------------------------------------------------------------------------
# Control websocket
# --------------------------------------------------------------------------


class Control:
    def __init__(self) -> None:
        self.vi = VirtualInput()
        self.clients: set[web.WebSocketResponse] = set()
        self.last_status: dict = {}
        self.screen_off = False
        self.last_paused: str | None = None

    async def handle_login(self, msg: dict) -> None:
        """Login screen: only keyboard, mouse and restart/shutdown."""
        t = msg.get("type")
        vi = self.vi
        if t == "key":
            k = str(msg.get("key", ""))
            name = {"back": "KEY_ESC", "home": "KEY_ESC", "menu": "KEY_ESC"}.get(k, k)
            code = key_code(name)
            if code is not None:
                vi.tap(code)
        elif t == "combo" and isinstance(msg.get("keys"), list):
            vi.combo([str(k) for k in msg["keys"]])
        elif t == "text" and isinstance(msg.get("text"), str):
            for ch in msg["text"][:500]:
                mapped = char_to_key(ch)
                if mapped:
                    vi.tap(mapped[0], [E.KEY_LEFTSHIFT] if mapped[1] else None)
                    await asyncio.sleep(0.004)
        elif t == "mouse_move":
            vi.move(float(msg.get("dx", 0)), float(msg.get("dy", 0)))
        elif t == "click":
            await vi.click(str(msg.get("button", "left")), int(msg.get("count", 1) or 1))
        elif t == "mouse_button":
            vi.button(str(msg.get("button", "left")), msg.get("action") == "down")
        elif t == "scroll":
            vi.scroll(float(msg.get("dx", 0)), float(msg.get("dy", 0)))
        elif t == "power" and msg.get("action") in ("restart", "shutdown"):
            log.info("login-screen power action: %s", msg.get("action"))
            await power(str(msg.get("action")))

    async def wake_screen(self) -> None:
        # Input from uinput normally wakes DPMS by itself; this is a backup.
        if self.screen_off:
            self.screen_off = False
            await run(["kscreen-doctor", "--dpms", "on"])

    async def handle(self, msg: dict) -> None:
        t = msg.get("type")
        vi = self.vi
        if LOGIN_MODE:
            await self.handle_login(msg)
            return
        if t not in ("power",):
            await self.wake_screen()

        if t == "key" and msg.get("key") == "home":
            if HOME_ACTION == "show_desktop":
                await show_desktop(vi)
            else:
                vi.combo([k for k in HOME_ACTION.split("+") if k])
        elif t == "key":
            code = key_code(str(msg.get("key", "")))
            if code is not None:
                vi.tap(code)
        elif t == "combo":
            keys = msg.get("keys")
            if isinstance(keys, list) and keys:
                vi.combo([str(k) for k in keys])
        elif t == "text":
            text = msg.get("text")
            if isinstance(text, str) and text:
                await vi.type_text(text[:5000])
        elif t == "mouse_move":
            vi.move(float(msg.get("dx", 0)), float(msg.get("dy", 0)))
        elif t == "click":
            await vi.click(str(msg.get("button", "left")), int(msg.get("count", 1) or 1))
        elif t == "mouse_button":
            vi.button(str(msg.get("button", "left")), msg.get("action") == "down")
        elif t == "scroll":
            vi.scroll(float(msg.get("dx", 0)), float(msg.get("dy", 0)))
        elif t == "zoom":
            vi.zoom(str(msg.get("direction", "in")))
        elif t == "media":
            await self.media(str(msg.get("action")))
            asyncio.get_running_loop().call_later(0.4, self.kick_status)
        elif t == "volume":
            code = {
                "up": "KEY_VOLUMEUP", "down": "KEY_VOLUMEDOWN", "mute": "KEY_MUTE",
            }.get(msg.get("action"))
            if code:
                vi.tap(key_code(code))
                asyncio.get_running_loop().call_later(0.15, self.kick_status)
        elif t == "window":
            if msg.get("action") == "close" and vi.ok:
                vi.tap(E.KEY_F4, [E.KEY_LEFTALT])
            elif msg.get("action") == "minimize":
                await window_minimize(vi)
            elif msg.get("action") in ("maximize", "fullscreen"):
                await window_toggle(vi, str(msg.get("action")))
        elif t == "power":
            action = str(msg.get("action"))
            log.info("power action: %s", action)
            if action == "screen_off":
                self.screen_off = True
            await power(action)

    async def media(self, action: str) -> None:
        """
        Apps that register as media players (MPRIS) are driven with playerctl.
        Apps that don't (e.g. the Nuvio Flatpak) never see global media keys,
        because Plasma grabs them, so we press a normal key in the focused
        window instead (Space for play/pause by default).
        """
        players = await mpris_players()
        playing = [p for p, st in players if st == "Playing"]
        target = None
        if playing:
            target = playing[0]
        elif action == "playpause" and self.last_paused in dict(players):
            # resume the player we paused ourselves
            if dict(players)[self.last_paused] == "Paused":
                target = self.last_paused

        if target:
            cmd = {"playpause": "play-pause", "next": "next", "previous": "previous"}.get(action)
            if cmd:
                code, _ = await run(["playerctl", "-p", target, cmd], timeout=3)
                if code == 0:
                    self.last_paused = target if (action == "playpause" and playing) else None
                    return

        self.last_paused = None
        fallback = MEDIA_FALLBACK.get(action, "")
        if fallback and self.vi.ok:
            names = [k for k in fallback.split("+") if k]
            if not self.vi.combo(names):
                log.warning("bad media fallback key %r", fallback)

    def kick_status(self) -> None:
        asyncio.ensure_future(self.broadcast_status(force=True))

    async def broadcast_status(self, force: bool = False) -> None:
        if not self.clients:
            return
        status = await get_status()
        if not force and status == self.last_status:
            return
        self.last_status = status
        data = json.dumps(status)
        for ws in list(self.clients):
            try:
                await ws.send_str(data)
            except Exception:
                self.clients.discard(ws)

    async def status_loop(self) -> None:
        while True:
            try:
                await self.broadcast_status()
            except Exception as exc:
                log.debug("status loop: %s", exc)
            await asyncio.sleep(STATUS_INTERVAL)

    async def ws_handler(self, request: web.Request) -> web.WebSocketResponse:
        ws = web.WebSocketResponse(heartbeat=20)
        await ws.prepare(request)
        self.clients.add(ws)
        try:
            await ws.send_str(json.dumps(await get_status()))
            async for m in ws:
                if m.type != WSMsgType.TEXT:
                    continue
                try:
                    msg = json.loads(m.data)
                    if isinstance(msg, dict):
                        await self.handle(msg)
                except (ValueError, TypeError) as exc:
                    log.debug("bad control message %r: %s", m.data[:200], exc)
                except Exception:
                    log.exception("control message failed")
        finally:
            self.clients.discard(ws)
            if not self.clients:
                self.vi.release_all()
        return ws


# --------------------------------------------------------------------------
# Files
# --------------------------------------------------------------------------


def safe_path(raw: str | None, default: Path | None = None) -> Path:
    if not raw:
        p = default or HOME
    else:
        p = Path(raw).expanduser()
        if not p.is_absolute():
            p = HOME / p
    p = Path(os.path.normpath(p))
    try:
        p.relative_to(FILES_ROOT)
    except ValueError:
        raise web.HTTPForbidden(text="Path is outside XLAB_FILES_ROOT")
    return p


def json_error(status: int, message: str) -> web.Response:
    return web.json_response({"error": message}, status=status)


async def read_json(request: web.Request) -> dict:
    try:
        data = await request.json()
        return data if isinstance(data, dict) else {}
    except Exception:
        raise web.HTTPBadRequest(text="Expected JSON body")


def unique_path(p: Path) -> Path:
    if not p.exists():
        return p
    stem, suffix = p.stem, p.suffix
    i = 1
    while True:
        cand = p.with_name(f"{stem} ({i}){suffix}")
        if not cand.exists():
            return cand
        i += 1


def valid_name(name: str) -> bool:
    return bool(name) and name not in (".", "..") and "/" not in name and "\0" not in name


async def files_list(request: web.Request) -> web.Response:
    p = safe_path(request.query.get("path"))
    if not p.is_dir():
        return json_error(404, "Not a directory")
    entries = []
    try:
        with os.scandir(p) as it:
            for de in it:
                if not SHOW_HIDDEN and de.name.startswith("."):
                    continue
                try:
                    st = de.stat(follow_symlinks=True)
                    is_dir = de.is_dir(follow_symlinks=True)
                except OSError:
                    continue
                entries.append(
                    {
                        "name": de.name,
                        "type": "dir" if is_dir else "file",
                        "size": 0 if is_dir else st.st_size,
                        "mtime": int(st.st_mtime * 1000),
                    }
                )
    except PermissionError:
        return json_error(403, "Permission denied")
    return web.json_response({"path": str(p), "entries": entries})


async def files_download(request: web.Request) -> web.StreamResponse:
    p = safe_path(request.query.get("path"))
    if not p.is_file():
        return json_error(404, "File not found")
    if not os.access(p, os.R_OK):
        return json_error(403, "Permission denied")
    resp = web.FileResponse(p)
    quoted = p.name.replace('"', "")
    resp.headers["Content-Disposition"] = f'attachment; filename="{quoted}"'
    return resp


async def files_upload(request: web.Request) -> web.Response:
    folder = safe_path(request.query.get("path"))
    if not folder.is_dir():
        return json_error(404, "Folder not found")
    reader = await request.multipart()
    saved = []
    while True:
        part = await reader.next()
        if part is None:
            break
        if part.name != "file" or not part.filename:
            continue
        name = Path(part.filename).name
        if not valid_name(name):
            return json_error(400, "Bad file name")
        dest = unique_path(folder / name)
        tmp = dest.with_name(f".{dest.name}.xlab-upload")
        try:
            with open(tmp, "wb") as fh:
                while True:
                    chunk = await part.read_chunk(1024 * 1024)
                    if not chunk:
                        break
                    fh.write(chunk)
            tmp.rename(dest)
        except PermissionError:
            tmp.unlink(missing_ok=True)
            return json_error(403, "Permission denied")
        except Exception:
            tmp.unlink(missing_ok=True)
            raise
        saved.append(dest.name)
    if not saved:
        return json_error(400, "No file received")
    return web.json_response({"ok": True, "saved": saved})


async def files_mkdir(request: web.Request) -> web.Response:
    p = safe_path((await read_json(request)).get("path"))
    if p.exists():
        return json_error(409, "Already exists")
    try:
        p.mkdir(parents=False)
    except FileNotFoundError:
        return json_error(404, "Parent folder not found")
    except PermissionError:
        return json_error(403, "Permission denied")
    return web.json_response({"ok": True})


async def files_rename(request: web.Request) -> web.Response:
    body = await read_json(request)
    src = safe_path(body.get("from"))
    dst = safe_path(body.get("to"))
    if not src.exists() and not src.is_symlink():
        return json_error(404, "Not found")
    if not valid_name(dst.name):
        return json_error(400, "Bad name")
    if dst.exists():
        return json_error(409, "A file with that name already exists")
    try:
        src.rename(dst)
    except PermissionError:
        return json_error(403, "Permission denied")
    except OSError as exc:
        return json_error(400, str(exc))
    return web.json_response({"ok": True})


async def files_delete(request: web.Request) -> web.Response:
    p = safe_path((await read_json(request)).get("path"))
    if p in (FILES_ROOT, HOME, Path("/")):
        return json_error(400, "Refusing to delete that folder")
    try:
        if p.is_dir() and not p.is_symlink():
            await asyncio.to_thread(shutil.rmtree, p)
        elif p.exists() or p.is_symlink():
            p.unlink()
        else:
            return json_error(404, "Not found")
    except PermissionError:
        return json_error(403, "Permission denied")
    return web.json_response({"ok": True})


async def files_open(request: web.Request) -> web.Response:
    p = safe_path((await read_json(request)).get("path"))
    if not p.exists():
        return json_error(404, "Not found")
    if not spawn_detached(["xdg-open", str(p)]):
        return json_error(500, "xdg-open not available")
    return web.json_response({"ok": True})


# --------------------------------------------------------------------------
# Clipboard API
# --------------------------------------------------------------------------


async def clipboard_get_h(request: web.Request) -> web.Response:
    return web.json_response({"text": await clipboard_get()})


async def clipboard_set_h(request: web.Request) -> web.Response:
    text = (await read_json(request)).get("text", "")
    if not isinstance(text, str):
        return json_error(400, "text must be a string")
    if not await clipboard_set(text):
        return json_error(500, "wl-copy failed (is wl-clipboard installed?)")
    return web.json_response({"ok": True})


# --------------------------------------------------------------------------
# Terminal (tmux backed, survives disconnects)
# --------------------------------------------------------------------------

SESSION_RE = re.compile(r"[^A-Za-z0-9_-]")


def tmux_base() -> list[str]:
    cmd = ["tmux", "-L", TMUX_SOCKET]
    if TMUX_CONF.is_file():
        cmd += ["-f", str(TMUX_CONF)]
    return cmd


def session_name(raw: str | None) -> str:
    sid = SESSION_RE.sub("", raw or "")[:40] or "main"
    return sid


def set_winsize(fd: int, rows: int, cols: int) -> None:
    rows = max(2, min(int(rows), 500))
    cols = max(10, min(int(cols), 1000))
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))


async def terminal_new(request: web.Request) -> web.Response:
    sid = "s-" + secrets.token_hex(3)
    code, _ = await run(
        tmux_base() + ["new-session", "-d", "-s", f"xlab-{sid}", "-c", str(HOME), SHELL, "-l"]
    )
    if code != 0:
        return json_error(500, "tmux failed (is tmux installed?)")
    return web.json_response({"session": sid})


async def terminal_history(request: web.Request) -> web.Response:
    """Full scrollback as text, including output from before the phone (re)connected."""
    sid = session_name(request.query.get("session"))
    # -J joins wrapped lines back together, -S - starts at the oldest line.
    code, out = await run(
        tmux_base() + ["capture-pane", "-p", "-J", "-S", "-", "-t", f"=xlab-{sid}:"]
    )
    if code != 0:
        return json_error(404, "terminal session not found")
    return web.json_response({"text": out})


async def terminal_ws(request: web.Request) -> web.WebSocketResponse:
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=8 * 1024 * 1024)
    await ws.prepare(request)

    if not shutil.which("tmux"):
        await ws.send_str("\r\n\x1b[31mtmux is not installed on the HTPC (sudo dnf install tmux)\x1b[0m\r\n")
        await ws.close()
        return ws

    sid = session_name(request.query.get("session"))
    master, slave = os.openpty()
    set_winsize(master, 24, 80)
    env = session_env()
    env["TERM"] = "xterm-256color"
    env["COLORTERM"] = "truecolor"
    env.pop("TMUX", None)
    proc = subprocess.Popen(
        tmux_base()
        + ["new-session", "-A", "-s", f"xlab-{sid}", "-c", str(HOME), SHELL, "-l"],
        stdin=slave,
        stdout=slave,
        stderr=slave,
        env=env,
        cwd=str(HOME),
        start_new_session=True,
        close_fds=True,
    )
    os.close(slave)
    os.set_blocking(master, False)
    log.info("terminal attach session=%s pid=%s", sid, proc.pid)

    loop = asyncio.get_running_loop()
    out_q: asyncio.Queue[bytes | None] = asyncio.Queue()

    def on_readable() -> None:
        try:
            data = os.read(master, 65536)
        except BlockingIOError:
            return
        except OSError:
            data = b""
        if not data:
            loop.remove_reader(master)
            out_q.put_nowait(None)
        else:
            out_q.put_nowait(data)

    loop.add_reader(master, on_readable)

    async def pump_out() -> None:
        decoder = codecs.getincrementaldecoder("utf-8")("replace")
        while True:
            data = await out_q.get()
            if data is None:
                break
            # coalesce bursts
            while not out_q.empty():
                nxt = out_q.get_nowait()
                if nxt is None:
                    out_q.put_nowait(None)
                    break
                data += nxt
            text = decoder.decode(data)
            if text and not ws.closed:
                await ws.send_str(text)
        if not ws.closed:
            await ws.send_str("\r\n\x1b[90m[session ended — reconnecting starts a new shell]\x1b[0m\r\n")
            await ws.close()

    def write_in(data: bytes) -> None:
        view = memoryview(data)
        while view:
            try:
                n = os.write(master, view)
                view = view[n:]
            except BlockingIOError:
                time.sleep(0.002)
            except OSError:
                return

    def resize(cols: int, rows: int) -> None:
        try:
            set_winsize(master, rows, cols)
            os.kill(proc.pid, signal.SIGWINCH)
        except (OSError, ValueError, TypeError):
            pass

    out_task = asyncio.ensure_future(pump_out())
    try:
        async for m in ws:
            if m.type == WSMsgType.TEXT:
                data = m.data
                if data.startswith('{"type"'):
                    try:
                        ctl = json.loads(data)
                        if isinstance(ctl, dict) and ctl.get("type") == "resize":
                            resize(int(ctl.get("cols", 80)), int(ctl.get("rows", 24)))
                            continue
                    except ValueError:
                        pass
                write_in(data.encode("utf-8"))
            elif m.type == WSMsgType.BINARY:
                write_in(m.data)
    finally:
        try:
            loop.remove_reader(master)
        except Exception:
            pass
        # Detach this client only; the tmux session keeps running.
        if proc.poll() is None:
            proc.terminate()
            try:
                await asyncio.wait_for(asyncio.to_thread(proc.wait), 2)
            except asyncio.TimeoutError:
                proc.kill()
        os.close(master)
        out_q.put_nowait(None)
        await asyncio.gather(out_task, return_exceptions=True)
        log.info("terminal detach session=%s", sid)
    return ws


# --------------------------------------------------------------------------
# Self update (git pull + rebuild + restart), button + optional auto mode
# --------------------------------------------------------------------------

STATE_DIR = Path(os.environ.get("XDG_STATE_HOME", HOME / ".local/state")) / "xlab-remote"
UPDATE_LOG = STATE_DIR / "update.log"
STATE_FILE = STATE_DIR / "state.json"
UPDATE_UNIT = "xlab-remote-update"
AUTO_UPDATE_INTERVAL = int(env("XLAB_AUTO_UPDATE_MINUTES", "10")) * 60
BRANCH = env("XLAB_UPDATE_BRANCH", "main")


def load_state() -> dict:
    try:
        return json.loads(STATE_FILE.read_text())
    except (OSError, ValueError):
        return {}


def save_state(data: dict) -> None:
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    STATE_FILE.write_text(json.dumps(data))


def auto_update_enabled() -> bool:
    st = load_state()
    if "autoUpdate" in st:
        return bool(st["autoUpdate"])
    return env("XLAB_AUTO_UPDATE", "true").lower() in ("1", "true", "yes")


async def git(*args: str, timeout: float = 30) -> tuple[int, str]:
    return await run(["git", "-C", str(REPO_DIR), *args], timeout=timeout)


async def update_running() -> bool:
    code, out = await run(["systemctl", "--user", "is-active", UPDATE_UNIT], timeout=3)
    return out.strip() in ("active", "activating")


def update_log_state() -> tuple[str, str]:
    try:
        text = UPDATE_LOG.read_text(errors="replace")
    except OSError:
        return "idle", ""
    tail = "\n".join(text.strip().splitlines()[-15:])
    m = re.search(r"^XLAB_UPDATE_EXIT=(\d+)", text, re.M)
    if not m:
        return "running", tail
    return ("done" if m.group(1) == "0" else "failed"), tail


async def update_info(check: bool) -> dict:
    if check:
        await git("fetch", "--quiet", "origin", BRANCH, timeout=60)
    _, cur = await git("rev-parse", "--short", "HEAD")
    _, cur_date = await git("log", "-1", "--format=%cI", "HEAD")
    _, latest = await git("rev-parse", "--short", f"origin/{BRANCH}")
    _, behind = await git("rev-list", "--count", f"HEAD..origin/{BRANCH}")
    _, latest_msg = await git("log", "-1", "--format=%s", f"origin/{BRANCH}")
    state, tail = update_log_state()
    if state == "running" and not await update_running():
        state = "failed" if tail else "idle"
    return {
        "current": cur.strip() or None,
        "currentDate": cur_date.strip() or None,
        "latest": latest.strip() or None,
        "latestMessage": latest_msg.strip() or None,
        "behind": int(behind.strip()) if behind.strip().isdigit() else 0,
        "state": state,
        "log": tail,
        "autoUpdate": auto_update_enabled(),
    }


async def start_update() -> bool:
    if await update_running():
        return True
    STATE_DIR.mkdir(parents=True, exist_ok=True)
    UPDATE_LOG.unlink(missing_ok=True)
    script = (
        f'{{ cd "{REPO_DIR}" && ./update.sh; }} > "{UPDATE_LOG}" 2>&1; '
        f'echo "XLAB_UPDATE_EXIT=$?" >> "{UPDATE_LOG}"'
    )
    # Run outside our own service so the restart at the end doesn't kill it.
    if shutil.which("systemd-run"):
        code, _ = await run(
            ["systemd-run", "--user", "--collect", f"--unit={UPDATE_UNIT}",
             "/bin/bash", "-c", script],
            timeout=10,
        )
        if code == 0:
            log.info("update started")
            return True
    return spawn_detached(["/bin/bash", "-c", script])


async def auto_update_loop() -> None:
    await asyncio.sleep(60)
    while True:
        try:
            if auto_update_enabled() and not await update_running():
                info = await update_info(check=True)
                if info["behind"] > 0:
                    log.info("auto-update: %s new commit(s), updating", info["behind"])
                    await start_update()
        except Exception as exc:
            log.warning("auto-update check failed: %s", exc)
        await asyncio.sleep(AUTO_UPDATE_INTERVAL)


async def update_get_h(request: web.Request) -> web.Response:
    return web.json_response(await update_info(check=request.query.get("check") == "1"))


async def update_post_h(request: web.Request) -> web.Response:
    if not await start_update():
        return json_error(500, "Could not start the update")
    return web.json_response({"ok": True, "state": "running"})


async def update_auto_h(request: web.Request) -> web.Response:
    enabled = bool((await read_json(request)).get("enabled"))
    st = load_state()
    st["autoUpdate"] = enabled
    save_state(st)
    return web.json_response({"ok": True, "autoUpdate": enabled})


# --------------------------------------------------------------------------
# App
# --------------------------------------------------------------------------


@web.middleware
async def allow_middleware(request: web.Request, handler):
    peer = request.remote or ""
    try:
        ip = ipaddress.ip_address(peer.split("%")[0])
        if getattr(ip, "ipv4_mapped", None):
            ip = ip.ipv4_mapped
        allowed = any(ip in net for net in ALLOWED_NETS)
    except ValueError:
        allowed = False
    if not allowed:
        log.warning("blocked request from %s", peer)
        raise web.HTTPForbidden(text="Not allowed from this address")
    return await handler(request)


async def health(request: web.Request) -> web.Response:
    ctl: Control = request.app["control"]
    return web.json_response(
        {
            "ok": True,
            "hostname": socket.gethostname(),
            "uinput": ctl.vi.ok,
            "uinputError": ctl.vi.error or None,
            "wlClipboard": bool(shutil.which("wl-copy")),
            "tmux": bool(shutil.which("tmux")),
            "playerctl": bool(shutil.which("playerctl")),
            "frontend": (DIST_DIR / "index.html").is_file(),
        }
    )


async def spa(request: web.Request) -> web.StreamResponse:
    rel = request.match_info.get("tail", "")
    if rel.startswith(("api/", "ws/")):
        raise web.HTTPNotFound()
    target = (DIST_DIR / rel).resolve() if rel else DIST_DIR / "index.html"
    try:
        target.relative_to(DIST_DIR.resolve())
    except ValueError:
        raise web.HTTPNotFound()
    if not target.is_file():
        target = DIST_DIR / "index.html"
    if not target.is_file():
        return web.Response(
            text="xlab-remote backend is running, but the front end isn't built yet. "
            "Run: npm install && npm run build",
            status=503,
        )
    resp = web.FileResponse(target)
    if target.name in ("index.html", "sw.js", "registerSW.js", "manifest.webmanifest"):
        resp.headers["Cache-Control"] = "no-cache"
    elif "/assets/" in str(target):
        resp.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return resp


def build_app() -> web.Application:
    app = web.Application(
        middlewares=[allow_middleware], client_max_size=MAX_UPLOAD_MB * 1024 * 1024
    )
    control = Control()
    app["control"] = control

    if LOGIN_MODE:
        async def logged_out(request: web.Request) -> web.Response:
            return json_error(503, "The TV is at the login screen. Log in with the remote first.")

        app.router.add_get("/ws/control", control.ws_handler)
        app.router.add_get("/api/health", health)

        async def no_registry(request: web.Request) -> web.Response:
            raise web.HTTPNotFound()

        app.router.add_get("/api/devices", no_registry)
        app.router.add_route("*", "/api/{tail:.*}", logged_out)
        app.router.add_get("/ws/{tail:.*}", logged_out)
        app.router.add_get("/{tail:.*}", spa)

        async def start_status(app: web.Application) -> None:
            app["status_task"] = asyncio.create_task(control.status_loop())

        async def stop_status(app: web.Application) -> None:
            app["status_task"].cancel()

        app.on_startup.append(start_status)
        app.on_cleanup.append(stop_status)
        return app

    app.router.add_get("/ws/control", control.ws_handler)
    app.router.add_get("/ws/terminal", terminal_ws)
    app.router.add_get("/api/health", health)
    app.router.add_get("/api/clipboard", clipboard_get_h)
    app.router.add_post("/api/clipboard", clipboard_set_h)
    app.router.add_get("/api/files", files_list)
    app.router.add_get("/api/files/download", files_download)
    app.router.add_post("/api/files/upload", files_upload)
    app.router.add_post("/api/files/mkdir", files_mkdir)
    app.router.add_post("/api/files/rename", files_rename)
    app.router.add_post("/api/files/delete", files_delete)
    app.router.add_post("/api/files/open", files_open)
    app.router.add_post("/api/terminal/new", terminal_new)
    app.router.add_get("/api/terminal/history", terminal_history)
    app.router.add_get("/api/update", update_get_h)
    app.router.add_post("/api/update", update_post_h)
    app.router.add_post("/api/update/auto", update_auto_h)
    store.setup(app, spawn_detached)
    windows.setup(app, session_env)
    app.router.add_get("/{tail:.*}", spa)

    async def start_bg(app: web.Application) -> None:
        app["status_task"] = asyncio.create_task(control.status_loop())
        app["update_task"] = asyncio.create_task(auto_update_loop())
        bigscreen.setup(session_env)
        app["bigscreen_task"] = asyncio.create_task(bigscreen.startup())

    async def stop_bg(app: web.Application) -> None:
        app["status_task"].cancel()
        app["update_task"].cancel()

    app.on_startup.append(start_bg)
    app.on_cleanup.append(stop_bg)
    return app


async def user_session_active(user: str) -> bool:
    """True while `user` has a graphical (Wayland/X11) desktop session."""
    code, out = await run(["loginctl", "list-sessions", "--no-legend"], timeout=5)
    if code != 0:
        return False
    for line in out.splitlines():
        parts = line.split()
        if not parts:
            continue
        c, info = await run(
            ["loginctl", "show-session", parts[0], "-p", "Name", "-p", "Class",
             "-p", "Type", "-p", "State"], timeout=5,
        )
        d = dict(l.split("=", 1) for l in info.splitlines() if "=" in l)
        if (d.get("Name") == user and d.get("Class") == "user"
                and d.get("Type") in ("wayland", "x11")
                and d.get("State") in ("active", "online")):
            return True
    return False


async def login_helper() -> None:
    """Serve keyboard/mouse only while LOGIN_USER is logged out, then step aside."""
    if not LOGIN_USER:
        log.error("XLAB_LOGIN_USER is not set")
        return
    app = build_app()
    runner = web.AppRunner(app, access_log=None)
    await runner.setup()
    site: web.TCPSite | None = None
    log.info("login helper watching for %s's session", LOGIN_USER)
    while True:
        active = await user_session_active(LOGIN_USER)
        if active and site:
            await site.stop()
            site = None
            app["control"].vi.release_all()
            log.info("%s logged in: handing over to the session backend", LOGIN_USER)
        elif not active and not site:
            # give the session backend a moment to let go of the port on logout
            await asyncio.sleep(2)
            if await user_session_active(LOGIN_USER):
                continue
            try:
                site = web.TCPSite(runner, HOST, PORT)
                await site.start()
                log.info("nobody logged in: login-screen remote on :%s", PORT)
            except OSError as exc:
                site = None
                log.info("port busy (%s), retrying", exc)
        await asyncio.sleep(2)


def main() -> None:
    logging.basicConfig(
        level=os.environ.get("XLAB_LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(message)s",
    )
    if LOGIN_MODE:
        asyncio.run(login_helper())
        return
    log.info("xlab-remote backend on http://%s:%s (files root %s)", HOST, PORT, FILES_ROOT)
    web.run_app(build_app(), host=HOST, port=PORT, access_log=None, print=None)


if __name__ == "__main__":
    main()
