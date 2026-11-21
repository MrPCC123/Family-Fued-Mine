#!/usr/bin/env python3
"""
Survey Showdown — local game server (Python 3.7+, standard library only)
Fallback for laptops without Node.js. Same protocol as server.js:

  GET  /api/info                        -> {key, port, addresses[], hostUrls[]}
  GET  /api/stream?role=R&k=KEY         -> Server-Sent Events for role R
  GET  /api/poll?role=R&k=KEY&since=N   -> {seq, msgs[]}
  POST /api/send?role=R&k=KEY  {msg}    -> relay to the other roles

  python server.py [--port 8090] [--open]
"""
import json
import os
import queue
import secrets
import socket
import sys
import threading
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs, unquote

ROOT = os.path.dirname(os.path.abspath(__file__))
APP_DIR = os.path.join(ROOT, "app")
DATA_DIR = os.environ.get("SS_DATA_DIR") or os.path.join(ROOT, ".runtime")   # override for tests
CUSTOM_FILE = os.path.join(DATA_DIR, "custom-questions.json")
HISTORY_FILE = os.path.join(DATA_DIR, "history.json")   # played questions + finished games
ROLES = {"display", "host", "buzzer"}
ROUTES = {"/": "/index.html", "/host": "/host.html", "/buzz": "/buzz.html", "/editor": "/editor.html"}
MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon",
    ".woff2": "font/woff2", ".mp3": "audio/mpeg", ".mp4": "video/mp4", ".wav": "audio/wav", ".txt": "text/plain; charset=utf-8",
}


def arg(name, default=None):
    if name in sys.argv:
        i = sys.argv.index(name)
        if i + 1 < len(sys.argv):
            return sys.argv[i + 1]
    return default


def load_key():
    os.makedirs(DATA_DIR, exist_ok=True)
    f = os.path.join(DATA_DIR, "host-key.txt")
    try:
        with open(f, encoding="utf-8") as fh:
            k = fh.read().strip()
            if 6 <= len(k) <= 12 and k.isalnum():
                return k
    except OSError:
        pass
    k = secrets.token_hex(3)
    try:
        with open(f, "w", encoding="utf-8") as fh:
            fh.write(k)
    except OSError:
        pass
    return k


KEY = load_key()


def lan_addresses():
    """Best-effort list of this computer's LAN IPv4 addresses (Wi-Fi first)."""
    found = []
    try:  # the address used to reach the internet / router
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        found.append(s.getsockname()[0])
        s.close()
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip not in found:
                found.append(ip)
    except OSError:
        pass
    return [ip for ip in found if not ip.startswith("127.") and not ip.startswith("169.254.")]


class Hub:
    def __init__(self):
        self.lock = threading.Lock()
        self.clients = []          # list of (role, Queue)
        self.pollers = {}          # id -> (role, last_seen)
        self.last_state = None
        self.seq = 0
        self.backlog = []          # (seq, roles, msg)

    def counts(self):
        c = {"display": 0, "host": 0, "buzzer": 0}
        now = time.time()
        with self.lock:
            for role, _ in self.clients:
                c[role] += 1
            for role, seen in self.pollers.values():
                if now - seen < 6:
                    c[role] += 1
        return c

    def deliver(self, roles, msg):
        with self.lock:
            self.seq += 1
            self.backlog.append((self.seq, roles, msg))
            del self.backlog[:-400]
            targets = [(role, q) for role, q in self.clients if role in roles]
        for role, q in targets:
            q.put(for_role(role, msg))

    def presence(self):
        msg = {"type": "presence"}
        msg.update(self.counts())
        self.deliver(set(ROLES), msg)


HUB = Hub()


