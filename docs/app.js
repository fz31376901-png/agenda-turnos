import * as B from './boveda.js?v=20';
import * as F from './fotos.js?v=20';

const $ = id => document.getElementById(id);
const MINUTO = 60000;
const LETRAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'];
const DIAS = ['lun', 'mar', 'mié', 'jue', 'vie', 'sáb', 'dom'];
const INICIAL = {
  agenda: { turnos: {}, pacientes: [], notas: [], horario: { sem: [8, 20], finde: [9, 15] }, respaldo: null },
  banco: { notas: [] },
};
let agenda = null, banco = null, dia = sumar(new Date(), 0), vista = 'agenda';
let abierto = null;      // turno en edición: { clave, demora, nota, paciente (id) }
let pacienteAbierto = null;
let notaAbierta = null;  // { parte, id }
let ocultaDesde = 0, relojRespaldo = 0, dibujado = '', hoyDibujado = '';

// ---------- utilidades ----------
function el(tipo, props = {}, ...hijos) { const e = Object.assign(document.createElement(tipo), props); e.append(...hijos); return e; }
const dos = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`;
const fechaDe = s => { const [a, m, d] = s.split('-').map(Number); return new Date(a, m - 1, d); };
function sumar(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
const horarioDe = d => agenda.horario[d.getDay() % 6 ? 'sem' : 'finde'];
const conDemora = (h, m) => `${Math.floor((h * 60 + m) / 60)}:${dos(m % 60)}`;
// Clave de un turno: AAAA-MM-DDTHH. La de un sobreturno lleva minutos y un id: AAAA-MM-DDTHH:MM+id.
function partes(clave) { return { fecha: clave.slice(0, 10), h: +clave.slice(11, 13), m: +clave.slice(14, 16), sobre: clave.slice(17) }; }
let relojAviso;
function avisar(t) { const a = $('aviso'); a.hidePopover(); a.textContent = t; a.showPopover(); clearTimeout(relojAviso); relojAviso = setTimeout(() => a.hidePopover(), 4500); }
function explicar(e) {
  if (e?.name === 'NotAllowedError') return avisar('No se verificó la huella o el patrón. Prueba otra vez.');
  if (e?.name === 'QuotaExceededError') return avisar('No hay espacio en el celular: el cambio no se guardó.');
  avisar(e?.message || 'Algo falló');
}
const al = (id, evento, f) => $(id).addEventListener(evento, async e => {
  try { await f(e); } catch (err) { explicar(err); }
});
async function guardarAgenda() { await B.guardar('agenda', agenda); programarRespaldo(); programarAvisos(); }
// Guarda solo, medio segundo después de dejar de escribir, y lo informa en `estado`.
function autoguardado(estado) {
  let reloj = 0;
  const ya = async () => {
    if (!reloj) return;
    clearTimeout(reloj); reloj = 0;
    try { await guardarAgenda(); if (!reloj) $(estado).textContent = 'Guardado'; }
    catch (e) { $(estado).textContent = 'No se guardó'; explicar(e); }
  };
  return { ya, anotar: () => { $(estado).textContent = 'Guardando…'; clearTimeout(reloj); reloj = setTimeout(ya, 500); } };
}
async function guardarBanco() { await B.guardar('banco', banco); programarRespaldo(); }

// ---------- inicio ----------
async function leerAgenda() { agenda = await B.abrirAgenda(); agenda.pacientes ??= []; agenda.notasHora ??= {}; agenda.cambios ??= {}; }
async function iniciar() {
  if (!B.existe()) await B.crear(INICIAL);
  while (!B.tieneLlave()) {
    const c = await pedirCodigo('Este celular perdió la llave de la agenda. Escribe tu código para abrirla.');
    try { if (c) await B.restaurar(B.leerRespaldo(B.texto()), c); } catch (e) { explicar(e); }
  }
  await leerAgenda();
  dia = sumar(new Date(), 0);
  ir(vista); revisarAlarmas(); programarAvisos();
  navigator.storage?.persist?.();
}
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) { ocultaDesde = Date.now(); return; }
  const fuera = Date.now() - ocultaDesde;
  if (!agenda) return;
  if (fuera > MINUTO && banco) {
    if ($('dNota').open && notaAbierta?.parte === 'banco') { try { await guardarNota(); } catch (e) { return explicar(e); } $('dNota').close(); }
    cerrarBanco();
  }
  dibujar();
});

// ---------- solapas ----------
function ir(v) {
  if (v !== 'banco') cerrarBanco();
  vista = v;
  for (const s of document.querySelectorAll('#app>section')) s.hidden = s.id !== 'v-' + v;
  for (const b of document.querySelectorAll('nav button')) b.dataset.v === v ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  dibujar();
  scrollTo(0, 0);
}
document.querySelector('nav').addEventListener('click', e => { const v = e.target.dataset.v; if (v) ir(v); });
function dibujar() {
  if (!agenda) return;
  ({ agenda: dibujarAgenda, pacientes: dibujarPacientes, notas: dibujarNotas, banco: dibujarBanco, ajustes: dibujarAjustes })[vista]();
}
document.addEventListener('click', e => { if (e.target.matches('[data-cerrar]')) e.target.closest('dialog').close(); });

// ---------- agenda ----------
function dibujarAgenda() {
  const ahora = new Date(), hoy = iso(ahora), fecha = iso(dia);
  const nombre = o => { const s = dia.toLocaleDateString('es', o); return s[0].toUpperCase() + s.slice(1); };
  const enero1 = new Date(dia.getFullYear(), 0, 1), enero1Sig = new Date(dia.getFullYear() + 1, 0, 1);
  const pasados = Math.round((dia - enero1) / 864e5) + 1;
  $('fDia').textContent = nombre({ weekday: 'long' }); $('fNumero').textContent = dia.getDate();
  $('fMes').textContent = $('mesNombre').textContent = nombre({ month: 'long' });
  $('fAnio').textContent = dia.getFullYear();
  $('fCuenta').textContent = `${pasados}-${Math.round((enero1Sig - enero1) / 864e5) - pasados}`;
  $('semHoy').hidden = fecha === hoy;
  dibujarTira(hoy, fecha);
  // Los turnos ya cargados se ven aunque luego se achique el horario.
  const [a, b] = horarioDe(dia), horas = new Set(Array.from({ length: b - a }, (_, i) => a + i));
  for (const k of [...Object.keys(agenda.turnos), ...Object.keys(agenda.notasHora)]) if (k.startsWith(fecha) && !partes(k).sobre) horas.add(+k.slice(11));
  // En orden de clave, cada sobreturno queda debajo de su hora.
  const claves = [...[...horas].map(h => `${fecha}T${dos(h)}`), ...Object.keys(agenda.turnos).filter(k => k.startsWith(fecha) && partes(k).sobre)].sort();
  $('grilla').replaceChildren(...claves.map(clave => {
    const { h, m, sobre } = partes(clave), t = agenda.turnos[clave];
    const c = el('button', { className: 'celda', type: 'button' }, el('span', { className: 'hora', textContent: sobre ? conDemora(h, m) : h }));
    if (sobre) { c.classList.add('sobre'); c.append(el('span', { className: 'st', textContent: 'ST' })); }
    c.setAttribute('aria-label', `${sobre ? 'sobreturno, ' : ''}${DIAS[(dia.getDay() + 6) % 7]} ${dia.getDate()}, ${conDemora(h, m + (t?.demora || 0))}, ${t ? t.nombre || 'sin nombre' : 'libre'}`);
    if (!sobre && fecha === hoy && h === ahora.getHours()) c.classList.add('ahora');
    const segundo = [], nota = renglonNota(clave);
    if (nota) segundo.push(el('span', { className: 'deNota', textContent: nota }));
    if (t) {
      c.classList.add('ocupada');
      const detalle = [t.hc && `HC ${t.hc}`, t.nota].filter(Boolean).join(' · ');
      c.append(el('strong', { textContent: t.nombre || 'Sin nombre' }));
      if (detalle) segundo.push(el('span', { textContent: detalle }));
      if (t.demora) { c.classList.add('tarde'); c.append(el('b', { textContent: `viene ${conDemora(h, m + t.demora)}` })); }
    }
    if (segundo.length) c.append(el('small', {}, ...segundo.flatMap((x, i) => i ? [' · ', x] : [x])));
    c.addEventListener('click', () => abrirTurno(clave));
    const franja = el('div', { className: 'franja' }, c);
    if (!sobre) franja.append(botonNota(clave));
    return franja;
  }));
  dibujado = hoy + ahora.getHours(); hoyDibujado = hoy;
}
function dibujarTira(hoy, fecha) {
  const conTurnos = new Set(Object.keys(agenda.turnos).map(k => k.slice(0, 10)));
  const a = dia.getFullYear(), m = dia.getMonth(), total = new Date(a, m + 1, 0).getDate();
  $('tira').replaceChildren(...Array.from({ length: total }, (_, i) => {
    const d = new Date(a, m, i + 1), f = iso(d), n = (d.getDay() + 6) % 7;
    const b = el('button', { type: 'button', className: 'dia' + (n === 6 ? ' domingo' : '') + (f === hoy ? ' hoy' : '') + (conTurnos.has(f) ? ' con' : '') }, LETRAS[n], el('b', { textContent: i + 1 }));
    b.dataset.f = f;
    b.setAttribute('aria-label', `${DIAS[n]} ${i + 1}${conTurnos.has(f) ? ', con turnos' : ''}`);
    if (f === fecha) b.setAttribute('aria-current', 'date');
    b.addEventListener('click', () => irADia(d));
    return b;
  }));
  const activo = $('tira').children[dia.getDate() - 1];
  $('tira').scrollLeft = activo.offsetLeft - ($('tira').clientWidth - activo.offsetWidth) / 2;
}
function irADia(d) {
  const sentido = Math.sign(d - dia);
  dia = d;
  dibujarAgenda();
  if (sentido && !matchMedia('(prefers-reduced-motion: reduce)').matches)
    $('pagina').animate([{ transform: `translateX(${sentido * 100}%)` }, { transform: 'none' }], { duration: 180, easing: 'ease-out' });
}
const otroMes = n => {
  const ultimo = new Date(dia.getFullYear(), dia.getMonth() + n + 1, 0).getDate();
  irADia(new Date(dia.getFullYear(), dia.getMonth() + n, Math.min(dia.getDate(), ultimo)));
};
al('mesAnt', 'click', () => otroMes(-1));
al('mesSig', 'click', () => otroMes(1));
al('semHoy', 'click', () => irADia(sumar(new Date(), 0)));

// Deslizar: el día sigue al dedo; pasado el umbral cambia.
function deslizar(zona) {
  let inicio = null, dx = 0, seMovio = false;
  const soltar = cambia => {
    if (!inicio) return;
    const avanza = dx < 0;
    inicio = null; zona.style.transform = '';
    if (cambia && Math.abs(dx) > 50) irADia(sumar(dia, avanza ? 1 : -1));
  };
  zona.addEventListener('pointerdown', e => { if (e.isPrimary) { inicio = { x: e.clientX, y: e.clientY }; dx = 0; seMovio = false; } });
  zona.addEventListener('pointermove', e => {
    if (!inicio || !e.isPrimary || (e.pointerType === 'mouse' && !e.buttons)) return;
    dx = e.clientX - inicio.x;
    if (!seMovio && (Math.abs(dx) < 10 || Math.abs(dx) < Math.abs(e.clientY - inicio.y))) return;
    seMovio = true; zona.style.transform = `translateX(${dx}px)`;
  });
  zona.addEventListener('pointerup', () => soltar(seMovio));
  zona.addEventListener('pointercancel', () => soltar(false));
  zona.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') soltar(seMovio); });
  // Al terminar de deslizar no debe abrirse el turno que quedó bajo el dedo.
  zona.addEventListener('click', e => { if (seMovio) { e.stopPropagation(); e.preventDefault(); seMovio = false; } }, true);
}
deslizar($('pagina'));

setInterval(() => {
  const n = new Date();
  if (!agenda || vista !== 'agenda' || dibujado === iso(n) + n.getHours()) return;
  if (hoyDibujado !== iso(n) && iso(dia) === hoyDibujado) dia = sumar(n, 0); // pasó la medianoche
  dibujarAgenda();
}, MINUTO / 2);

function llenarHoras(fecha, elegida) {
  const [a, b] = horarioDe(fechaDe(fecha)), hs = [];
  for (let h = a; h < b; h++) hs.push(h);
  const actual = partes(abierto.clave);
  if (fecha === actual.fecha && !hs.includes(actual.h)) hs.push(actual.h);
  $('tHora').replaceChildren(...hs.sort((x, y) => x - y).map(h => el('option', { value: h, textContent: `${h}:00` })));
  $('tHora').value = hs.includes(elegida) ? elegida : hs[0];
}
function horaElegida() {
  return partes(abierto.clave).sobre ? $('tHoraSobre').value.split(':').map(Number) : [+$('tHora').value, 0];
}
function pintarDemora() {
  const [h, m] = horaElegida();
  $('tDemora').textContent = abierto.demora
    ? `Demora de ${abierto.demora} min${m >= 0 ? `: viene ${conDemora(h, m + abierto.demora)}` : ''}` : 'Sin demora';
  $('tCero').hidden = !abierto.demora;
  $('tNotas').textContent = abierto.nota ? 'Notas (con texto)' : 'Notas';
}
function abrirTurno(clave) {
  const t = agenda.turnos[clave], { fecha, h, m, sobre } = partes(clave);
  abierto = { clave, demora: t?.demora || 0, nota: t?.nota || '', paciente: t?.paciente || null };
  $('tTitulo').textContent = `${sobre ? 'Sobreturno, ' : ''}${fechaDe(fecha).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })}, ${conDemora(h, m)}`;
  $('tNombre').value = t?.nombre || ''; $('tTel').value = t?.tel || ''; $('tHc').value = t?.hc || ''; $('tDni').value = t?.dni || '';
  $('tAgregar').checked = !t; $('tSugeridos').replaceChildren(); pintarAgregar();
  $('tFecha').value = fecha; llenarHoras(fecha, h);
  $('tHora').hidden = !!sobre; $('tHoraSobre').hidden = !sobre; $('tHoraSobre').value = `${dos(h)}:${dos(m)}`;
  $('tError').textContent = ''; $('tBorrar').hidden = $('tSobre').hidden = !t;
  pintarDemora();
  $('dTurno').showModal();
}
al('tFecha', 'change', () => { if ($('tFecha').value) { llenarHoras($('tFecha').value, +$('tHora').value); pintarDemora(); } });
al('tHora', 'change', pintarDemora);
al('tHoraSobre', 'input', pintarDemora);
al('tSobre', 'click', async () => {
  if (!await guardarTurno()) return; // no perder lo que se haya cambiado en este turno
  const { fecha, h, m, sobre } = partes(abierto.clave);
  $('dTurno').close(); dibujar();
  abrirTurno(`${fecha}T${dos(h)}:${sobre ? dos(m) : 30}+${crypto.randomUUID().slice(0, 8)}`);
});
al('tMas', 'click', () => { abierto.demora += 15; pintarDemora(); });
al('tCero', 'click', () => { abierto.demora = 0; pintarDemora(); });
al('tNotas', 'click', () => { $('tnTexto').value = abierto.nota; $('dTurnoNota').showModal(); });
al('dTurnoNota', 'close', () => { if (abierto) { abierto.nota = $('tnTexto').value.trim(); pintarDemora(); } });

// Autocompletar: busca en Pacientes mientras se escribe el nombre, el DNI o el teléfono.
function pintarAgregar() { $('tFilaAgregar').hidden = !!abierto.paciente || !$('tNombre').value.trim(); }
function ponerPaciente(p) {
  abierto.paciente = p.id;
  $('tNombre').value = nombreDe(p); $('tDni').value = p.dni; $('tTel').value = p.tel; $('tHc').value = p.hc;
  $('tSugeridos').replaceChildren(); $('tError').textContent = '';
  pintarAgregar();
}
al('tNombre', 'input', () => {
  const texto = $('tNombre').value, p = agenda.pacientes.find(x => x.id === abierto.paciente);
  if (abierto.paciente && (!p || texto.trim() !== nombreDe(p))) {
    // Ya es otra persona: no deben quedar los datos del paciente anterior.
    abierto.paciente = null;
    if (p) for (const [id, campo] of [['tDni', 'dni'], ['tTel', 'tel'], ['tHc', 'hc']]) if ($(id).value.trim() === p[campo]) $(id).value = '';
    $('tAgregar').checked = true;
  }
  $('tSugeridos').replaceChildren(...(texto.trim() ? buscarPacientes(texto).slice(0, 5) : []).map(x =>
    el('li', {}, el('button', { type: 'button', onclick: () => ponerPaciente(x) }, nombreDe(x), el('small', { textContent: datosDe(x) })))));
  pintarAgregar();
});
async function guardarTurno() {
  if ($('dTurnoNota').open) abierto.nota = $('tnTexto').value.trim();
  const t = { nombre: $('tNombre').value.trim(), dni: $('tDni').value, tel: $('tTel').value.trim(), hc: $('tHc').value.trim(), demora: abierto.demora, nota: abierto.nota };
  const { fecha, sobre } = partes(abierto.clave);
  if (sobre && !$('tHoraSobre').value) { $('tError').textContent = 'Elige la hora del sobreturno.'; return false; }
  const nueva = `${$('tFecha').value || fecha}T${sobre ? `${$('tHoraSobre').value.slice(0, 5)}+${sobre}` : dos($('tHora').value)}`;
  const vacio = !t.nombre && !t.dni && !t.tel && !t.hc && !t.nota && !t.demora;
  if (t.dni && t.dni.length !== 8) { $('tError').textContent = ERROR_DNI; return false; }
  if (nueva !== abierto.clave && agenda.turnos[nueva]) { $('tError').textContent = 'Esa hora ya está ocupada. Elige otra, o abre ese turno y toca "+ Sobreturno".'; return false; }
  const antes = agenda.turnos, pacientesAntes = agenda.pacientes;
  if (t.dni) {
    const otro = agenda.pacientes.find(p => p.dni === t.dni && p.id !== abierto.paciente);
    if (otro) { $('tError').textContent = `Ese DNI ya es de ${nombreDe(otro)}. Escribe su nombre arriba y elígelo de la lista.`; return false; }
  }
  if (abierto.paciente) {
    t.paciente = abierto.paciente;
    // Lo que se completa o corrige en el turno queda también en la ficha.
    agenda.pacientes = agenda.pacientes.map(p => p.id === t.paciente ? { ...p, dni: t.dni || p.dni, tel: t.tel || p.tel, hc: t.hc || p.hc } : p);
  } else if (t.nombre && $('tAgregar').checked) {
    const igual = agenda.pacientes.find(p => plano(nombreDe(p)) === plano(t.nombre) && ['dni', 'tel', 'hc'].every(c => !p[c] || !t[c] || p[c] === t[c]));
    const p = igual ? { ...igual, dni: t.dni || igual.dni, tel: t.tel || igual.tel, hc: t.hc || igual.hc }
      : { id: crypto.randomUUID(), ...separarNombre(t.nombre), dni: t.dni, tel: t.tel, hc: t.hc };
    t.paciente = p.id;
    agenda.pacientes = [...agenda.pacientes.filter(x => x.id !== p.id), p];
  }
  agenda.turnos = { ...antes };
  delete agenda.turnos[abierto.clave];
  if (!vacio) agenda.turnos[nueva] = t;
  try { await guardarAgenda(); } catch (e) { agenda.turnos = antes; agenda.pacientes = pacientesAntes; throw e; }
  abierto.clave = nueva; abierto.paciente = t.paciente || null;
  dia = fechaDe(nueva.slice(0, 10));
  return true;
}
al('formTurno', 'submit', async e => {
  e.preventDefault();
  if (await guardarTurno()) { $('dTurno').close(); dibujar(); }
});
al('tBorrar', 'click', async () => {
  if (!confirm(partes(abierto.clave).sobre ? '¿Borrar este sobreturno?' : '¿Borrar este turno?')) return;
  const antes = agenda.turnos;
  agenda.turnos = { ...antes }; delete agenda.turnos[abierto.clave];
  try { await guardarAgenda(); } catch (e) { agenda.turnos = antes; throw e; }
  $('dTurno').close(); dibujar();
});

// ---------- nota de cada hora, con fotos y alarma ----------
// `notasHora`: { "AAAA-MM-DDTHH": { texto, fotos: [id], alarma?: { cuando: "AAAA-MM-DDTHH:MM", modo } } }. Es de la hora, no del turno.
let horaNota = null, urlsFotos = [];
const deNota = () => agenda.notasHora[horaNota] || { texto: '', fotos: [] };
const momento = d => `${iso(d)}T${dos(d.getHours())}:${dos(d.getMinutes())}`;
const { ya: guardarNotaHora, anotar: anotarNotaHora } = autoguardado('nhEstado');
function cambiarNotaHora(clave, cambios) {
  const n = { texto: '', fotos: [], ...agenda.notasHora[clave], ...cambios }, { [clave]: _, ...resto } = agenda.notasHora;
  agenda.notasHora = n.texto.trim() || n.fotos.length || n.alarma ? { ...resto, [clave]: n } : resto;
}
function iconoNota(llena) {
  const svg = (tipo, atributos, ...hijos) => {
    const e = document.createElementNS('http://www.w3.org/2000/svg', tipo);
    for (const [k, v] of Object.entries(atributos)) e.setAttribute(k, v);
    e.append(...hijos); return e;
  };
  return svg('svg', { viewBox: '0 0 24 24', 'aria-hidden': 'true' },
    svg('ellipse', { cx: 8.8, cy: 17.6, rx: 4.2, ry: 3, transform: 'rotate(-20 8.800 17.600)', fill: llena ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 1.7 }),
    svg('path', { d: 'M12.8 16.500V3', stroke: 'currentColor', 'stroke-width': 1.7 }),
    svg('path', { d: 'M12.800 2.500c.4 3.800 6.400 5.400 4.500 12 0-3.800-2-5.300-4.500-6.200z', fill: 'currentColor' }));
}
function cuandoSuena(cuando, clave) {
  const [f, h] = cuando.split('T');
  return f === clave.slice(0, 10) ? h : `${f.slice(8)}/${f.slice(5, 7)} ${h}`;
}
function botonNota(clave) {
  const n = agenda.notasHora[clave], b = el('button', { type: 'button', className: n ? 'nh llena' : 'nh', onclick: () => abrirNotaHora(clave) }, iconoNota(!!n));
  b.setAttribute('aria-label', `Nota de las ${partes(clave).h}:00${n ? ', con contenido' : ', vacía'}`);
  return b;
}
// Lo que se ve de la nota en la hoja, sin abrirla.
function renglonNota(clave) {
  const n = agenda.notasHora[clave];
  if (!n) return '';
  const linea = n.texto.trim().split('\n')[0] || (n.fotos.length ? 'Foto' : '');
  return [n.alarma && `⏰ ${cuandoSuena(n.alarma.cuando, clave)}`, linea].filter(Boolean).join(' ');
}
function crecer(t) { t.style.height = 'auto'; t.style.height = `${t.scrollHeight}px`; }
function abrirNotaHora(clave) {
  horaNota = clave;
  const { fecha, h } = partes(clave);
  $('nhTitulo').textContent = `Nota, ${fechaDe(fecha).toLocaleDateString('es', { weekday: 'long', day: 'numeric' })}, ${h}:00`;
  $('nhEstado').textContent = $('aError').textContent = '';
  $('nhTexto').value = deNota().texto;
  pintarAlarma(); pintarFotos().catch(explicar);
  $('dNotaHora').classList.add('corta');
  $('dNotaHora').showModal();
  crecer($('nhTexto'));
}
al('nhMas', 'click', () => { $('dNotaHora').classList.remove('corta'); crecer($('nhTexto')); $('dNotaHora').scrollTop = 0; });
al('nhTexto', 'input', () => { cambiarNotaHora(horaNota, { texto: $('nhTexto').value }); anotarNotaHora(); crecer($('nhTexto')); $('nhBorrar').hidden = !agenda.notasHora[horaNota]; });
al('dNotaHora', 'close', async () => {
  const clave = horaNota; horaNota = null;
  soltarFotos(); dibujar();
  await guardarNotaHora();
  if (clave && !horaNota) $('nhTexto').value = '';
});
document.addEventListener('visibilitychange', () => { if (document.hidden) guardarNotaHora(); });
window.addEventListener('pagehide', guardarNotaHora);
al('nhBorrar', 'click', async () => {
  if (!confirm('¿Borrar esta nota, con sus fotos y su alarma? No se puede deshacer.')) return;
  const { fotos } = deNota(), antes = agenda.notasHora;
  cambiarNotaHora(horaNota, { texto: '', fotos: [], alarma: undefined });
  try { await guardarAgenda(); } catch (e) { agenda.notasHora = antes; throw e; }
  $('dNotaHora').close();
  if (fotos.length) await F.borrar(fotos);
});

function soltarFotos() { urlsFotos.forEach(URL.revokeObjectURL); urlsFotos = []; $('nhFotos').replaceChildren(); }
async function pintarFotos() {
  const clave = horaNota, ids = deNota().fotos;
  $('nhBorrar').hidden = !agenda.notasHora[clave];
  const hojas = await Promise.all(ids.map(id => F.leer(id)));
  if (clave !== horaNota || ids !== deNota().fotos && ids.length) return; // cambió mientras se leían
  soltarFotos();
  $('nhFotos').replaceChildren(...ids.map((id, i) => {
    const url = hojas[i] && URL.createObjectURL(hojas[i]);
    if (url) urlsFotos.push(url);
    return hojaFoto(url, i, () => borrarFoto(id).catch(explicar));
  }));
}
function hojaFoto(url, i, borrar) {
  return el('figure', {}, url
    ? el('button', { type: 'button', className: 'mini', onclick: () => { $('fotoGrande').src = url; $('dFoto').showModal(); } }, el('img', { src: url, alt: `Foto ${i + 1}` }))
    : el('p', { textContent: 'Esta foto no está en este celular.' }),
  el('button', { type: 'button', className: 'peligro', textContent: 'Borrar foto', onclick: borrar }));
}
async function borrarFoto(id) {
  if (!confirm('¿Borrar esta foto? No se puede deshacer.')) return;
  const antes = agenda.notasHora;
  cambiarNotaHora(horaNota, { fotos: deNota().fotos.filter(x => x !== id) });
  try { await guardarAgenda(); } catch (e) { agenda.notasHora = antes; throw e; }
  await F.borrar([id]); await pintarFotos();
}
al('dFoto', 'close', () => $('fotoGrande').removeAttribute('src'));
al('nhAgregar', 'click', () => $('nhArchivo').click());
al('nhArchivo', 'change', async e => {
  const clave = horaNota, archivos = [...e.target.files];
  e.target.value = '';
  if (!clave) return;
  $('nhEstado').textContent = 'Guardando…';
  try {
    for (const a of archivos) {
      const id = await F.agregar(a);
      cambiarNotaHora(clave, { fotos: [...(agenda.notasHora[clave]?.fotos || []), id] });
      await guardarAgenda();
    }
    $('nhEstado').textContent = 'Guardado';
  } catch (err) { $('nhEstado').textContent = 'No se guardó'; throw err; }
  finally { if (horaNota === clave) await pintarFotos(); else dibujar(); }
});

// Con la app abierta la alarma la controla la propia app. Con la app cerrada avisa el VPS (servidor/avisos.py),
// que solo recibe las horas; `sw.js` muestra la notificación. Los avisos usan la dirección y el código del respaldo.
const AVISOS = 'agenda-turnos-avisos'; // lo último que recibió el VPS
let estadoAviso = '', comprobarRegistro = true, colaAvisos = Promise.resolve();
function programarAvisos() {
  colaAvisos = colaAvisos.then(mandarAlarmas).catch(() => 'espera').then(e => { estadoAviso = e; pintarAviso(); });
  return colaAvisos;
}
async function mandarAlarmas() {
  const alarmas = Object.values(agenda.notasHora).flatMap(n => n.alarma ? [n.alarma] : []);
  if (!window.caches || !window.PushManager || !window.Notification || !navigator.serviceWorker) return 'no';
  await (await caches.open('agenda-avisos')).put('alarmas', new Response(JSON.stringify(alarmas)));
  if (Notification.permission === 'denied') return 'negado';
  if (!agenda.respaldo) return 'sinRespaldo';
  const horas = [...new Set(alarmas.map(a => new Date(a.cuando).getTime()))].sort((a, b) => a - b), registro = async () => (await servidor(agenda.respaldo, 'GET', '', undefined, 'avisos')).json();
  let antes = localStorage.getItem(AVISOS);
  if (Notification.permission !== 'granted' || !horas.length && !antes) return 'listo';
  const { pushManager } = await navigator.serviceWorker.ready;
  if (comprobarRegistro && horas.length && antes) {
    // El VPS da de baja al celular si su dirección de avisos venció: hay que pedir otra.
    if (!(await registro()).registrado) { await (await pushManager.getSubscription())?.unsubscribe(); localStorage.removeItem(AVISOS); antes = null; }
    comprobarRegistro = false;
  }
  const s = await pushManager.getSubscription() || await pushManager.subscribe({ userVisibleOnly: true,
    applicationServerKey: (await registro()).llave });
  const pedido = JSON.stringify({ destino: s.endpoint, alarmas: horas });
  if (pedido !== antes) {
    await servidor(agenda.respaldo, 'PUT', '', pedido, 'avisos');
    localStorage.setItem(AVISOS, pedido);
  }
  return 'listo';
}
function pintarAviso() {
  $('aAviso').textContent = {
    listo: 'También avisa con la app cerrada: llega una notificación, que se repite cada minuto hasta 10 veces. Tócala y luego toca Apagar alarma.',
    sinRespaldo: 'Por ahora suena solo con la app abierta. Para que avise también cerrada, conecta el respaldo en Ajustes.',
    negado: 'Suena solo con la app abierta. Para que avise también cerrada, permite las notificaciones de esta app en los ajustes del celular.',
    espera: 'El aviso con la app cerrada todavía no se pudo programar. Se intenta de nuevo cuando haya internet.',
    no: 'En este celular la alarma suena solo con la app abierta.',
  }[estadoAviso] || '';
}
window.addEventListener('online', () => { if (agenda) programarAvisos(); });
document.addEventListener('visibilitychange', () => { if (agenda && !document.hidden) { comprobarRegistro = true; programarAvisos(); } });

let sonando = null, relojSonido = 0, audio = null;
function pintarAlarma() {
  const a = deNota().alarma, { fecha, h } = partes(horaNota);
  let cuando = a?.cuando || `${fecha}T${dos(h)}:00`;
  if (!a && cuando <= momento(new Date())) cuando = momento(new Date(Date.now() + 60 * MINUTO));
  [$('aFecha').value, $('aHora').value] = cuando.split('T');
  $('aModo').value = a?.modo || 'sonido';
  $('aPoner').textContent = a ? 'Cambiar alarma' : 'Activar alarma'; $('aQuitar').hidden = !a;
  $('aEstado').textContent = a ? `Alarma activada: ${cuandoSuena(a.cuando, horaNota)}, ${a.modo === 'sonido' ? 'con sonido' : 'solo escrita'}` : 'Sin alarma';
  $('nhBorrar').hidden = !agenda.notasHora[horaNota];
}
async function ponerAlarma(clave, alarma) {
  const antes = agenda.notasHora;
  cambiarNotaHora(clave, { alarma });
  try { await guardarAgenda(); } catch (e) { agenda.notasHora = antes; throw e; }
  if (horaNota === clave) pintarAlarma();
}
al('aPoner', 'click', async () => {
  const cuando = `${$('aFecha').value}T${$('aHora').value.slice(0, 5)}`;
  $('aError').textContent = cuando.length !== 16 ? 'Elige el día y la hora de la alarma.' : cuando <= momento(new Date()) ? 'Esa hora ya pasó. Elige otra.' : '';
  if ($('aError').textContent) return;
  await ponerAlarma(horaNota, { cuando, modo: $('aModo').value });
  if (window.Notification?.permission === 'default') { await Notification.requestPermission(); programarAvisos(); }
});
al('aQuitar', 'click', () => ponerAlarma(horaNota, undefined));
function revisarAlarmas() {
  if (!agenda || sonando) return;
  const ahora = momento(new Date());
  const [clave, n] = Object.entries(agenda.notasHora).filter(([, x]) => x.alarma?.cuando <= ahora).sort((a, b) => a[1].alarma.cuando.localeCompare(b[1].alarma.cuando))[0] || [];
  if (!clave) return;
  sonando = clave;
  const { fecha, h } = partes(clave), sonora = n.alarma.modo === 'sonido';
  $('alHora').textContent = cuandoSuena(n.alarma.cuando, iso(new Date()));
  $('alDe').textContent = `Nota del ${fechaDe(fecha).toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long' })}, ${h}:00${agenda.turnos[clave]?.nombre ? `, ${agenda.turnos[clave].nombre}` : ''}`;
  $('alTexto').textContent = n.texto.trim() || (n.fotos.length ? 'La nota tiene solo fotos.' : 'La nota no tiene texto.');
  $('dAlarma').showModal();
  if (sonora) { sonar(); relojSonido = setInterval(sonar, 1500); }
  // En el aviso del teléfono no va el texto de la nota: puede verse con la pantalla bloqueada.
  if (document.hidden && window.Notification?.permission === 'granted') navigator.serviceWorker?.ready.then(r => sonando === clave &&
    r.showNotification('Alarma de la agenda', { body: `Nota de las ${h}:00`, tag: 'alarma', icon: 'icono-192.png', requireInteraction: true, silent: !sonora })).catch(() => {});
}
function sonar() {
  audio ??= new AudioContext();
  audio.resume().catch(() => {});
  navigator.vibrate?.([300, 150, 300]);
  if (audio.state !== 'running') return;
  for (const [i, tono] of [880, 1175, 880].entries()) {
    const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime + i * 0.25;
    o.frequency.value = tono; g.gain.setValueAtTime(0.5, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
    o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.23);
  }
}
// El navegador solo permite sonido después de un toque: se prepara con el primero.
document.addEventListener('pointerup', () => { audio ??= new AudioContext(); relojSonido ? audio.resume() : audio.suspend(); }, { once: true });
al('dAlarma', 'close', async () => {
  const clave = sonando;
  clearInterval(relojSonido); relojSonido = 0; audio?.suspend(); navigator.vibrate?.(0);
  navigator.serviceWorker?.getRegistration().then(r => r?.getNotifications({ tag: 'alarma' })).then(ns => ns?.forEach(x => x.close())).catch(() => {});
  try { await ponerAlarma(clave, undefined); } finally { sonando = null; }
  dibujar(); revisarAlarmas();
});
setInterval(revisarAlarmas, 5000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) revisarAlarmas(); });

