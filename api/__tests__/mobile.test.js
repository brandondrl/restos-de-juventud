// Estándares móviles (WCAG 2.2, Apple HIG, Material) sobre el HTML y el CSS que recibe el navegador,
// y respuesta inmediata de los botones de registro. Carga los <script> de index.html con un DOM mínimo.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PUBLIC = path.join(__dirname, '..', '..', 'public');
const read = file => fs.readFileSync(path.join(PUBLIC, file), 'utf8');
const css = read('style.css');
const HOUR = 3600000;

function loadApp() {
  const root = { innerHTML: '', addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] };
  const toasts = [];
  const requests = [];
  const document = {
    hidden: false, activeElement: null,
    addEventListener() {}, querySelectorAll: () => [], getElementById: id => (id === 'app' ? root : null),
  };
  class Notyf { constructor() { this.success = m => toasts.push(`ok: ${m}`); this.error = m => toasts.push(`error: ${m}`); this.open = o => toasts.push(`${o.type}: ${o.message}`); } }
  const app = {
    console, Intl, URLSearchParams, URL, crypto: globalThis.crypto, document, Notyf, navigator: {},
    location: { search: '' }, history: { replaceState() {} }, localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    addEventListener() {}, setInterval: () => 1, setTimeout, clearTimeout,
    fetch: (url, options = {}) => new Promise((resolve, reject) => {
      if (!options.method) { reject(new Error('sin sesión')); return; }
      requests.push({ url, method: options.method, body: options.body && JSON.parse(options.body), options,
        ok: () => resolve({ ok: true, status: 200, json: async () => ({ ok: true }) }),
        fail: () => resolve({ ok: false, status: 500, json: async () => ({ error: 'x' }) }),
        offline: () => reject(new TypeError('Failed to fetch')) });
    }),
  };
  app.window = app;
  app.self = app;
  vm.createContext(app);
  [...read('index.html').matchAll(/<script src="\/([^"]+)"/g)].map(m => m[1]).filter(f => !f.startsWith('lib/'))
    .forEach(file => vm.runInContext(read(file), app, { filename: file }));
  app.authState.isLoading = false;
  app.authState.currentUser = { username: 'ana', city: '', zone: '', is_public: true };
  app.appState.isLoading = false;
  app.setCurrentTab('log');
  return { app, state: app.appState, html: () => root.innerHTML, toasts, requests };
}
const settle = () => new Promise(resolve => setImmediate(resolve));

describe('registrar responde al instante', () => {
  it('"Se fue la luz" cambia la pantalla antes de que conteste el servidor', async () => {
    const { app, state, html, requests, toasts } = loadApp();
    const pending = app.startOutage();
    expect(state.activeOutage).toBeTruthy();
    expect(html()).toMatch(/Corte activo desde/);
    expect(html()).toMatch(/Guardando…/);
    requests[0].ok();
    await pending;
    expect(html()).toMatch(/Volvió la luz/);
    expect(toasts).toEqual(['ok: Corte registrado']);
  });

  it('dos toques seguidos guardan una sola fluctuación', async () => {
    const { app, state, requests } = loadApp();
    const pending = app.recordFluctuation();
    app.recordFluctuation();
    expect(requests).toHaveLength(1);
    requests[0].ok();
    await pending;
    expect(state.outages).toHaveLength(1);
  });

  it.each([['el servidor falla', 'fail', /No se pudo registrar/], ['no hay conexión', 'offline', /Sin conexión/]])(
    'si %s, deshace el cambio, avisa y deja reintentar', async (_, outcome, message) => {
      const { app, state, html, requests, toasts } = loadApp();
      const pending = app.startOutage();
      requests[0][outcome]();
      await pending;
      expect(state.activeOutage).toBeNull();
      expect(state._saving).toBe(false);
      expect(html()).toMatch(/Se fue la luz/);
      expect(toasts[0]).toMatch(message);
    });

  it('"Volvió la luz" sin conexión conserva el corte, el ánimo y la nota', async () => {
    const { app, state, requests } = loadApp();
    const active = { id: 'a', start: new Date(Date.now() - 5 * HOUR).toISOString() };
    Object.assign(state, { activeOutage: active, selectedMood: 3, endNotes: 'transformador' });
    const pending = app.endOutage();
    expect(state.outages).toHaveLength(1);
    requests[0].offline();
    await pending;
    expect(state.outages).toHaveLength(0);
    expect(state).toMatchObject({ activeOutage: active, selectedMood: 3, endNotes: 'transformador' });
  });

  it('terminar un corte es una sola petición y sobrevive a cerrar la app', async () => {
    const { app, state, requests } = loadApp();
    Object.assign(state, { activeOutage: { id: 'a', start: new Date(Date.now() - 5 * HOUR).toISOString() }, selectedMood: 3 });
    const pending = app.endOutage();
    requests[0].ok();
    await pending;
    await settle();
    expect(requests.map(r => `${r.method} ${r.url}`)).toEqual(['POST /api/outages']);
    expect(requests[0].options.keepalive).toBe(true);
    expect(requests[0].body.duration_minutes).toBeCloseTo(300, 0);
  });

  it('cambiar de pestaña mientras guarda no se deshace si falla', async () => {
    const { app, state, requests } = loadApp();
    const pending = app.recordFluctuation();
    app.setCurrentTab('history');
    requests[0].fail();
    await pending;
    expect(state.currentTab).toBe('history');
    expect(state.outages).toHaveLength(0);
  });
});

