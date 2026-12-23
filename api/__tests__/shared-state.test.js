// Estado compartido web ↔ bot: la app web real, el bot real y la API real sobre una misma base en memoria.
jest.mock('../_db');
jest.mock('../_auth');

const { mockSql } = require('../_db');
const { __setMockUser } = require('../_auth');
const { createDb } = require('../__mocks__/memory-db');
const { bootApp } = require('../__mocks__/web-app');
const { handleUpdate } = require('../../bot/src/commands.js');
const { STRINGS } = require('../../bot/src/messages.js');

const USER = { id: 'u1', username: 'ana', city: '', zone: '', is_public: true };
const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const session = `x.${Buffer.from(JSON.stringify({ exp: Date.now() / 1000 + 90 * 86400 })).toString('base64')}.x`;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

let db, env, sent, broken;

// Llega a los handlers de api/ tal como en producción.
async function callApi(method, url, body) {
  const { pathname, searchParams } = new URL(url, 'https://app');
  if (broken) return { ok: false, status: 500, json: async () => ({ error: 'x' }) };
  if (pathname === '/api/auth/me') return { ok: true, status: 200, json: async () => USER };
  const [, , name, id] = pathname.split('/');
  if (!['outages', 'active'].includes(name)) return { ok: true, status: 200, json: async () => ({}) };
  let status = 200;
  let data = null;
  const res = { status(code) { status = code; return res; }, json(value) { data = value; return res; }, end() { return res; }, setHeader() {} };
  __setMockUser(USER);
  await require(`../${name}`)({ method, headers: {}, body: body || {}, query: { ...Object.fromEntries(searchParams), ...(id ? { id } : {}) } }, res);
  return { ok: status < 400, status, json: async () => JSON.parse(JSON.stringify(data)) };
}

function openWeb(options) {
  const page = bootApp(options);
  page.offline = false;
  page.loseNextReply = false;
  const pending = page.requests.splice(0);
  const send = async (url, { method = 'GET', body } = {}) => {
    if (page.offline) throw new TypeError('Failed to fetch');
    const reply = await callApi(method, url, body && JSON.parse(body));
    if (method !== 'GET' && page.loseNextReply) { page.loseNextReply = false; throw new TypeError('Failed to fetch'); }
    return reply;
  };
  page.app.fetch = send;
  return Promise.all(pending.map(async r => r.ok(await (await send(r.url)).json()))).then(() => wait(20)).then(() => page);
}
const refresh = page => page.app.syncFromServer();
const closeFromWeb = (page, mood = 3) => { page.state.selectedMood = mood; return page.app.endOutage(); };

const discard = page => { page.state.openedHere = { id: page.state.activeOutage.id, at: Date.now() }; return page.app.cancelOutage(); };

const bot = text => handleUpdate(env, { message: { from: { id: 7 }, chat: { id: 7, type: 'private' }, text } });
const lastText = () => sent[sent.length - 1];
const saved = () => [...db.outages.values()];
const opened = () => db.open.get('u1') || null;
const openedHoursAgo = hours => db.open.set('u1', { outage_id: 'previo', start_time: new Date(Date.now() - hours * HOUR).toISOString() });
const forgetDuplicates = () => [...env.KV.data.keys()].filter(k => k.startsWith('dedup')).forEach(k => env.KV.data.delete(k)); // pasan 90 s

