// Bóveda cifrada. Dos llaves AES independientes: "agenda" y "banco".
// - Un código de recuperación al azar abre ambas: sirve para restaurar respaldos en otro celular.
// - La llave de la agenda queda en este celular (EQUIPO), por eso abre sin pedir nada.
// - La de banco se envuelve con un secreto que el celular entrega solo tras verificar
//   huella o patrón (WebAuthn PRF). Desde ese momento el código también queda guardado ahí dentro.
// EQUIPO nunca se incluye en los respaldos.
const LUGAR = 'agenda-turnos-boveda';
const EQUIPO = 'agenda-turnos-equipo';
const VUELTAS = 600000;
const PARTES = ['agenda', 'banco'];
const azar = n => crypto.getRandomValues(new Uint8Array(n));
const a64 = b => { let s = ''; for (const x of new Uint8Array(b)) s += String.fromCharCode(x); return btoa(s); };
const de64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

const aes = bytes => crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function cifrar(llave, bytes) {
  const iv = azar(12);
  return { iv: a64(iv), ct: a64(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, llave, bytes)) };
}
const descifrar = async (llave, c) =>
  new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: de64(c.iv) }, llave, de64(c.ct)));
const cifrarJson = (llave, o) => cifrar(llave, new TextEncoder().encode(JSON.stringify(o)));
const descifrarJson = async (llave, c) => JSON.parse(new TextDecoder().decode(await descifrar(llave, c)));

async function desdeClave(clave, sal, vueltas) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(clave.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: sal, iterations: vueltas },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // 31, sin I, L, O, 0 ni 1
let equipo = JSON.parse(localStorage.getItem(EQUIPO) || 'null');
let boveda = JSON.parse(localStorage.getItem(LUGAR) || 'null');
const llaves = {};
let cola = Promise.resolve();

function escribir(nueva) {
  localStorage.setItem(LUGAR, JSON.stringify(nueva)); // si falla, no se pierde lo anterior
  boveda = nueva;
}
function escribirEquipo(nuevo) { localStorage.setItem(EQUIPO, JSON.stringify(nuevo)); equipo = nuevo; }
export const codigoEquipo = () => equipo?.codigo || '';
export const existe = () => !!boveda;
export const texto = () => JSON.stringify(boveda);
export const tieneHuella = () => !!boveda?.huella;
export const cerrar = parte => { delete llaves[parte]; };

function valida(b) {
  return b?.v === 1 && typeof b.id === 'string' &&
    PARTES.every(p => b.datos?.[p]?.iv && b.datos[p].ct && b.clave?.[p]?.iv) && !!b.clave.sal && b.clave.vueltas > 0;
}
// Comprueba el código antes de tocar lo que hay en el celular.
export function leerRespaldo(texto) {
  let b = null;
  try { b = JSON.parse(texto); } catch { /* se informa abajo */ }
  if (!valida(b)) throw new Error('Ese archivo no es un respaldo de esta agenda');
  return b;
}
export async function restaurar(b, codigo) {
  const cruda = await crudaConCodigo(b, 'agenda', codigo);
  await descifrarJson(await aes(cruda), b.datos.agenda);
  await cola;
  const { huella, fotos, ...resto } = b; // la huella es de cada celular: se activa de nuevo; las fotos van aparte (fotos.js)
  const antes = boveda;
  escribir(resto);
  try { escribirEquipo({ agenda: a64(cruda), codigo: normalizar(codigo) }); } catch (e) { escribir(antes); throw e; }
  cerrar('banco');
}

const normalizar = c => c.toUpperCase().replace(/[^A-Z0-9]/g, '');
export const mostrarCodigo = c => c.match(/.{1,4}/g).join('-');
function codigoNuevo() {
  let c = '';
  while (c.length < 20) { const n = azar(1)[0]; if (n < 248) c += LETRAS[n % 31]; } // sin sesgo: 248 = 31 * 8
  return c;
}

