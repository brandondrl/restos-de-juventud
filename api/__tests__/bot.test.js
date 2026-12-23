// Bot de punta a punta: KV en memoria y fetch simulado (Telegram + API de la app).
const { handleUpdate, COMMANDS } = require('../../bot/src/commands.js');
const { handleCron } = require('../../bot/src/cron.js');
const { STRINGS } = require('../../bot/src/messages.js');

const T0 = new Date('2026-12-23T18:00:00Z'); // 14:00 VET
const MINUTE = 60000;
const token = `x.${Buffer.from(JSON.stringify({ exp: T0 / 1000 + 90 * 86400 })).toString('base64')}.x`;

let env, state, sent;

function fakeKv(initial = {}) {
  const data = new Map(Object.entries(initial));
  return { data, get: async k => data.get(k) ?? null, put: jest.fn(async (k, v) => { data.set(k, v); }), delete: async k => { data.delete(k); } };
}

const reply = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

async function fakeFetch(url, options = {}) {
  const { pathname, search } = new URL(url);
  const method = options.method || 'GET';
  const body = options.body ? JSON.parse(options.body) : null;
  state.calls.push(`${method} ${pathname}${search}`);
  if (url.startsWith('https://api.telegram.org')) {
    if (pathname.endsWith('/sendMessage')) sent.push(body);
    return reply({ ok: true });
  }
  switch (`${method} ${pathname}`) {
    case 'GET /api/active': return reply(state.active);
    case 'POST /api/active': state.active = body; return reply({ ok: true });
    case 'DELETE /api/active': state.active = null; return reply({ ok: true });
    case 'GET /api/outages': return state.outagesError ? reply({}, 500) : reply(state.outages);
    case 'POST /api/outages': state.outages.push(body); return reply({ ok: true });
    case 'POST /api/auth/reset-token':
      return options.headers['x-internal-secret'] === env.ADMIN_SECRET ? reply({ token: 'RESETCODE' }) : reply({}, 403);
    case 'GET /api/active-sessions': return reply(state.activeSessions);
    case 'GET /api/telegram-users': return reply(state.users);
    default: return reply({ ok: true });
  }
}

const say = (text, { type = 'private' } = {}) =>
  handleUpdate(env, { message: { from: { id: 7 }, chat: { id: type === 'private' ? 7 : -100, type }, text } });
const lastText = () => sent[sent.length - 1].text;
const corte = (daysAgo, hourUtc, minutes = 360) => {
  const start = new Date(Date.UTC(2026, 11, 23 - daysAgo, hourUtc));
  return { id: `o${daysAgo}`, start: start.toISOString(), end: new Date(+start + minutes * MINUTE).toISOString(), duration_minutes: minutes, type: 'corte' };
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(T0);
  env = { BOT_TOKEN: 't', BOT_USERNAME: 'Mi_Bot', ADMIN_SECRET: 's', KV: fakeKv({ 'session:7': token }) };
  state = { active: null, outages: [], activeSessions: [], users: [], calls: [] };
  sent = [];
  global.fetch = jest.fn(fakeFetch);
});
afterEach(() => jest.useRealTimers());

describe('registro', () => {
  it('la duración termina en /volvio aunque el ánimo se conteste 40 min después', async () => {
    await say('/corte');
    jest.setSystemTime(+T0 + 360 * MINUTE);
    await say('/volvio');
    expect(lastText()).toBe(STRINGS.askMood);
    jest.setSystemTime(+T0 + 400 * MINUTE);
    await say('4');
    expect(state.outages).toHaveLength(1);
    expect(state.outages[0]).toMatchObject({ duration_minutes: 360, mood: 4, type: 'corte' });
    expect(state.active).toBeNull();
    expect(lastText()).toMatch(/Duración: \*6h\*/);
  });

  it('repetir /volvio conserva la primera hora de regreso', async () => {
    state.active = { id: 'a', start: T0.toISOString() };
    jest.setSystemTime(+T0 + 300 * MINUTE);
    await say('/volvio');
    jest.setSystemTime(+T0 + 330 * MINUTE);
    await say('/volvio');
    await say('3');
    expect(state.outages[0].duration_minutes).toBe(300);
  });

  it('si el corte ya se cerró por la web, contestar el ánimo no lo pisa', async () => {
    state.active = { id: 'a', start: T0.toISOString() };
    await say('/volvio');
    state.active = null;
    await say('3');
    expect(state.outages).toHaveLength(0);
    expect(lastText()).toBe(STRINGS.moodStale);
  });

  it('dos /corte seguidos registran uno solo', async () => {
    await say('/corte');
    await say('/corte');
    expect(state.calls.filter(c => c === 'POST /api/active')).toHaveLength(1);
  });
});