beforeEach(() => {
  db = createDb();
  mockSql.mockImplementation(db.sql);
  broken = false;
  sent = [];
  const data = new Map([['session:7', session]]);
  env = { BOT_TOKEN: 't', BOT_USERNAME: 'Mi_Bot', ADMIN_SECRET: 's', KV: { data, get: async k => data.get(k) ?? null, put: async (k, v) => { data.set(k, v); }, delete: async k => { data.delete(k); } } };
  global.fetch = async (url, { method = 'GET', body } = {}) => {
    if (url.startsWith('https://api.telegram.org')) {
      if (url.includes('/sendMessage')) sent.push(JSON.parse(body).text);
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return callApi(method, url, body && JSON.parse(body));
  };
});

describe('abrir: solo un corte a la vez', () => {
  it('abierto en la web → el bot no abre otro y dice desde cuándo', async () => {
    const web = await openWeb();
    await web.app.startOutage();
    const first = opened();
    await bot('/corte');
    expect(opened()).toEqual(first);
    expect(lastText()).toBe(STRINGS.outageAlreadyActive(web.app.caracasTimeStr(new Date(first.start_time))));
  });

  it('abierto en el bot → la web lo muestra al abrirse', async () => {
    await bot('/corte');
    const web = await openWeb();
    expect(web.state.activeOutage).toEqual({ id: opened().outage_id, start: opened().start_time });
    expect(web.html()).toMatch(/Sin luz/);
  });

  it('abierto en el bot con la web desactualizada → la web no abre otro y pasa a mostrar el del bot', async () => {
    const web = await openWeb();
    await bot('/corte');
    const first = opened();
    await web.app.startOutage();
    await wait(20);
    expect(opened()).toEqual(first);
    expect(web.state.activeOutage.id).toBe(first.outage_id);
    expect(web.toasts[0]).toMatch(/Ya tenías un corte abierto/);
  });

  it('los dos en el mismo instante → queda uno solo, el mismo para ambos', async () => {
    const web = await openWeb();
    await Promise.all([web.app.startOutage(), bot('/corte')]);
    await refresh(web);
    expect(db.open.size).toBe(1);
    expect(web.state.activeOutage.id).toBe(opened().outage_id);
  });

  it('no se abre un corte a una hora que ya cubre otro guardado', async () => {
    const web = await openWeb();
    openedHoursAgo(5);
    await refresh(web);
    await closeFromWeb(web);
    const twoHoursAgo = new Date(Date.now() - 2 * HOUR);
    Object.assign(web.state, { startIsNow: false, startDate: web.app.caracasDateStr(twoHoursAgo), startTime: web.app.caracasTimeStr(twoHoursAgo) });
    await web.app.startOutage();
    expect(opened()).toBeNull();
    expect(web.toasts.pop()).toMatch(/Ya tienes un corte registrado en ese horario/);
  });
});

describe('cerrar: gana el primero', () => {
  it('abierto en el bot, cerrado en la web → el bot ya no tiene nada que cerrar', async () => {
    openedHoursAgo(5);
    const web = await openWeb();
    await closeFromWeb(web, 2);
    await bot('/volvio');
    expect(lastText()).toBe(STRINGS.noActiveOutage);
    await bot('/estado');
    expect(lastText()).toBe(STRINGS.statusOff);
    expect(saved()).toHaveLength(1);
  });

  it('cerrado en el bot con la web desactualizada → la web no cambia la hora, el ánimo ni la duración', async () => {
    openedHoursAgo(5);
    const web = await openWeb();
    await bot('/volvio');
    await bot('4');
    const [first] = saved();
    await closeFromWeb(web, 1);
    await wait(20);
    expect(saved()).toEqual([first]);
    expect(first).toMatchObject({ mood: 4 });
    expect(web.state.activeOutage).toBeNull();
    expect(web.state.outages[0]).toMatchObject({ id: 'previo', mood: 4 });
    expect(web.toasts[0]).toMatch(/ya estaba cerrado/);
  });

  it('/volvio en el bot, y antes de contestar el ánimo se cierra en la web → el bot no lo pisa', async () => {
    openedHoursAgo(5);
    const web = await openWeb();
    await bot('/volvio');
    await closeFromWeb(web, 2);
    const [first] = saved();
    await bot('5');
    expect(lastText()).toBe(STRINGS.moodStale);
    expect(saved()).toEqual([first]);
  });

  it('contestar el ánimo tarde no toca un corte nuevo abierto en la web', async () => {
    openedHoursAgo(5);
    const web = await openWeb();
    await bot('/volvio');
    await closeFromWeb(web);
    await web.app.startOutage();
    const second = opened();
    await bot('5');
    expect(opened()).toEqual(second);
    expect(saved()).toHaveLength(1);
  });

  it('los dos en el mismo instante → un solo registro y ningún corte abierto', async () => {
    openedHoursAgo(5);
    const web = await openWeb();
    await bot('/volvio');
    await Promise.all([closeFromWeb(web, 2), bot('5')]);
    expect(saved()).toHaveLength(1);
    expect(opened()).toBeNull();
    await refresh(web);
    expect(web.state.outages[0].mood).toBe(saved()[0].mood);
  });

  it('un corte descartado por error en la web no se puede cerrar después desde el bot', async () => {
    openedHoursAgo(1);
    const web = await openWeb();
    await bot('/volvio');
    await discard(web);
    await bot('3');
    expect(lastText()).toBe(STRINGS.moodStale);
    expect(saved()).toEqual([]);
    expect(opened()).toBeNull();
  });

  it('un corte descartado en un teléfono no se guarda al cerrarlo desde otro con la pantalla vieja', async () => {
    openedHoursAgo(1);
    const [phone, tablet] = [await openWeb(), await openWeb()];
    await discard(phone);
    await closeFromWeb(tablet);
    await wait(20);
    expect(saved()).toEqual([]);
    expect(tablet.state.activeOutage).toBeNull();
  });

  it('descartar con la pantalla vieja no borra un corte nuevo abierto en el bot', async () => {
    openedHoursAgo(5);
    const web = await openWeb();
    await bot('/volvio');
    await bot('3');
    await bot('/corte');
    const second = opened();
    await discard(web);
    expect(opened()).toEqual(second);
    await wait(20);
    expect(web.state.activeOutage.id).toBe(second.outage_id);
  });
});

describe('fluctuaciones y cortes pasados', () => {
  it('con un corte abierto, ni la web ni el bot guardan fluctuaciones (tampoco con la web desactualizada)', async () => {
    const web = await openWeb();
    await bot('/corte');
    await bot('/fluctuacion');
    expect(lastText()).toBe(STRINGS.fluctuationDuringOutage);
    await web.app.recordFluctuation();
    await wait(20);
    expect(saved()).toEqual([]);
    expect(web.state.activeOutage).not.toBeNull();
  });

  it('una fluctuación del bot aparece en la web con la misma hora', async () => {
    const web = await openWeb();
    await bot('/fluctuacion');
    await refresh(web);
    expect(web.state.outages).toEqual([expect.objectContaining({ type: 'fluctuacion', start: saved()[0].start_time })]);
  });

  const addPast = async (web, hoursAgo, hours) => {
    const start = new Date(Date.now() - hoursAgo * HOUR);
    Object.assign(web.state, {
      manualDate: web.app.caracasDateStr(start), manualStartTime: web.app.caracasTimeStr(start),
      manualEndDate: web.app.caracasDateStr(new Date(+start + hours * HOUR)), manualEndTime: web.app.caracasTimeStr(new Date(+start + hours * HOUR)), selectedMood: 3,
    });
    await web.app.saveManualOutage();
    await wait(20);
  };

  it('un corte pasado no se guarda si se cruza con otro ya registrado, y sí en otro horario', async () => {
    openedHoursAgo(5);
    const web = await openWeb();
    await closeFromWeb(web);
    await addPast(web, 4, 2);
    expect(saved()).toHaveLength(1);
    expect(web.toasts.pop()).toMatch(/Ya tienes un corte registrado en ese horario/);
    await addPast(web, 14, 3);
    expect(saved()).toHaveLength(2);
  });

  it('un corte pasado no se guarda si se cruza con el que está abierto en el bot', async () => {
    const web = await openWeb();
    openedHoursAgo(3);
    await addPast(web, 4, 2);
    expect(saved()).toEqual([]);
  });

  it('editar el ánimo o la nota de un corte siempre se puede', async () => {
    openedHoursAgo(5);
    const web = await openWeb();
    await closeFromWeb(web);
    const [record] = saved();
    db.outages.set('cruzado', { ...record, id: 'cruzado' }); // registros viejos que ya se cruzaban
    const reply = await callApi('POST', '/api/outages', { id: record.id, start: record.start_time, end: record.end_time, type: 'corte', mood: 5, notes: 'hola' });
    expect(reply.status).toBe(200);
    expect(db.outages.get(record.id)).toMatchObject({ mood: 5, notes: 'hola' });
  });
});

describe('fallos de red', () => {
  it('se guardó pero se perdió la respuesta → reintentar no duplica ni cambia la hora', async () => {
    const web = await openWeb();
    web.loseNextReply = true;
    await web.app.startOutage();
    expect(web.state.activeOutage).toBeNull(); // la web cree que falló
    const first = opened();
    await web.app.startOutage();
    await wait(20);
    expect(opened()).toEqual(first);
    expect(web.state.activeOutage.id).toBe(first.outage_id);

    db.open.set('u1', { ...first, start_time: new Date(Date.now() - 5 * HOUR).toISOString() });
    await refresh(web);
    web.loseNextReply = true;
    await closeFromWeb(web, 2);
    const [closed] = saved();
    await closeFromWeb(web, 5);
    await wait(20);
    expect(saved()).toEqual([closed]);
    expect(web.state.activeOutage).toBeNull();
  });

  it('si la API falla, el bot nunca dice que hay luz ni que no hay corte, y deja reintentar', async () => {
    openedHoursAgo(2);
    broken = true;
    for (const command of ['/estado', '/volvio', '/corte', '/fluctuacion', '/hoy']) await bot(command);
    expect(sent).toEqual(Array(5).fill(STRINGS.error));
    broken = false;
    await bot('/volvio');
    expect(lastText()).toBe(STRINGS.askMood);
  });
});

it('después de una mezcla de acciones, web y bot cuentan lo mismo', async () => {
  const web = await openWeb();
  await bot('/fluctuacion');
  await bot('/corte');
  db.open.get('u1').start_time = new Date(Date.now() - 30 * MINUTE).toISOString();
  await refresh(web);
  await closeFromWeb(web);
  forgetDuplicates();
  await bot('/hoy');
  const today = web.app.caracasDateStr(new Date());
  const cortes = web.state.outages.filter(o => o.type === 'corte' && web.app.caracasDateStr(new Date(o.start)) === today);
  const flucs = web.state.outages.filter(o => o.type === 'fluctuacion');
  expect(lastText()).toMatch(new RegExp(`Cortes: \\*${cortes.length}\\*`));
  expect(lastText()).toMatch(new RegExp(`Fluctuaciones: \\*${flucs.length}\\*`));
});

describe('seguridad de la sesión', () => {
  it('lo pedido antes de cerrar sesión no reaparece, ni se guarda en el teléfono, al llegar tarde', async () => {
    openedHoursAgo(2);
    const web = await openWeb();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    const direct = web.app.fetch;
    web.app.fetch = async (url, options) => { if (!options?.method) await gate; return direct(url, options); };
    const syncing = refresh(web);
    web.app.authState.loginForm.password = 'secreta';
    Object.assign(web.state, { endNotes: 'privada' });
    await web.app.logout();
    release();
    await syncing;
    expect(web.app.authState.currentUser).toBeNull();
    expect(web.state).toMatchObject({ outages: [], activeOutage: null, endNotes: '' });
    expect(web.app.authState.loginForm.password).toBe('');
    expect(web.storage.getItem('rdj_snapshot_v1')).toBeNull();
  });

  it('una cuenta borrada en otro lado cierra la sesión: no pasa por "sin conexión"', async () => {
    const web = await openWeb();
    web.app.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
    await refresh(web);
    expect(web.app.authState.currentUser).toBeNull();
    expect(web.storage.getItem('rdj_snapshot_v1')).toBeNull();
  });
});