describe('la hora sigue al reloj', () => {
  it('con la app abierta desde hace horas, registra la hora del toque y no la vieja', async () => {
    const { app, state, requests } = loadApp();
    Object.assign(state, { startDate: '2020-01-01', startTime: '03:00' }); // lo que quedó en pantalla
    app.startOutage();
    expect(Math.abs(Date.now() - new Date(requests[0].body.start))).toBeLessThan(5000);
  });

  it('una hora escrita a mano se respeta', () => {
    const { app, state, requests } = loadApp();
    app.setTimeHour('startTime', '00');
    app.setTimeMinute('startTime', '05');
    app.startOutage();
    expect(app.caracasTimeStr(new Date(requests[0].body.start))).toBe('00:05');
    expect(state.startIsNow).toBe(true); // el siguiente registro vuelve a seguir al reloj
  });

  it('regreso escrito a mano: pasa al día siguiente si cruza la medianoche', () => {
    const { app } = loadApp();
    const start = '2026-06-16T02:00:00.000Z'; // 22:00 VET del 15
    const manual = (date, time) => app.resolveReturnTime(start, { date, time, isNow: false });
    expect(manual('2026-06-15', '03:30')).toMatchObject({ crossesMidnight: true });
    expect(manual('2026-06-15', '03:30').end.toISOString()).toBe('2026-06-16T07:30:00.000Z');
    expect(manual('2026-06-15', '23:00')).toMatchObject({ crossesMidnight: false });
    expect(manual('2026-06-15', '22:00')).toBeNull();
    expect(manual('', '')).toBeNull();
  });
});

it.each([['offline', true], ['fail', true], ['ok', false]])('cerrar sesión (%s): solo sale si el servidor lo confirma', async (outcome, staysIn) => {
  const { app, requests, toasts } = loadApp();
  const pending = app.logout();
  requests[0][outcome]();
  await pending;
  expect(!!app.authState.currentUser).toBe(staysIn);
  expect(toasts.length).toBe(staysIn ? 1 : 0);
});

it('Comunidad sin conexión avisa una vez y ofrece reintentar, sin quedarse cargando ni pedir en bucle', async () => {
  const { app, html, toasts } = loadApp();
  await settle();
  const get = jest.fn(() => Promise.reject(new TypeError('Failed to fetch')));
  app.fetch = get;
  app.setCurrentTab('community');
  for (let i = 0; i < 5; i++) await settle();
  expect(get).toHaveBeenCalledTimes(1);
  expect(toasts).toHaveLength(1);
  expect(html()).toMatch(/Reintentar/);
});

it('el redibujado automático no interrumpe a quien escribe ni durante un guardado', () => {
  const { app, state, html } = loadApp();
  const before = html();
  state.currentTab = 'history';
  app.document.activeElement = { tagName: 'TEXTAREA' };
  app.refreshView();
  expect(html()).toBe(before);
  app.document.activeElement = null;
  state._saving = true;
  app.refreshView();
  expect(html()).toBe(before);
  state._saving = false;
  app.refreshView();
  expect(html()).not.toBe(before);
});