// ---------- pacientes ----------
const ERROR_DNI = 'El DNI debe tener 8 números. Si tiene 7, agrega un 0 adelante, o déjalo vacío.';
const nombreDe = p => `${p.nombre} ${p.apellido}`.trim();
const datosDe = p => [p.dni && `DNI ${p.dni}`, p.tel && `Tel. ${p.tel}`, p.hc && `HC ${p.hc}`].filter(Boolean).join(' · ');
const plano = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const cifras = s => s.replace(/\D/g, '');
function separarNombre(s) {
  if (s.includes(',')) { const [a, ...n] = s.split(','); return { nombre: n.join(' ').trim(), apellido: a.trim() }; }
  const ps = s.split(/\s+/);
  return ps.length < 2 ? { nombre: s, apellido: '' } : { nombre: ps.slice(0, -1).join(' '), apellido: ps.at(-1) };
}
function buscarPacientes(texto) {
  const numero = /^[\d\s.+()-]+$/.test(texto) ? cifras(texto) : '';
  const palabras = plano(texto).split(/[\s,]+/).filter(Boolean);
  return agenda.pacientes.filter(p => numero
    ? cifras(p.dni).includes(numero) || cifras(p.tel).includes(numero) || cifras(p.hc) === numero
    : palabras.every(w => plano(`${nombreDe(p)} ${p.hc}`).includes(w)))
    .sort((a, b) => plano(`${a.apellido} ${a.nombre}`).localeCompare(plano(`${b.apellido} ${b.nombre}`), 'es'));
}
for (const id of ['tDni', 'pDni']) al(id, 'input', () => { $(id).value = cifras($(id).value).slice(0, 8); });
function dibujarPacientes() {
  const texto = $('buscar').value.trim(), ps = buscarPacientes(texto);
  $('listaPacientes').replaceChildren(...(ps.length ? ps.map(p => el('li', {},
    el('strong', { textContent: [p.apellido, p.nombre].filter(Boolean).join(', ') }), el('p', { textContent: datosDe(p) }), ...renglonSaldo(p),
    el('div', { className: 'botones' }, el('button', { textContent: 'Historia clínica', onclick: () => abrirHistoria(p.id) }),
      el('button', { textContent: 'Cuenta', onclick: () => abrirCuenta(p.id) }),
      el('button', { textContent: 'Editar', onclick: () => abrirPaciente(p.id) }),
      el('button', { className: 'peligro', textContent: 'Borrar', onclick: () => borrarPaciente(p.id).catch(explicar) }))))
    : [el('li', { textContent: texto ? 'No se encontró ningún paciente.' : 'Todavía no hay pacientes. Toca Nuevo, o anota un turno y se guarda solo.' })]));
}
al('buscar', 'input', dibujarPacientes);
function abrirPaciente(id) {
  const p = agenda.pacientes.find(x => x.id === id);
  pacienteAbierto = id;
  $('pTitulo').textContent = p ? 'Editar paciente' : 'Nuevo paciente';
  for (const c of ['Nombre', 'Apellido', 'Dni', 'Tel', 'Hc']) $('p' + c).value = p?.[c.toLowerCase()] || '';
  $('pError').textContent = ''; $('pBorrar').hidden = !p;
  $('dPaciente').showModal();
}
al('nuevoPaciente', 'click', () => abrirPaciente(null));
al('formPaciente', 'submit', async e => {
  e.preventDefault();
  // Se parte de la ficha existente para no perder su historia clínica.
  const p = { ...agenda.pacientes.find(x => x.id === pacienteAbierto), id: pacienteAbierto || crypto.randomUUID() };
  for (const c of ['Nombre', 'Apellido', 'Dni', 'Tel', 'Hc']) p[c.toLowerCase()] = $('p' + c).value.trim();
  const otro = p.dni && agenda.pacientes.find(x => x.dni === p.dni && x.id !== p.id);
  const error = !nombreDe(p) ? 'Escribe el nombre o el apellido.' : p.dni && p.dni.length !== 8 ? ERROR_DNI : otro ? `Ese DNI ya es de ${nombreDe(otro)}.` : '';
  $('pError').textContent = error;
  if (error) return;
  const turnos = Object.fromEntries(Object.entries(agenda.turnos).map(([k, t]) =>
    [k, t.paciente === p.id ? { ...t, nombre: nombreDe(p), dni: p.dni, tel: p.tel, hc: p.hc } : t]));
  await cambiarPacientes([...agenda.pacientes.filter(x => x.id !== p.id), p], turnos);
  $('dPaciente').close(); dibujar();
});
async function cambiarPacientes(pacientes, turnos) {
  const antes = [agenda.pacientes, agenda.turnos];
  agenda.pacientes = pacientes; agenda.turnos = turnos;
  try { await guardarAgenda(); } catch (e) { [agenda.pacientes, agenda.turnos] = antes; throw e; }
}
async function borrarPaciente(id) {
  if (!confirm(`¿Borrar a ${nombreDe(agenda.pacientes.find(p => p.id === id))} de Pacientes? Se borran también su historia clínica, su ficha odontológica y su cuenta corriente, con las fotos, y no se puede deshacer. Sus turnos ya anotados quedan en la agenda.`)) return;
  const fotos = movimientosDe(agenda.pacientes.find(p => p.id === id)).flatMap(x => x.fotos || []);
  await cambiarPacientes(agenda.pacientes.filter(p => p.id !== id),
    Object.fromEntries(Object.entries(agenda.turnos).map(([k, t]) => [k, t.paciente === id ? { ...t, paciente: null } : t])));
  $('dPaciente').close(); dibujar();
  if (fotos.length) await F.borrar(fotos);
}
al('pBorrar', 'click', () => borrarPaciente(pacienteAbierto));

