// Carga instantánea: se abre con lo último guardado y se actualiza por detrás sin pisar un registro en curso.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { bootApp, createStorage, settle } = require('../__mocks__/web-app');
const { shellInfo } = require('../../scripts/shell-version');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const HOUR = 3600000;
const KEY = 'rdj_snapshot_v1';
const ana = { id: 'u1', username: 'ana', city: '', zone: '', is_public: true };
const outage = (id, hoursAgo) => {
  const start = Date.now() - hoursAgo * HOUR;
  return { id, start: new Date(start).toISOString(), end: new Date(start + 5 * HOUR).toISOString(), duration_minutes: 300, type: 'corte', mood: 3, notes: null };
};
const snapshot = extra => createStorage({ [KEY]: JSON.stringify({ user: ana, sessionExpiry: null, outages: [outage('viejo', 30)], activeOutage: null, syncedAt: Date.now() - HOUR, ...extra }) });

// Contesta la tanda de lectura que esté pendiente (sesión, cortes, corte activo).
async function answerReads(requests, { outages = [outage('viejo', 30)], active = null, user = ana } = {}) {
  await settle();
  const reads = requests.filter(r => r.method === 'GET' && !r.done);
  reads.forEach(r => { r.done = true; r.ok({ '/api/auth/me': user, '/api/outages': outages, '/api/active': active }[r.url]); });
  await settle();
  await new Promise(resolve => setTimeout(resolve, 250));
  return reads.length;
}

describe('al abrir', () => {
  it('muestra lo último guardado sin esperar al servidor', () => {
    const { html, state } = bootApp({ storage: snapshot() });
    expect(state.outages.map(o => o.id)).toEqual(['viejo']);
    expect(html()).toMatch(/Con luz/);
    expect(html()).not.toMatch(/sk-el/);
  });

  it('luego trae lo nuevo, y lo guarda para la próxima vez', async () => {
    const { state, requests, storage } = bootApp({ storage: snapshot() });
    await answerReads(requests, { outages: [outage('de-telegram', 6), outage('viejo', 30)] });
    expect(state.outages.map(o => o.id)).toEqual(['de-telegram', 'viejo']);
    expect(JSON.parse(storage.getItem(KEY)).outages).toHaveLength(2);
    expect(state.syncStatus).toBe('ok');
  });

  it('sin conexión conserva los datos y dice de cuándo son', async () => {
    const { html, state, requests } = bootApp({ storage: snapshot() });
    requests.forEach(r => r.offline());
    await settle();
    await settle();
    expect(state.outages).toHaveLength(1);
    expect(html()).toMatch(/Sin conexión · datos/);
  });

  it('con la sesión cerrada en el servidor, borra lo guardado y pide entrar', async () => {
    const { app, html, requests, storage } = bootApp({ storage: snapshot() });
    requests.forEach(r => r.fail(401));
    await settle();
    await settle();
    expect(app.authState.currentUser).toBeNull();
    expect(storage.getItem(KEY)).toBeNull();
    expect(html()).toMatch(/Contraseña/);
  });

  it.each([['dañado', '{mal'], ['de una sesión vencida', JSON.stringify({ user: ana, outages: [], sessionExpiry: '2020-01-01T00:00:00Z' })], ['sin usuario', '{"outages":[]}']])(
    'ignora un guardado %s', (_, value) => {
      const { app } = bootApp({ storage: createStorage({ [KEY]: value }) });
      expect(app.authState.currentUser).toBeNull();
    });

  it('funciona aunque el navegador no deje guardar', async () => {
    const blocked = () => { throw new Error('bloqueado'); };
    const { state, requests } = bootApp({ storage: { getItem: blocked, setItem: blocked, removeItem: blocked } });
    await answerReads(requests);
    expect(state.outages).toHaveLength(1);
  });
});

