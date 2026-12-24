// Errores de uso que ya ocurrieron o eran fáciles de cometer, y opciones que no se pueden perder.
const { loadApp, bootApp, settle } = require('../__mocks__/web-app');

const HOUR = 3600000;
const lastToast = toasts => toasts[toasts.length - 1];
const user = { id: 'u1', username: 'ana', city: 'Cabudare', zone: '', is_public: true };

describe('panel', () => {
  const panel = activeOutage => {
    const page = loadApp();
    page.state.activeOutage = activeOutage || null;
    page.app.setCurrentTab('dashboard');
    return page;
  };

  it('registra un corte o una fluctuación con un toque, siempre con la hora actual', () => {
    const { app, state, html, requests } = panel();
    expect(html()).toMatch(/startOutageNow\(\)/);
    expect(html()).toMatch(/recordFluctuationNow\(\)/);
    Object.assign(state, { startIsNow: false, startDate: '2020-01-01', startTime: '03:00' });
    app.startOutageNow();
    expect(Math.abs(Date.now() - new Date(requests[0].body.start))).toBeLessThan(5000);
  });

  it('los botones van entre el pronóstico y la gráfica, con y sin luz', () => {
    [null, { id: 'a', start: new Date(Date.now() - HOUR).toISOString() }].forEach(active => {
      const page = panel(active);
      const at = text => page.html().indexOf(text);
      const button = at(active ? 'Volvió la luz' : 'startOutageNow()');
      expect(at('forecast-tomorrow')).toBeLessThan(button);
      expect(button).toBeLessThan(at('Tiempo sin luz'));
    });
  });

  it('con un corte abierto ofrece "Volvió la luz" y no abrir otro', () => {
    const { html } = panel({ id: 'a', start: new Date(Date.now() - HOUR).toISOString() });
    expect(html()).toMatch(/Volvió la luz/);
    expect(html()).not.toMatch(/startOutageNow|recordFluctuationNow/);
  });
});

