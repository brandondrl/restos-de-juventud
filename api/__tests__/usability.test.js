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

  it('un corte iniciado por error se descarta, tras confirmar, y solo ese', async () => {
    const { app, state, html, requests } = loadApp();
    state.activeOutage = { id: 'a', start: new Date(Date.now() - HOUR).toISOString() };
    app.setCurrentTab('log');
    expect(html()).toMatch(/Fue un error: descartar este corte/);
    state.confirmCancelOutage = true;
    app.render();
    expect(html()).toMatch(/No quedará en tu historial/);
    const pending = app.cancelOutage();
    expect(requests[0]).toMatchObject({ method: 'DELETE', url: '/api/active?id=a' });
    requests[0].ok();
    await pending;
    expect(state.activeOutage).toBeNull();
    expect(state.outages).toHaveLength(0);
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
    expect(lastToast(toasts)).toMatch(/Pon la hora en que se fue/);
    Object.assign(state, { manualDate: '2099-01-01', manualStartTime: '10:00', manualEndTime: '12:00' });
    app.saveManualOutage();
    expect(lastToast(toasts)).toMatch(/futuro/);
    expect(requests).toHaveLength(0);
  });

  it('avisa cuando el corte pasado termina al día siguiente', () => {
    const { app, state, html } = loadApp();
    Object.assign(state, { showManualForm: true, manualDate: '2026-06-15', manualStartTime: '22:00', manualEndTime: '03:30' });
    app.render();
    expect(html()).toMatch(/Duró 5h 30m y terminó al día siguiente/);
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

  it('"Anotar" copia esas horas al formulario y, al guardar, queda marcado como registrado', async () => {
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
    expect(html()).toMatch(/Ya lo tienes/);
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
