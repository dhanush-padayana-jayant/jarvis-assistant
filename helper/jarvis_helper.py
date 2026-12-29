#!/usr/bin/env python3
"""Jarvis laptop helper.

Runs on your laptop, connects OUT to your Jarvis server (nothing is opened on your laptop's network),
and carries out a small fixed set of safe commands: open a website, open an app from a list,
volume, media keys, lock screen, notification. It uses only the Python standard library.

    python jarvis_helper.py --url https://your-jarvis.onrender.com

It asks for your PIN when it starts (typed, never saved to disk).
Set JARVIS_DRYRUN=1 to print what it would do without doing it.
"""
import argparse, getpass, json, os, platform, shutil, subprocess, sys, time, urllib.error, urllib.request, webbrowser

SYSTEM = platform.system()  # Windows, Darwin, Linux
DRYRUN = os.environ.get("JARVIS_DRYRUN") == "1"

# Friendly name -> command. You can add your own in apps.json next to this file:
#   {"chrome": ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"], "my editor": ["code"]}
DEFAULT_APPS = {
    "Windows": {
        "notepad": ["notepad"], "calculator": ["calc"], "paint": ["mspaint"], "explorer": ["explorer"],
        "file explorer": ["explorer"], "task manager": ["taskmgr"], "settings": ["cmd", "/c", "start", "ms-settings:"],
        "chrome": ["cmd", "/c", "start", "chrome"], "edge": ["cmd", "/c", "start", "msedge"],
        "firefox": ["cmd", "/c", "start", "firefox"], "spotify": ["cmd", "/c", "start", "spotify:"],
        "vs code": ["cmd", "/c", "code"], "terminal": ["cmd", "/c", "start", "wt"], "command prompt": ["cmd", "/c", "start", "cmd"],
        "word": ["cmd", "/c", "start", "winword"], "excel": ["cmd", "/c", "start", "excel"], "powerpoint": ["cmd", "/c", "start", "powerpnt"],
    },
    "Darwin": {
        "calculator": ["open", "-a", "Calculator"], "notes": ["open", "-a", "Notes"], "safari": ["open", "-a", "Safari"],
        "chrome": ["open", "-a", "Google Chrome"], "firefox": ["open", "-a", "Firefox"], "finder": ["open", "-a", "Finder"],
        "spotify": ["open", "-a", "Spotify"], "terminal": ["open", "-a", "Terminal"], "settings": ["open", "-a", "System Settings"],
        "vs code": ["open", "-a", "Visual Studio Code"], "music": ["open", "-a", "Music"], "mail": ["open", "-a", "Mail"],
    },
    "Linux": {
        "calculator": ["gnome-calculator"], "files": ["xdg-open", os.path.expanduser("~")], "terminal": ["x-terminal-emulator"],
        "chrome": ["google-chrome"], "firefox": ["firefox"], "spotify": ["spotify"], "vs code": ["code"], "settings": ["gnome-control-center"],
    },
}


def load_apps():
    apps = dict(DEFAULT_APPS.get(SYSTEM, {}))
    path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "apps.json")
    if os.path.exists(path):
        try:
            with open(path, encoding="utf-8") as f:
                for k, v in json.load(f).items():
                    if isinstance(v, list) and all(isinstance(x, str) for x in v):
                        apps[k.lower()] = v
        except (OSError, ValueError) as e:
            print("apps.json ignored:", e)
    return apps


def run(cmd, **kw):
    """Run a command given as a list (never a shell string). Returns (ok, message)."""
    if DRYRUN:
        print("DRYRUN would run:", cmd)
        return True, "dry run"
    try:
        subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **kw)
        return True, "ok"
    except FileNotFoundError:
        return False, "that program is not installed here"
    except OSError as e:
        return False, "could not start: " + str(e)[:80]


def run_wait(cmd):
    if DRYRUN:
        print("DRYRUN would run:", cmd)
        return True, "dry run"
    try:
        r = subprocess.run(cmd, capture_output=True, timeout=15)
        return r.returncode == 0, "ok" if r.returncode == 0 else "command failed"
    except (OSError, subprocess.TimeoutExpired) as e:
        return False, "failed: " + str(e)[:80]


# ---- Windows keyboard media/volume keys (no extra packages needed) ----
VK = {"mute": 0xAD, "down": 0xAE, "up": 0xAF, "next": 0xB0, "prev": 0xB1, "play": 0xB3}


def win_key(vk, times=1):
    if DRYRUN:
        print("DRYRUN would press key", hex(vk), "x", times)
        return True, "dry run"
    import ctypes
    for _ in range(times):
        ctypes.windll.user32.keybd_event(vk, 0, 0, 0)
        ctypes.windll.user32.keybd_event(vk, 0, 2, 0)
    return True, "ok"


