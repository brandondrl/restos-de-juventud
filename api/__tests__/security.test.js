// Controles OWASP que no dependen de un endpoint concreto. Usa los módulos reales (_auth, _config),
// no los mocks: un mock ocultaba que /api/auth/refresh respondía 401 siempre al bot.
jest.mock('../_db');

const fs = require('fs');
const path = require('path');
const { mockSql } = require('../_db');
const { signToken } = require('../_auth');
const { isInternalRequest, randomCode } = require('../_security');
const { validateOutage, validatePassword, validateEventStart } = require('../_validation');
const jwt = require('jsonwebtoken');
const auth = require('../auth');
const outages = require('../outages');
const exportCsv = require('../export');
const telegramUsers = require('../telegram-users');

const ORIGINAL_ENV = process.env;

function mockRes() {
  const res = { statusCode: 200, headers: {}, sent: 0 };
  res.status = code => { res.statusCode = code; return res; };
  res.setHeader = (name, value) => {
    if (res.sent) throw new Error('ERR_HTTP_HEADERS_SENT'); // como Node de verdad
    res.headers[name] = value;
  };
  res.json = res.send = res.end = body => { res.sent++; res.body = body; return res; };
  return res;
}

async function call(handler, req) {
  const res = mockRes();
  await handler({ method: 'GET', query: {}, headers: {}, body: undefined, ...req }, res);
  expect(res.sent).toBe(1); // exactamente una respuesta
  return res;
}

// Toda petición con sesión consulta primero su versión; el resto de las consultas devuelve `rows`.
const answer = rows => mockSql.mockImplementation(async parts => (/^SELECT session_version/.test(parts.join('?')) ? [{ session_version: 0 }] : rows));

const cookie = user => ({ cookie: `auth=${signToken(user)}` });

