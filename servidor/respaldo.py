#!/usr/bin/env python3
"""Guarda en ../respaldos las copias cifradas de la agenda y sirve la app de ../docs.

Solo escucha en 127.0.0.1: el acceso desde afuera va por un proxy con HTTPS.
El código de acceso se crea en servidor/codigo.txt la primera vez.
"""
import hmac
import json
import os
import re
import secrets
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

RAIZ = Path(__file__).resolve().parent.parent
CARPETA = Path(os.environ.get("AGENDA_RESPALDOS", RAIZ / "respaldos"))
CODIGO = Path(os.environ.get("AGENDA_CODIGO", RAIZ / "servidor" / "codigo.txt"))
PUERTO = int(os.environ.get("AGENDA_PUERTO", "8095"))
ZONA = ZoneInfo("America/Argentina/Buenos_Aires")
MAXIMO = 10 * 1024 * 1024
NOMBRE = re.compile(r"\d{4}-\d{2}-\d{2}_[0-9a-f]{8}\.json")


def leer_codigo():
    if not CODIGO.exists():
        with os.fdopen(os.open(CODIGO, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            f.write(secrets.token_urlsafe(24) + "\n")
    codigo = CODIGO.read_text().strip()
    if len(codigo) < 20:
        raise SystemExit(f"{CODIGO} está vacío o es demasiado corto")
    return codigo


class Pedido(SimpleHTTPRequestHandler):
    timeout = 30
    codigo = ""

    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(RAIZ / "docs"), **k)

    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")  # la protección es el código, no hay cookies
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store" if self.path.startswith("/api/") else "no-cache")
        super().end_headers()

    def responder(self, estado, datos=None):
        cuerpo = b"" if datos is None else datos if isinstance(datos, bytes) else json.dumps(datos).encode()
        self.send_response(estado)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(cuerpo)))
        self.end_headers()
        self.wfile.write(cuerpo)

    def autorizado(self):
        dado = self.headers.get("Authorization", "").encode()
        if hmac.compare_digest(dado, b"Bearer " + self.codigo.encode()):
            return True
        self.close_connection = True
        self.responder(401, {"error": "código incorrecto"})
        return False

    def archivo(self):
        nombre = self.path.removeprefix("/api/respaldos/")
        ruta = CARPETA / nombre
        if NOMBRE.fullmatch(nombre) and ruta.is_file():
            return ruta
        self.responder(404, {"error": "no existe"})
        return None

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Methods", "GET, PUT, DELETE")
        self.send_header("Access-Control-Allow-Headers", "Authorization, Content-Type")
        self.send_header("Access-Control-Max-Age", "86400")
        self.end_headers()

    def do_GET(self):
        if not self.path.startswith("/api/"):
            return super().do_GET()
        if not self.autorizado():
            return
        if self.path == "/api/respaldos":
            rutas = sorted((r for r in CARPETA.iterdir() if NOMBRE.fullmatch(r.name)), key=lambda r: r.stat().st_mtime, reverse=True)
            return self.responder(200, [{"nombre": r.name, "bytes": r.stat().st_size, "fecha": int(r.stat().st_mtime * 1000)} for r in rutas])
        if ruta := self.archivo():
            self.responder(200, ruta.read_bytes())

    def do_PUT(self):
        if not self.autorizado():
            return
        largo = self.headers.get("Content-Length", "")
        if self.path != "/api/respaldos" or not largo.isdigit() or int(largo) > MAXIMO:
            self.close_connection = True
            return self.responder(400, {"error": "pedido inválido"})
        cuerpo = self.rfile.read(int(largo))
        try:
            nombre = f"{datetime.now(ZONA):%Y-%m-%d}_{json.loads(cuerpo)['id']}.json"
        except (ValueError, KeyError, TypeError):
            nombre = ""
        if not NOMBRE.fullmatch(nombre):
            return self.responder(400, {"error": "respaldo inválido"})
        # Una copia por día y por agenda; se escribe aparte y se renombra para no dejar archivos a medias.
        temporal = CARPETA / f".{secrets.token_hex(8)}.tmp"
        with os.fdopen(os.open(temporal, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
            f.write(cuerpo)
        temporal.replace(CARPETA / nombre)
        self.responder(200, {"nombre": nombre})

    def do_DELETE(self):
        if self.autorizado() and (ruta := self.archivo()):
            ruta.unlink()
            self.responder(200, {"borrado": ruta.name})


if __name__ == "__main__":
    CARPETA.mkdir(mode=0o700, exist_ok=True)
    Pedido.codigo = leer_codigo()
    print(f"Agenda en http://127.0.0.1:{PUERTO}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PUERTO), Pedido).serve_forever()