// ---------- historia clínica ----------
// Como un cuaderno: cada ficha tiene `historia`: [{ id, fecha, hora, texto }] en orden de escritura.
// Al final siempre hay un renglón libre; al empezar a escribir toma la fecha y la hora del celular.
let fichaHistoria = null;
const deHistoria = () => agenda.pacientes.find(p => p.id === fichaHistoria);
const { ya: guardarHistoria, anotar: anotarCambio } = autoguardado('hEstado');
function cambiarHistoria(historia) {
  agenda.pacientes = agenda.pacientes.map(p => p.id === fichaHistoria ? { ...p, historia } : p);
  anotarCambio();
}
const selloDe = x => `${x.fecha.split('-').reverse().join('/')}${x.hora ? ` ${x.hora}` : ''}`;
function ahoraMismo() { const d = new Date(); return { fecha: iso(d), hora: `${dos(d.getHours())}:${dos(d.getMinutes())}` }; }
function filaHistoria(x) {
  let guardada = !!x;
  x ??= { id: crypto.randomUUID(), ...ahoraMismo(), texto: '' };
  const sello = el('b', { textContent: selloDe(x) }), texto = el('textarea', { value: x.texto, rows: 2, placeholder: guardada ? '' : 'Escribe aquí' });
  texto.setAttribute('aria-label', `Historia clínica, ${selloDe(x)}`);
  const alto = () => { texto.style.height = 'auto'; texto.style.height = `${texto.scrollHeight}px`; };
  const borrar = el('button', { type: 'button', className: 'peligro', textContent: 'Borrar', hidden: !guardada, onclick: () => {
    if (x.texto.trim() && !confirm(`¿Borrar lo anotado el ${selloDe(x)}? No se puede deshacer.`)) return;
    cambiarHistoria(deHistoria().historia.filter(y => y.id !== x.id));
    caja.remove(); renglonLibre();
  } });
  texto.addEventListener('input', () => {
    x.texto = texto.value;
    if (guardada) anotarCambio();
    else if (x.texto.trim()) {
      guardada = true; borrar.hidden = false;
      Object.assign(x, ahoraMismo()); sello.textContent = selloDe(x);
      cambiarHistoria([...(deHistoria().historia || []), x]);
    }
    alto();
  });
  texto.addEventListener('blur', () => { if (guardada && fichaHistoria) renglonLibre(); });
  const caja = el('div', { className: 'entrada' }, el('div', { className: 'fila' }, sello, borrar), texto);
  caja.libre = () => !guardada; caja.alto = alto;
  return caja;
}
function renglonLibre() {
  if ($('hLista').lastElementChild?.libre()) return;
  $('hLista').append(filaHistoria());
}
function abrirHistoria(id) {
  fichaHistoria = id;
  const p = deHistoria(), orden = x => x.fecha + (x.hora || '');
  $('hTitulo').textContent = nombreDe(p); $('hEstado').textContent = '';
  $('hLista').replaceChildren(...[...(p.historia || [])].sort((a, b) => orden(a).localeCompare(orden(b))).map(x => filaHistoria(x)));
  renglonLibre();
  $('dHistoria').showModal();
  for (const c of $('hLista').children) c.alto();
  $('hLista').lastElementChild.querySelector('textarea').focus();
  $('dHistoria').scrollTop = $('dHistoria').scrollHeight;
}
al('dHistoria', 'close', async () => {
  const hs = deHistoria()?.historia || [];
  if (hs.some(x => !x.texto.trim())) cambiarHistoria(hs.filter(x => x.texto.trim())); // las vacías no se conservan
  await guardarHistoria();
  fichaHistoria = null; $('hLista').replaceChildren();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) guardarHistoria(); });
