// La web dentro de un navegador simulado: carga los <script> de index.html y deja responder cada petición a mano.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const read = file => fs.readFileSync(path.join(PUBLIC, file), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));

function createStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { getItem: key => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), removeItem: key => data.delete(key) };
}

// Arranca la app como al abrirla: `requests` guarda lo que pide y cada petición se contesta con .ok/.fail/.offline.
function bootApp({ storage = createStorage() } = {}) {
  const root = { innerHTML: '', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const toasts = [];
  const requests = [];
  const listeners = {};
  const listen = (type, handler) => { (listeners[type] = listeners[type] || []).push(handler); };
  const document = {
    hidden: false, activeElement: null, addEventListener: listen, querySelector: () => null, querySelectorAll: () => [],
    getElementById: id => (id === 'app' ? root : null),
  };
  class Notyf {
    constructor() {
      this.success = m => toasts.push(`ok: ${m}`);
      this.error = m => toasts.push(`error: ${m}`);
      this.open = o => toasts.push(`${o.type}: ${o.message}`);
    }
  }
  const app = {
    console, Intl, URLSearchParams, URL, crypto: globalThis.crypto, document, Notyf, navigator: {}, localStorage: storage,
    location: { search: '' }, history: { replaceState() {} }, addEventListener: listen, scrollTo() {},
    setInterval: () => 1, clearTimeout,
    setTimeout: (...args) => setTimeout(...args).unref(), // no deja jest esperando
    fetch: (url, options = {}) => new Promise((resolve, reject) => {
      const reply = (status, body) => resolve({ ok: status < 400, status, json: async () => body });
      requests.push({
        url, method: options.method || 'GET', body: options.body && JSON.parse(options.body), options,
        ok: (body = { ok: true }) => reply(200, body),
        fail: (status = 500, error = 'x') => reply(status, { error }),
        offline: () => reject(new TypeError('Failed to fetch')),
      });
    }),
  };
  app.window = app;
  app.self = app;
  vm.createContext(app);
  const scripts = [...read('index.html').matchAll(/<script src="\/([^"]+)"/g)].map(m => m[1]).filter(f => !f.startsWith('lib/'));
  // Aquí no hay DOM: se guarda el HTML tal cual. patchHtml tiene sus propias pruebas en instant.test.js.
  scripts.forEach(file => {
    vm.runInContext(read(file), app, { filename: file });
    if (file === 'helpers.js') app.patchHtml = (node, html) => { node.innerHTML = html; };
  });
  return { app, state: app.appState, html: () => root.innerHTML, toasts, requests, storage, emit: type => (listeners[type] || []).forEach(handler => handler({})) };
}

// Con la sesión ya iniciada y en la pestaña Registrar.
function loadApp() {
  const page = bootApp();
  page.requests.splice(0).forEach(request => request.fail());
  page.app.showData({ user: { id: 'u1', username: 'ana', city: '', zone: '', is_public: true }, outages: [], activeOutage: null, syncedAt: Date.now() });
  page.app.authState.isLoading = false;
  page.app.setCurrentTab('log');
  return page;
}

module.exports = { bootApp, loadApp, createStorage, settle };
