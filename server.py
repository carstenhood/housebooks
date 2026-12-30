"""Local HouseBooks HTTP server."""
import http.server, json, os, re, shutil, sys, threading, urllib.parse
from datetime import datetime, timezone
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts"))
from pathlib import Path
import books, limits, tag_edits

ROOT = os.path.dirname(os.path.abspath(__file__))
APP = os.path.join(ROOT, "app")
BOOK_RE = re.compile(r"^[a-z0-9_-]+$")
WRITE_LOCK = threading.Lock()

class Conflict(Exception):
    pass


def apply_edits(overlay, edits):
    """Each edit includes the values it started from, so a stale tab can't undo a change made elsewhere."""
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    out = dict(overlay)
    for rid, edit in edits.items():
        row = dict(out.get(rid, {}))
        for field, value in edit["patch"].items():
            if row.get(field) not in (edit["base"][field], value):
                raise Conflict
            row[field] = value
        out[rid] = {**{k: v for k, v in row.items() if v is not None}, "updatedAt": now}
    return out

def book_list(labels=None):
    out = []
    for bid, d in books.books().items():
        directory = Path(d)
        try: config = json.loads((directory / 'config.json').read_text())
        except ValueError: config = {}
        b = (labels or {}).get(bid, config.get('book', {}))
        order = config.get('book', {}).get('order')
        rules = set(config.get('followUpTags', config.get('tags', [])))
        try:
            overlay = json.loads((directory / 'overlay.json').read_text())
            queued = {tid for tid, row in overlay.items() if
                      'open' in row.get('consultations', {}).values() or rules.intersection(row.get('tags', []))}
            count = 0
            if queued:
                feed = json.loads((directory / 'transactions.json').read_text())
                count = sum(row['id'] in queued for row in feed['rows'])
        except (OSError, ValueError):
            count = None
        out.append({"id": bid, "name": b.get("name") or bid, "short": b.get("short") or bid, "queue_count": count,
                    "sort_order": order if type(order) in (int, float) else None})
    return out

class H(http.server.SimpleHTTPRequestHandler):
    def parse_request(self):
        if not super().parse_request():
            return False
        host = self.headers.get("Host")
        port = self.server.server_port
        if host not in {f"127.0.0.1:{port}", f"localhost:{port}"}:
            self.send_error(403)
            return False
        if self.command == "POST" and (self.headers.get("Origin") != "http://" + host
                                      or self.headers.get_content_type() != "application/json"):
            self.send_error(403)
            return False
        return True

    def translate_path(self, path):
        route = urllib.parse.unquote(urllib.parse.urlsplit(path).path)
        missing = str(Path(APP) / "__not_found__")
        match = re.fullmatch(r"/data/([a-z0-9_-]+)/((?:transactions|config|counterparties|overlay)\.json|checks/[^/]+\.(?i:png|jpeg|jpg|webp|gif))",route)
        if match and match[1] in books.books():
            parent = Path(books.books()[match[1]])
            file = parent / match[2]
        elif route == "/" or re.fullmatch(r"/[a-z0-9-]+\.(?:html|js|css|svg)", route):
            parent = Path(APP)
            file = parent / (route[1:] or "index.html")
        else:
            return missing
        return str(file) if file.is_file() and file.resolve().is_relative_to(parent.resolve()) else missing

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; connect-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def send_json(self, obj, code=200):
        body = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if urllib.parse.urlparse(self.path).path == "/api/books":
            return self.send_json(book_list(self.server.labels))
        super().do_GET()

    def do_POST(self):
        m = re.match(r"^/api/([^/]+)/(overlay|tag-attention|edit-tag)$", urllib.parse.urlparse(self.path).path)
        if not m or not BOOK_RE.match(m.group(1)) or m.group(1) not in books.books():
            return self.send_error(404)
        n = int(self.headers.get("Content-Length", 0))
        try:
            obj = json.loads(self.rfile.read(n))
        except ValueError:
            return self.send_error(400, "invalid json")
        if m.group(2) == "edit-tag":
            directory = Path(books.DATA_ROOT) / m.group(1)
            with WRITE_LOCK, books.write_lock(directory):
                tag_edits.finish_pending(directory)
                try:
                    tag_edits.edit(directory, obj)
                except (ValueError, KeyError, TypeError) as error:
                    return self.send_json({"error": str(error)}, 400)
            return self.send_json({"ok": True})
        tag_rule = m.group(2) == "tag-attention"
        kind = "config" if tag_rule else "overlay"
        dest = os.path.join(books.DATA_ROOT, m.group(1), kind + ".json")
        with WRITE_LOCK, books.write_lock(os.path.dirname(dest)):
            disk = json.loads(Path(dest).read_text())
            if tag_rule:
                if not isinstance(obj, dict) or not isinstance(obj.get("tag"), str) or type(obj.get("enabled")) is not bool:
                    return self.send_error(400, "Invalid tag setting")
                tag = obj["tag"]
                names = disk.get("tags", [])
                if tag not in names:
                    with open(os.path.join(os.path.dirname(dest), "overlay.json")) as source:
                        if not any(tag in row.get("tags", []) for row in json.load(source).values()):
                            return self.send_error(400, "Unknown tag")
                rules = [name for name in disk.get("followUpTags", names) if name != tag]
                if obj["enabled"]:
                    rules.append(tag)
                obj = {**disk, "tags": list(dict.fromkeys([*names, tag])), "followUpTags": rules}
            else:
                try:
                    obj = apply_edits(disk, obj)
                except Conflict:
                    return self.send_json({"error": "This was changed somewhere else. Reload the page and try again."}, 409)
                except (AttributeError, KeyError, TypeError):
                    return self.send_json({"error": "Reload the page and try again."}, 400)
            bad = limits.new_violations(kind, disk, obj)
            if bad:
                return self.send_json({"ok": False, "error": "; ".join(bad)}, 400)
            shutil.copy2(dest, dest + ".bak")
            tmp = dest + ".tmp"
            with open(tmp, "w") as f:
                json.dump(obj, f, indent=1, ensure_ascii=False)
            os.replace(tmp, dest)
        self.send_json(rules if tag_rule else {"ok": True, "bytes": os.path.getsize(dest)})

    def log_message(self, fmt, *args):
        pass

def serve(port, labels=None):
    for directory in books.books().values():
        with books.write_lock(directory):
            tag_edits.finish_pending(Path(directory))
            tag_edits.migrate_review_tag(Path(directory))
    with http.server.ThreadingHTTPServer(("127.0.0.1", port), H) as server:
        print(f"Open http://127.0.0.1:{port}  (Ctrl+C stops the server)", flush=True)
        server.labels = labels
        server.serve_forever()