describe('registrar', () => {
  it('corte y fluctuación comparten la hora, y el botón dice cuál se va a guardar', () => {
    const { app, state, html } = loadApp();
    expect(html()).toMatch(/Se guarda con la hora actual/);
    state.showStartTime = true;
    app.setTimeHour('startTime', '00');
    app.setTimeMinute('startTime', '05');
    expect(html()).toMatch(/Se fue la luz a las 00:05/);
    expect(html()).toMatch(/Fluctuación a las 00:05/);
    app.useCurrentStartTime();
    app.render();
    expect(html()).toMatch(/Se guarda con la hora actual/);
  });

  it('no deja registrar una hora que no ha llegado', () => {
    const { app, state, requests, toasts } = loadApp();
    Object.assign(state, { startIsNow: false, startDate: '2099-01-01', startTime: '10:00' });
    app.startOutage();
    app.recordFluctuation();
    expect(requests).toHaveLength(0);
    expect(lastToast(toasts)).toMatch(/todavía no ha llegado/);
  });

  const openedMinutesAgo = (page, minutes) => {
    page.state.activeOutage = { id: 'a', start: new Date(Date.now() - minutes * 60000).toISOString() };
    page.app.setCurrentTab('log');
  };

  it('un corte recién abierto por error se descarta de un toque, y solo ese', async () => {
    const page = loadApp();
    const { app, state, html, requests } = page;
    openedMinutesAgo(page, 0.2);
    expect(html()).toMatch(/¿Lo tocaste por error\?/);
    expect(html()).toMatch(/onclick="cancelOutage\(\)"/);
    const pending = app.cancelOutage();
    expect(requests[0]).toMatchObject({ method: 'DELETE', url: '/api/active?id=a' });
    requests[0].ok();
    await pending;
    expect(state.activeOutage).toBeNull();
    expect(state.outages).toHaveLength(0);
  });

  it('la opción desaparece sola a los 30 segundos, sin tocar nada', () => {
    const { app, state, html } = loadApp();
    const timers = [];
    app.setTimeout = (run, ms) => timers.push({ run, ms });
    app.startOutage();
    expect(html()).toMatch(/por error/);
    const { run } = timers.find(t => t.ms >= 30000 && t.ms <= 30500);
    state.openedHere.at -= 30000;
    state.activeOutage.start = new Date(Date.now() - 60000).toISOString();
    run();
    expect(html()).toMatch(/Corte activo/);
    expect(html()).not.toMatch(/por error/);
  });

  it('pasados 30 segundos no se puede descartar: ni se ve, y si se toca justo al final lo dice', async () => {
    const page = loadApp();
    openedMinutesAgo(page, 0.6);
    ['log', 'dashboard'].forEach(tab => {
      page.app.setCurrentTab(tab);
      page.app.render();
      expect(page.html()).not.toMatch(/por error|descartar/i);
    });
    await page.app.cancelOutage();
    expect(page.requests).toHaveLength(0);
    expect(page.state.activeOutage).not.toBeNull();
    expect(lastToast(page.toasts).message || lastToast(page.toasts)).toMatch(/Ya pasaron 30 segundos/);
  });

  it('si se abrió ahora con una hora anterior, los 30 segundos cuentan desde el toque', () => {
    const page = loadApp();
    openedMinutesAgo(page, 3 * 60);
    page.state.openedHere = { id: 'a', at: Date.now() - 20000 };
    page.app.render();
    expect(page.html()).toMatch(/por error/);
  });

  it('si falta el ánimo lo dice junto a las caras, y se quita al elegir una', () => {
    const { app, state, html, requests } = loadApp();
    state.activeOutage = { id: 'a', start: new Date(Date.now() - HOUR).toISOString() };
    app.endOutage();
    expect(requests).toHaveLength(0);
    expect(html()).toMatch(/Falta elegir una cara/);
    app.selectMood(3);
    expect(html()).not.toMatch(/Falta elegir una cara/);
    expect(state.selectedMood).toBe(3);
  });

  it('un corte pasado sin tocar las horas no se guarda como 24 h, ni uno que termina en el futuro', () => {
    const { app, state, requests, toasts } = loadApp();
    state.selectedMood = 3;
    app.saveManualOutage();
    expect(lastToast(toasts)).toMatch(/el regreso debe ser después/);
    Object.assign(state, { manualDate: '2099-01-01', manualEndDate: '2099-01-01', manualStartTime: '10:00', manualEndTime: '12:00' });
    app.saveManualOutage();
    expect(lastToast(toasts)).toMatch(/futuro/);
    expect(requests).toHaveLength(0);
  });

  it('avisa cuando el corte pasado termina al día siguiente', () => {
    const { app, state, html } = loadApp();
    Object.assign(state, { showManualForm: true, manualDate: '2026-06-15', manualEndDate: '2026-06-15', manualStartTime: '22:00', manualEndTime: '03:30' });
    app.render();
    expect(html()).toMatch(/Duró 5h 30m y volvió al día siguiente/);
  });
});

describe('apagones de varios días', () => {
  const blackout = { id: 'ap', type: 'corte', start: '2026-03-07T20:50:00.000Z', end: '2026-03-12T14:30:00.000Z', duration_minutes: 6820, mood: 1, notes: null };

  it('se puede anotar uno que ya pasó, con su fecha de regreso', () => {
    const { app, state, html, requests } = loadApp();
    state.showManualForm = true;
    app.updateAppState('manualDate', '2026-03-07');
    app.updateAppState('manualEndDate', '2026-03-12');
    Object.assign(state, { manualStartTime: '16:50', manualEndTime: '10:30', selectedMood: 1 });
    app.render();
    expect(html()).toMatch(/Duró 113h 40m \(más de 4 días\)/);
    app.saveManualOutage();
    expect(requests[0].body).toMatchObject({ start: blackout.start, end: blackout.end, duration_minutes: 6820 });
  });

  it('editar solo el ánimo no lo recorta', () => {
    const { app, state, requests } = loadApp();
    state.outages = [blackout];
    app.startEditOutage(blackout);
    app.selectEditMood(4);
    app.saveEditOutage();
    expect(requests[0].body).toMatchObject({ start: blackout.start, end: blackout.end, mood: 4 });
  });

  it('se cierra con "Volvió la luz" aunque lleve días abierto', () => {
    const { app, state, html, requests } = loadApp();
    state.activeOutage = { id: 'ap', start: new Date(Date.now() - 100 * HOUR).toISOString() };
    app.setCurrentTab('log');
    expect(html()).toMatch(/Corte activo desde el \d+\/\d+ a las/);
    app.selectMood(1);
    app.endOutage();
    expect(requests[0].body.duration_minutes).toBeCloseTo(6000, 0);
  });

  it('el historial muestra la fecha en que volvió', () => {
    const { app, state, html } = loadApp();
    state.outages = [blackout];
    app.setCurrentTab('history');
    expect(html()).toContain('16:50 – 12/3, 10:30');
  });

  it('la fecha de regreso acompaña a la de salida, sin pisar una posterior', () => {
    const { app, state } = loadApp();
    Object.assign(state, { manualDate: '2026-03-01', manualEndDate: '2026-03-01' });
    app.updateAppState('manualDate', '2026-03-05');
    expect(state.manualEndDate).toBe('2026-03-05');
    app.updateAppState('manualEndDate', '2026-03-09');
    app.updateAppState('manualDate', '2026-03-06');
    expect(state.manualEndDate).toBe('2026-03-09');
  });
});

