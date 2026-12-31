// Red primero, copia local si no hay conexión. Nunca guarda respuestas de /api/.
const CACHE = 'agenda-turnos-17';
const ARCHIVOS = ['./', 'app.js?v=17', 'boveda.js?v=17', 'fotos.js?v=17', 'manifest.webmanifest', 'icono-192.png', 'icono-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(ARCHIVOS.map(a => new Request(a, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys()
  .then(ks => Promise.all(ks.filter(k => k.startsWith('agenda-turnos-') && k !== CACHE).map(k => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.includes('/api/')) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => {
    if (r.ok) { const copia = r.clone(); e.waitUntil(caches.open(CACHE).then(c => c.put(e.request, copia))); }
    return r;
  }).catch(async () => (await caches.match(e.request, { ignoreSearch: true })) || Response.error()));
});

// Aviso del VPS: llega vacío. La app dejó en 'agenda-avisos' las horas de las alarmas y si llevan sonido.
self.addEventListener('push', e => e.waitUntil((async () => {
  const guardado = await (await caches.open('agenda-avisos')).match('alarmas'), alarmas = guardado ? await guardado.json() : [];
  const pronto = Date.now() + 30000; // el reloj del celular puede ir un poco atrasado
  const tocan = alarmas.filter(a => new Date(a.cuando).getTime() <= pronto);
  const abierta = (await self.clients.matchAll({ type: 'window' })).some(c => c.visibilityState === 'visible');
  await self.registration.showNotification('Alarma de la agenda', { body: 'Toca para ver la nota y apagarla', tag: 'alarma', renotify: true,
    requireInteraction: true, icon: 'icono-192.png', silent: abierta || !tocan.some(a => a.modo === 'sonido') });
  // Si ya se apagó, el navegador igual obliga a mostrar algo: se muestra en silencio y se quita.
  if (!tocan.length) for (const n of await self.registration.getNotifications({ tag: 'alarma' })) n.close();
})()));
// Tocar el aviso de una alarma abre la agenda.
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(cs => cs[0] ? cs[0].focus() : self.clients.openWindow('./')));
});
