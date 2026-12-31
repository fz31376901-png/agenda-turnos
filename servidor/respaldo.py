#!/usr/bin/env python3
"""Guarda las copias cifradas de la agenda en ../respaldos/<celular> y sirve la app de ../docs.

Solo escucha en 127.0.0.1: el acceso desde afuera va por un proxy con HTTPS.
Cada celular tiene su código en servidor/codigos/<celular>.txt y solo ve sus copias.
Crear uno nuevo:  python3 servidor/respaldo.py nuevo <celular>
"""
import hmac
import json
import os
import re
import secrets
import sys
import threading
from datetime import datetime
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from zoneinfo import ZoneInfo

import avisos
import dolar

RAIZ = Path(__file__).resolve().parent.parent
CARPETA = Path(os.environ.get("AGENDA_RESPALDOS", RAIZ / "respaldos"))
CODIGOS = Path(os.environ.get("AGENDA_CODIGOS", RAIZ / "servidor" / "codigos"))
PUERTO = int(os.environ.get("AGENDA_PUERTO", "8095"))
ZONA = ZoneInfo("America/Argentina/Buenos_Aires")
MAXIMO = 10 * 1024 * 1024
NOMBRE = re.compile(r"\d{4}-\d{2}-\d{2}_[0-9a-f]{8}\.json")


LETRAS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # sin I, L, O, 0 ni 1


def normalizar(codigo):
    return re.sub(r"[^A-Z0-9]", "", codigo.upper())


def crear_codigo(celular):
    if not re.fullmatch(r"[a-z0-9-]{1,30}", celular):
        raise SystemExit("El nombre del celular lleva solo letras minúsculas, números y guiones")
    CODIGOS.mkdir(mode=0o700, exist_ok=True)
    codigo = "-".join("".join(secrets.choice(LETRAS) for _ in range(4)) for _ in range(6))
    with os.fdopen(os.open(CODIGOS / f"{celular}.txt", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
        f.write(codigo + "\n")


def leer_codigos():
    """Se lee en cada pedido: agregar o quitar un celular no requiere reiniciar."""
    codigos = {r.stem: normalizar(r.read_text()) for r in CODIGOS.glob("*.txt")}
    return {celular: c for celular, c in codigos.items() if len(c) >= 20}


class Pedido(SimpleHTTPRequestHandler):
    timeout = 30
    carpeta = None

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
        dado = normalizar(self.headers.get("Authorization", "").removeprefix("Bearer ")).encode()
        self.carpeta = None
        for celular, codigo in leer_codigos().items():
            if hmac.compare_digest(dado, codigo.encode()):
                self.carpeta = CARPETA / celular
        if self.carpeta:
            self.carpeta.mkdir(mode=0o700, exist_ok=True)
            return True
        self.close_connection = True
        self.responder(401, {"error": "código incorrecto"})
        return False

    def archivo(self):
        nombre = self.path.removeprefix("/api/respaldos/")
        ruta = self.carpeta / nombre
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
            rutas = sorted((r for r in self.carpeta.iterdir() if NOMBRE.fullmatch(r.name)), key=lambda r: r.stat().st_mtime, reverse=True)
            return self.responder(200, [{"nombre": r.name, "bytes": r.stat().st_size, "fecha": int(r.stat().st_mtime * 1000)} for r in rutas])
        if self.path == "/api/avisos":
            return self.responder(200, {"llave": avisos.publica(), "registrado": avisos.registrado(self.carpeta.name)})
        if self.path == "/api/dolar":
            valor = dolar.blue()
            return self.responder(200, valor) if valor else self.responder(503, {"error": "sin cotización"})
        if ruta := self.archivo():
            self.responder(200, ruta.read_bytes())

    def do_PUT(self):
        if not self.autorizado():
            return
        largo = self.headers.get("Content-Length", "")
        if self.path not in ("/api/respaldos", "/api/avisos") or not largo.isdigit() or int(largo) > MAXIMO:
            self.close_connection = True
            return self.responder(400, {"error": "pedido inválido"})
        cuerpo = self.rfile.read(int(largo))
        if self.path == "/api/avisos":
            try:
                bien = avisos.guardar(self.carpeta.name, json.loads(cuerpo))
            except ValueError:
                bien = False
            return self.responder(200, {"guardado": True}) if bien else self.responder(400, {"error": "aviso inválido"})
        try:
            nombre = f"{datetime.now(ZONA):%Y-%m-%d}_{json.loads(cuerpo)['id']}.json"
        except (ValueError, KeyError, TypeError):
            nombre = ""
        if not NOMBRE.fullmatch(nombre):
            return self.responder(400, {"error": "respaldo inválido"})
        # Una copia por día y por agenda; se escribe aparte y se renombra para no dejar archivos a medias.
        temporal = self.carpeta / f".{secrets.token_hex(8)}.tmp"
        with os.fdopen(os.open(temporal, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
            f.write(cuerpo)
        temporal.replace(self.carpeta / nombre)
        self.responder(200, {"nombre": nombre})

    def do_DELETE(self):
        if self.autorizado() and (ruta := self.archivo()):
            ruta.unlink()
            self.responder(200, {"borrado": ruta.name})


if __name__ == "__main__":
    if sys.argv[1:2] == ["nuevo"] and len(sys.argv) == 3:
        crear_codigo(sys.argv[2])
        print(f"Código creado en {CODIGOS / sys.argv[2]}.txt")
        sys.exit()
    CARPETA.mkdir(mode=0o700, exist_ok=True)
    threading.Thread(target=avisos.vigilar, daemon=True).start()
    print(f"Agenda en http://127.0.0.1:{PUERTO}", flush=True)
    ThreadingHTTPServer(("127.0.0.1", PUERTO), Pedido).serve_forever()
