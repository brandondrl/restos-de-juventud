// Aislamiento entre usuarios: cada endpoint, contra una base simulada con datos de dos personas,
// solo puede leer, cambiar o borrar lo de quien tiene la sesión, aunque la petición diga otra cosa.
jest.mock('../_db');
jest.mock('../_auth');

const { mockSql } = require('../_db');
const { __setMockUser } = require('../_auth');
const { buildNeighborHistory } = require('../_neighbors');

const ME = 'ana-id';
const OTHER = 'beto-id';
const PRIVATE_TABLES = /\b(outages|active_outage_v2|push_subscription)\b/;
const OWNER_FILTER = /user_id\s*=\s*(\?|EXCLUDED\.user_id)|UPDATE users .* WHERE id = \?/;

async function call(name, { method = 'GET', query = {}, body = {} } = {}) {
  let status = 200;
  let sent;
  const res = { status(code) { status = code; return res; }, json(data) { sent = data; return res; }, send(data) { sent = data; return res; }, end() { return res; }, setHeader() { return res; } };
  await require(`../${name}`)({ method, query, body, headers: {}, cookies: {} }, res);
  return { status, body: sent };
}
const queries = () => mockSql.mock.calls.filter(([parts]) => Array.isArray(parts))
  .map(([parts, ...values]) => ({ text: parts.join('?').replace(/\s+/g, ' '), values }));

beforeEach(() => {
  jest.clearAllMocks();
  mockSql.mockImplementation(async () => []);
  __setMockUser({ id: ME, username: 'ana' });
});

const event = { id: 'x1', start: '2026-12-01T14:00:00.000Z', end: '2026-12-01T19:00:00.000Z' };
const intruder = { user_id: OTHER, userId: OTHER, user: OTHER };

describe.each([
  ['outages', { method: 'GET' }],
  ['outages', { method: 'POST', body: event }],
  ['outages', { method: 'DELETE', query: { id: 'de-beto' } }],
  ['active', { method: 'GET' }],
  ['active', { method: 'POST', body: { id: 'x1', start: event.start } }],
  ['active', { method: 'DELETE' }],
  ['export', { method: 'GET' }],
  ['account', { method: 'DELETE' }],
  ['push', { method: 'DELETE' }],
])('%s %j', (name, request) => {
  it('solo toca filas de la sesión, aunque la petición traiga el id de otra persona', async () => {
    await call(name, { ...request, query: { ...request.query, ...intruder }, body: { ...request.body, ...intruder } });
    const touched = queries().filter(q => PRIVATE_TABLES.test(q.text));
    expect(touched.length).toBeGreaterThan(0);
    touched.forEach(({ text, values }) => {
      expect(values).not.toContain(OTHER);
      const isOwnerCheck = /^ ?SELECT user_id FROM outages WHERE id = \?/.test(text); // comprueba de quién es antes de escribir
      if (isOwnerCheck) return;
      expect([text, values.includes(ME)]).toEqual([text, true]);
      if (!/^ ?INSERT/.test(text)) expect([text, OWNER_FILTER.test(text)]).toEqual([text, true]);
    });
  });

  it('sin sesión responde 401 y no consulta datos', async () => {
    __setMockUser(null);
    expect((await call(name, request)).status).toBe(401);
    expect(queries().filter(q => PRIVATE_TABLES.test(q.text) && !/CREATE|ALTER/.test(q.text))).toEqual([]);
  });
});

it('no se puede sobrescribir el registro de otra persona usando su id', async () => {
  mockSql.mockImplementation(async parts => (/SELECT user_id FROM outages/.test(parts.join('?')) ? [{ user_id: OTHER }] : []));
  expect((await call('outages', { method: 'POST', body: event })).status).toBe(403);
  expect(queries().some(q => /INSERT|UPDATE|DELETE/.test(q.text) && /outages/.test(q.text))).toBe(false);
});

describe('dos aparatos a la vez', () => {
  const answer = (pattern, rows) => mockSql.mockImplementation(async parts => (pattern.test(parts.join('?')) ? rows : []));

  it('un corte ya abierto por Telegram conserva su hora: el segundo inicio responde 409', async () => {
    answer(/SELECT outage_id FROM active_outage_v2/, [{ outage_id: 'de-telegram' }]);
    expect((await call('active', { method: 'POST', body: { id: 'x1', start: event.start } })).status).toBe(409);
    expect(queries().some(q => /DO UPDATE/.test(q.text))).toBe(false);
  });

  it('repetir el mismo inicio no da error', async () => {
    answer(/SELECT outage_id FROM active_outage_v2/, [{ outage_id: 'x1' }]);
    expect((await call('active', { method: 'POST', body: { id: 'x1', start: event.start } })).status).toBe(200);
  });

  it('terminar un corte que ya se terminó en otro lado no cambia su hora; editarlo sí', async () => {
    answer(/SELECT user_id FROM outages/, [{ user_id: ME }]);
    expect((await call('outages', { method: 'POST', body: { ...event, closing: true } })).status).toBe(409);
    expect(queries().some(q => /INSERT INTO outages/.test(q.text))).toBe(false);
    expect((await call('outages', { method: 'POST', body: event })).status).toBe(200);
  });
});