export async function crear(inicial) {
  const codigo = codigoNuevo(), sal = azar(16), kek = await desdeClave(codigo, sal, VUELTAS);
  const b = { v: 1, id: Array.from(azar(4), x => x.toString(16).padStart(2, '0')).join(''), datos: {}, clave: { sal: a64(sal), vueltas: VUELTAS } };
  const crudas = {};
  for (const p of PARTES) {
    crudas[p] = azar(32);
    b.clave[p] = await cifrar(kek, crudas[p]);
    b.datos[p] = await cifrarJson(await aes(crudas[p]), inicial[p]);
  }
  escribirEquipo({ agenda: a64(crudas.agenda), codigo });
  escribir(b);
}

async function crudaConCodigo(b, parte, codigo) {
  const kek = await desdeClave(normalizar(codigo), de64(b.clave.sal), b.clave.vueltas);
  try { return await descifrar(kek, b.clave[parte]); }
  catch { throw new Error('Código de recuperación incorrecto'); }
}
async function abrirCon(parte, cruda) {
  const llave = await aes(cruda), datos = await descifrarJson(llave, boveda.datos[parte]);
  llaves[parte] = llave;
  return datos;
}
export const abrirAgenda = () => abrirCon('agenda', de64(equipo.agenda));
export const tieneLlave = () => !!equipo;
export const cifrarFoto = bytes => cifrar(llaves.agenda, bytes);
export const descifrarFoto = c => descifrar(llaves.agenda, c);

export function guardar(parte, datos) {
  const llave = llaves[parte];
  if (!llave) return Promise.reject(new Error('La agenda está bloqueada'));
  const copia = structuredClone(datos);
  const tarea = cola.then(async () => {
    const c = await cifrarJson(llave, copia);
    escribir({ ...boveda, datos: { ...boveda.datos, [parte]: c } });
  });
  cola = tarea.catch(() => {});
  return tarea;
}

async function secretoHuella(huella) {
  const r = await navigator.credentials.get({ publicKey: {
    challenge: azar(32), userVerification: 'required', timeout: 60000,
    allowCredentials: [{ type: 'public-key', id: de64(huella.id), transports: ['internal'] }],
    extensions: { prf: { eval: { first: de64(huella.sal) } } },
  } });
  const s = r.getClientExtensionResults().prf?.results?.first;
  if (!s) throw new Error('Este celular o navegador no permite proteger datos con huella o patrón');
  return aes(s);
}
export async function abrirBanco() {
  return abrirCon('banco', await descifrar(await secretoHuella(boveda.huella), boveda.huella.banco));
}
export async function activarHuella() {
  if (!window.PublicKeyCredential || !await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())
    throw new Error('Activa primero la huella o el patrón en los ajustes del celular');
  const codigo = equipo.codigo;
  const cruda = await crudaConCodigo(boveda, 'banco', codigo), llave = await aes(cruda);
  const c = await navigator.credentials.create({ publicKey: {
    challenge: azar(32), rp: { name: 'Agenda de turnos' },
    user: { id: azar(16), name: 'agenda', displayName: 'Agenda de turnos' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }],
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
    extensions: { prf: {} },
  } });
  const huella = { id: a64(c.rawId), sal: a64(azar(32)) };
  huella.banco = await cifrar(await secretoHuella(huella), cruda);
  const datos = { ...await descifrarJson(llave, boveda.datos.banco), codigo };
  const banco = await cifrarJson(llave, datos);
  await cola;
  escribir({ ...boveda, huella, datos: { ...boveda.datos, banco } });
  escribirEquipo({ agenda: equipo.agenda }); // desde ahora el código solo se ve con huella o patrón
  llaves.banco = llave;
  return datos;
}
// Si la huella dejó de servir, el código permite registrarla otra vez.
export async function quitarHuella(codigo) {
  await crudaConCodigo(boveda, 'banco', codigo);
  await cola;
  escribirEquipo({ ...equipo, codigo: normalizar(codigo) });
  const { huella, ...resto } = boveda;
  escribir(resto);
}