window.addEventListener('pagehide', guardarHistoria);
// ---------- ficha odontológica ----------
// Se abre desde la historia clínica. Cada ficha tiene `odonto`: [{ id, fecha, pieza, cara, texto, pago }], un renglón por entrada.
// `pago` va en centavos de pesos, con signo, o null. No se suma a la cuenta corriente.
let fichaOdonto = null;
const deOdonto = () => agenda.pacientes.find(p => p.id === fichaOdonto);
const { ya: guardarOdonto, anotar: anotarOdonto } = autoguardado('foEstado');
function cambiarOdonto(odonto) {
  agenda.pacientes = agenda.pacientes.map(p => p.id === fichaOdonto ? { ...p, odonto } : p);
  anotarOdonto();
}
const vacioOdonto = x => !x.pieza && !x.cara && !x.texto.trim() && x.pago == null;
const conMenos = c => c == null ? '' : `${c < 0 ? '−' : ''}${cifra(Math.abs(c))}`;
// Códigos de prácticas que dictó el usuario. Al escribir uno completo se pone su descripción; si tiene variantes, se elige.
// Los que terminan en espacio siguen a mano.
const CODIGOS = [
  ['01.01', 'Consulta'], ['01.04', ''], ['02.07', 'Composite'],
  ['03.01', 'Tratamiento de conducto unirradicular'], ['03.02', 'Tratamiento de conducto birradicular'], ['03.03', 'Tratamiento de conducto en tres conductos'], ['03.07', 'Desobturación'],
  ['04.01.01', 'Incrustación de '], ['04.01.08', 'Perno muñón simple'], ['04.01.09', 'Perno muñón en varios conductos'], ['04.01.12', 'Corona provisoria'], ['04.01.15', 'Corona de porcelana'],
  ['04.03.01', 'Prótesis completa superior'], ['04.03.01', 'Prótesis completa inferior'], ['04.03.02', 'Prótesis flexible superior'], ['04.03.02', 'Prótesis flexible inferior'],
  ['04.03.04', 'Prótesis de cromo cobalto superior'], ['04.03.04', 'Prótesis de cromo cobalto inferior'], ['04.04.01', 'Compostura'],
  ['05.01', 'Cepillado mecánico'], ['06.00', 'Ortodoncia'], ['06.01', 'Consulta de contención'], ['08.01', 'Periodoncia'], ['09.01', 'Radiografía periapical'],
  ['10.01', 'Extracción simple'], ['10.09', 'Extracción de un diente retenido'],
].map(([codigo, nombre]) => ({ codigo, texto: `${codigo} ${nombre}` }));
// "0101" vale igual que "01.01".
const SIN_CODIGO = 'No nomenclado: '; // todo se escribe a mano; se ofrece siempre al final de la lista
const codigoCompleto = s => /^\d[\d.]*$/.test(s.trim()) ? CODIGOS.filter(c => cifras(c.codigo) === cifras(s)) : [];
function sugerencias(escrito, salvo) {
  const palabras = plano(escrito).split(/\s+/).filter(Boolean);
  const codigos = CODIGOS.filter(c => palabras.every(w => /^[\d.]+$/.test(w) ? cifras(c.codigo).startsWith(cifras(w)) : plano(c.texto).split(/\s+/).some(p => p.startsWith(w)))
    && plano(c.texto) !== plano(escrito)).map(c => c.texto);
  const usadas = descripcionesUsadas(escrito, salvo), todas = palabras.length ? [...codigos, ...usadas] : [...usadas, ...codigos];
  return [...todas.filter((t, i) => todas.findIndex(u => plano(u) === plano(t)) === i).slice(0, 5),
    ...(/^\d/.test(escrito.trim()) || plano(escrito).startsWith(plano(SIN_CODIGO)) ? [] : [SIN_CODIGO])];
}
// Descripciones ya usadas con cualquier paciente, en las fichas y en las prácticas de las cuentas: primero las más repetidas.
function descripcionesUsadas(escrito, salvo) {
  const usadas = new Map(), palabras = plano(escrito).split(/\s+/).filter(Boolean);
  for (const p of agenda.pacientes) for (const y of [...(p.odonto || []), ...movimientosDe(p).filter(m => m.tipo === 'trabajo')]) {
    const t = y.texto.trim(), clave = plano(t);
    if (y.id === salvo || !t || t.length > 60 || t.includes('\n') || clave === plano(escrito)) continue;
    if (!palabras.every(w => clave.split(/[\s,]+/).some(c => c.startsWith(w)))) continue;
    usadas.set(clave, { t, veces: (usadas.get(clave)?.veces || 0) + 1 });
  }
  return [...usadas.values()].sort((a, b) => b.veces - a.veces || a.t.localeCompare(b.t, 'es')).slice(0, 4).map(u => u.t);
}
function filaOdonto(x) {
  let guardada = !!x;
  x ??= { id: crypto.randomUUID(), fecha: iso(new Date()), pieza: '', cara: '', texto: '', pago: null };
  const campo = (tipo, valor, nombre, mas = {}) => { const e = el(tipo, { value: valor, autocomplete: 'off', ...mas }); e.setAttribute('aria-label', nombre); return e; };
  const pieza = campo('input', x.pieza, 'Pieza', { inputMode: 'numeric' }), cara = campo('input', x.cara, 'Cara, opcional', { maxLength: 6 });
  const texto = campo('textarea', x.texto, 'Descripción', { rows: 1, placeholder: 'Código o texto' }), pago = campo('input', conMenos(x.pago), 'Pago', { inputMode: 'decimal' });
  const sello = el('td'), fecha = campo('input', x.fecha, 'Fecha', { type: 'date' }), signo = el('button', { type: 'button' });
  cara.setAttribute('autocapitalize', 'characters');
  const pintar = () => {
    sello.textContent = diaCorto(x.fecha).replace(/\/(\d{4})$/, '\n$1');
    const menos = /^\s*[-−]/.test(pago.value);
    pago.classList.toggle('debe', menos);
    signo.textContent = menos ? 'Pasar a positivo' : 'Pasar a negativo'; signo.hidden = !pago.value.trim();
  };
  const anotar = () => {
    if (guardada) anotarOdonto();
    else if (!vacioOdonto(x)) { guardada = true; borrar.hidden = false; cambiarOdonto([...(deOdonto().odonto || []), x]); }
    pintar();
  };
  const borrar = el('button', { type: 'button', className: 'peligro', textContent: 'Borrar renglón', hidden: !guardada, onclick: () => {
    if (!vacioOdonto(x) && !confirm(`¿Borrar el renglón del ${diaCorto(x.fecha)}? No se puede deshacer.`)) return;
    cambiarOdonto(deOdonto().odonto.filter(y => y.id !== x.id));
    caja.remove(); renglonLibreOdonto();
  } });
  const sugeridos = el('div', { className: 'sugeridos' });
  const poner = t => { x.texto = texto.value = t; anotar(); crecer(texto); };
  const sugerir = () => sugeridos.replaceChildren(...sugerencias(texto.value, x.id).map(t => el('button', { type: 'button', textContent: t === SIN_CODIGO ? 'No nomenclado (escribir a mano)' : t, onclick: () => {
    if (t === SIN_CODIGO) t += texto.value.trim(); // conserva lo que ya se escribió
    poner(t); texto.focus(); texto.setSelectionRange(t.length, t.length);
    sugeridos.replaceChildren(); // ya eligió
  } })));
  const leerPago = () => {
    const s = pago.value.trim(), c = centavos(s.replace(/^[-−+]\s*/, '')), mal = s && !(c >= 0);
    pago.classList.toggle('mal', !!mal);
    if (!mal) x.pago = s ? (/^[-−]/.test(s) ? -c || 0 : c) : null;
    anotar();
    if (mal) $('foEstado').textContent = 'Revisa el pago';
  };
  pieza.addEventListener('input', () => { x.pieza = pieza.value = cifras(pieza.value).slice(0, 2); anotar(); });
  cara.addEventListener('input', () => { x.cara = cara.value.trim(); anotar(); });
  texto.addEventListener('input', e => {
    const cs = e.inputType?.startsWith('delete') ? [] : codigoCompleto(texto.value); // al borrar no se vuelve a completar
    if (cs.length === 1) { poner(cs[0].texto); sugeridos.replaceChildren(); } else { poner(texto.value); sugerir(); }
  });
  pago.addEventListener('input', leerPago);
  pago.addEventListener('blur', () => { if (!pago.classList.contains('mal')) { pago.value = conMenos(x.pago); pintar(); } });
  signo.addEventListener('click', () => { pago.value = /^\s*[-−]/.test(pago.value) ? pago.value.replace(/^\s*[-−]\s*/, '') : `−${pago.value.trim().replace(/^\+/, '')}`; leerPago(); });
  fecha.addEventListener('change', () => { if (fecha.value) { x.fecha = fecha.value; anotar(); } else fecha.value = x.fecha; });
  const caja = el('tbody', {}, el('tr', {}, sello, el('td', {}, pieza), el('td', {}, cara), el('td', {}, texto), el('td', {}, pago)),
    el('tr', { className: 'acciones' }, el('td', { colSpan: 5 }, sugeridos, el('div', { className: 'botones' }, fecha, signo, borrar))));
  // Al tocar un renglón aparecen debajo su fecha y sus botones.
  caja.addEventListener('focusin', e => {
    if (e.target === texto) sugerir();
    // Con los botones de abajo no se cierra: se correrían justo al tocarlos.
    else if (!e.target.closest('.acciones')) sugeridos.replaceChildren();
    for (const c of $('foTabla').tBodies) c.classList.toggle('activa', c === caja);
    renglonLibreOdonto();
  });
  sello.addEventListener('click', () => texto.focus());
  caja.libre = () => !guardada; caja.alto = () => crecer(texto);
  pintar();
  return caja;
}
function renglonLibreOdonto() {
  if ([...$('foTabla').tBodies].at(-1)?.libre()) return;
  $('foTabla').append(filaOdonto());
}
al('hFicha', 'click', () => {
  fichaOdonto = fichaHistoria;
  const p = deOdonto();
  $('foDe').textContent = nombreDe(p); $('foEstado').textContent = '';
  for (const c of [...$('foTabla').tBodies]) c.remove();
  $('foTabla').append(...[...(p.odonto || [])].sort((a, b) => a.fecha.localeCompare(b.fecha)).map(x => filaOdonto(x)));
  renglonLibreOdonto();
  $('dOdonto').showModal();
  for (const c of $('foTabla').tBodies) c.alto();
  $('dOdonto').scrollTop = $('dOdonto').scrollHeight;
});
al('dOdonto', 'close', async () => {
  const xs = deOdonto()?.odonto || [];
  if (xs.some(vacioOdonto)) cambiarOdonto(xs.filter(x => !vacioOdonto(x))); // los vacíos no se conservan
  await guardarOdonto();
  fichaOdonto = null; for (const c of [...$('foTabla').tBodies]) c.remove();
});
document.addEventListener('visibilitychange', () => { if (document.hidden) guardarOdonto(); });
window.addEventListener('pagehide', guardarOdonto);

