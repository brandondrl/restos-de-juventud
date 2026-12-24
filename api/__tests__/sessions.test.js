// Cambiar la contraseña cierra las sesiones abiertas. Con los módulos reales y una tabla users en memoria.
jest.mock('../_db');
const bcrypt = require('bcryptjs');
const { mockSql } = require('../_db');
const { signToken } = require('../_auth');
const auth = require('../auth');
const profile = require('../profile');
const outages = require('../outages');

const ORIGINAL_ENV = process.env;
let user;
let botCalls;

beforeEach(async () => {
  process.env = { ...ORIGINAL_ENV, JWT_SECRET: 'secreto', ADMIN_SECRET: 'interno', BOT_URL: 'https://bot.test', WEBHOOK_SECRET: 'w' };
  user = { id: 'u1', username: 'ana', password_hash: await bcrypt.hash('vieja123', 4), session_version: 0, telegram_chat_id: '7', city: '', zone: '', is_public: true };
  botCalls = [];
  global.fetch = jest.fn(async (url, { body }) => { botCalls.push([new URL(url).pathname, JSON.parse(body)]); return { ok: true, status: 200 }; });
  mockSql.mockReset();
  mockSql.mockImplementation(async (parts, ...values) => {
    const text = parts.join('?').replace(/\s+/g, ' ').trim();
    // Las escrituras que exigen la versión o el código no encuentran la fila si ya cambiaron.
    const asked = (text.match(/session_version = \?(?!.*session_version = \?)/) && text.startsWith('UPDATE')) ? values.filter(Number.isInteger).pop() : undefined;
    if (asked !== undefined && asked !== user.session_version) return [];
    if (/^UPDATE users SET password_hash/.test(text)) {
      expect(text).toMatch(/reset_token = NULL.*telegram_link_token = NULL/);
      Object.assign(user, { password_hash: values[0], session_version: user.session_version + 1 });
    } else if (/^UPDATE users SET telegram_chat_id = NULL/.test(text)) user.telegram_chat_id = null;
    return /outages/.test(text) ? [] : [{ ...user }];
  });
  ['log', 'warn'].forEach(level => jest.spyOn(console, level).mockImplementation(() => {}));
});
afterEach(() => { process.env = ORIGINAL_ENV; delete global.fetch; jest.restoreAllMocks(); });

async function call(handler, token, req = {}) {
  const res = { statusCode: 200, headers: {} };
  res.status = code => { res.statusCode = code; return res; };
  res.setHeader = (name, value) => { res.headers[name] = value; };
  res.json = res.end = body => { res.body = body; return res; };
  await handler({ method: 'GET', query: {}, headers: token ? { cookie: `auth=${token}` } : {}, ...req }, res);
  return res;
}
const works = async token => (await call(outages, token)).statusCode === 200;
const cookieOf = res => res.headers['Set-Cookie'].match(/auth=([^;]+)/)[1];
const change = (token, currentPassword = 'vieja123') =>
  call(profile, token, { method: 'PUT', body: { city: '', zone: '', currentPassword, newPassword: 'nueva123' } });

it('las sesiones que ya existían (sin número de versión) siguen valiendo al publicar', async () => {
  expect(await works(signToken({ id: 'u1', username: 'ana' }))).toBe(true);
});

it('desde el perfil: sigue este dispositivo; los demás, los antiguos y Telegram quedan fuera', async () => {
  const [mine, other, old, telegram] = [{ v: 0 }, { v: 0, n: 1 }, {}, { v: 0, n: 2 }].map(extra => signToken({ id: 'u1', username: 'ana', ...extra }));
  const res = await change(mine);
  expect(res.body).toMatchObject({ ok: true, telegramClosed: true });
  expect(await works(cookieOf(res))).toBe(true);
  for (const token of [mine, other, old, telegram]) expect(await works(token)).toBe(false);
  expect(user.telegram_chat_id).toBeNull();
  expect(botCalls).toEqual([['/invalidate', { chat_id: '7' }]]);
});

it('una sesión cerrada tampoco se puede renovar, ni desde el bot', async () => {
  const token = signToken({ id: 'u1', username: 'ana', v: 0 });
  await change(token);
  const refresh = headers => call(auth, null, { method: 'POST', query: { action: 'refresh' }, headers });
  expect((await refresh({ authorization: `Bearer ${token}` })).statusCode).toBe(401);
  expect((await refresh({ cookie: `auth=${token}` })).statusCode).toBe(401);
});

it('una sesión que se renueva justo mientras cambia la contraseña no recibe la versión nueva', async () => {
  const real = mockSql.getMockImplementation();
  mockSql.mockImplementation(async (parts, ...values) => {
    const text = parts.join('?');
    if (!/SELECT id, username, session_version/.test(text)) return real(parts, ...values);
    user.session_version += 1; // el cambio entra entre la comprobación y la renovación
    return /AND session_version = \?/.test(text) && values[1] !== user.session_version ? [] : [{ ...user }];
  });
  const res = await call(auth, signToken({ id: 'u1', username: 'ana', v: 0 }), { method: 'POST', query: { action: 'refresh' } });
  expect([res.statusCode, res.headers['Set-Cookie']]).toEqual([401, undefined]);
});

