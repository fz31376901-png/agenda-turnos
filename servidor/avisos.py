"""Avisos de alarma con la app cerrada (Web Push), solo con la biblioteca estándar y openssl.

De cada celular se guarda la dirección de avisos y las horas de sus alarmas: ni textos ni nombres.
El aviso viaja vacío; el texto lo pone el celular.
"""
import base64
import json
import os
import re
import secrets
import subprocess
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from urllib.parse import urlsplit

CARPETA = Path(os.environ.get("AGENDA_AVISOS", Path(__file__).resolve().parent / "avisos"))
PRUEBA = os.environ.get("AGENDA_AVISOS_PRUEBA", "")  # solo para pruebas: dirección local que hace de servicio de avisos
# Chrome entrega direcciones de fcm.googleapis.com y también de jmt17.google.com y parecidas.
SERVICIOS = re.compile(r"([a-z0-9-]+\.)+(googleapis|google)\.com|updates\.push\.services\.mozilla\.com|([a-z0-9-]+\.)+(push\.apple\.com|notify\.windows\.com)")
CADA, VECES = 60, 10  # se repite cada minuto, hasta 10 veces
FALLAS = 3  # respuestas "ya no existe" seguidas para dar de baja al celular: a veces es pasajero
CONTACTO = "mailto:admin@example.com"  # dato que pide el protocolo; no lleva datos reales
candado = threading.Lock()


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def openssl(*args, entrada=None):
    return subprocess.run(["openssl", *args], input=entrada, capture_output=True, check=True, timeout=10).stdout


def escribir(ruta, contenido):
    temporal = ruta.with_name(f".{secrets.token_hex(8)}.tmp")
    with os.fdopen(os.open(temporal, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
        f.write(contenido)
    temporal.replace(ruta)


def llave():
    CARPETA.mkdir(mode=0o700, exist_ok=True)
    ruta = CARPETA / "llave.pem"
    with candado:
        if not ruta.exists():
            escribir(ruta, openssl("genpkey", "-algorithm", "EC", "-pkeyopt", "ec_paramgen_curve:P-256"))
    return ruta


def publica():
    return b64(openssl("pkey", "-in", str(llave()), "-pubout", "-outform", "DER")[-65:])


def firmar(destino):
    """Cabecera VAPID: demuestra al servicio de avisos quién manda."""
    u = urlsplit(destino)
    datos = {"aud": f"{u.scheme}://{u.netloc}", "exp": int(time.time()) + 12 * 3600, "sub": CONTACTO}
    texto = ".".join(b64(json.dumps(x).encode()) for x in ({"typ": "JWT", "alg": "ES256"}, datos))
    der = openssl("dgst", "-sha256", "-sign", str(llave()), entrada=texto.encode())
    r, resto = der[4:4 + der[3]], der[4 + der[3]:]
    s = resto[2:2 + resto[1]]
    firma = b"".join(int.from_bytes(n, "big").to_bytes(32, "big") for n in (r, s))
    return f"vapid t={texto}.{b64(firma)}, k={publica()}"


def registrado(celular):
    return (CARPETA / f"{celular}.json").exists()


def guardar(celular, pedido):
    """Reemplaza las alarmas del celular. Devuelve False si el pedido no es válido."""
    try:
        destino, alarmas = pedido["destino"], pedido["alarmas"]
        u = urlsplit(destino)
        permitido = u.scheme == "https" and SERVICIOS.fullmatch(u.netloc) or PRUEBA and destino.startswith(PRUEBA)
        if not permitido or not isinstance(alarmas, list) or len(alarmas) > 1000 or not all(type(a) is int for a in alarmas):
            return False
    except (KeyError, TypeError, ValueError, AttributeError):
        return False
    CARPETA.mkdir(mode=0o700, exist_ok=True)
    with candado:
        escribir(CARPETA / f"{celular}.json", json.dumps({"destino": destino, "alarmas": [{"cuando": a, "veces": 0, "ultimo": 0} for a in alarmas]}).encode())
    return True


def enviar(destino):
    """Manda un aviso vacío. Devuelve el estado de la respuesta, o 0 si no hubo conexión."""
    pedido = urllib.request.Request(destino, data=b"", method="POST",
                                    headers={"Authorization": firmar(destino), "TTL": "600", "Urgency": "high"})
    try:
        with urllib.request.urlopen(pedido, timeout=10) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code
    except OSError:
        return 0


def revisar(ahora):
    for ruta in CARPETA.glob("*.json"):
        with candado:
            leido = ruta.read_bytes()
        datos = json.loads(leido)
        tocan = [a for a in datos["alarmas"] if a["cuando"] <= ahora * 1000 and ahora - a["ultimo"] >= CADA]
        if not tocan:
            continue
        estado = enviar(datos["destino"])
        print(f"aviso a {ruta.stem}: {estado}", flush=True)
        for a in tocan:
            a["veces"] += 1
            a["ultimo"] = ahora
        datos["alarmas"] = [a for a in datos["alarmas"] if a["veces"] < VECES]
        datos["fallas"] = datos.get("fallas", 0) + 1 if estado in (404, 410) else 0
        with candado:
            if ruta.exists() and ruta.read_bytes() == leido:  # si el celular cambió algo mientras tanto, vale lo suyo
                if datos["fallas"] >= FALLAS:
                    ruta.unlink()
                else:
                    escribir(ruta, json.dumps(datos).encode())


def vigilar():
    while True:
        try:
            revisar(time.time())
        except Exception as e:  # un error no debe apagar las alarmas siguientes
            print(f"avisos: {type(e).__name__}: {e}", flush=True)
        time.sleep(5)
