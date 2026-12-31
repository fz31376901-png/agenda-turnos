// Fotos de las notas y de los pagos: cifradas con la llave de la agenda y guardadas en IndexedDB,
// porque no entran en la bóveda (localStorage admite unos 5 MB).
import { cifrarFoto, descifrarFoto } from './boveda.js?v=16';
const LADO = 1280;
let base = null;
function abrir() {
  base ??= new Promise((ok, mal) => {
    const p = indexedDB.open('agenda-turnos-fotos', 1);
    p.onupgradeneeded = () => p.result.createObjectStore('fotos');
    p.onsuccess = () => ok(p.result);
    p.onerror = () => { base = null; mal(p.error); };
  });
  return base;
}
async function usar(modo, f) {
  const t = (await abrir()).transaction('fotos', modo), r = f(t.objectStore('fotos'));
  return new Promise((ok, mal) => { t.oncomplete = () => ok(r?.result); t.onerror = t.onabort = () => mal(t.error || new Error('No se pudo guardar la foto')); });
}
// Se achica antes de guardar: una foto de cámara pesa varios MB.
export async function achicar(archivo) {
  let imagen;
  try { imagen = await createImageBitmap(archivo); } catch { throw new Error('No se pudo leer esa foto'); }
  const escala = Math.min(1, LADO / Math.max(imagen.width, imagen.height)), lienzo = document.createElement('canvas');
  lienzo.width = Math.round(imagen.width * escala); lienzo.height = Math.round(imagen.height * escala);
  lienzo.getContext('2d').drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
  imagen.close();
  return new Promise((ok, mal) => lienzo.toBlob(b => b ? ok(b) : mal(new Error('No se pudo leer esa foto')), 'image/jpeg', 0.75));
}
export const agregar = async archivo => guardar(await achicar(archivo));
export async function guardar(hoja) {
  const id = crypto.randomUUID(), c = await cifrarFoto(new Uint8Array(await hoja.arrayBuffer()));
  await usar('readwrite', s => s.put(c, id));
  return id;
}
export async function leer(id) {
  const c = await usar('readonly', s => s.get(id));
  return c ? new Blob([await descifrarFoto(c)], { type: 'image/jpeg' }) : null;
}
export const borrar = ids => usar('readwrite', s => { for (const id of ids) s.delete(id); });
// Para la copia en archivo: salen y entran cifradas.
export async function todas() {
  const ids = await usar('readonly', s => s.getAllKeys()), fotos = await usar('readonly', s => s.getAll());
  return Object.fromEntries(ids.map((id, i) => [id, fotos[i]]));
}
export const reponer = fotos => usar('readwrite', s => { for (const [id, c] of Object.entries(fotos)) s.put(c, id); });