describe('estándares móviles', () => {
  const rule = selector => {
    const start = css.indexOf(`${selector}{`);
    expect([selector, start >= 0]).toEqual([selector, true]);
    return css.slice(start, css.indexOf('}', start));
  };
  const pixels = (selector, property) => Number((rule(selector).match(new RegExp(`(?:[{;]|^)${property}:([\\d.]+)px`)) || [])[1]);

  it('ningún texto por debajo de 12 px', () => {
    const sizes = [css, read('ui.js'), read('helpers.js')].flatMap(text => [...text.matchAll(/font-size:\s*([\d.]+)px/g)].map(m => Number(m[1])));
    expect(sizes.length).toBeGreaterThan(50);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(12);
  });

  it.each(['.bmain', '.bsm', '.bnow', '.byes', '.bno', '.bghost', '.bmore', '.bdel-account', '.tab', '.auth-tab', '.seg-btn', '.profile-btn', '.mood-btn', '.active-banner button', 'details summary', '.city-option'])(
    '%s mide al menos 44 px de alto', selector => expect(pixels(selector, 'min-height')).toBeGreaterThanOrEqual(44));

  it.each(['.bicon', '.toggle', '.fab'])('%s mide al menos 44 × 44 px', selector => {
    expect(pixels(selector, 'width')).toBeGreaterThanOrEqual(44);
    expect(pixels(selector, 'height')).toBeGreaterThanOrEqual(44);
  });

  it.each(['.field input,.field select', '.ff input,.ff select', '.city-input', '.notes-input', '.time-picker input[type="number"]'])(
    '%s usa 16 px o más (si no, el iPhone hace zoom)', selector => expect(pixels(selector, 'font-size')).toBeGreaterThanOrEqual(16));

  it.each(['.mood-row', '.hactions', '.hora-action-group'])('%s separa sus controles 8 px o más', selector =>
    expect(pixels(selector, 'gap')).toBeGreaterThanOrEqual(8));

  it('texto con contraste ≥ 4,5 y bordes de campo ≥ 3 (WCAG 1.4.3 y 1.4.11)', () => {
    const color = name => css.match(new RegExp(`--${name}:(#[0-9a-f]{6})`))[1];
    const luminance = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
    const { app } = loadApp();
    const texts = [color('text'), color('text2'), color('text3'), ...[0, 0.1, 0.3, 0.5, 0.9].map(app.riskColor)];
    texts.forEach(text => ['bg', 'bg2'].forEach(bg => expect([text, bg, contrast(text, color(bg)) >= 4.5]).toEqual([text, bg, true])));
    expect(contrast(color('text2'), color('bg3'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(color('field-bd'), color('bg2'))).toBeGreaterThanOrEqual(3);
  });

  it('todos los botones y campos tienen nombre para lectores de pantalla, en cada pantalla', () => {
    const { app, state, html } = loadApp();
    state.outages = [{ id: 'a', start: '2026-06-15T14:00:00.000Z', end: '2026-06-15T19:00:00.000Z', duration_minutes: 300, type: 'corte', mood: 2 }];
    state._cacheVersion++;
    state.showManualForm = true;
    const screens = ['dashboard', 'log', 'predict', 'community', 'history'].map(tab => () => app.setCurrentTab(tab));
    screens.push(() => app.startEditOutage(state.outages[0]));
    screens.push(() => { state.activeOutage = { id: 'b', start: new Date(Date.now() - HOUR).toISOString() }; app.setCurrentTab('log'); });
    screens.push(() => {
      Object.assign(app.profileState, { isOpen: true, isLoading: false, profileData: { has_telegram: false, stats: { total_cortes: 1, total_mins: 300, total_flucs: 0 } } });
      app.render();
    });
    ['login', 'register'].forEach(tab => screens.push(() => { app.authState.currentUser = null; app.updateAuthState('activeTab', tab); }));
    let controls = 0;
    screens.forEach(show => {
      show();
      const page = html();
      const tag = '(?:[^>"]|"[^"]*")*';
      [...page.matchAll(new RegExp(`<button(${tag})>([\\s\\S]*?)</button>`, 'g'))].forEach(([source, attributes, content]) => {
        controls++;
        const name = /aria-label="[^"]+"/.test(attributes) || content.replace(/<svg[\s\S]*?<\/svg>|<[^>]+>/g, '').trim();
        expect([source.slice(0, 90), !!name]).toEqual([source.slice(0, 90), true]);
      });
      [...page.matchAll(new RegExp(`<(?:input|select|textarea)(${tag})>`, 'g'))].forEach(([source, attributes]) => {
        controls++;
        expect([source.slice(0, 90), /aria-label="[^"]+"/.test(attributes)]).toEqual([source.slice(0, 90), true]);
      });
      expect(page.match(/<main/g)).toHaveLength(1);
      expect(page.match(/<h1/g)).toHaveLength(1);
    });
    expect(controls).toBeGreaterThan(60);
  });

  it('se puede ampliar con los dedos (WCAG 1.4.4)', () => {
    expect(read('index.html')).not.toMatch(/user-scalable\s*=\s*no|maximum-scale/);
  });
});