describe('historial de vecinos', () => {
  const at = (day, time) => `2026-12-${day}T${time}:00.000Z`;
  const row = (user_id, day, from, to, zone = 'Norte') => ({ user_id, zone, start_time: at(day, from), end_time: at(day, to) });
  const since = new Date(at('15', '04:00'));
  const history = rows => buildNeighborHistory(rows, ME, since);

  it('une los registros del mismo corte y no revela quién ni la hora exacta', () => {
    const [outage, ...rest] = history([row('b', '20', '18:03', '23:58'), row('c', '20', '18:07', '23:52', 'Sur'), row('d', '20', '18:21', '23:59')]);
    expect(rest).toEqual([]);
    expect(outage).toEqual({ start: at('20', '18:05'), end: '2026-12-21T00:00:00.000Z', zones: ['Norte', 'Sur'], neighbors: 3, same_circuit: false });
  });

  it('separa cortes distintos, los ordena del más nuevo al más viejo y omite los míos, los viejos y los microcortes', () => {
    const list = history([row('b', '18', '10:00', '15:00'), row('b', '20', '18:00', '23:00'), row(ME, '19', '10:00', '15:00'), row('b', '10', '10:00', '15:00'), row('b', '21', '10:00', '10:02')]);
    expect(list.map(o => o.start)).toEqual([at('20', '18:00'), at('18', '10:00')]);
  });

  it('reconoce a quien se le va la luz a la misma hora que a mí, y no al otro circuito', () => {
    const days = ['01', '03', '05', '07', '09'];
    const mine = days.map(d => row(ME, d, '14:00', '19:00'));
    const same = [...days.map(d => row('b', d, '14:06', '19:02')), row('b', '20', '14:00', '19:00')];
    const opposite = [...days.map(d => row('c', d, '20:00', '23:00')), row('c', '21', '20:00', '23:00')];
    expect(history([...mine, ...same, ...opposite]).map(o => o.same_circuit)).toEqual([false, true]);
    expect(history([...mine.slice(0, 2), ...same.slice(0, 2), same[5]])[0].same_circuit).toBe(false); // muy pocos datos
  });

  it('solo consulta perfiles públicos de mi ciudad, y no devuelve ids, usuarios, notas ni ánimo', async () => {
    const recent = new Date(Date.now() - 26 * 3600000);
    mockSql.mockImplementation(async parts => {
      const text = parts.join('?');
      if (/SELECT city FROM users/.test(text)) return [{ city: 'Cabudare' }];
      return /FROM outages/.test(text) ? [{ user_id: OTHER, username: 'beto', notes: 'secreto', mood: 1, zone: 'Norte', start_time: recent.toISOString(), end_time: new Date(+recent + 5 * 3600000).toISOString() }] : [];
    });
    const { body } = await call('community', { query: { view: 'history' } });
    expect(body.outages).toHaveLength(1);
    expect(Object.keys(body.outages[0]).sort()).toEqual(['end', 'neighbors', 'same_circuit', 'start', 'zones']);
    expect(JSON.stringify(body)).not.toMatch(/beto|secreto/);
    const { text, values } = queries().find(q => /FROM outages/.test(q.text));
    expect(text).toMatch(/o\.user_id = \? OR \(u\.is_public = true AND u\.city = \?\)/);
    expect(values.slice(1)).toEqual([ME, 'Cabudare']);
  });

  it('sin ciudad en el perfil no muestra cortes de nadie', async () => {
    mockSql.mockImplementation(async parts => (/SELECT city/.test(parts.join('?')) ? [{ city: '' }] : []));
    expect((await call('community', { query: { view: 'history' } })).body.outages).toEqual([]);
  });
});

it('Comunidad no devuelve usuario, notas ni ánimo en los cortes terminados', async () => {
  await call('community');
  const finished = queries().find(q => /FROM outages/.test(q.text));
  expect(finished.text).not.toMatch(/username|notes|mood|SELECT \*/);
  queries().filter(q => /JOIN users|FROM users/.test(q.text)).forEach(q => expect(q.text).toMatch(/is_public = true/));
});
