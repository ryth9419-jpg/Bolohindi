#!/usr/bin/env python3
"""Bolo! Hindi — launcher.

Runs a tiny local web server for the app (progress saving, Hindi voice,
opening photo searches) and shows it in a native window if WebKitGTK is
available, otherwise in an app-style browser window.
"""
import functools
import hashlib
import json
import os
import shutil
import subprocess
import sys
import threading
import time
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(HERE, "app")
ICON = os.path.join(HERE, "icon.png")
WINDOWS = os.name == "nt"
if WINDOWS:
    DATA_DIR = os.path.join(os.environ.get("APPDATA") or os.path.expanduser("~"), "BoloHindi")
    CACHE_DIR = os.path.join(os.environ.get("LOCALAPPDATA") or DATA_DIR, "BoloHindi", "tts")
else:
    DATA_DIR = os.path.join(os.environ.get("XDG_DATA_HOME", os.path.expanduser("~/.local/share")), "bolo-hindi")
    CACHE_DIR = os.path.join(os.environ.get("XDG_CACHE_HOME", os.path.expanduser("~/.cache")), "bolo-hindi", "tts")
PROGRESS = os.path.join(DATA_DIR, "progress.json")
PORT = 47811
URL = f"http://127.0.0.1:{PORT}/"

def _version():
    try:
        return str(int(os.path.getmtime(os.path.join(APP_DIR, "app.js")))) + "-" + str(os.path.getsize(os.path.join(APP_DIR, "app.js")))
    except OSError:
        return "?"


VERSION = _version()
state = {"last_ping": 0.0, "bye_at": None, "speaker": None}
lock = threading.Lock()


def save_progress(body: bytes):
    os.makedirs(DATA_DIR, exist_ok=True)
    json.loads(body)  # validate
    tmp = PROGRESS + ".tmp"
    with open(tmp, "wb") as f:
        f.write(body)
    os.replace(tmp, PROGRESS)
    # one rolling daily backup
    bak = os.path.join(DATA_DIR, "backup-" + time.strftime("%a") + ".json")
    if not os.path.exists(bak) or time.time() - os.path.getmtime(bak) > 20 * 3600:
        shutil.copyfile(PROGRESS, bak)


def system_speak(text: str, rate: float, lang: str = "hi", wait: bool = False) -> bool:
    with lock:
        old = state["speaker"]
        if old and old.poll() is None:
            old.kill()
        cmd = None
        for exe in ("espeak-ng", "espeak"):
            if shutil.which(exe):
                cmd = [exe, "-v", lang, "-s", str(int(150 * rate)), text]
                break
        if not cmd and shutil.which("spd-say"):
            cmd = ["spd-say"] + (["-w"] if wait else []) + ["-l", lang, "-r", str(max(-100, min(100, int((rate - 1) * 100)))), text]
        if not cmd:
            return False
        try:
            proc = state["speaker"] = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        except OSError:
            return False
    if wait:
        try:
            proc.wait(timeout=30)
        except Exception:
            pass
    return True


MUSIC_DIR = os.path.join(os.environ.get("XDG_RUNTIME_DIR") or os.environ.get("TEMP") or "/tmp", "bolo-hindi-music")


