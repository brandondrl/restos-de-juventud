// La app guardada en el teléfono: abre sin esperar a la red. /api/ nunca se guarda aquí.
// SHELL_VERSION es la huella de los archivos: `npm run shell` la actualiza y api/__tests__/instant.test.js la vigila.
const SHELL_VERSION = 'c48d7b8a84d2';
const SHELL_PREFIX = 'rdj-shell-';
const SHELL_CACHE = SHELL_PREFIX + SHELL_VERSION;
const SHELL_FILES = [
  '/', '/style.css', '/favicon.svg', '/lib/notyf.min.css', '/lib/notyf.min.js',
  '/constants.js', '/timezone.js',
  '/engine/core.js', '/engine/heatmap.js', '/engine/duration.js', '/engine/recovery.js', '/engine/onset.js', '/engine/chance.js',
  '/engine/fluctuations.js', '/engine/text.js', '/engine/forecast.js', '/engine/answer.js', '/engine/moods.js', '/engine/statistics.js',
  '/charts.js', '/chart-data.js', '/helpers.js', '/state.js', '/api.js', '/ui.js', '/app.js',
];

// Todo o nada: si falla un archivo, la versión nueva no se instala y sigue la anterior completa.
self.addEventListener('install', event => {
  event.waitUntil(caches.open(SHELL_CACHE)
    .then(cache => cache.addAll(SHELL_FILES.map(file => new Request(file, { cache: 'no-cache' })))));
});

// La página avisa cuando ya cargó todos sus archivos; antes de eso, cambiar de versión los mezclaría.
self.addEventListener('message', event => {
  if (event.data === 'activate') self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(n => n.startsWith(SHELL_PREFIX) && n !== SHELL_CACHE).map(n => caches.delete(n))))
    .then(() => self.clients.claim()));
});

function shellFile({ method, url, mode }) {
  const { origin, pathname } = new URL(url);
  if (method !== 'GET' || origin !== self.location.origin) return null;
  if (mode === 'navigate') return pathname === '/' || pathname === '/index.html' ? '/' : null;
  return SHELL_FILES.includes(pathname) ? pathname : null;
}

self.addEventListener('fetch', event => {
  const file = shellFile(event.request);
  if (!file) return;
  event.respondWith(caches.open(SHELL_CACHE).then(cache => cache.match(file)).then(saved => saved || fetch(event.request)));
});

self.addEventListener('push', event => {
  const data = event.data?.json() || {};
  event.waitUntil(
    self.registration.showNotification(data.title || '⚡ Riesgo de corte', {
      body: data.body || '',
      icon: '/favicon.svg',
      badge: '/favicon.svg',
      tag: 'riesgo-corte',
    })
  );
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(clients.openWindow('/'));
});
