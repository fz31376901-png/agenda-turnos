# Agenda de turnos

App web para el celular: un día por pantalla en celdas de 1 hora (se desliza con el dedo), demoras de 15 minutos, notas y una solapa privada con huella.

El código es público; los datos no. Todo se cifra en el celular (AES-256) y este repositorio nunca contiene turnos ni notas.

- `docs/`: la app, sin dependencias ni compilación. Se publica con GitHub Pages (rama `main`, carpeta `/docs`).
- `servidor/respaldo.py`: guarda, lista y borra las copias cifradas. Solo necesita Python 3.
- `servidor/dolar.py`: lee el dólar blue de dolarhoy.com para la cuenta corriente de los pacientes.
- `servidor/avisos.py`: manda el aviso de una alarma con la app cerrada (Web Push). Recibe solo la hora. Necesita `openssl`.

## Servidor de respaldo

    python3 servidor/respaldo.py

Escucha en `127.0.0.1:8095`. Cada celular lleva su propio código y solo ve sus copias; se crea con `python3 servidor/respaldo.py nuevo mi-celular` y queda en `servidor/codigos/mi-celular.txt`. Desde el celular hace falta HTTPS; con Caddy:

    agenda.ejemplo.com {
        reverse_proxy 127.0.0.1:8095
    }

En la app: Ajustes, Respaldo en el VPS, poner la dirección y el código.

## Importante

- La agenda abre sin pedir nada: quien tenga el celular desbloqueado puede ver los turnos. Los datos bancarios piden huella o patrón.
- El código de recuperación (Ajustes) es lo único que abre los respaldos en otro celular. Hay que anotarlo una vez.
- La huella queda ligada a la dirección web: si cambia, hay que restaurar un respaldo y activarla de nuevo.