def set_volume(level):
    level = max(0, min(100, int(level)))
    if SYSTEM == "Windows":
        win_key(VK["down"], 50)               # each key press moves volume by 2 %
        return win_key(VK["up"], level // 2)
    if SYSTEM == "Darwin":
        return run_wait(["osascript", "-e", f"set volume output volume {level}"])
    if shutil.which("pactl"):
        return run_wait(["pactl", "set-sink-volume", "@DEFAULT_SINK@", f"{level}%"])
    return run_wait(["amixer", "-q", "set", "Master", f"{level}%"])


def step_volume(delta):
    if SYSTEM == "Windows":
        return win_key(VK["up"] if delta > 0 else VK["down"], 5)
    if SYSTEM == "Darwin":
        return run_wait(["osascript", "-e", f"set volume output volume ((output volume of (get volume settings)) + {delta})"])
    if shutil.which("pactl"):
        return run_wait(["pactl", "set-sink-volume", "@DEFAULT_SINK@", f"{'+' if delta > 0 else '-'}10%"])
    return run_wait(["amixer", "-q", "set", "Master", f"10%{'+' if delta > 0 else '-'}"])


def mute():
    if SYSTEM == "Windows":
        return win_key(VK["mute"])
    if SYSTEM == "Darwin":
        return run_wait(["osascript", "-e", "set volume with output muted"])
    if shutil.which("pactl"):
        return run_wait(["pactl", "set-sink-mute", "@DEFAULT_SINK@", "toggle"])
    return run_wait(["amixer", "-q", "set", "Master", "toggle"])


def media(which):
    if SYSTEM == "Windows":
        return win_key(VK[which])
    if shutil.which("playerctl"):
        return run_wait(["playerctl", {"play": "play-pause", "next": "next", "prev": "previous"}[which]])
    return False, "media keys need playerctl on this system" if SYSTEM == "Linux" else "media keys are not supported on macOS by this helper"


def lock():
    if SYSTEM == "Windows":
        return run(["rundll32.exe", "user32.dll,LockWorkStation"])
    if SYSTEM == "Darwin":
        return run(["pmset", "displaysleepnow"])
    return run(["loginctl", "lock-session"])


def notify(msg):
    msg = msg[:200]
    print("NOTIFY:", msg)
    if SYSTEM == "Darwin":
        return run_wait(["osascript", "-e", "display notification " + json.dumps(msg) + ' with title "Jarvis"'])
    if SYSTEM == "Linux" and shutil.which("notify-send"):
        return run_wait(["notify-send", "Jarvis", msg])
    return True, "printed in the helper window"


def open_url(url):
    if not (url.startswith("http://") or url.startswith("https://")):
        return False, "only http and https links are allowed"
    if DRYRUN:
        print("DRYRUN would open", url)
        return True, "dry run"
    return (True, "opened") if webbrowser.open(url) else (False, "no browser found")


def open_app(name, apps):
    key = name.strip().lower()
    cmd = apps.get(key) or next((v for k, v in apps.items() if key in k or k in key), None)
    if not cmd:
        return False, f"I don't know an app called {name}. Add it to apps.json."
    ok, msg = run(cmd)
    return ok, ("opened " + name) if ok else msg


def execute(cmd, apps):
    """Whitelist dispatcher. Anything not listed here is refused."""
    a, v = cmd.get("action"), str(cmd.get("value", ""))
    if a == "open_url":
        return open_url(v)
    if a == "open_app":
        return open_app(v, apps)
    if a == "volume_set":
        try:
            return set_volume(float(v))
        except ValueError:
            return False, "bad volume"
    if a == "volume_up":
        return step_volume(+10)
    if a == "volume_down":
        return step_volume(-10)
    if a == "mute":
        return mute()
    if a == "play_pause":
        return media("play")
    if a == "next_track":
        return media("next")
    if a == "previous_track":
        return media("prev")
    if a == "lock_screen":
        return lock()
    if a == "notify":
        return notify(v)
    return False, "unsupported command"


def http(url, pin, data=None, timeout=40):
    req = urllib.request.Request(url, data=json.dumps(data).encode() if data is not None else None,
                                 headers={"x-jarvis-pin": pin, "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode())


def main():
    ap = argparse.ArgumentParser(description="Jarvis laptop helper")
    ap.add_argument("--url", default=os.environ.get("JARVIS_URL"), help="your Jarvis server, e.g. https://xxxx.onrender.com")
    args = ap.parse_args()
    if not args.url:
        sys.exit("Give your server address: python jarvis_helper.py --url https://your-jarvis.onrender.com")
    base = args.url.rstrip("/")
    pin = os.environ.get("JARVIS_PIN") or getpass.getpass("Jarvis PIN: ")
    apps = load_apps()
    print(f"Jarvis helper on {SYSTEM}. Connected to {base}. Press Ctrl+C to stop.")
    if DRYRUN:
        print("(dry-run mode: nothing will actually happen)")
    backoff = 1
    while True:
        try:
            res = http(base + "/api/device/poll?wait=25000", pin)
            backoff = 1
            cmd = res.get("command")
            if cmd:
                ok, msg = execute(cmd, apps)
                print(("OK  " if ok else "FAIL"), cmd.get("action"), str(cmd.get("value", ""))[:60], "->", msg)
                http(base + "/api/device/result", pin, {"id": cmd["id"], "ok": ok, "message": msg})
        except urllib.error.HTTPError as e:
            if e.code in (401, 429):
                sys.exit("The server refused the PIN (HTTP %d). Check JARVIS_PIN." % e.code)
            print("server error", e.code); time.sleep(backoff); backoff = min(backoff * 2, 30)
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            print("connection problem:", getattr(e, "reason", e), "- retrying"); time.sleep(backoff); backoff = min(backoff * 2, 30)
        except KeyboardInterrupt:
            print("bye"); return


if __name__ == "__main__":
    main()
