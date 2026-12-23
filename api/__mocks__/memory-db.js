// Base de datos en memoria con las consultas de registro. Una consulta que no conoce lanza un error:
// así los tests del estado compartido corren sobre las reglas reales de api/ y no sobre una copia.
function createDb() {
  const outages = new Map();
  const open = new Map(); // user_id → { outage_id, start_time }
  const time = value => +new Date(value);
  const saveOutage = ([id, user_id, start_time, end_time, duration_minutes, type, mood, notes]) =>
    outages.set(id, { id, user_id, start_time, end_time, duration_minutes, type, mood, notes });
  const mine = userId => [...outages.values()].filter(o => o.user_id === userId);

  const QUERIES = [
    [/^SELECT \* FROM outages WHERE user_id = \? ORDER BY start_time DESC$/, ([user]) => mine(user).sort((a, b) => time(b.start_time) - time(a.start_time))],
    [/^SELECT user_id, start_time, end_time FROM outages WHERE id = \?$/, ([id]) => (outages.has(id) ? [outages.get(id)] : [])],
    [/^SELECT id FROM outages WHERE user_id = \? AND id <> \? AND COALESCE\(type, 'corte'\) = 'corte' AND start_time < \? AND end_time > \? LIMIT 1$/,
      ([user, id, to, from]) => mine(user).filter(o => o.id !== id && o.type === 'corte' && time(o.start_time) < time(to) && time(o.end_time) > time(from)).slice(0, 1)],
    [/^INSERT INTO outages .* DO NOTHING RETURNING id$/, values => { if (outages.has(values[0])) return []; saveOutage(values); return [{ id: values[0] }]; }],
    [/^INSERT INTO outages .* DO UPDATE SET .* WHERE outages\.user_id = EXCLUDED\.user_id$/, values => { saveOutage(values); return []; }],
    [/^DELETE FROM outages WHERE id = \? AND user_id = \?$/, ([id, user]) => { if (outages.get(id)?.user_id === user) outages.delete(id); return []; }],
    [/^SELECT .* FROM active_outage_v2 WHERE user_id = \?$/, ([user]) => (open.has(user) ? [open.get(user)] : [])],
    [/^INSERT INTO active_outage_v2 .* ON CONFLICT \(user_id\) DO NOTHING$/, ([user, outage_id, start_time]) => { if (!open.has(user)) open.set(user, { outage_id, start_time }); return []; }],
    [/^DELETE FROM active_outage_v2 WHERE user_id = \?$/, ([user]) => { open.delete(user); return []; }],
    [/^DELETE FROM active_outage_v2 WHERE user_id = \? AND outage_id = \?$/, ([user, id]) => { if (open.get(user)?.outage_id === id) open.delete(user); return []; }],
  ];

  async function sql(parts, ...values) {
    const text = parts.join('?').replace(/\s+/g, ' ').trim();
    const query = QUERIES.find(([pattern]) => pattern.test(text));
    if (!query) throw new Error(`Consulta desconocida: ${text}`);
    await null; // como en la red, dos peticiones a la vez se intercalan
    return query[1](values);
  }
  return { sql, outages, open };
}

module.exports = { createDb };