def open_url(url: str):
    """Open a web page in the normal browser (Linux or Windows)."""
    if WINDOWS:
        os.startfile(url)
    else:
        subprocess.Popen(["xdg-open", url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
music = {"queue": [], "procs": [], "gen": 0, "worker": None}
speech = {"proc": None}


def player_cmd(path: str, kind: str):
    """Pick the computer's own audio player for a file."""
    if kind == "wav":
        options = [["pw-play", path], ["paplay", path], ["aplay", "-q", path],
                   ["gst-play-1.0", "--no-interactive", "-q", path], ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", path]]
    else:  # mp3
        options = [["gst-play-1.0", "--no-interactive", "-q", path], ["mpv", "--no-video", "--really-quiet", path],
                   ["ffplay", "-nodisp", "-autoexit", "-loglevel", "quiet", path], ["pw-play", path], ["paplay", path]]
    for cmd in options:
        if shutil.which(cmd[0]):
            return cmd
    return None


def spawn(cmd):
    return subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)


def music_worker(gen):
    """Plays queued music pieces one after another, overlapping 3 s for a crossfade."""
    idle = 0
    while gen == music["gen"]:
        with lock:
            item = music["queue"].pop(0) if music["queue"] else None
        if not item:
            time.sleep(0.2)
            idle += 1
            if idle > 600:
                return
            continue
        idle = 0
        path, dur = item
        cmd = player_cmd(path, "wav")
        if not cmd:
            return
        try:
            p = spawn(cmd)
        except OSError:
            return
        with lock:
            music["procs"] = [x for x in music["procs"] if x.poll() is None] + [p]
        end = time.time() + max(1.0, dur - 3.0)
        while time.time() < end and gen == music["gen"]:
            time.sleep(0.2)


def music_add(body: bytes) -> bool:
    if not player_cmd("x", "wav"):
        return False
    os.makedirs(MUSIC_DIR, exist_ok=True)
    path = os.path.join(MUSIC_DIR, f"piece-{time.time():.3f}.wav")
    with open(path, "wb") as f:
        f.write(body)
    try:
        sr = int.from_bytes(body[24:28], "little")
        dur = (len(body) - 44) / (sr * 2)
    except Exception:
        dur = 60.0
    # tidy old pieces
    for old in sorted(os.listdir(MUSIC_DIR))[:-4]:
        try:
            os.remove(os.path.join(MUSIC_DIR, old))
        except OSError:
            pass
    with lock:
        music["queue"].append((path, dur))
        w = music["worker"]
        if not w or not w.is_alive():
            music["worker"] = threading.Thread(target=music_worker, args=(music["gen"],), daemon=True)
            music["worker"].start()
    return True


def music_stop():
    with lock:
        music["gen"] += 1
        music["queue"].clear()
        for p in music["procs"]:
            try:
                p.terminate()
            except Exception:
                pass
        music["procs"] = []
        music["worker"] = None


def tts_key(text: str, slow: bool, lang: str) -> str:
    extra = ("|slow" if slow else "") + ("" if lang == "hi" else "|" + lang)
    return hashlib.sha1((text + extra).encode("utf-8")).hexdigest()


def stop_speech():
    with lock:
        old = speech["proc"]
        if old and old.poll() is None:
            old.kill()


def play_speech(text: str, rate: float, lang: str = "hi", wait: bool = False) -> bool:
    slow = rate < 0.75
    data = online_tts(text, slow=slow, lang=lang)
    cache = os.path.join(CACHE_DIR, tts_key(text, slow, lang) + ".mp3")
    cmd = player_cmd(cache, "mp3")
    if not cmd or not data:
        return False
    stop_speech()
    with lock:
        proc = speech["proc"] = spawn(cmd)
    if wait:
        try:
            proc.wait(timeout=30)
        except Exception:
            pass
    return True


def translate_en_hi(text: str) -> str:
    url = "https://translate.googleapis.com/translate_a/single?" + urllib.parse.urlencode(
        {"client": "gtx", "sl": "en", "tl": "hi", "dt": "t", "q": text[:300]})
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0"})
    with urllib.request.urlopen(req, timeout=8) as r:
        data = json.loads(r.read().decode("utf-8"))
    return "".join(part[0] for part in data[0] if part and part[0])


def online_tts(text: str, slow: bool = False, lang: str = "hi"):
    """Fetch Hindi speech (mp3) and cache it so words work offline later."""
    os.makedirs(CACHE_DIR, exist_ok=True)
    key = tts_key(text, slow, lang)
    path = os.path.join(CACHE_DIR, key + ".mp3")
    if os.path.exists(path) and os.path.getsize(path) > 500:
        with open(path, "rb") as f:
            return f.read()
    url = "https://translate.google.com/translate_tts?" + urllib.parse.urlencode(
        {"ie": "UTF-8", "tl": lang, "client": "tw-ob", "q": text[:200], **({"ttsspeed": "0.3"} if slow else {})})
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) Firefox/128.0"})
    with urllib.request.urlopen(req, timeout=6) as r:
        data = r.read()
    if len(data) > 500:
        with open(path, "wb") as f:
            f.write(data)
    return data


class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(u.query)
        p = u.path
        if not p.startswith("/api/"):
            return super().do_GET()
        state["last_ping"] = time.time()
        state["bye_at"] = None
        if p == "/api/ping":
            return self._json({"ok": True})
        if p == "/api/version":
            return self._json({"version": VERSION})
        if p == "/api/quit":
            self._json({"ok": True})
            music_stop()
            threading.Timer(0.3, lambda: os._exit(0)).start()
            return
        if p == "/api/translate":
            text = q.get("q", [""])[0][:300]
            try:
                return self._json({"ok": True, "hi": translate_en_hi(text)})
            except Exception as e:
                return self._json({"ok": False, "error": str(e)})
        if p == "/api/progress":
            if os.path.exists(PROGRESS):
                with open(PROGRESS, "rb") as f:
                    body = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                return self.wfile.write(body)
            return self._json({}, 404)
        if p == "/api/speak":
            text = q.get("q", [""])[0][:300]
            try:
                rate = float(q.get("rate", ["1"])[0])
            except ValueError:
                rate = 1.0
            lang = "en" if q.get("lang", ["hi"])[0] == "en" else "hi"
            return self._json({"ok": bool(text) and system_speak(text, rate, lang, bool(q.get("wait")))})
        if p == "/api/tts/stop":
            stop_speech()
            return self._json({"ok": True})
        if p == "/api/music/stop":
            music_stop()
            return self._json({"ok": True})
        if p == "/api/music/status":
            with lock:
                n = len(music["queue"])
            return self._json({"queued": n})
        if p == "/api/tts" and q.get("play"):
            text = q.get("q", [""])[0][:200]
            try:
                rate = float(q.get("rate", ["1"])[0])
            except ValueError:
                rate = 1.0
            try:
                lang = "en" if q.get("lang", ["hi"])[0] == "en" else "hi"
                ok = bool(text) and play_speech(text, rate, lang, bool(q.get("wait")))
            except Exception:
                ok = False
            return self._json({"ok": ok})
        if p == "/api/tts":
            text = q.get("q", [""])[0][:200]
            lang = "en" if q.get("lang", ["hi"])[0] == "en" else "hi"
            try:
                data = online_tts(text, lang=lang)
            except Exception:
                self.send_response(502)
                self.end_headers()
                return
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            return self.wfile.write(data)
        if p == "/api/open":
            term = q.get("q", [""])[0][:100]
            url = "https://www.google.com/search?tbm=isch&q=" + urllib.parse.quote(term)
            open_url(url)
            return self._json({"ok": True})
        return self._json({"error": "not found"}, 404)

    def do_POST(self):
        p = urllib.parse.urlparse(self.path).path
        n = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(n) if n else b""
        if p == "/api/progress":
            try:
                save_progress(body)
                return self._json({"ok": True})
            except Exception as e:
                return self._json({"ok": False, "error": str(e)}, 400)
        if p == "/api/music/add":
            try:
                return self._json({"ok": music_add(body)})
            except Exception as e:
                return self._json({"ok": False, "error": str(e)})
        if p == "/api/bye":
            state["bye_at"] = time.time()
            return self._json({"ok": True})
        return self._json({"error": "not found"}, 404)


def start_server():
    handler = functools.partial(Handler, directory=APP_DIR)
    class Server(ThreadingHTTPServer):
        # on Windows, address reuse would let two copies share the port — keep it exclusive
        allow_reuse_address = not WINDOWS
    srv = Server(("127.0.0.1", PORT), handler)
    srv.daemon_threads = True
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def run_native() -> bool:
    """Native window via WebKitGTK. Returns False if not available."""
    if WINDOWS:
        return False
    os.environ.setdefault("WEBKIT_DISABLE_DMABUF_RENDERER", "1")
    os.environ.setdefault("WEBKIT_DISABLE_COMPOSITING_MODE", "1")
    try:
        import gi
        gi.require_version("Gtk", "3.0")
        try:
            gi.require_version("WebKit2", "4.1")
        except ValueError:
            gi.require_version("WebKit2", "4.0")
        from gi.repository import GLib, Gtk, WebKit2
        # makes GNOME match this window to bolo-hindi.desktop (right icon in the dock / Alt+Tab)
        GLib.set_prgname("bolo-hindi")
        GLib.set_application_name("Bolo! Hindi")
    except Exception:
        return False
    try:
        win = Gtk.Window(title="Bolo! Hindi")
        win.set_default_size(1240, 840)
        win.set_wmclass("bolo-hindi", "Bolo! Hindi")
        if os.path.exists(ICON):
            win.set_icon_from_file(ICON)
        view = WebKit2.WebView()
        s = view.get_settings()
        try:
            s.set_media_playback_requires_user_gesture(False)
        except Exception:
            pass
        try:
            s.set_enable_javascript_can_access_clipboard(True)
        except Exception:
            pass

        def on_policy(v, decision, dtype):
            # open external links in the normal browser
            try:
                if dtype == WebKit2.PolicyDecisionType.NEW_WINDOW_ACTION:
                    uri = decision.get_navigation_action().get_request().get_uri()
                    subprocess.Popen(["xdg-open", uri])
                    decision.ignore()
                    return True
            except Exception:
                pass
            return False

        view.connect("decide-policy", on_policy)
        view.load_uri(URL + "?native=1")
        win.add(view)
        win.connect("destroy", lambda *_: (music_stop(), Gtk.main_quit()))
        win.show_all()
        Gtk.main()
        return True
    except Exception:
        return False


CHROMIUM_CMDS = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "brave-browser", "microsoft-edge"]
CHROMIUM_FLATPAKS = ["com.google.Chrome", "org.chromium.Chromium", "com.brave.Browser", "com.microsoft.Edge",
                     "io.github.ungoogled_software.ungoogled_chromium"]


