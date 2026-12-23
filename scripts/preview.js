// Vista previa local: `npm run preview` (solo este equipo) o `npm run preview -- --telefono` (también la red WiFi).
// Por la WiFi no hay contraseña: ahí solo se muestran datos inventados, nunca tu historial.
// Usa la web y las reglas reales de api/, sobre datos en memoria: no toca producción y se reinicia al cerrarla.
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { createDb } = require('../api/__mocks__/memory-db');
const { parseExportCsv } = require('./backtest');

const PUBLIC = path.join(__dirname, '..', 'public');
const HISTORY = path.join(__dirname, 'data', 'historial.csv');
const PORT = Number(process.env.PORT) || 4173;
const onWifi = process.argv.includes('--telefono');
const wifiAddresses = onWifi ? Object.values(os.networkInterfaces()).flat().filter(n => n.family === 'IPv4' && !n.internal).map(n => n.address) : [];
// Otra web abierta en el navegador no puede leer esta usando un dominio propio que apunte aquí.
const allowedHosts = new Set(['localhost', '127.0.0.1', ...wifiAddresses].map(host => `${host}:${PORT}`));
const HOUR = 3600000;
const WEEK = 7 * 24 * HOUR;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const HEADERS = Object.fromEntries(require('../vercel.json').headers[0].headers.map(h => [h.key, h.value]));

const user = { id: 'yo', username: 'vista_previa', city: 'Cabudare', zone: 'Norte', is_public: true };
const db = createDb();
let loggedIn = true;

// Los handlers reales reciben esta base y esta sesión en lugar de las de producción.
const replaceModule = (file, exports) => {
  const id = require.resolve(file);
  require.cache[id] = { id, filename: id, loaded: true, exports };
};
replaceModule('../api/_db', { getSql: () => db.sql, initDb: async () => {} });
replaceModule('../api/_auth', { requireAuth: (req, res) => (loggedIn ? user : (res.status(401).json({ error: 'No autorizado' }), null)) });
const handlers = { outages: require('../api/outages'), active: require('../api/active') };
const { buildNeighborHistory, HISTORY_DAYS } = require('../api/_neighbors');

// Tu historial (scripts/data, no se sube) movido semanas enteras para que llegue hasta hoy; si no está, uno inventado.
function loadHistory() {
  if (onWifi || !fs.existsSync(HISTORY)) {
    return Array.from({ length: 60 }, (_, i) => {
      const start = Math.floor(Date.now() / HOUR) * HOUR - (i * 24 + 20 + (i % 4)) * HOUR;
      return { id: `d${i}`, type: 'corte', mood: 1 + (i % 5), start, end: start + (5 + (i % 3) / 2) * HOUR };
    });
  }
  const events = parseExportCsv(fs.readFileSync(HISTORY, 'utf8')).outages.filter(o => o.end);
  const last = Math.max(...events.map(o => +new Date(o.end)));
  const shift = Math.floor((Date.now() - last) / WEEK) * WEEK;
  return events.map((o, i) => ({ ...o, id: o.id || `h${i}`, start: +new Date(o.start) + shift, end: +new Date(o.end) + shift }));
}

const iso = time => new Date(time).toISOString();
const history = loadHistory();
history.forEach(o => db.outages.set(o.id, {
  id: o.id, user_id: user.id, start_time: iso(o.start), end_time: iso(o.end),
  duration_minutes: (o.end - o.start) / 60000, type: o.type || 'corte', mood: o.mood == null ? null : Number(o.mood), notes: o.notes || null,
}));

// Vecinos inventados: uno coincide contigo (y anotó un corte de anoche que a ti te falta), otro va a otra hora.
const cortes = history.filter(o => (o.type || 'corte') === 'corte' && o.end - o.start > HOUR);
const lastNight = Math.floor(Date.now() / HOUR) * HOUR - 30 * HOUR;
const neighbor = (id, zone, start, end) => ({ user_id: id, zone, start_time: iso(start), end_time: iso(end) });
const neighborRows = [
  ...cortes.map(o => neighbor('v1', 'Norte', o.start + 2 * 60000, o.end + 3 * 60000)),
  neighbor('v1', 'Norte', lastNight + 7 * 60000, lastNight + 5.6 * HOUR),
  ...cortes.map(o => neighbor('v2', 'Este', o.start - 9 * HOUR, o.end - 9 * HOUR)),
];

