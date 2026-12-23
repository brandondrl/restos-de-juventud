jest.mock('../_db');
jest.mock('../_auth');

const { mockSql } = require('../_db');
const { __setMockUser } = require('../_auth');
const handler = require('../active');

function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  res.end = jest.fn().mockReturnValue(res);
  res.setHeader = jest.fn();
  return res;
}

beforeEach(() => {
  jest.clearAllMocks();
  __setMockUser({ id: 'user1', username: 'test' });
});

describe('GET', () => {
  it('returns 401 if not authenticated', async () => {
    __setMockUser(null);
    const req = { method: 'GET', query: {}, body: {} };
    const res = mockRes();
    await handler(req, res);
    expect(res.status).toHaveBeenCalledWith(401);
  });

  it('returns active outage when exists', async () => {
    mockSql.mockResolvedValueOnce([{ outage_id: 'abc', start_time: '2024-01-01' }]);
    const req = { method: 'GET', query: {}, body: {} };
    const res = mockRes();
    await handler(req, res);
    expect(res.json).toHaveBeenCalledWith({ id: 'abc', start: '2024-01-01' });
  });

  it('returns null when no active outage', async () => {
    mockSql.mockResolvedValueOnce([]);
    const req = { method: 'GET', query: {}, body: {} };
    const res = mockRes();
    await handler(req, res);
    expect(res.json).toHaveBeenCalledWith(null);
  });
});

describe('POST', () => {
  it('returns 400 if id missing', async () => {
    const req = { method: 'POST', query: {}, body: { start: '2024-01-01' } };
    const res = mockRes();
    await handler(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 if start missing', async () => {
    const req = { method: 'POST', query: {}, body: { id: 'abc' } };
    const res = mockRes();
    await handler(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 if id is not string', async () => {
    const req = { method: 'POST', query: {}, body: { id: 123, start: '2024-01-01' } };
    const res = mockRes();
    await handler(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 if start is invalid date', async () => {
    const req = { method: 'POST', query: {}, body: { id: 'abc', start: 'bad-date' } };
    const res = mockRes();
    await handler(req, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns ok on valid POST', async () => {
    mockSql.mockImplementation(async () => []);
    const req = { method: 'POST', query: {}, body: { id: 'abc', start: '2024-01-01' } };
    const res = mockRes();
    await handler(req, res);
    expect(res.json).toHaveBeenCalledWith({ ok: true });
  });
});

describe('DELETE', () => {
  it('returns ok', async () => {
    const req = { method: 'DELETE', query: {}, body: {} };
    const res = mockRes();
    await handler(req, res);
    expect(res.json).toHaveBeenCalledWith({ ok: true });
  });
});

describe('method not allowed', () => {
  it('returns 405 for PATCH', async () => {
    const req = { method: 'PATCH', query: {}, body: {} };
    const res = mockRes();
    await handler(req, res);
    expect(res.status).toHaveBeenCalledWith(405);
  });
});

describe('lo que se guarda', () => {
  const open = async body => {
    mockSql.mockReset();
    mockSql.mockResolvedValue([]);
    const res = mockRes();
    await handler({ method: 'POST', query: {}, body }, res);
    const insert = mockSql.mock.calls.find(([parts]) => /INSERT/.test(parts.join('')));
    return { res, values: insert && insert.slice(1) };
  };

  it('una fecha con texto añadido, que JavaScript acepta y Postgres no, se guarda limpia', async () => {
    const { values } = await open({ id: 'a1', start: '2026-12-20 10:00:00 GMT-0400 (<b>x</b>)' });
    expect(values).toEqual(['user1', 'a1', '2026-12-20T14:00:00.000Z']);
  });

  it('un id con comillas o etiquetas se rechaza', async () => {
    const { res, values } = await open({ id: "a');alert(1)//", start: '2026-12-20T14:00:00.000Z' });
    expect(res.status).toHaveBeenCalledWith(400);
    expect(values).toBeUndefined();
  });
});
