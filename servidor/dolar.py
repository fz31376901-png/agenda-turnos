"""Dólar blue de dolarhoy.com: promedio entre compra y venta.

El celular no puede leer esa página directamente (el navegador lo impide), así que la consulta el VPS.
Solo se pide la portada, como mucho una vez cada 10 minutos; no se manda ningún dato de la agenda.
"""
import os
import re
import threading
import time
import urllib.request

PAGINA = os.environ.get("AGENDA_DOLAR", "https://dolarhoy.com/")
VIGENCIA = 600
ESPERA_FALLA = 60
# El recuadro empieza en el enlace "Dólar blue"; no se pasa al recuadro de otro dólar.
RECUADRO = re.compile(r'<a class="titleText"[^>]*>\s*D[óo]lar blue\s*</a>((?:(?!titleText).)*)', re.I | re.S)
VALOR = r'<div class="label">\s*%s\s*</div>\s*<div class="val">\s*\$\s*([\d.]+(?:,\d{1,2})?)\s*<'
HORA = re.compile(r"Actualizado por última vez:\s*([\d/]+ [\d:]+ [AP]M)")

candado = threading.Lock()
ultimo, vence = None, 0


def leer(html):
    """Devuelve compra, venta y promedio en centavos, o None si la página cambió o el valor no es razonable."""
    recuadro = RECUADRO.search(html)
    if not recuadro:
        return None
    precios = []
    for nombre in ("Compra", "Venta"):
        m = re.search(VALOR % nombre, recuadro[1], re.I)
        if not m:
            return None
        precios.append(round(float(m[1].replace(".", "").replace(",", ".")) * 100))
    compra, venta = precios
    if not 0 < compra <= venta <= compra * 1.5:
        return None
    hora = HORA.search(recuadro[1])
    return {"compra": compra, "venta": venta, "promedio": round((compra + venta) / 2), "actualizado": hora[1] if hora else ""}


def blue():
    global ultimo, vence
    with candado:
        if time.monotonic() >= vence:
            try:
                pedido = urllib.request.Request(PAGINA, headers={"User-Agent": "Mozilla/5.0"})
                with urllib.request.urlopen(pedido, timeout=8) as r:
                    ultimo = leer(r.read(3_000_000).decode("utf-8", "replace"))
            except (OSError, ValueError):
                ultimo = None
            vence = time.monotonic() + (VIGENCIA if ultimo else ESPERA_FALLA)
        return ultimo
