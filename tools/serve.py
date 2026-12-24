#!/usr/bin/env python3
"""Sert le jeu sur http://127.0.0.1:8765 pour le tester dans un navigateur."""
import functools
import http.server
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "app/src/main/assets/www"
DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
IMG = ("https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0"
       "&LAYER=ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg"
       "&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}")


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def log_message(self, *args):
        pass

    def do_GET(self):
        parts = self.path.split("?")[0].strip("/").split("/")
        if len(parts) == 4 and parts[0] in ("dem", "img") and all(p.isdigit() for p in parts[1:]):
            z, x, y = parts[1:]
            url = (DEM if parts[0] == "dem" else IMG).format(z=z, x=x, y=y)
            try:
                with urllib.request.urlopen(url, timeout=20) as r:
                    data = r.read()
                    kind = r.headers["Content-Type"]
            except OSError:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        super().do_GET()


if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 8765), functools.partial(Handler, directory=str(ROOT)))
    print("http://127.0.0.1:8765")
    server.serve_forever()