describe('la contraseña cambia mientras una sesión vieja hace otra cosa', () => {
  const bump = () => { // el cambio entra después de comprobar la sesión y antes de escribir
    const real = mockSql.getMockImplementation();
    mockSql.mockImplementation(async (parts, ...values) => {
      if (/^\s*UPDATE/.test(parts.join('?')) && !/SET city|is_public/.test(parts.join('?'))) user.session_version += 1;
      return real(parts, ...values);
    });
  };
  const old = () => signToken({ id: 'u1', username: 'ana', v: 0 });

  it('no puede cambiarla otra vez ni recibir una sesión nueva', async () => {
    bump();
    const res = await change(old());
    expect([res.statusCode, res.headers['Set-Cookie']]).toEqual([401, undefined]);
  });
  it('no recibe un código para vincular Telegram', async () => {
    bump();
    const res = await call(auth, old(), { method: 'POST', query: { action: 'telegram-token' }, body: { password: 'vieja123' } });
    expect([res.statusCode, res.body.token]).toEqual([401, undefined]);
  });
  it('no recibe un código para recuperar la cuenta', async () => {
    bump();
    const res = await call(auth, null, { method: 'POST', query: { action: 'reset-token' }, headers: { cookie: `auth=${old()}`, 'x-internal-secret': 'interno' } });
    expect([res.statusCode, res.body.token]).toEqual([401, undefined]);
  });
});

it('si la contraseña actual es incorrecta no se cierra nada', async () => {
  const token = signToken({ id: 'u1', username: 'ana', v: 0 });
  expect((await change(token, 'mala')).statusCode).toBe(400);
  expect(await works(token)).toBe(true);
  expect(user.telegram_chat_id).toBe('7');
});

it('que el bot no responda no impide el cambio: su sesión ya no vale', async () => {
  global.fetch = jest.fn().mockRejectedValue(new Error('caído'));
  const res = await change(signToken({ id: 'u1', username: 'ana', v: 0 }));
  expect(res.body).toMatchObject({ ok: true, telegramClosed: true });
});

it('recuperarla por el enlace cierra las webs y conserva el Telegram vinculado', async () => {
  const web = signToken({ id: 'u1', username: 'ana', v: 0 });
  const res = await call(auth, null, { method: 'POST', query: { action: 'reset-password' }, body: { token: 'codigo', password: 'nueva123' } });
  expect(res.body).toEqual({ ok: true });
  expect(await works(web)).toBe(false);
  expect(user.telegram_chat_id).toBe('7');
  const [[path, { chat_id: chatId, token }]] = botCalls;
  expect([path, chatId]).toEqual(['/session', '7']);
  expect(await works(token)).toBe(true);
});

it('un fallo de la base no se toma por sesión cerrada', async () => {
  mockSql.mockRejectedValue(new Error('base caída'));
  await expect(call(outages, signToken({ id: 'u1', v: 0 }))).rejects.toThrow('base caída');
});

describe('la web que cambia la contraseña', () => {
  const { loadApp, settle } = require('../__mocks__/web-app');
  const open = async () => {
    const page = loadApp();
    await settle(); // termina la carga inicial
    page.app.showData({ user: { id: 'u1', username: 'ana' }, outages: [], activeOutage: null, syncedAt: Date.now() });
    page.requests.length = 0;
    Object.assign(page.app.profileState, { currentPassword: 'vieja123', newPassword: 'nueva123', profileData: { has_telegram: true, stats: {} } });
    return page;
  };
  const changed = { ok: true, expiresAt: new Date(Date.now() + 1e9).toISOString(), telegramClosed: true };

  it.each(['antes', 'después'])('no se cierra si una actualización pedida con la sesión vieja se rechaza %s de guardar', async order => {
    const { app, requests } = await open();
    app.syncFromServer();
    const old = requests.splice(0);
    const saving = app.saveProfile();
    const [put] = requests.splice(0);
    if (order === 'antes') { old.forEach(r => r.fail(401)); await settle(); }
    put.ok(changed);
    await saving;
    if (order === 'después') old.forEach(r => r.fail(401));
    await new Promise(resolve => setTimeout(resolve, 150));
    expect(app.authState.currentUser?.username).toBe('ana');
    expect(requests.map(r => r.url)).toEqual(['/api/auth/me', '/api/outages', '/api/active']); // lo pide otra vez
    requests.splice(0).forEach(r => r.fail(401)); // y si la nueva tampoco vale, se cierra
    await settle();
    expect(app.authState.currentUser).toBeNull();
  });

  it('en otro dispositivo sí se cierra', async () => {
    const { app, requests } = await open();
    app.syncFromServer();
    requests.splice(0).forEach(r => r.fail(401));
    await settle();
    expect(app.authState.currentUser).toBeNull();
  });
});
