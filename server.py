"""
server.py: local demo server for Northside Studio (Python 3 standard library only).

Run it with start.cmd (double-click), or:  py -3 server.py
Optional:  --no-browser   start the server without opening any tabs
           --verbose      log every request (handy for checking what the browser loaded)

What it does, in order:
  1. Binds to 127.0.0.1:8000 (and ONLY that port). If the port is busy it stops with a
     message and opens nothing. It never switches ports, because a different port is a
     different browser "origin", which would hide every booking saved under :8000.
  2. Prints both URLs.
  3. Opens the Home page and the owner page in two browser tabs. Both use exactly
     the same scheme, host and port, so they share the same localStorage.
  4. Serves requests until you press Ctrl+C.

Security choices:
  - Only the public app files are served (an allowlist below). Everything else, such as
    .git, docs, CLAUDE.md, server.py or the sm_da database, gets a 404.
  - No directory listings, ever. "/" serves index.html.
  - Only GET and HEAD are allowed.
  - The page's own Content-Security-Policy (the <meta> tag in index.html) is also sent as
    an HTTP header, plus frame-ancestors 'none' (which a <meta> tag cannot set).
"""

import argparse
import posixpath
import re
import socket
import sys
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

HOST = "127.0.0.1"
PORT = 8000
ROOT = Path(__file__).resolve().parent

CLIENT_URL = f"http://{HOST}:{PORT}/"
BOOK_URL = f"http://{HOST}:{PORT}/book.html"
OWNER_URL = f"http://{HOST}:{PORT}/owner.html"

# The only files the browser may ask for. Anything that doesn't match gets a 404.
ALLOWED = re.compile(
    r"^(?:"
    r"index\.html|book\.html|owner\.html"
    r"|css/[A-Za-z0-9_-]+\.css"
    r"|js/[A-Za-z0-9_-]+\.js"
    r"|data/[A-Za-z0-9_-]+\.json"
    r"|img/[A-Za-z0-9_-]+\.(?:svg|png|jpe?g|webp)"
    r")$"
)

# Set content types ourselves. Windows sometimes maps .js to text/plain in the
# registry, and browsers refuse to run ES modules served that way.
CONTENT_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
}


def read_page_csp():
    """Copy the CSP from index.html's <meta> tag so there is one source of truth."""
    html = (ROOT / "index.html").read_text(encoding="utf-8")
    match = re.search(r'http-equiv="Content-Security-Policy"\s+content="([^"]+)"', html)
    if not match:
        sys.exit("index.html has no Content-Security-Policy meta tag; refusing to start.")
    return match.group(1) + "; frame-ancestors 'none'"


CSP = read_page_csp()
VERBOSE = False  # set from --verbose in main()


class Handler(BaseHTTPRequestHandler):
    server_version = "NorthsideDemo"
    sys_version = ""

    def resolve(self):
        """Map the request path to an allowed file, or return None."""
        path = unquote(urlsplit(self.path).path)
        if "\\" in path or "\x00" in path:
            return None
        path = posixpath.normpath(path).lstrip("/")
        if path in ("", "."):
            path = "index.html"
        if not ALLOWED.match(path):
            return None
        file = (ROOT / path).resolve()
        # Belt and braces: the file must really be inside the project folder.
        if ROOT not in file.parents or not file.is_file():
            return None
        return file

    def send_file(self, include_body):
        file = self.resolve()
        if file is None:
            self.send_error(HTTPStatus.NOT_FOUND, "Not found")
            return
        body = file.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", CONTENT_TYPES.get(file.suffix.lower(), "application/octet-stream"))
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Content-Security-Policy", CSP)
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cache-Control", "no-cache")  # edits show up on a normal refresh
        self.end_headers()
        if include_body:
            self.wfile.write(body)

    def do_GET(self):
        self.send_file(include_body=True)

    def do_HEAD(self):
        self.send_file(include_body=False)

    def refuse(self):
        self.send_response(HTTPStatus.METHOD_NOT_ALLOWED)
        self.send_header("Allow", "GET, HEAD")
        self.send_header("Content-Length", "0")
        self.end_headers()

    do_POST = do_PUT = do_DELETE = do_PATCH = do_OPTIONS = refuse

    def log_message(self, format, *args):
        # Keep the window readable: only report problems, unless --verbose was given.
        # Browsers ask for /favicon.ico on their own (the pages use img/icon.svg), so skip it.
        if self.path == "/favicon.ico" and not VERBOSE:
            return
        if VERBOSE or (len(args) >= 2 and str(args[1])[:1] in ("4", "5")):
            sys.stderr.write(f"  {self.command} {self.path} -> {args[1]}\n")


class DemoServer(ThreadingHTTPServer):
    daemon_threads = True
    # On Windows, SO_REUSEADDR lets a second program bind a port that is already in
    # use. Turn it off and ask for exclusive use, so a busy port is detected reliably.
    allow_reuse_address = False

    def server_bind(self):
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            self.socket.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        super().server_bind()


def main():
    # Print each line immediately, even when the output is redirected to a file.
    sys.stdout.reconfigure(line_buffering=True)
    parser =argparse.ArgumentParser(description="Northside Studio local demo server")
    parser.add_argument("--no-browser", action="store_true", help="don't open browser tabs")
    parser.add_argument("--verbose", action="store_true", help="log every request")
    args = parser.parse_args()
    global VERBOSE
    VERBOSE = args.verbose

    try:
        server = DemoServer((HOST, PORT), Handler)  # binds and starts listening
    except OSError:
        print()
        print(f"  Port {PORT} on {HOST} is already in use, so the server did not start.")
        print("  No browser tabs were opened.")
        print()
        print("  Most likely Northside Studio is already running in another window:")
        print("  close that window (or press Ctrl+C in it), then run start.cmd again.")
        print("  The port is never changed automatically, because bookings are saved")
        print("  per address and a new port would not show them.")
        return 2

    print()
    print("  Northside Studio is running.")
    print()
    print(f"  Home page:              {CLIENT_URL}")
    print(f"  Booking:                {BOOK_URL}")
    print(f"  Owner dashboard:        {OWNER_URL}")
    print()
    print("  Press Ctrl+C to stop the server.")
    print()

    if not args.no_browser:
        # The socket is already listening, so the tabs can't race the server.
        webbrowser.open(CLIENT_URL)
        webbrowser.open_new_tab(OWNER_URL)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n  Server stopped.")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