describe('registrar mientras se actualiza por detrás', () => {
  it('el corte recién registrado no desaparece cuando llega la respuesta vieja', async () => {
    const { app, state, requests } = bootApp({ storage: snapshot() });
    const saving = app.startOutage();                  // toca con la lectura todavía en camino
    const mine = state.activeOutage;
    await answerReads(requests, { active: null });     // respuesta de antes del toque: sin corte
    expect(state.activeOutage).toEqual(mine);
    requests.find(r => r.method === 'POST').ok();
    await saving;
    expect(state.activeOutage).toEqual(mine);
    await new Promise(resolve => setTimeout(resolve, 250));
    expect(await answerReads(requests, { active: mine })).toBe(3); // descartó la vieja y volvió a pedir
    expect(state.activeOutage).toEqual(mine);
    expect(state.outages.map(o => o.id)).toEqual(['viejo']);
  });

  it('también si el guardado termina antes de que llegue la respuesta vieja', async () => {
    const { app, state, requests } = bootApp({ storage: snapshot() });
    const saving = app.recordFluctuation();
    requests.find(r => r.method === 'POST').ok();
    await saving;
    await answerReads(requests);
    expect(state.outages).toHaveLength(2);
  });

  it('si ya había un corte abierto por Telegram, gana ese y se muestra con su hora', async () => {
    const telegram = { id: 't', start: new Date(Date.now() - 2 * HOUR).toISOString() };
    const { app, state, requests, toasts } = bootApp({ storage: snapshot() });
    const saving = app.startOutage();
    requests.find(r => r.method === 'POST').fail(409, 'Ya tenías un corte abierto');
    await saving;
    expect(toasts[0]).toMatch(/Ya tenías un corte abierto/);
    await answerReads(requests, { active: null });
    await answerReads(requests, { active: telegram });
    expect(state.activeOutage).toEqual(telegram);
  });

  it('no cambia la pantalla mientras se escribe: espera a que se termine', async () => {
    const { app, state, requests } = bootApp({ storage: snapshot() });
    app.document.activeElement = { tagName: 'TEXTAREA' };
    await answerReads(requests, { outages: [] });
    expect(state.outages).toHaveLength(1);
    app.document.activeElement = null;
    await new Promise(resolve => setTimeout(resolve, 250));
    expect(state.outages).toHaveLength(0);
  });
});

it('volver a la app trae lo registrado por Telegram, sin repetir la petición a cada rato', async () => {
  const { state, requests, emit } = bootApp({ storage: snapshot() });
  await answerReads(requests);
  const before = requests.length;
  emit('visibilitychange');
  expect(requests).toHaveLength(before);
  state.syncedAt = Date.now() - HOUR;
  emit('visibilitychange');
  expect(requests).toHaveLength(before + 3);
});

it('cerrar sesión borra del teléfono lo guardado', async () => {
  const { app, requests, storage } = bootApp({ storage: snapshot() });
  await answerReads(requests);
  expect(storage.getItem(KEY)).not.toBeNull();
  const pending = app.logout();
  requests.find(r => r.url === '/api/auth/logout').ok();
  await pending;
  expect(storage.getItem(KEY)).toBeNull();
});