def for_role(role, msg):
    """Player buzzers only need to know when to light up - never send them the answers."""
    if role != "buzzer" or not isinstance(msg, dict) or msg.get("type") != "state" or not msg.get("state"):
        return msg
    s = msg["state"]
    r = s.get("round")
    return {
        "type": "state", "id": msg.get("id"), "from": msg.get("from"),
        "state": {
            "screen": s.get("screen"),
            "settings": {"phoneBuzzers": bool((s.get("settings") or {}).get("phoneBuzzers"))},
            "teams": [{"name": t.get("name")} for t in (s.get("teams") or [])],
            "round": {"phase": r.get("phase"), "faceoff": {"step": r["faceoff"].get("step"), "first": r["faceoff"].get("first")}} if r else None,
        },
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "SurveyShowdown/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):  # keep the console quiet
        pass

    # ---- helpers
    def is_local(self):
        ra = self.client_address[0].replace("::ffff:", "")
        return ra in ("127.0.0.1", "::1") or ra in lan_addresses()

    def authorised(self, role, key):
        if role not in ROLES:
            return False
        return key == KEY or (role == "display" and self.is_local())

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def send_text(self, code, text):
        body = text.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "text/plain; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    # ---- routes
    def do_GET(self):
        url = urlparse(self.path)
        qs = {k: v[0] for k, v in parse_qs(url.query).items()}
        p = url.path
        if p == "/api/info":
            return self.api_info()
        if p == "/api/stream":
            return self.api_stream(qs)
        if p == "/api/poll":
            return self.api_poll(qs)
        if p == "/api/custom":
            return self.api_custom_get()
        if p == "/api/history":
            return self.api_history_get()
        return self.static(p)

    # ---- family questions saved to a file
    def api_custom_get(self):
        try:
            with open(CUSTOM_FILE, encoding="utf-8") as fh:
                data = json.load(fh)
            return self.send_json(data if isinstance(data, list) else [])
        except (OSError, ValueError):
            return self.send_json([])

    def api_custom_put(self, qs):
        if not self.authorised("display", qs.get("k", "")):
            return self.send_json({"error": "not allowed"}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(min(length, 512 * 1024)).decode("utf-8"))
        except (ValueError, OSError):
            return self.send_json({"error": "bad body"}, 400)
        if not isinstance(data, list):
            return self.send_json({"error": "expected a list"}, 400)
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(CUSTOM_FILE + ".tmp", "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False, indent=2)
            os.replace(CUSTOM_FILE + ".tmp", CUSTOM_FILE)
        except OSError:
            return self.send_json({"error": "could not save"}, 500)
        return self.send_json({"ok": True, "count": len(data)})

    # ---- played questions + finished games (no repeats across browsers)
    def api_history_get(self):
        try:
            with open(HISTORY_FILE, encoding="utf-8") as fh:
                data = json.load(fh)
            return self.send_json(data if isinstance(data, dict) else {})
        except (OSError, ValueError):
            return self.send_json({})

    def api_history_put(self, qs):
        if not self.authorised("display", qs.get("k", "")):
            return self.send_json({"error": "not allowed"}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(min(length, 512 * 1024)).decode("utf-8"))
        except (ValueError, OSError):
            return self.send_json({"error": "bad body"}, 400)
        if not isinstance(data, dict):
            return self.send_json({"error": "expected an object"}, 400)
        try:
            os.makedirs(DATA_DIR, exist_ok=True)
            with open(HISTORY_FILE + ".tmp", "w", encoding="utf-8") as fh:
                json.dump(data, fh, ensure_ascii=False)
            os.replace(HISTORY_FILE + ".tmp", HISTORY_FILE)
        except OSError:
            return self.send_json({"error": "could not save"}, 500)
        return self.send_json({"ok": True})

    def do_POST(self):
        url = urlparse(self.path)
        qs = {k: v[0] for k, v in parse_qs(url.query).items()}
        if url.path == "/api/custom":
            return self.api_custom_put(qs)
        if url.path == "/api/history":
            return self.api_history_put(qs)
        if url.path != "/api/send":
            return self.send_text(404, "Not found")
        role, key = qs.get("role"), qs.get("k", "")
        if not self.authorised(role, key):
            return self.send_json({"error": "bad key"}, 403)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            msg = json.loads(self.rfile.read(min(length, 2 * 1024 * 1024)).decode("utf-8"))
        except (ValueError, OSError):
            return self.send_json({"error": "bad body"}, 400)
        if not isinstance(msg, dict):
            return self.send_json({"error": "bad body"}, 400)
        msg["from"] = role
        if role == "display":
            if msg.get("type") == "state":
                HUB.last_state = msg
            HUB.deliver({"host", "buzzer"}, msg)
        else:
            msg["serverTime"] = int(time.time() * 1000)
            HUB.deliver({"display"}, msg)
        self.send_json({"ok": True, "seq": HUB.seq})

    def api_info(self):
        port = self.server.server_address[1]
        addrs = lan_addresses()
        local = self.is_local()
        self.send_json({
            "server": "python",
            "port": port,
            "key": KEY if local else None,
            "addresses": [{"name": "lan", "address": a} for a in addrs],
            "hostUrls": [f"http://{a}:{port}/host?k={KEY}" for a in addrs] if local else [],
        })

    def api_stream(self, qs):
        role, key = qs.get("role"), qs.get("k", "")
        if not self.authorised(role, key):
            return self.send_json({"error": "bad key"}, 403)
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Connection", "keep-alive")
        self.end_headers()
        q = queue.Queue()
        entry = (role, q)
        with HUB.lock:
            HUB.clients.append(entry)
        try:
            self.wfile.write(b"retry: 1500\n\n")
            if role != "display" and HUB.last_state:
                q.put(for_role(role, HUB.last_state))
            HUB.presence()
            while True:
                try:
                    msg = q.get(timeout=15)
                    self.wfile.write(("data: " + json.dumps(msg) + "\n\n").encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": ping\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            with HUB.lock:
                if entry in HUB.clients:
                    HUB.clients.remove(entry)
            HUB.presence()

    def api_poll(self, qs):
        role, key = qs.get("role"), qs.get("k", "")
        if not self.authorised(role, key):
            return self.send_json({"error": "bad key"}, 403)
        pid = qs.get("id", "anon")
        is_new = pid not in HUB.pollers
        HUB.pollers[pid] = (role, time.time())
        if is_new:
            HUB.presence()
        since = int(qs.get("since", "-1"))
        if since < 0:
            msgs = [for_role(role, HUB.last_state)] if (role != "display" and HUB.last_state) else []
        else:
            with HUB.lock:
                msgs = [for_role(role, m) for s, roles, m in HUB.backlog if s > since and role in roles]
        self.send_json({"seq": HUB.seq, "msgs": msgs, "presence": HUB.counts()})

    def static(self, p):
        rel = unquote(ROUTES.get(p, p))
        full = os.path.normpath(os.path.join(APP_DIR, rel.lstrip("/")))
        if not full.startswith(APP_DIR) or not os.path.isfile(full):
            return self.send_text(404, "Not found")
        with open(full, "rb") as fh:
            body = fh.read()
        self.send_response(200)
        self.send_header("Content-Type", MIME.get(os.path.splitext(full)[1].lower(), "application/octet-stream"))
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


class GameServer(ThreadingHTTPServer):
    # A page load fires ~15 requests at once (plus open live streams). The default
    # listen queue of 5 can refuse one of them, and the page then misses a script.
    request_queue_size = 128
    daemon_threads = True


def open_board(url):
    """Open the board as a normal tab in the default browser (sound starts after one click)."""
    webbrowser.open(url)


def already_running(port):
    """True if a Survey Showdown server already answers on this port."""
    import urllib.request
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/api/info", timeout=1.5) as r:
            return bool(json.loads(r.read().decode("utf-8")).get("server"))
    except Exception:
        return False


def main():
    port = int(arg("--port", os.environ.get("PORT", "8090")))
    if already_running(port):
        print("\n  Survey Showdown is already running (another window) - opening the board.")
        print("  You can close this window.\n")
        if "--open" in sys.argv:
            open_board(f"http://localhost:{port}/")
        time.sleep(3)
        return
    httpd = None
    for p in range(port, port + 20):
        try:
            httpd = GameServer(("0.0.0.0", p), Handler)
            break
        except OSError:
            continue
    if httpd is None:
        print("Could not find a free port.")
        sys.exit(1)
    port = httpd.server_address[1]
    addrs = lan_addresses()
    line = "-" * 64
    print("\n  " + line)
    print("   SURVEY SHOWDOWN  -  game server is running (Python)")
    print("  " + line)
    print(f"   TV board (this laptop):  http://localhost:{port}/")
    if addrs:
        print(f"   Phone host (same Wi-Fi): http://{addrs[0]}:{port}/host?k={KEY}")
    print("  " + line)
    print("   Scan the QR code on the TV with your phone to become the host.")
    print("   Keep this window open while playing. Close it to stop the game.")
    print("  " + line + "\n")

    def cleanup():
        while True:
            time.sleep(4)
            stale = [k for k, (r, seen) in list(HUB.pollers.items()) if time.time() - seen > 8]
            for k in stale:
                HUB.pollers.pop(k, None)
            if stale:
                HUB.presence()

    threading.Thread(target=cleanup, daemon=True).start()
    if "--open" in sys.argv:
        threading.Timer(0.6, lambda: open_board(f"http://localhost:{port}/")).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
