import * as B from './boveda.js?v=7';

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
async function guardarAgenda() { await B.guardar('agenda', agenda); programarRespaldo(); }
async function guardarBanco() { await B.guardar('banco', banco); programarRespaldo(); }

// ---------- inicio ----------
async function iniciar() {
  if (!B.existe()) await B.crear(INICIAL);
  while (!B.tieneLlave()) {
    const c = await pedirCodigo('Este celular perdió la llave de la agenda. Escribe tu código para abrirla.');
    try { if (c) await B.restaurar(B.leerRespaldo(B.texto()), c); } catch (e) { explicar(e); }
  }
  agenda = await B.abrirAgenda(); agenda.pacientes ??= [];
  dia = sumar(new Date(), 0);
  ir(vista);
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
  for (const k of Object.keys(agenda.turnos)) if (k.startsWith(fecha) && !partes(k).sobre) horas.add(+k.slice(11));
  // En orden de clave, cada sobreturno queda debajo de su hora.
  const claves = [...[...horas].map(h => `${fecha}T${dos(h)}`), ...Object.keys(agenda.turnos).filter(k => k.startsWith(fecha) && partes(k).sobre)].sort();
  $('grilla').replaceChildren(...claves.map(clave => {
    const { h, m, sobre } = partes(clave), t = agenda.turnos[clave];
    const c = el('button', { className: 'celda', type: 'button' }, el('span', { className: 'hora', textContent: sobre ? conDemora(h, m) : h }));
    if (sobre) { c.classList.add('sobre'); c.append(el('span', { className: 'st', textContent: 'ST' })); }
    c.setAttribute('aria-label', `${sobre ? 'sobreturno, ' : ''}${DIAS[(dia.getDay() + 6) % 7]} ${dia.getDate()}, ${conDemora(h, m + (t?.demora || 0))}, ${t ? t.nombre || 'sin nombre' : 'libre'}`);
    if (!sobre && fecha === hoy && h === ahora.getHours()) c.classList.add('ahora');
    if (t) {
      c.classList.add('ocupada');
      const detalle = [t.hc && `HC ${t.hc}`, t.nota].filter(Boolean).join(' · ');
      const datos = el('span', { className: 'datos' }, el('strong', { textContent: t.nombre || 'Sin nombre' }));
      if (detalle) datos.append(el('small', { textContent: detalle }));
      c.append(datos);
      if (t.demora) { c.classList.add('tarde'); c.append(el('b', { textContent: `viene ${conDemora(h, m + t.demora)}` })); }
    }
    c.addEventListener('click', () => abrirTurno(clave));
    return c;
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
    el('strong', { textContent: [p.apellido, p.nombre].filter(Boolean).join(', ') }), el('p', { textContent: datosDe(p) }),
    el('div', { className: 'botones' }, el('button', { textContent: 'Historia clínica', onclick: () => abrirHistoria(p.id) }),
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
  if (!confirm(`¿Borrar a ${nombreDe(agenda.pacientes.find(p => p.id === id))} de Pacientes? Se borra también su historia clínica y no se puede deshacer. Sus turnos ya anotados quedan en la agenda.`)) return;
  await cambiarPacientes(agenda.pacientes.filter(p => p.id !== id),
    Object.fromEntries(Object.entries(agenda.turnos).map(([k, t]) => [k, t.paciente === id ? { ...t, paciente: null } : t])));
  $('dPaciente').close(); dibujar();
}
al('pBorrar', 'click', () => borrarPaciente(pacienteAbierto));

// ---------- historia clínica ----------
// Como un cuaderno: cada ficha tiene `historia`: [{ id, fecha, hora, texto }] en orden de escritura.
// Al final siempre hay un renglón libre; al empezar a escribir toma la fecha y la hora del celular.
let fichaHistoria = null, relojHistoria = 0;
const deHistoria = () => agenda.pacientes.find(p => p.id === fichaHistoria);
async function guardarHistoria() {
  if (!relojHistoria) return;
  clearTimeout(relojHistoria); relojHistoria = 0;
  try { await guardarAgenda(); if (!relojHistoria) $('hEstado').textContent = 'Guardado'; }
  catch (e) { $('hEstado').textContent = 'No se guardó'; explicar(e); }
}
function anotarCambio() {
  $('hEstado').textContent = 'Guardando…';
  clearTimeout(relojHistoria); relojHistoria = setTimeout(guardarHistoria, 500);
}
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
al('tHistoria', 'click', async () => {
  if (!abierto.paciente) {
    if (!$('tNombre').value.trim()) { $('tError').textContent = 'Escribe primero el nombre del paciente.'; return; }
    $('tAgregar').checked = true; // la historia va en la ficha, así que el paciente tiene que existir
    if (!await guardarTurno()) return;
    $('tBorrar').hidden = $('tSobre').hidden = false; $('tSugeridos').replaceChildren(); pintarAgregar(); dibujar();
    avisar('Turno y paciente guardados');
  }
  abrirHistoria(abierto.paciente);
});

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
async function servidor(cfg, metodo, nombre = '', cuerpo) {
  let r;
  try {
    r = await fetch(`${cfg.url.replace(/\/+$/, '')}/api/respaldos${nombre && '/' + encodeURIComponent(nombre)}`,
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
  cerrarBanco(); agenda = await B.abrirAgenda(); agenda.pacientes ??= []; $('listaRespaldos').replaceChildren(); $('estadoRespaldo').textContent = '';
  dia = sumar(new Date(), 0); ir('agenda');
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
al('exportar', 'click', () => {
  const u = URL.createObjectURL(new Blob([B.texto()], { type: 'application/json' }));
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