def flatpak_has(app_id: str) -> bool:
    if not shutil.which("flatpak"):
        return False
    try:
        return subprocess.run(["flatpak", "info", app_id], stdout=subprocess.DEVNULL,
                              stderr=subprocess.DEVNULL, timeout=8).returncode == 0
    except Exception:
        return False


def open_browser_windows():
    """Edge (built into Windows) in app mode = its own window, no tabs or address bar."""
    pf = [os.environ.get(k, "") for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    cands = [os.path.join(b, "Microsoft", "Edge", "Application", "msedge.exe") for b in pf if b] + \
            [os.path.join(b, "Google", "Chrome", "Application", "chrome.exe") for b in pf if b]
    profile = os.path.join(os.environ.get("LOCALAPPDATA") or DATA_DIR, "BoloHindi", "window")
    for exe in cands:
        if os.path.exists(exe):
            subprocess.Popen([exe, f"--app={URL}", "--window-size=1240,840", f"--user-data-dir={profile}",
                              "--no-first-run", "--no-default-browser-check"],
                             creationflags=getattr(subprocess, "DETACHED_PROCESS", 0))
            return
    os.startfile(URL)


def open_browser():
    if WINDOWS:
        return open_browser_windows()
    bg = dict(stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
    for c in CHROMIUM_CMDS:
        if shutil.which(c):
            subprocess.Popen([c, f"--app={URL}", "--window-size=1240,840"], **bg)
            return
    for a in CHROMIUM_FLATPAKS:
        if flatpak_has(a):
            subprocess.Popen(["flatpak", "run", a, f"--app={URL}", "--window-size=1240,840"], **bg)
            return
    if shutil.which("firefox"):
        subprocess.Popen(["firefox", "--new-window", URL], **bg)
        return
    if flatpak_has("org.mozilla.firefox"):
        subprocess.Popen(["flatpak", "run", "org.mozilla.firefox", "--new-window", URL], **bg)
        return
    subprocess.Popen(["xdg-open", URL], **bg)


def wait_for_browser_close():
    start = time.time()
    while True:
        time.sleep(2)
        now = time.time()
        lp = state["last_ping"]
        if not lp:
            if now - start > 120:
                return
            continue
        if state["bye_at"] and now - state["bye_at"] > 10:
            return
        if now - lp > 180:
            return


def main():
    force_browser = "--browser" in sys.argv or os.environ.get("BOLO_BROWSER") == "1"
    try:
        start_server()
    except OSError:
        # Another Bolo is already running. If it's an older version, close it and start fresh.
        old = None
        try:
            with urllib.request.urlopen(URL + "api/version", timeout=3) as r:
                old = json.loads(r.read()).get("version")
        except Exception:
            pass
        started = False
        if old != VERSION:
            try:
                urllib.request.urlopen(URL + "api/quit", timeout=3).read()
            except Exception:
                pass
            for _ in range(20):
                time.sleep(0.25)
                try:
                    start_server()
                    started = True
                    break
                except OSError:
                    continue
        if not started:
            # same version already running — just open another window onto it
            if force_browser or not run_native():
                open_browser()
            return
    if not force_browser and run_native():
        return
    open_browser()
    wait_for_browser_close()
    music_stop()


if __name__ == "__main__":
    main()