describe('actualizar sin parpadeo (patchHtml)', () => {
  // DOM mínimo: nodos con atributos e hijos, y un "HTML" que ya viene como árbol.
  class Node {
    constructor(name, attributes = {}, children = [], text = null) {
      Object.assign(this, { nodeName: name, nodeType: text === null ? 1 : 3, nodeValue: text, map: { ...attributes }, childNodes: [...children], value: attributes.value || '', defaultValue: attributes.value || '' });
    }
    get attributes() { return Object.entries(this.map).map(([name, value]) => ({ name, value })); }
    get lastChild() { return this.childNodes[this.childNodes.length - 1]; }
    getAttribute(name) { return name in this.map ? this.map[name] : null; }
    hasAttribute(name) { return name in this.map; }
    setAttribute(name, value) { this.map[name] = value; }
    removeAttribute(name) { delete this.map[name]; }
    appendChild(node) { this.childNodes.push(node); }
    removeChild(node) { this.childNodes.splice(this.childNodes.indexOf(node), 1); }
    replaceChild(next, old) { this.childNodes[this.childNodes.indexOf(old)] = next; }
    cloneNode() { return new Node(this.nodeName, this.map); }
    set innerHTML(tree) { this.childNodes = tree; }
  }
  const text = value => new Node('#text', {}, [], value);
  const el = (name, attributes, ...children) => new Node(name, attributes, children);
  const load = () => {
    const page = { document: { activeElement: null } };
    vm.runInNewContext(fs.readFileSync(path.join(PUBLIC, 'helpers.js'), 'utf8'), page);
    return page;
  };

  it('conserva los nodos que siguen igual y cambia solo el texto distinto', () => {
    const { patchHtml } = load();
    const button = el('BUTTON', { class: 'a' }, text('Se fue la luz'));
    const time = text('2h 30m');
    const root = el('DIV', {}, button, el('SPAN', {}, time));
    patchHtml(root, [el('BUTTON', { class: 'b' }, text('Se fue la luz')), el('SPAN', {}, text('2h 31m')), el('P', {})]);
    expect(root.childNodes[0]).toBe(button);
    expect(button.getAttribute('class')).toBe('b');
    expect(root.childNodes[1].childNodes[0]).toBe(time);
    expect(time.nodeValue).toBe('2h 31m');
    expect(root.childNodes).toHaveLength(3);
  });

  it('respeta lo que se está escribiendo y actualiza los demás campos', () => {
    const page = load();
    const typing = el('INPUT', { value: '08' });
    const other = el('INPUT', { value: '10' });
    typing.value = '1';
    other.value = '99';
    page.document.activeElement = typing;
    page.patchHtml(el('DIV', {}, typing, other), [el('INPUT', { value: '08' }), el('INPUT', { value: '10' })]);
    expect([typing.value, other.value]).toEqual(['1', '10']);
  });

  it('otra pantalla se reemplaza entera, y un desplegable abierto sigue abierto', () => {
    const { patchHtml } = load();
    const panel = el('MAIN', { 'data-key': 'dashboard' });
    const details = el('DETAILS', { open: '' });
    const root = el('DIV', {}, panel, details);
    patchHtml(root, [el('MAIN', { 'data-key': 'log' }), el('DETAILS', {})]);
    expect(root.childNodes[0]).not.toBe(panel);
    expect(root.childNodes[1]).toBe(details);
    expect(details.hasAttribute('open')).toBe(true);
  });
});

describe('app guardada en el teléfono (sw.js)', () => {
  const { files, written, expected } = shellInfo();
  const index = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');

  it('incluye todos los archivos de index.html y todos existen', () => {
    const used = [...index.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map(m => m[1]);
    expect(used.filter(file => !files.includes(file))).toEqual([]);
    files.filter(f => f !== '/').forEach(file => expect([file, fs.existsSync(path.join(PUBLIC, file))]).toEqual([file, true]));
  });

  it('la versión corresponde a los archivos (si falla: npm run shell)', () => {
    expect(written).toBe(expected);
  });

  it('nunca guarda /api/ ni otros sitios, y abre los enlaces con parámetros', () => {
    const worker = { self: { addEventListener() {}, location: { origin: 'https://x.app' } }, URL };
    vm.createContext(worker);
    vm.runInContext(fs.readFileSync(path.join(PUBLIC, 'sw.js'), 'utf8'), worker);
    const file = (url, mode = 'cors', method = 'GET') => worker.shellFile({ url, mode, method });
    expect(file('https://x.app/?reset=abc&user=ana', 'navigate')).toBe('/');
    expect(file('https://x.app/app.js')).toBe('/app.js');
    ['https://x.app/api/outages', 'https://x.app/api/auth/me', 'https://otro.com/app.js'].forEach(url => expect(file(url)).toBeNull());
    ['https://x.app/api/export', 'https://x.app/api/admin'].forEach(url => expect(file(url, 'navigate')).toBeNull());
    expect(file('https://x.app/', 'navigate', 'POST')).toBeNull();
  });
});
