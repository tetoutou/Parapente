#!/usr/bin/env python3
"""Sert le jeu sur http://127.0.0.1:8765 pour le tester dans un navigateur."""
import functools
import http.server
import json
import os
import tempfile
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent / "app/src/main/assets/www"
TILES = json.loads((ROOT / "tiles.json").read_text())
SEARCH = "https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=fr&"
WIND = "https://api.openwindmap.org/v1/live-with-meta/"
METEO = "https://api.met.no/weatherapi/locationforecast/2.0/compact?"
GRIDS = ("lidar", "rge")          # altitudes brutes : toute autre taille est un message d'erreur
CACHE = Path(tempfile.gettempdir()) / "parapente-tiles"
CACHE.mkdir(exist_ok=True)


def fetch(url):
    request = urllib.request.Request(url, headers={"User-Agent": "parapente-game/0.13"})
    with urllib.request.urlopen(request, timeout=20) as r:
        return r.read()


def tile_url(template, z, x, y):
    """{bbox} : emprise en mètres (EPSG:3857) ; {px} : taille demandée."""
    half = 20037508.342789244
    size = 2 * half / 2 ** z
    west, north = x * size - half, half - y * size
    bbox = f"{west:.3f},{north - size:.3f},{west + size:.3f},{north:.3f}"
    return template.format(z=z, x=x, y=y, bbox=bbox, px=128 if z <= 13 else 256)


class Handler(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map, ".js": "text/javascript"}

    def log_message(self, *args):
        pass

    def do_GET(self):
        path, _, query = self.path.partition("?")
        parts = path.strip("/").split("/")
        if parts[0] == "img":
            parts = parts[1:]
        try:
            if path == "/search":
                data = fetch(SEARCH + query)
            elif path == "/wind":
                data = fetch(WIND + query.removeprefix("id="))
            elif path == "/meteo":
                data = fetch(METEO + query.replace("alt=", "altitude="))
            elif len(parts) == 4 and parts[0] in TILES and all(p.isdigit() for p in parts[1:]):
                cached = CACHE / "_".join(parts)
                if cached.exists():
                    data = cached.read_bytes()
                else:
                    data = fetch(tile_url(TILES[parts[0]], *map(int, parts[1:])))
                    if parts[0] in GRIDS and len(data) not in (65536, 262144):
                        raise OSError("relief illisible")
                    partial = f"{cached}.{os.urandom(4).hex()}"
                    Path(partial).write_bytes(data)
                    os.replace(partial, cached)
            else:
                super().do_GET()
                return
        except OSError:
            self.send_error(404)
            return
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 8765), functools.partial(Handler, directory=str(ROOT)))
    print("http://127.0.0.1:8765")
    server.serve_forever()