const others = {
  'GET /api/auth/me': () => (loggedIn ? [200, { ...user, expiresAt: iso(Date.now() + 80 * 24 * HOUR) }] : [401, { error: 'No autorizado' }]),
  'POST /api/auth/login': () => { loggedIn = true; return [200, { user, expiresAt: iso(Date.now() + 80 * 24 * HOUR) }]; },
  'POST /api/auth/register': () => others['POST /api/auth/login'](),
  'POST /api/auth/logout': () => { loggedIn = false; return [200, { ok: true }]; },
  'POST /api/auth/telegram-token': () => [200, { token: 'DEMO12', expiresAt: iso(Date.now() + HOUR / 4) }],
  'GET /api/profile': () => {
    const mine = [...db.outages.values()];
    const done = mine.filter(o => o.type === 'corte');
    return [200, { ...user, has_telegram: false, stats: { total_cortes: done.length, total_mins: done.reduce((sum, o) => sum + o.duration_minutes, 0), total_flucs: mine.length - done.length } }];
  },
  'PUT /api/profile': body => { ['city', 'zone', 'is_public'].forEach(key => { if (key in body) user[key] = body[key]; }); return [200, { ok: true }]; },
  'GET /api/community': (body, query) => {
    if (query.view === 'history') {
      if (!user.city) return [200, { city: '', days: HISTORY_DAYS, outages: [] }];
      const mine = [...db.outages.values()].filter(o => o.type === 'corte').map(o => ({ ...o, zone: user.zone }));
      return [200, { city: user.city, days: HISTORY_DAYS, outages: buildNeighborHistory([...mine, ...neighborRows], user.id, Date.now() - HISTORY_DAYS * 24 * HOUR) }];
    }
    return [200, { active: [{ username: 'vecino_ejemplo', city: 'Cabudare', zone: 'Este', start_time: iso(Date.now() - 1.5 * HOUR) }], todayOutages: [], cityUsers: [], totals: { total_users: 3, active_now: 1 } }];
  },
};

async function answerApi(method, url, body, res) {
  const [, , name, id] = url.pathname.split('/');
  const query = { ...Object.fromEntries(url.searchParams), ...(id ? { id } : {}) };
  const send = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data ?? null)); };
  if (!handlers[name]) {
    const reply = others[`${method} ${url.pathname}`];
    return reply ? send(...reply(body, query)) : send(501, { error: 'No disponible en la vista previa' });
  }
  let status = 200;
  const response = { status(code) { status = code; return response; }, json(data) { send(status, data); return response; }, end() { send(status); return response; } };
  return handlers[name]({ method, query, body, headers: {} }, response);
}

function sendFile(pathname, res) {
  const file = path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname);
  // Sin sw.js: así cada recarga muestra los archivos de ahora y no los guardados.
  if (!file.startsWith(PUBLIC + path.sep) || pathname === '/sw.js' || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'text/plain', 'Cache-Control': 'no-store' });
  return res.end(fs.readFileSync(file));
}

const server = http.createServer((req, res) => {
  if (!allowedHosts.has(req.headers.host)) { res.writeHead(403); return res.end(); }
  const url = new URL(req.url, 'http://local');
  if (!url.pathname.startsWith('/api/')) return sendFile(decodeURIComponent(url.pathname), res);
  let text = '';
  req.on('data', chunk => { text += chunk; });
  req.on('end', () => Promise.resolve().then(() => answerApi(req.method, url, text ? JSON.parse(text) : {}, res)).catch(error => {
    console.error(error);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{"error":"x"}');
  }));
  return undefined;
});

server.listen(PORT, onWifi ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`Vista previa: http://localhost:${PORT}`);
  wifiAddresses.forEach(address => console.log(`En el teléfono, con el mismo WiFi: http://${address}:${PORT}`));
});