// Desde un turno: la historia y la cuenta van en la ficha, así que el paciente tiene que existir.
const conFicha = abrir => async () => {
  if (!abierto.paciente) {
    if (!$('tNombre').value.trim()) { $('tError').textContent = 'Escribe primero el nombre del paciente.'; return; }
    $('tAgregar').checked = true;
    if (!await guardarTurno()) return;
    $('tBorrar').hidden = $('tSobre').hidden = false; $('tSugeridos').replaceChildren(); pintarAgregar(); dibujar();
    avisar('Turno y paciente guardados');
  }
  abrir(abierto.paciente);
};
al('tHistoria', 'click', conFicha(abrirHistoria));
al('tCuenta', 'click', conFicha(id => abrirCuenta(id)));

// ---------- cuenta corriente ----------
// Cada ficha tiene `cuenta`: { moneda, movs: [{ id, tipo, fecha, texto, moneda, pesos, dolares, cambio, presupuesto, practica, pieza, fotos }] }.
// `tipo`: presupuesto (no mueve el saldo), trabajo (una práctica: resta) o pago (suma). `pieza`, solo en las prácticas: números de diente de 2 cifras, como texto ("36, 25"). Un pago puede ser de una práctica (`practica`) o de un presupuesto. Los importes van en centavos enteros.
// `moneda` del movimiento es la que se entregó; la otra es su equivalente al `cambio` de ese día, o null si no se anotó. Con `manual`, ese equivalente lo escribió el usuario.
// `agenda.cambios`: { "AAAA-MM-DD": pesos por dólar, en centavos }. Lo escribe el usuario a mano; se propone el último anotado.
const MONEDAS = { pesos: '$', dolares: 'US$' }, OTRA = { pesos: 'dolares', dolares: 'pesos' };
const TIPOS = {
  presupuesto: { titulo: 'Presupuesto', texto: 'Trabajo que incluye' },
  trabajo: { titulo: 'Práctica', texto: 'Descripción de la práctica' },
  pago: { titulo: 'Pago', texto: 'Detalle, opcional' },
};
let fichaCuenta = null, filaAbierta = null, mov = null; // mov: movimiento en edición; sus fotos son { id } o { hoja } hasta guardar
const deCuenta = () => agenda.pacientes.find(p => p.id === fichaCuenta);
const movimientosDe = p => p?.cuenta?.movs || [];
const monedaDe = p => p?.cuenta?.moneda || 'pesos';
const diaCorto = f => f.split('-').reverse().join('/');
const cifra = c => (c / 100).toLocaleString('es-AR', { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
const plata = (c, m) => `${MONEDAS[m]} ${cifra(c)}`;
// Lee "1.400", "1400,50" o "1400.50" y devuelve centavos; NaN si no se entiende.
function centavos(s) {
  s = s.replace(/[\s$]/g, '');
  if (/^\d{1,3}(\.\d{3})+(,\d{1,2})?$/.test(s)) s = s.replaceAll('.', '');
  s = s.replace(',', '.');
  return /^\d{1,12}(\.\d{1,2})?$/.test(s) ? Math.round(s * 100) : NaN;
}
const convertir = (c, desde, cambio) => Math.round(desde === 'pesos' ? c * 100 / cambio : c * cambio / 100); // cambio en centavos
function cambioPara(fecha) {
  const dia = Object.keys(agenda.cambios).filter(f => f <= fecha).sort().at(-1);
  return dia ? { dia, valor: agenda.cambios[dia] } : null;
}
// Suma en una moneda, cada movimiento al cambio de su día. `sin`: cuántos no tienen cambio anotado y quedan afuera.
function sumarMovs(movs, m) {
  return { total: movs.reduce((s, x) => s + (x[m] ?? 0) * (x.tipo === 'trabajo' ? -1 : 1), 0), sin: movs.filter(x => x[m] == null).length };
}
const saldoDe = (p, m = monedaDe(p)) => sumarMovs(movimientosDe(p).filter(x => x.tipo !== 'presupuesto'), m);
const decirSaldo = (c, m, sin) => !c && sin ? 'Saldo sin calcular' : c < 0 ? `Debe ${plata(-c, m)}` : c ? `A favor ${plata(c, m)}` : 'Saldo en cero';
const decirSin = n => `Falta sumar ${n === 1 ? 'un movimiento' : `${n} movimientos`} sin cambio anotado. Ábrelo y escribe el cambio de ese día.`;
function renglonSaldo(p) {
  if (!movimientosDe(p).some(x => x.tipo !== 'presupuesto')) return [];
  const { total, sin } = saldoDe(p);
  return [el('p', { className: total < 0 ? 'saldo debe' : 'saldo', textContent: decirSaldo(total, monedaDe(p), sin) + (sin && total ? ' (incompleto)' : '') })];
}
function abrirCuenta(id) {
  fichaCuenta = id; filaAbierta = null;
  pintarCuenta();
  $('dCuenta').showModal();
  $('dCuenta').scrollTop = 0;
}
function pintarCuenta() {
  const p = deCuenta(), m = monedaDe(p), movs = movimientosDe(p), { total, sin } = saldoDe(p), hoy = iso(new Date()), c = cambioPara(hoy);
  $('cuTitulo').textContent = `Cuenta de ${nombreDe(p)}`;
  $('cuSaldo').textContent = decirSaldo(total, m, sin); $('cuSaldo').classList.toggle('debe', total < 0);
  $('cuOtra').textContent = total && c ? `Hoy equivale a ${plata(Math.abs(convertir(total, m, c.valor)), OTRA[m])}` : '';
  $('cuSin').textContent = sin ? decirSin(sin) : '';
  for (const b of document.querySelectorAll('#cuMoneda button')) b.setAttribute('aria-pressed', b.dataset.m === m);
  $('cuCambio').value = c ? cifra(c.valor) : ''; $('cuCambio').dataset.fecha = hoy;
  $('cuCambioDe').textContent = !c ? 'Escribe el valor del dólar de hoy.'
    : `Cambio anotado el ${diaCorto(c.dia)}.` + (c.dia === hoy ? '' : ' Escribe el de hoy si cambió.');
  const orden = movs.map((x, i) => [x, i]).sort((a, b) => a[0].fecha.localeCompare(b[0].fecha) || a[1] - b[1]).map(([x]) => x);
  const ps = orden.filter(x => x.tipo === 'presupuesto').reverse(), otros = orden.filter(x => x.tipo !== 'presupuesto');
  $('cuHayPresupuestos').hidden = !ps.length; $('cuHayMovs').hidden = !otros.length;
  $('cuPresupuestos').replaceChildren(...ps.map(x => tarjetaPresupuesto(x, movs)));
  pintarTabla(otros, movs, m);
}
const dato = (nombre, valor, clase = '') => el('div', { className: `dato ${clase}` }, el('span', { textContent: nombre }), el('b', { textContent: valor }));
const equivalencia = x => x[OTRA[x.moneda]] == null ? '' : `Equivale a ${plata(x[OTRA[x.moneda]], OTRA[x.moneda])}, ${x.manual ? 'puesto a mano' : `cambio $ ${cifra(x.cambio)}`}`;
function tarjetaPresupuesto(x, movs) {
  const m = x.moneda, suyos = movs.filter(y => (practicaDe(y, movs) || y).presupuesto === x.id), pagos = sumarMovs(suyos.filter(y => y.tipo === 'pago'), m), hechos = sumarMovs(suyos.filter(y => y.tipo === 'trabajo'), m);
  const falta = x[m] - pagos.total, sin = pagos.sin + hechos.sin;
  return el('li', {}, el('small', { textContent: diaCorto(x.fecha) }), el('p', { textContent: x.texto }),
    dato('Valor', plata(x[m], m)), el('small', { textContent: equivalencia(x) }),
    dato('Abonó', plata(pagos.total, m)), dato('Prácticas realizadas', plata(-hechos.total || 0, m)),
    dato(falta < 0 ? 'Pagó de más' : 'Falta pagar', plata(Math.abs(falta), m), falta > 0 ? 'debe' : ''),
    ...(sin ? [el('p', { className: 'error', textContent: decirSin(sin) })] : []),
    el('div', { className: 'botones' }, el('button', { type: 'button', textContent: '+ Pago', onclick: () => abrirMov('pago', null, x.id) }),
      el('button', { type: 'button', textContent: '+ Práctica', onclick: () => abrirMov('trabajo', null, x.id) }),
      el('button', { type: 'button', textContent: 'Editar', onclick: () => abrirMov('presupuesto', x) }), botonBorrar(x, 'Borrar')));
}
const practicaDe = (x, movs) => x.tipo === 'pago' && x.practica && movs.find(y => y.id === x.practica);
const nombreMov = x => [x.texto.split('\n')[0], x.pieza].filter(Boolean).join(' '); // "Implante 36"
const conSigno = c => `${c < 0 ? '−' : c ? '+' : ''}${cifra(Math.abs(c))}`;
// Una fila por práctica, con sus pagos sumados; los pagos que no son de una práctica van en su propia fila.
function pintarTabla(otros, movs, m) {
  soltarFotosCuenta();
  const total = { trabajo: 0, pago: 0 }, filas = [];
  for (const x of otros) {
    total[x.tipo] += x[m] ?? 0;
    if (practicaDe(x, movs)) continue;
    const esPractica = x.tipo === 'trabajo', pagos = esPractica ? otros.filter(y => y.practica === x.id && y.tipo === 'pago') : [x];
    const pagado = sumarMovs(pagos, m), resultado = pagado.total - (esPractica ? x[m] ?? 0 : 0), sin = pagado.sin || x[m] == null;
    // Sin cambio anotado no se puede pasar a la moneda de la tabla: se muestra el importe original.
    const importe = y => y[m] == null ? plata(y[y.moneda], y.moneda) : cifra(y[m]);
    const abierta = filaAbierta === x.id, nombre = el('button', { type: 'button', textContent: x.texto || 'Pago' }), fotos = pagos.reduce((s, y) => s + (y.fotos?.length || 0), 0);
    nombre.setAttribute('aria-expanded', abierta);
    filas.push(el('tr', { className: abierta ? 'abierta' : '', onclick: () => { filaAbierta = abierta ? null : x.id; pintarCuenta(); } },
      el('td', { textContent: diaCorto(x.fecha).replace(/\/(\d{4})$/, '\n$1') }), el('td', { textContent: x.pieza || '' }), el('td', {}, nombre, ...(fotos ? [el('small', { textContent: `📷 ${fotos} foto${fotos > 1 ? 's' : ''}` })] : []), ...(!esPractica && total.trabajo ? [el('small', { textContent: 'Sin trabajo elegido' })] : [])),
      el('td', { textContent: esPractica ? importe(x) : '' }),
      el('td', { textContent: pagado.sin ? pagos.map(importe).join(' + ') : pagos.length ? cifra(pagado.total) : '0' }),
      el('td', { className: sin ? '' : resultado < 0 ? 'debe' : 'entra' }, el('b', { textContent: sin ? '?' : conSigno(resultado) }))));
    if (abierta) filas.push(el('tr', { className: 'detalle' }, el('td', { colSpan: 6 }, ...detalle(x, esPractica ? pagos : [], movs))));
  }
  const final = total.pago - total.trabajo;
  $('cuMovs').replaceChildren(...filas);
  $('cuTablaDe').textContent = m === 'pesos' ? 'Importes en pesos $' : 'Importes en dólares US$';
  $('cuTotal').replaceChildren(el('td', { colSpan: 3, textContent: `Total ${MONEDAS[m]}` }), el('td', { textContent: cifra(total.trabajo) }),
    el('td', { textContent: cifra(total.pago) }), el('td', { className: final < 0 ? 'debe' : 'entra', textContent: conSigno(final) }));
}
const botonEditar = (x, texto) => {
  return el('button', { type: 'button', textContent: texto, onclick: () => abrirMov(x.tipo, x) });
};
function detalle(x, pagos, movs) {
  const de = movs.find(y => y.id === x.presupuesto), linea = t => el('small', { className: 'deQue', textContent: t });
  return [linea(`${TIPOS[x.tipo].titulo}: ${plata(x[x.moneda], x.moneda)}. ${equivalencia(x)}`), ...(de ? [linea(`Presupuesto: ${de.texto.split('\n')[0]}`)] : []),
    ...pagos.map(y => el('div', { className: 'fila' }, el('span', {}, `Pago ${diaCorto(y.fecha)}: ${plata(y[y.moneda], y.moneda)}`, linea([y.texto, equivalencia(y)].filter(Boolean).join('. '))), el('div', { className: 'botones' }, botonEditar(y, 'Editar pago'), botonBorrar(y, 'Borrar pago')), fotosDe(y))),
    el('div', { className: 'botones' }, ...(x.tipo === 'trabajo' ? [el('button', { type: 'button', textContent: '+ Pago', onclick: () => abrirMov('pago', null, x.id) })] : []),
      botonEditar(x, x.tipo === 'trabajo' ? 'Editar práctica' : 'Editar pago'), botonBorrar(x, x.tipo === 'trabajo' ? 'Borrar práctica' : 'Borrar pago')), ...(x.tipo === 'pago' ? [fotosDe(x)] : [])];
}
// Fotos de los billetes de un pago, a la vista al tocar su fila; se agregan ahí mismo.
let urlsCuenta = [], pagoFoto = null;
function soltarFotosCuenta() { urlsCuenta.forEach(URL.revokeObjectURL); urlsCuenta = []; }
function fotosDe(x) {
  const ids = x.fotos || [], hojas = el('div', { className: 'fotos' }), tanda = urlsCuenta;
  Promise.all(ids.map(id => F.leer(id))).then(bs => {
    if (tanda !== urlsCuenta) return; // la tabla se volvió a dibujar mientras se leían
    hojas.replaceChildren(...bs.map((b, i) => {
      const url = b && URL.createObjectURL(b);
      if (url) tanda.push(url);
      return hojaFoto(url, i, () => borrarFotoPago(x.id, ids[i]).catch(explicar));
    }));
  }).catch(explicar);
  return el('div', { className: 'billetes' }, hojas, el('button', { type: 'button', textContent: '📷 Agregar foto de billetes', onclick: () => { pagoFoto = { ficha: fichaCuenta, id: x.id }; $('cuArchivo').click(); } }));
}
const conFotos = (ficha, id, cambiar) => cambiarCuenta({ movs: movimientosDe(agenda.pacientes.find(p => p.id === ficha)).map(y => y.id === id ? { ...y, fotos: cambiar(y.fotos || []) } : y) }, agenda.cambios, ficha);
async function borrarFotoPago(id, foto) {
  if (!confirm('¿Borrar esta foto? No se puede deshacer.')) return;
  await conFotos(fichaCuenta, id, fs => fs.filter(f => f !== foto));
  pintarCuenta(); await F.borrar([foto]);
}
al('cuArchivo', 'change', async e => {
  const { ficha, id } = pagoFoto, archivos = [...e.target.files];
  e.target.value = '';
  try {
    for (const a of archivos) {
      const foto = await F.agregar(a);
      try { await conFotos(ficha, id, fs => [...fs, foto]); } catch (err) { await F.borrar([foto]).catch(() => {}); throw err; }
    }
    if (archivos.length) avisar('Foto guardada');
  } finally { if (fichaCuenta === ficha) pintarCuenta(); }
});
async function cambiarCuenta(cambio, cambios = agenda.cambios, ficha = fichaCuenta) {
  const antes = agenda.cambios;
  agenda.cambios = cambios;
  try { await cambiarPacientes(agenda.pacientes.map(p => p.id === ficha ? { ...p, cuenta: { moneda: 'pesos', movs: [], ...p.cuenta, ...cambio } } : p), agenda.turnos); }
  catch (e) { agenda.cambios = antes; throw e; }
}
$('cuMoneda').addEventListener('click', async e => {
  if (!e.target.dataset.m) return;
  try { await cambiarCuenta({ moneda: e.target.dataset.m }); pintarCuenta(); } catch (err) { explicar(err); }
});
al('cuCambio', 'change', async () => {
  const valor = centavos($('cuCambio').value);
  if (!(valor > 0)) { pintarCuenta(); throw new Error('Escribe el cambio con números, por ejemplo 1.400'); }
  const antes = agenda.cambios;
  agenda.cambios = { ...antes, [$('cuCambio').dataset.fecha]: valor };
  try { await guardarAgenda(); } catch (e) { agenda.cambios = antes; throw e; }
  pintarCuenta();
});
for (const [id, tipo] of [['cuNuevoPresupuesto', 'presupuesto'], ['cuNuevoTrabajo', 'trabajo'], ['cuNuevoPago', 'pago']]) al(id, 'click', () => abrirMov(tipo));
al('dCuenta', 'close', () => { fichaCuenta = null; soltarFotosCuenta(); dibujar(); });

const SUELTO = 'suelto'; // pago que todavía no es de ningún trabajo
const CAMPO = { pesos: 'mPesos', dolares: 'mDolares' }, CAMPO_PAGO = { pesos: 'mPagoPesos', dolares: 'mPagoDolares' };
// `de`: a qué práctica o presupuesto corresponde, para uno nuevo.
function abrirMov(tipo, x = null, de) {
  const movs = movimientosDe(deCuenta()), ps = movs.filter(y => y.tipo === 'presupuesto'), practicas = tipo === 'pago' ? movs.filter(y => y.tipo === 'trabajo').reverse() : [];
  const conPago = tipo === 'trabajo' && !x; // al anotar una práctica se puede anotar también lo que pagó
  mov = { id: x?.id || null, tipo, pago: conPago ? { moneda: null, manual: false } : null, moneda: x?.moneda || null, manual: !!x?.manual, cambioPropio: !!x, fotos: (x?.fotos || []).map(id => ({ id })) };
  $('mTitulo').textContent = x ? TIPOS[tipo].titulo : { presupuesto: 'Nuevo presupuesto', trabajo: 'Nueva práctica', pago: 'Nuevo pago' }[tipo];
  $('mTextoDe').textContent = TIPOS[tipo].texto; $('mTexto').value = x?.texto || '';
  $('mFecha').value = x?.fecha || iso(new Date());
  $('mFilaPieza').hidden = tipo !== 'trabajo'; $('mPieza').value = x?.pieza || '';
  for (const m in CAMPO) { $(CAMPO[m]).value = x?.[m] != null ? cifra(x[m]) : ''; $(CAMPO_PAGO[m]).value = ''; }
  $('mMontoDe').textContent = tipo === 'pago' ? 'Valor pagado' : 'Valor acordado'; $('mFilaPago').hidden = !conPago;
  $('mCambio').value = x?.cambio ? cifra(x.cambio) : ''; $('mCambioDe').textContent = '';
  if (!x) ponerCambio();
  $('mFilaPresupuesto').hidden = tipo === 'presupuesto' || !ps.length && !practicas.length;
  const opciones = (nombre, ys) => ys.length ? [el('optgroup', { label: nombre }, ...ys.map(y => el('option', { value: y.id, textContent: `${y.pieza ? `Pieza ${y.pieza}: ` : ''}${y.texto.split('\n')[0].slice(0, 40)} (${plata(y[y.moneda], y.moneda)})` })))] : [];
  const todas = [...practicas, ...ps], obliga = tipo === 'pago' && practicas.length > 0; // un pago va a un solo trabajo: hay que elegirlo
  $('mPresupuesto').replaceChildren(el('option', { value: '', textContent: obliga ? 'Elige el trabajo y la pieza' : 'Ninguno' }), ...opciones('Trabajos', practicas), ...opciones('Presupuestos', ps),
    ...(obliga ? [el('option', { value: SUELTO, textContent: 'Adelanto, todavía sin trabajo' })] : []));
  $('mPresupuestoDe').textContent = tipo === 'pago' ? 'Trabajo que paga' : 'Corresponde a';
  $('mPresupuesto').value = x ? x.practica || x.presupuesto || '' : de || (todas.length === 1 ? todas[0].id : '');
  $('mFilaFotos').hidden = tipo !== 'pago' && !conPago;
  $('mError').textContent = ''; $('mBorrar').hidden = !x; $('mGuardar').disabled = false;
  equivaler(); pintarFotosMov().catch(explicar);
  $('dMov').showModal();
  $('dMov').scrollTop = 0;
}
function ponerCambio() {
  const fecha = $('mFecha').value, c = fecha && cambioPara(fecha);
  $('mCambio').value = c ? cifra(c.valor) : '';
  $('mCambioDe').textContent = c && c.dia !== fecha ? `Es el del ${diaCorto(c.dia)}. Cámbialo si es otro.` : '';
}
// Lo primero que se escribe es lo que se entregó (`mov.moneda`) y la otra ventana se calcula con el cambio.
// Si después se corrige la otra, por ejemplo para redondear, queda como se escribió (`mov.manual`).
function equivalerPar(par, campos) {
  const m = par.moneda, o = OTRA[m], cambio = centavos($('mCambio').value), c = m ? centavos($(campos[m]).value) : NaN;
  if (m && !par.manual) $(campos[o]).value = c > 0 && cambio > 0 ? cifra(convertir(c, m, cambio)) : '';
  const e = m ? centavos($(campos[o]).value) : NaN;
  return c > 0 ? `${plata(c, m)}${e > 0 ? `, equivalente a ${plata(e, o)}${par.manual ? ', puesto a mano' : ''}` : ', sin equivalencia'}` : '';
}
function equivaler() {
  const importe = equivalerPar(mov, CAMPO), pago = mov.pago && equivalerPar(mov.pago, CAMPO_PAGO);
  $('mResumen').textContent = !importe ? 'Escribe en pesos o en dólares. La otra ventana se calcula sola y la puedes cambiar.'
    : pago ? `Acordado: ${importe}. Pagado: ${pago}.` : `Se anota ${importe}.`;
}
// Lee un par de ventanas. `c` es NaN si falta o está mal; `otra`, null si no hay cambio para calcularla.
function leerPar(par, campos, cambio) {
  const m = par.moneda, c = m ? centavos($(campos[m]).value) : NaN, aMano = par.manual ? centavos($(campos[OTRA[m]]).value) : null;
  return { m, c: par.manual && !(aMano > 0) || !(c > 0) ? NaN : c, otra: aMano ?? (m && cambio > 0 ? convertir(c, m, cambio) : null), manual: par.manual };
}
const valores = ({ m, c, otra, manual }) => ({ moneda: m, [m]: c, [OTRA[m]]: otra, manual });
for (const [campos, elPar] of [[CAMPO, () => mov], [CAMPO_PAGO, () => mov?.pago]]) for (const m in campos) {
  al(campos[m], 'input', () => {
    const par = elPar(), lleno = $(campos[m]).value.trim();
    if (par.moneda && par.moneda !== m && $(campos[par.moneda]).value.trim()) par.manual = !!lleno;
    else { par.moneda = lleno ? m : null; par.manual = false; if (!lleno) $(campos[OTRA[m]]).value = ''; }
    // Al vaciar la calculada no se rellena enseguida: se está por escribir otro número.
    if (par.moneda === m || lleno || !par.moneda) equivaler();
  });
  al(campos[m], 'blur', () => { const c = centavos($(campos[m]).value); if (c > 0) $(campos[m]).value = cifra(c); else if (elPar()?.moneda && !$(campos[m]).value.trim()) equivaler(); });
}
al('mCambio', 'input', () => { mov.cambioPropio = true; mov.manual = false; if (mov.pago) mov.pago.manual = false; $('mCambioDe').textContent = ''; equivaler(); });
al('mPieza', 'input', () => { $('mPieza').value = (cifras($('mPieza').value).match(/\d{1,2}/g) || []).join(', '); }); // se separan solas: 3625 queda "36, 25"
al('mFecha', 'change', () => { if (!mov.cambioPropio) { ponerCambio(); equivaler(); } });
async function pintarFotosMov() {
  const actual = mov;
  for (const f of actual.fotos) if (!f.url) { const hoja = f.hoja || await F.leer(f.id); if (mov !== actual) return; if (hoja) f.url = URL.createObjectURL(hoja); }
  $('mFotos').replaceChildren(...actual.fotos.map((f, i) => hojaFoto(f.url, i, () => {
    if (!confirm('¿Quitar esta foto? Se borra al guardar.')) return;
    if (f.url) URL.revokeObjectURL(f.url);
    actual.fotos = actual.fotos.filter(y => y !== f); pintarFotosMov().catch(explicar);
  })));
}
al('mAgregar', 'click', () => $('mArchivo').click());
al('mArchivo', 'change', async e => {
  const actual = mov, archivos = [...e.target.files];
  e.target.value = '';
  $('mGuardar').disabled = true;
  try { for (const a of archivos) actual.fotos.push({ hoja: await F.achicar(a) }); }
  finally { if (mov === actual) { $('mGuardar').disabled = false; await pintarFotosMov(); } }
});
const trabajoElegido = () => { const de = $('mPresupuesto').value; return de && de !== SUELTO ? de : null; };
al('formMov', 'submit', async e => {
  e.preventDefault();
  if ($('mGuardar').disabled) return;
  const escrito = $('mCambio').value.trim(), cambio = escrito ? centavos(escrito) : null, texto = $('mTexto').value.trim(), cuenta = monedaDe(deCuenta());
  const v = leerPar(mov, CAMPO, cambio), p = mov.pago && leerPar(mov.pago, CAMPO_PAGO, cambio), pago = !!p && Object.values(CAMPO_PAGO).some(id => $(id).value.trim());
  const sinPasar = y => y.otra == null && y.m !== cuenta;
  $('mError').textContent = !$('mFecha').value ? 'Elige la fecha.' : !texto && mov.tipo !== 'pago' ? 'Escribe la descripción.'
    : mov.tipo === 'trabajo' && cifras($('mPieza').value).length % 2 ? 'Cada pieza lleva 2 números, por ejemplo 36.'
    : !v.c ? 'Escribe el importe en pesos o en dólares, solo con números.' : pago && !p.c ? 'Revisa el valor pagado: va solo con números. Si no pagó, déjalo vacío.'
    : p && !pago && mov.fotos.length ? 'Hay una foto: escribe también el valor pagado.' : escrito && !(cambio > 0) ? 'Escribe el cambio con números, por ejemplo 1.400.'
    : !$('mPresupuesto').value && mov.tipo === 'pago' && movimientosDe(deCuenta()).some(y => y.tipo === 'trabajo') ? 'Elige qué trabajo paga.'
    : sinPasar(v) || pago && sinPasar(p) ? 'Escribe el cambio del día para calcular el saldo.' : '';
  if ($('mError').textContent) return;
  if (!mov.id) {
    const de = trabajoElegido() || '', igual = movimientosDe(deCuenta()).some(y => y.tipo === mov.tipo && y.fecha === $('mFecha').value && y[v.m] === v.c
      && (mov.tipo === 'pago' ? (y.practica || y.presupuesto || '') === de : plano(y.texto) === plano(texto) && (y.pieza || '') === (mov.tipo === 'trabajo' ? $('mPieza').value : '')));
    if (igual && !confirm('Ya hay uno igual anotado, con la misma fecha y el mismo importe. ¿Anotarlo otra vez?')) return;
  }
  $('mGuardar').disabled = true;
  const movs = movimientosDe(deCuenta()), viejo = movs.find(x => x.id === mov.id), nuevas = [], ids = [];
  try {
    for (const f of mov.fotos) {
      if (!f.id) { const id = await F.guardar(f.hoja); nuevas.push(id); ids.push(id); } else ids.push(f.id);
    }
    const de = trabajoElegido(), dePractica = mov.tipo === 'pago' && movs.some(y => y.id === de && y.tipo === 'trabajo');
    const x = { id: mov.id || crypto.randomUUID(), tipo: mov.tipo, fecha: $('mFecha').value, texto, cambio, ...valores(v), ...(mov.tipo === 'trabajo' ? { pieza: $('mPieza').value } : {}),
      presupuesto: dePractica ? null : de, ...(dePractica ? { practica: de } : {}), fotos: p ? [] : ids };
    const suPago = pago ? [{ id: crypto.randomUUID(), tipo: 'pago', fecha: x.fecha, texto: '', cambio, ...valores(p), presupuesto: null, practica: x.id, fotos: ids }] : [];
    // El cambio de un movimiento no reemplaza al que ya estaba anotado para ese día.
    const cambios = cambio && !agenda.cambios[x.fecha] ? { ...agenda.cambios, [x.fecha]: cambio } : agenda.cambios;
    await cambiarCuenta({ movs: viejo ? movs.map(y => y.id === x.id ? x : y) : [...movs, x, ...suPago] }, cambios);
  } catch (err) {
    $('mGuardar').disabled = false;
    if (nuevas.length) await F.borrar(nuevas).catch(() => {});
    throw err;
  }
  const sobran = (viejo?.fotos || []).filter(id => !ids.includes(id));
  $('dMov').close(); pintarCuenta();
  if (sobran.length) await F.borrar(sobran);
});
// Borrar una práctica borra la fila entera, con sus pagos: así se quita de una vez lo cargado por error.
async function borrarMov(x) {
  const movs = movimientosDe(deCuenta()), pagos = movs.filter(y => y.practica === x.id), fuera = [x, ...pagos], fotos = fuera.flatMap(y => y.fotos || []);
  const total = plata(x[x.moneda], x.moneda), conFotos = fotos.length ? ' Se borran también las fotos.' : '';
  if (!confirm((x.tipo === 'presupuesto' ? `¿Borrar el presupuesto de ${total}? Sus pagos y prácticas quedan en la cuenta.`
    : x.tipo === 'pago' ? `¿Borrar el pago de ${total} del ${diaCorto(x.fecha)}?`
    : `¿Borrar la práctica ${nombreMov(x)}, de ${total}?${pagos.length ? ` Se ${pagos.length > 1 ? 'borran también sus pagos' : 'borra también su pago'}: ${pagos.map(y => plata(y[y.moneda], y.moneda)).join(' + ')}.` : ''}`)
    + `${conFotos} No se puede deshacer.`)) return;
  await cambiarCuenta({ movs: movs.filter(y => !fuera.includes(y)).map(y => y.presupuesto === x.id ? { ...y, presupuesto: null } : y) });
  $('dMov').close(); pintarCuenta();
  avisar('Borrado');
  if (fotos.length) await F.borrar(fotos);
}
const botonBorrar = (x, texto) => el('button', { type: 'button', className: 'peligro', textContent: texto, onclick: () => borrarMov(x).catch(explicar) });
al('mBorrar', 'click', () => borrarMov(movimientosDe(deCuenta()).find(y => y.id === mov.id)));
al('dMov', 'close', () => { for (const f of mov?.fotos || []) if (f.url) URL.revokeObjectURL(f.url); mov = null; $('mFotos').replaceChildren(); });

// ---------- notas (las dos solapas) ----------
const listaDe = parte => (parte === 'banco' ? banco : agenda).notas;
function tarjetas(parte, vacio) {
  const ns = listaDe(parte);
  if (!ns.length) return [el('li', { textContent: vacio })];
  return ns.map(n => {
    const b = el('div', { className: 'botones' }, el('button', { textContent: 'Editar', onclick: () => abrirNota(parte, n.id) }));
    if (parte === 'banco') b.append(el('button', { textContent: 'Copiar texto', onclick: () => navigator.clipboard.writeText(n.texto).then(() => avisar('Copiado'), explicar) }));
    return el('li', {}, el('strong', { textContent: n.titulo || 'Sin título' }), el('p', { textContent: n.texto }),
      el('small', { textContent: new Date(n.fecha).toLocaleDateString('es') }), b);
  });
}
function dibujarNotas() { $('listaNotas').replaceChildren(...tarjetas('agenda', 'Todavía no hay notas.')); }
function abrirNota(parte, id) {
  const n = listaDe(parte).find(x => x.id === id);
  notaAbierta = { parte, id };
  $('nTitulo').value = n?.titulo || ''; $('nTexto').value = n?.texto || '';
  $('nBorrar').hidden = !n;
  $('dNota').showModal();
}
async function cambiarNotas(parte, lista) {
  const caja = parte === 'banco' ? banco : agenda, antes = caja.notas;
  caja.notas = lista;
  try { await (parte === 'banco' ? guardarBanco() : guardarAgenda()); } catch (e) { caja.notas = antes; throw e; }
}
async function guardarNota() {
  const { parte, id } = notaAbierta, titulo = $('nTitulo').value.trim(), texto = $('nTexto').value.trim();
  const resto = listaDe(parte).filter(n => n.id !== id);
  if (!titulo && !texto && !id) return;
  await cambiarNotas(parte, [{ id: id || crypto.randomUUID(), titulo, texto, fecha: Date.now() }, ...resto]);
}
al('nuevaNota', 'click', () => abrirNota('agenda', null));
al('nuevoBanco', 'click', () => abrirNota('banco', null));
al('formNota', 'submit', async e => { e.preventDefault(); await guardarNota(); $('dNota').close(); dibujar(); });
al('nBorrar', 'click', async () => {
  if (!confirm('¿Borrar esta nota?')) return;
  await cambiarNotas(notaAbierta.parte, listaDe(notaAbierta.parte).filter(n => n.id !== notaAbierta.id));
  $('dNota').close(); dibujar();
});
al('dNota', 'close', () => { $('nTitulo').value = $('nTexto').value = ''; });

// ---------- notas de interés ----------
function cerrarBanco() { banco = null; B.cerrar('banco'); $('listaBanco').replaceChildren(); $('nuevoBanco').hidden = true; $('bancoCerrado').hidden = false; }
function dibujarBanco() {
  const lista = B.tieneHuella();
  $('bancoCerrado').hidden = !!banco; $('nuevoBanco').hidden = !banco;
  $('textoBanco').textContent = lista
    ? 'Tus datos bancarios están cerrados. Se vuelven a cerrar al salir de esta solapa.'
    : 'Aquí guardas tus datos bancarios. Se abren solo con la huella o el patrón de este celular.';
  $('abrirHuella').textContent = lista ? 'Abrir con huella o patrón' : 'Activar huella o patrón';
  $('huellaFalla').hidden = !lista;
  $('listaBanco').replaceChildren(...(banco ? tarjetas('banco', 'Aquí puedes anotar tus cuentas, CBU y alias.') : []));
}
al('abrirHuella', 'click', async () => {
  const nueva = !B.tieneHuella();
  if (nueva) avisar('El celular te pedirá la huella o el patrón dos veces');
  const datos = await (nueva ? B.activarHuella() : B.abrirBanco());
  if (nueva) { programarRespaldo(); verCodigo(datos.codigo); }
  if (vista !== 'banco') return B.cerrar('banco');
  banco = datos; dibujarBanco();
});
al('huellaFalla', 'click', async () => {
  const c = await pedirCodigo('Con el código puedes registrar la huella o el patrón otra vez.');
  if (!c) return;
  await B.quitarHuella(c);
  dibujarBanco(); avisar('Listo. Ahora toca "Activar huella o patrón".');
});

// ---------- ajustes ----------
function pedirCodigo(texto) {
  $('cTexto').textContent = texto; $('cCodigo').value = '';
  const d = $('dClave'); d.returnValue = ''; d.showModal();
  return new Promise(ok => d.addEventListener('close', () => {
    ok(d.returnValue === 'si' ? $('cCodigo').value : null);
    $('cCodigo').value = '';
  }, { once: true }));
}
$('formClave').addEventListener('submit', e => { e.preventDefault(); $('dClave').close('si'); });
function verCodigo(c) { $('codigo').textContent = B.mostrarCodigo(c); $('dCodigo').showModal(); }
al('dCodigo', 'close', () => { $('codigo').textContent = ''; });
al('copiarCodigo', 'click', async () => { await navigator.clipboard.writeText($('codigo').textContent); avisar('Copiado'); });
al('verCodigo', 'click', async () => {
  let c = B.codigoEquipo();
  if (!c) { c = (await B.abrirBanco()).codigo; B.cerrar('banco'); }
  verCodigo(c);
});
function dibujarAjustes() {
  for (const g of ['sem', 'finde']) for (const i of [0, 1]) {
    const s = $(`h-${g}-${i}`);
    s.replaceChildren(...Array.from({ length: 17 }, (_, k) => el('option', { value: k + 6, textContent: `${k + 6}:00` })));
    s.value = agenda.horario[g][i];
  }
  $('resUrl').value = agenda.respaldo?.url || ''; $('resToken').value = agenda.respaldo?.token || '';
  if (!$('estadoRespaldo').textContent) $('estadoRespaldo').textContent = agenda.respaldo ? 'Se respalda solo después de cada cambio.' : 'Todavía no está configurado.';
}
for (const g of ['sem', 'finde']) for (const i of [0, 1]) al(`h-${g}-${i}`, 'change', async () => {
  const antes = agenda.horario, nuevo = [+$(`h-${g}-0`).value, +$(`h-${g}-1`).value];
  if (nuevo[0] >= nuevo[1]) { dibujarAjustes(); throw new Error('La hora de inicio debe ser anterior a la de cierre'); }
  agenda.horario = { ...antes, [g]: nuevo };
  try { await guardarAgenda(); } catch (e) { agenda.horario = antes; dibujarAjustes(); throw e; }
  avisar('Horario actualizado');
});
// ---------- respaldo ----------
async function servidor(cfg, metodo, nombre = '', cuerpo, ruta = 'respaldos') {
  let r;
  try {
    r = await fetch(`${cfg.url.replace(/\/+$/, '')}/api/${ruta}${nombre && '/' + encodeURIComponent(nombre)}`,
      { method: metodo, body: cuerpo, headers: { Authorization: `Bearer ${cfg.token}` }, cache: 'no-store' });
  } catch { throw new Error('No se pudo conectar con el servidor de respaldo'); }
  if (r.status === 401) throw new Error('El código de acceso del respaldo no es correcto');
  if (!r.ok) throw new Error(`El servidor de respaldo respondió ${r.status}`);
  return r;
}
async function respaldar() {
  clearTimeout(relojRespaldo); relojRespaldo = 0;
  await servidor(agenda.respaldo, 'PUT', '', B.texto());
  $('estadoRespaldo').textContent = `Último respaldo: hoy ${new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' })}`;
}
function programarRespaldo() {
  if (!agenda?.respaldo) return;
  clearTimeout(relojRespaldo);
  relojRespaldo = setTimeout(async () => {
    if (!agenda?.respaldo) return;
    try { await respaldar(); }
    catch (e) { $('estadoRespaldo').textContent = `Falta respaldar: ${e.message}`; avisar(`Guardado en el celular, sin respaldo: ${e.message}`); }
  }, 3000);
}
window.addEventListener('online', programarRespaldo);
al('formRespaldo', 'submit', async e => {
  e.preventDefault();
  const token = $('resToken').value.trim(), url = $('resUrl').value.trim();
  if (!token) { agenda.respaldo = null; await guardarAgenda(); $('estadoRespaldo').textContent = 'Respaldo automático apagado.'; return; }
  const cfg = { url, token };
  await servidor(cfg, 'GET');
  agenda.respaldo = cfg;
  await guardarAgenda(); await respaldar(); avisar('Respaldo guardado en el VPS');
  if (B.codigoEquipo()) verCodigo(B.codigoEquipo());
});
async function listar(cfg, ul, restaurar) {
  const rs = await (await servidor(cfg, 'GET')).json();
  ul.replaceChildren(...(rs.length ? rs.map(r => el('li', {},
    el('strong', { textContent: new Date(r.fecha).toLocaleString('es', { dateStyle: 'medium', timeStyle: 'short' }) }),
    el('p', {}, el('small', { textContent: `${r.nombre}, ${Math.ceil(r.bytes / 1024)} KB` })),
    el('div', { className: 'botones' },
      el('button', { type: 'button', textContent: 'Restaurar', onclick: async () => { try { await restaurar(await (await servidor(cfg, 'GET', r.nombre)).text()); } catch (e) { explicar(e); } } }),
      el('button', { type: 'button', className: 'peligro', textContent: 'Borrar', onclick: async () => {
        if (!confirm('¿Borrar este respaldo del VPS? No se puede deshacer.')) return;
        try { await servidor(cfg, 'DELETE', r.nombre); await listar(cfg, ul, restaurar); } catch (e) { explicar(e); }
      } }))))
    : [el('li', { textContent: 'No hay respaldos.' })]));
}
async function restaurar(t) {
  const b = B.leerRespaldo(t);
  const c = await pedirCodigo('Se reemplazará todo lo que hay en este celular por ese respaldo. Escribe el código de recuperación que tenía.');
  if (!c) return;
  clearTimeout(relojRespaldo);
  await B.restaurar(b, c);
  cerrarBanco(); await leerAgenda();
  if (b.fotos) await F.reponer(b.fotos); $('listaRespaldos').replaceChildren(); $('estadoRespaldo').textContent = '';
  dia = sumar(new Date(), 0); ir('agenda'); programarAvisos();
  avisar('Respaldo restaurado');
}
al('verRespaldos', 'click', async () => {
  if (!agenda.respaldo) throw new Error('Primero configura el respaldo');
  await listar(agenda.respaldo, $('listaRespaldos'), restaurar);
});
al('archivoAjustes', 'change', async e => {
  const f = e.target.files[0];
  if (f) try { await restaurar(await f.text()); } finally { e.target.value = ''; }
});
al('exportar', 'click', async () => {
  const copia = JSON.stringify({ ...JSON.parse(B.texto()), fotos: await F.todas() });
  const u = URL.createObjectURL(new Blob([copia], { type: 'application/json' }));
  el('a', { href: u, download: `agenda-${iso(new Date())}.json` }).click();
  setTimeout(() => URL.revokeObjectURL(u), MINUTO);
});

// ---------- ícono en el teléfono ----------
let pedidoInstalar = null;
const instalada = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
$('instalar').hidden = instalada;
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); pedidoInstalar = e; });
window.addEventListener('appinstalled', () => { $('instalar').hidden = true; avisar('Listo: busca el ícono TURNOS en tu teléfono'); });
al('instalar', 'click', async () => {
  if (!pedidoInstalar) return avisar(/iPhone|iPad/.test(navigator.userAgent)
    ? 'En Safari toca Compartir y luego "Agregar a inicio"' : 'En Chrome toca ⋮ arriba a la derecha y luego "Instalar app" o "Agregar a la pantalla principal"');
  const p = pedidoInstalar; pedidoInstalar = null;
  await p.prompt();
});

iniciar().catch(explicar);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