describe('seguridad', () => {
  it.each(['/resetpass', '/resetpass@Mi_Bot', '/start ABC123'])('%s en un grupo no publica enlaces ni canjea códigos', async (text) => {
    await say(text, { type: 'supergroup' });
    expect(state.calls.filter(c => c.includes('/api/'))).toEqual([]);
    expect(lastText()).toMatch(/solo por privado/);
    expect(lastText()).not.toMatch(/reset=/);
  });

  it('/resetpass por privado sí envía el enlace', async () => {
    await say('/resetpass');
    expect(lastText()).toMatch(/reset=RESETCODE/);
  });

  it('sin sesión ningún comando de datos llama a la API', async () => {
    env.KV = fakeKv();
    for (const name of Object.keys(COMMANDS).filter(n => COMMANDS[n].session !== false)) await say(name);
    expect(state.calls.filter(c => c.includes('/api/'))).toEqual([]);
  });

  it('un comando con nombre de propiedad heredada no rompe el bot', async () => {
    await say('constructor');
    expect(lastText()).toBe(STRINGS.unknown);
  });
});

describe('/estado', () => {
  it('a las 5 h estima ~1 h restante (cortes de 6 h), no un promedio de todo el historial', async () => {
    state.outages = Array.from({ length: 10 }, (_, i) => corte(i + 1, 14));
    state.active = { id: 'a', start: new Date(+T0 - 300 * MINUTE).toISOString() };
    await say('/estado');
    expect(lastText()).toMatch(/Llevas \*5h\*/);
    const { caracasTimeStr } = require('../../public/timezone.js');
    expect(lastText()).toContain(`*Suele volver cerca de las ${caracasTimeStr(new Date(+T0 + 60 * MINUTE))}*`);
  });
});

describe('cron', () => {
  const users = [{ telegram_chat_id: '7', push_subscription: null }];
  const historial = Array.from({ length: 28 }, (_, i) => corte(i + 1, 18)); // todos los días 14:00–20:00 VET
  const runAt = async utc => { jest.setSystemTime(new Date(utc)); await handleCron(env, new Date(utc)); };

  it('fuera de los primeros 5 min de la hora no descarga historiales', async () => {
    state.users = users;
    await runAt('2026-12-23T13:05:00Z');
    expect(state.calls).toEqual(['GET /api/active-sessions']);
  });

  it('avisa a las 9:00 VET y no repite', async () => {
    state.users = users;
    state.outages = historial;
    await runAt('2026-12-23T13:00:00Z');
    await runAt('2026-12-23T13:00:30Z');
    expect(sent).toHaveLength(1);
    expect(lastText()).toMatch(/Buenos días/);
  });

  it('no avisa si hoy ya hubo corte', async () => {
    state.users = users;
    state.outages = [...historial, corte(0, 10, 60)];
    await runAt('2026-12-23T13:00:00Z');
    expect(sent).toHaveLength(0);
  });

  it('un usuario con error no deja sin aviso a los demás', async () => {
    const errors = jest.spyOn(console, 'error').mockImplementation(() => {});
    state.users = [{ telegram_chat_id: 'malo' }, ...users];
    state.outages = historial;
    const get = env.KV.get;
    env.KV.get = async key => { if (key === 'session:malo') throw new Error('KV'); return get(key); };
    await runAt('2026-12-23T13:00:00Z');
    expect(sent).toHaveLength(1);
    errors.mockRestore();
  });

  it('cada recordatorio de corte largo sale una vez y sin escrituras de más en KV', async () => {
    state.activeSessions = [{ telegram_chat_id: '7', outage_id: 'a', start_time: new Date(+T0 - 121 * MINUTE).toISOString() }];
    for (let i = 0; i < 6; i++) await runAt(new Date(+T0 + (i * 5 + 5) * MINUTE).toISOString());
    expect(sent).toHaveLength(1);
    expect(env.KV.put).toHaveBeenCalledTimes(1);
  });
});