describe('textos escritos por el usuario', () => {
  const decode = text => text.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

  it.each(["se fue pa' rato", "');robar();//", '"><img src=x onerror=robar()>', '</button><script>robar()</script>', '\\'])(
    'una nota con %s no se ejecuta ni rompe los botones', notes => {
      const { app, state, html } = loadApp();
      const outage = { id: 'a', type: 'corte', start: '2026-12-01T10:00:00.000Z', end: '2026-12-01T12:00:00.000Z', duration_minutes: 120, mood: 3, notes };
      state.outages = [outage];
      app.setCurrentTab('history');
      expect(html()).not.toMatch(/<img|<script/);
      const code = decode(html().match(/aria-label="Editar" onclick="([^"]*)"/)[1]);
      const edited = [];
      new Function('startEditOutage', 'robar', code)(o => edited.push(o), () => { throw new Error('se ejecutó'); });
      expect(edited).toEqual([outage]);
    });
});

describe('historial', () => {
  const event = (id, type) => ({ id, type, start: '2026-06-15T14:00:00.000Z', end: '2026-06-15T19:00:00.000Z', duration_minutes: 300, mood: 3 });

  it('filtra cortes y fluctuaciones', () => {
    const { app, state, html } = loadApp();
    state.outages = [event('c1', 'corte'), event('f1', 'fluctuacion')];
    app.setCurrentTab('history');
    const rows = () => (html().match(/class="hitem/g) || []).length;
    expect(rows()).toBe(2);
    app.setHistoryFilter('fluctuacion');
    expect(rows()).toBe(1);
    app.setHistoryFilter('all');
    expect(rows()).toBe(2);
  });
});

describe('cortes de los vecinos', () => {
  const start = new Date(Date.now() - 30 * HOUR);
  start.setSeconds(0, 0);
  const end = new Date(+start + 5 * HOUR + 53 * 60000);
  const history = { city: 'Cabudare', days: 7, outages: [{ start: start.toISOString(), end: end.toISOString(), zone: 'Norte', same_circuit: true }] };

  async function openNeighbors(answer = history) {
    const page = loadApp();
    page.app.authState.currentUser = user;
    page.app.showNeighborHistory();
    page.requests.find(r => r.url === '/api/community?view=history').ok(answer);
    await settle();
    await settle();
    return page;
  }

  it('muestra la hora exacta en que se fue y volvió, y si se te va a la vez', async () => {
    const { app, html } = await openNeighbors();
    expect(html()).toContain(`${app.formatTime(start)} – ${app.formatTime(end)}`);
    expect(html()).toMatch(/5h 53m/);
    expect(html()).toMatch(/Se te va a la vez/);
    expect(html()).toMatch(/Ayer, /);
    expect(html()).toMatch(/Ningún vecino registró cortes/);
  });

  it('"Anotar" copia esas horas al formulario y, al guardar, ya no se ofrece anotarlo', async () => {
    const { app, state, html, requests } = await openNeighbors();
    app.copyNeighborOutage(history.outages[0].start, history.outages[0].end);
    expect(state.currentTab).toBe('log');
    expect(html()).toMatch(/Duró 5h 53m/);
    app.selectMood(2);
    const pending = app.saveManualOutage();
    const request = requests.find(r => r.method === 'POST');
    expect(request.body).toMatchObject({ start: start.toISOString(), end: end.toISOString(), mood: 2, type: 'corte' });
    request.ok();
    await pending;
    app.showNeighborHistory();
    expect(html()).toMatch(/Se te va a la vez/); // el corte sigue en la lista
    expect(html()).not.toMatch(/copyNeighborOutage/);
  });

  it('sin ciudad pide ponerla en el perfil, y sin conexión ofrece reintentar una sola vez', async () => {
    expect((await openNeighbors({ city: '', days: 7, outages: [] })).html()).toMatch(/Pon tu ciudad en tu perfil/);
    const { app, html, requests } = loadApp();
    app.showNeighborHistory();
    requests.find(r => r.url === '/api/community?view=history').offline();
    await settle();
    await settle();
    expect(html()).toMatch(/Reintentar/);
    expect(requests.filter(r => r.url === '/api/community?view=history')).toHaveLength(1);
  });
});

it('ninguna opción se perdió con el rediseño', () => {
  const { app, state, html } = loadApp();
  const event = (id, type, hours) => ({ id, type, start: '2026-06-15T14:00:00.000Z', end: new Date(Date.parse('2026-06-15T14:00:00.000Z') + hours * HOUR).toISOString(), duration_minutes: hours * 60, mood: 3 });
  Object.assign(state, { outages: [event('c1', 'corte', 5), event('f1', 'fluctuacion', 0)], showManualForm: true, showStartTime: true });
  state._cacheVersion++;
  app.communityState.data = { active: [], todayOutages: [], totals: { total_users: 1, active_now: 0 } };
  let everything = '';
  ['dashboard', 'log', 'predict', 'community', 'history'].forEach(tab => { app.setCurrentTab(tab); everything += html(); });
  state.activeOutage = { id: 'a', start: new Date(Date.now() - HOUR).toISOString() };
  app.setCurrentTab('log');
  everything += html();
  app.startEditOutage(state.outages[0]);
  app.setCurrentTab('history');
  everything += html();
  Object.assign(app.profileState, { isOpen: true, isLoading: false, profileData: { has_telegram: false, stats: { total_cortes: 1, total_mins: 300, total_flucs: 1 } } });
  app.render();
  everything += html();
  ['startOutage()', 'endOutage()', 'recordFluctuation()', 'saveManualOutage()', 'syncEndTimeToNow()', 'saveEditOutage()', 'cancelEdit()', 'requestDeleteConfirmation(', 'startEditOutage(',
    'setForecastDay(', 'refreshCommunity()', 'openProfile()', 'saveProfile()', 'generateTelegramToken()', '/api/export', 'logout()', 'deleteAccount()', 't.me/RestosDeJuventudBot']
    .forEach(option => expect([option, everything.includes(option)]).toEqual([option, true]));
  ['Esta semana', 'Este mes', 'Este año', 'Corte más largo', 'Día con más horas sin luz', 'Hora en que más se va', 'Fluctuaciones', 'Tu ánimo con los cortes', 'Tu semana típica', 'Cambiar contraseña', 'Perfil público', 'Zona']
    .forEach(label => expect([label, everything.includes(label)]).toEqual([label, true]));
});

it('las pestañas con datos no dicen "sin registros" mientras cargan', () => {
  const { app, state, html } = bootApp();
  Object.assign(app.authState, { currentUser: user, isLoading: false });
  state.isLoading = true;
  ['dashboard', 'predict', 'history'].forEach(tab => {
    app.setCurrentTab(tab);
    expect(html()).toMatch(/Cargando tus registros/);
    expect(html()).not.toMatch(/Sin registros|Necesitas al menos/);
  });
});

it('si el navegador rechaza el aviso (Android), lo muestra el service worker y el Panel sigue al día', async () => {
  const { app } = loadApp();
  const shown = [];
  app.navigator.serviceWorker = { ready: Promise.resolve({ showNotification: async (title, { tag }) => { shown.push([title, tag]); } }) };
  app.Notification = function Notification() { throw new TypeError('Illegal constructor'); };
  expect(() => app.showNotification('Riesgo', { body: 'x', tag: 'riesgo-corte' })).not.toThrow();
  await new Promise(resolve => setImmediate(resolve));
  expect(shown).toEqual([['Riesgo', 'riesgo-corte']]);
});

describe('ánimo', () => {
  const engine = require('../../public/prediction.js');
  const corte = (day, mood) => ({ id: `m${day}`, type: 'corte', start: `2026-06-${String(day).padStart(2, '0')}T14:00:00.000Z`, end: `2026-06-${String(day).padStart(2, '0')}T19:00:00.000Z`, duration_minutes: 300, mood });

  it('cuenta los últimos 20 en cualquier orden; si empatan, manda el más reciente', () => {
    const list = Array.from({ length: 25 }, (_, i) => corte(i + 1, i < 5 ? 2 : i % 2 ? 1 : 4));
    expect(engine.getMoodSummary(list)).toEqual({ counts: { 1: 10, 4: 10 }, total: 20, main: 4 });
    expect(engine.getMoodSummary([corte(1, null)])).toBeNull();
  });

  it.each([[[]], [[1]], [[1, 1, 1]], [[1, 2, 3, 4, 6]]])('el anillo se dibuja completo con %j', moods => {
    const { app } = loadApp();
    const html = app.buildMoodGauge(engine.getMoodSummary(moods.map((mood, i) => corte(i + 1, mood))));
    expect(html).not.toMatch(/NaN|undefined| de 100/);
    expect(html.match(/<path/g)).toHaveLength(Math.max(1, new Set(moods).size));
    expect(html).toMatch(moods.length ? /M 28\.00 112\.00[^]* 212\.00 112\.00"/ : /Aún no hay ánimos/);
  });

  it('los cinco, en orden, son los mismos en la web y en Telegram, y cada número guarda el suyo', () => {
    const { app } = loadApp();
    const { MOOD_MAP, STRINGS } = require('../../bot/src/messages.js');
    const labels = ['Arrecho', 'Frustrado', 'Resignado', 'Agotado', 'Triste'];
    expect(app.buildMoodPicker().match(new RegExp(labels.join('|'), 'g'))).toEqual(labels);
    expect(STRINGS.askMood.match(new RegExp(labels.join('|'), 'g'))).toEqual(labels);
    expect(MOOD_MAP).toEqual({ 1: 1, 2: 3, 3: 4, 4: 6, 5: 2 }); // Triste sigue siendo 2 en la base
  });

  it('un corte viejo marcado "Feliz" se ve en el historial, no cuenta en el arco y no se puede elegir', () => {
    const { app, state, html } = loadApp();
    const old = corte(1, 5);
    expect(engine.getMoodSummary([old])).toBeNull();
    expect(engine.getMoodSummary([old, corte(2, 6)])).toEqual({ counts: { 6: 1 }, total: 1, main: 6 });
    state.outages = [old];
    state._cacheVersion++;
    app.setCurrentTab('history');
    expect(html()).toContain('title="Feliz"');
    expect(app.buildMoodPicker()).not.toContain('Feliz');
  });
});

it('en la web el único aviso de riesgo es el de las 9, una vez al día aunque quede abierta', () => {
  const { app, state } = loadApp();
  const midnight = Date.parse('2026-12-20T04:00:00Z');
  let clock = midnight;
  app.Date = class extends Date { constructor(...args) { super(...(args.length ? args : [clock])); } static now() { return clock; } };
  const shown = [];
  app.Notification = function Notification(title) { shown.push([new Date(clock).toISOString().slice(5, 16), title]); };
  app.Notification.permission = 'granted';
  state.outages = Array.from({ length: 28 }, (_, i) => {
    const start = midnight - (i + 1) * 86400000 + 14 * 3600000;
    return { id: `n${i}`, type: 'corte', start: new Date(start).toISOString(), end: new Date(start + 6 * 3600000).toISOString(), duration_minutes: 360 };
  });
  for (; clock < midnight + 2 * 86400000; clock += 30 * 60000) app.checkRiskNotification();
  expect(shown).toEqual([['12-20T13:00', expect.stringMatching(/Buenos días/)], ['12-21T13:00', expect.stringMatching(/Buenos días/)]]);
});