beforeEach(() => {
  process.env = { ...ORIGINAL_ENV, JWT_SECRET: 'secreto-de-prueba', ADMIN_SECRET: 'interno' };
  mockSql.mockReset();
  answer([]);
  jest.spyOn(console, 'log').mockImplementation(() => {});
  jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => { process.env = ORIGINAL_ENV; jest.restoreAllMocks(); });

const insertedOutage = () => mockSql.mock.calls.find(([parts]) => /INSERT INTO outages/.test(parts.join('?')));

describe('A01 control de acceso', () => {
  it('telegram-users: sin ADMIN_SECRET configurado responde 403 (antes entregaba la lista)', async () => {
    delete process.env.ADMIN_SECRET;
    expect((await call(telegramUsers, {})).statusCode).toBe(403);
    expect((await call(telegramUsers, { headers: { 'x-internal-secret': 'undefined' } })).statusCode).toBe(403);
    expect(mockSql).not.toHaveBeenCalled();
  });

  it('isInternalRequest solo acepta el secreto exacto', () => {
    const check = value => isInternalRequest({ headers: { 'x-internal-secret': value } });
    expect([check('interno'), check('interno '), check(''), check(undefined), check(['interno'])]).toEqual([true, false, false, false, false]);
  });

  it('el upsert de un corte solo puede tocar filas del mismo usuario', async () => {
    await call(outages, { method: 'POST', headers: cookie({ id: 'u1' }), body: { id: 'a', start: '2026-01-01T00:00:00Z' } });
    expect(insertedOutage()[0].join('?')).toMatch(/WHERE outages\.user_id = EXCLUDED\.user_id/);
  });

  it('nadie puede registrarse con el nombre del administrador', async () => {
    const res = await call(auth, { method: 'POST', query: { action: 'register' }, body: { username: 'Brandon', password: '123456' } });
    expect(res.statusCode).toBe(409);
  });
});

describe('A02/A07 sesiones y códigos', () => {
  it('refresh funciona con Bearer (bot) y con cookie (web)', async () => {
    answer([{ id: 'u1', username: 'ana', session_version: 0 }]);
    const bearer = { authorization: `Bearer ${signToken({ id: 'u1' })}` };
    for (const headers of [bearer, cookie({ id: 'u1' })]) {
      const res = await call(auth, { method: 'POST', query: { action: 'refresh' }, headers });
      expect(res.statusCode).toBe(200);
      expect(jwt.verify(res.body.token, 'secreto-de-prueba')).toMatchObject({ id: 'u1', username: 'ana' });
    }
  });

  it('refresh no renueva la sesión de una cuenta borrada', async () => {
    mockSql.mockResolvedValue([]);
    const res = await call(auth, { method: 'POST', query: { action: 'refresh' }, headers: cookie({ id: 'borrada' }) });
    expect(res.statusCode).toBe(401);
  });

  it('rechaza tokens sin firma o firmados con otra clave', async () => {
    const forged = [jwt.sign({ id: 'u1' }, null, { algorithm: 'none' }), jwt.sign({ id: 'u1' }, 'otra')];
    for (const token of forged) {
      expect((await call(auth, { query: { action: 'me' }, headers: { cookie: `auth=${token}` } })).statusCode).toBe(401);
    }
  });

  it('los códigos no usan Math.random', () => {
    const spy = jest.spyOn(Math, 'random');
    const codes = new Set(Array.from({ length: 500 }, () => randomCode(12)));
    expect(spy).not.toHaveBeenCalled();
    expect(codes.size).toBe(500);
    expect([...codes].every(code => /^[A-HJKMNP-Z2-9]{12}$/.test(code))).toBe(true);
  });

  it('entrar con una cuenta propia no reinicia el límite de fallos de la IP', async () => {
    const hash = await require('bcryptjs').hash('correcta', 4);
    const login = password => {
      mockSql.mockResolvedValueOnce([{ id: 'u1', username: 'ana', password_hash: hash }]);
      return call(auth, { method: 'POST', query: { action: 'login' }, headers: { 'x-forwarded-for': '8.8.4.4' }, body: { username: 'ana', password } });
    };
    for (let i = 0; i < 9; i++) expect((await login('mala')).statusCode).toBe(401);
    expect((await login('correcta')).statusCode).toBe(200);
    expect((await login('mala')).statusCode).toBe(401);
    expect((await login('correcta')).statusCode).toBe(429);
  });

  it('reset-password se bloquea tras 10 códigos fallidos', async () => {
    const attempt = () => call(auth, {
      method: 'POST', query: { action: 'reset-password' }, headers: { 'x-forwarded-for': '9.9.9.9' }, body: { token: 'X', password: '123456' },
    });
    for (let i = 0; i < 10; i++) expect((await attempt()).statusCode).toBe(400);
    expect((await attempt()).statusCode).toBe(429);
  });
});

describe('A03/A04 validación de entradas', () => {
  const base = { id: 'a', start: '2026-01-01T10:00:00Z' };
  it.each([
    ['fin antes del inicio', { end: '2026-01-01T09:00:00Z' }],
    ['corte de más de 31 días', { end: '2026-03-01T00:00:00Z' }],
    ['id enorme', { id: 'x'.repeat(65) }],
    ['inicio en el futuro', { start: '2999-01-01T00:00:00Z' }],
    ['inicio que no es texto', { start: { $gt: '' } }],
    ['duración NaN', { duration_minutes: NaN }],
  ])('rechaza %s', (_, change) => {
    expect(validateOutage({ ...base, ...change })).toEqual(expect.any(String));
  });

  it('acepta un corte y una fluctuación normales', () => {
    expect(validateOutage({ ...base, end: '2026-01-01T16:00:00Z', mood: 3 })).toBeNull();
    expect(validateOutage({ ...base, end: base.start, type: 'fluctuacion', duration_minutes: 0 })).toBeNull();
    expect(validateEventStart(base)).toBeNull();
  });

  it('la duración guardada sale de las horas, no de lo que diga el cliente', async () => {
    await call(outages, {
      method: 'POST', headers: cookie({ id: 'u1' }), body: { ...base, end: '2026-01-01T16:00:00Z', duration_minutes: 99999 },
    });
    expect(insertedOutage()).toContain(360);
    expect(insertedOutage()).not.toContain(99999);
  });

  it('terminar un corte lo cierra como activo en la misma petición; uno sin fin no', async () => {
    const queries = () => mockSql.mock.calls.map(([parts, ...values]) => [parts.join('?').trim().split(' ')[0], values]);
    await call(outages, { method: 'POST', headers: cookie({ id: 'u1' }), body: { ...base, end: '2026-01-01T16:00:00Z' } });
    expect(queries().filter(([verb]) => verb === 'DELETE')).toEqual([['DELETE', ['u1', 'a']]]);
    mockSql.mockClear();
    await call(outages, { method: 'POST', headers: cookie({ id: 'u1' }), body: base });
    expect(queries().some(([verb]) => verb === 'DELETE')).toBe(false);
  });

  it.each([['login'], ['register'], ['reset-password']])('%s sin cuerpo o con tipos raros responde 400, no 500', async (action) => {
    for (const body of [undefined, { username: { a: 1 }, password: ['x'], token: { a: 1 } }]) {
      expect((await call(auth, { method: 'POST', query: { action }, body })).statusCode).toBe(400);
    }
  });

  it.each(['__proto__', 'constructor', 'toString'])('la acción "%s" no existe', async (action) => {
    expect((await call(auth, { query: { action } })).statusCode).toBe(404);
  });

  it('contraseñas: mínimo 6, máximo 72 bytes, texto', () => {
    expect([validatePassword('123456'), validatePassword('12345'), validatePassword('x'.repeat(73)), validatePassword(123456)].map(e => e === null))
      .toEqual([true, false, false, false]);
  });

  it('el CSV no exporta notas que Excel ejecutaría como fórmula', async () => {
    answer([{ start_time: '2026-12-01T10:00:00Z', end_time: '2026-12-01T10:01:00Z', duration_minutes: 1, type: 'corte', notes: '=HYPERLINK("x")' }]);
    const res = await call(exportCsv, { headers: cookie({ id: 'u1' }) });
    expect(res.body).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('despliegue', () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'vercel.json'), 'utf8'));
  const handlers = ['session', 'telegram', 'password'].flatMap(name => Object.keys(require(`../_handlers/${name}`)));

  it('cada acción de auth tiene su ruta y no sobran rutas', () => {
    const routes = vercel.rewrites.filter(r => r.source.startsWith('/api/auth/')).map(r => [r.source.split('/').pop(), r.destination.split('action=')[1]]);
    expect(routes.map(([source]) => source).sort()).toEqual([...handlers].sort());
    routes.forEach(([source, action]) => expect(source).toBe(action));
  });

  it('no se pasa de 12 funciones serverless (límite de Vercel Hobby)', () => {
    const functions = fs.readdirSync(path.join(__dirname, '..')).filter(file => file.endsWith('.js') && !file.startsWith('_'));
    expect(functions.length).toBeLessThanOrEqual(12);
  });
});
