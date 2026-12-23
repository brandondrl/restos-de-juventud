const { getSql, initDb } = require('./_db');
const { requireAuth } = require('./_auth');
const { badRequest, conflict, methodNotAllowed } = require('./_http');
const { validateEventStart } = require('./_validation');

module.exports = async (req, res) => {
  const sql = getSql();
  await initDb(sql);
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const rows = await sql`SELECT * FROM active_outage_v2 WHERE user_id = ${user.id}`;
    return res.json(rows.length ? { id: rows[0].outage_id, start: rows[0].start_time } : null);
  }
  if (req.method === 'POST') {
    const { id, start } = req.body || {};
    const error = validateEventStart({ id, start });
    if (error) return badRequest(res, error);
    // Un corte ya abierto (por Telegram u otro teléfono) conserva su hora: nunca se pisa con otro.
    await sql`INSERT INTO active_outage_v2 (user_id, outage_id, start_time) VALUES (${user.id}, ${id}, ${start}) ON CONFLICT (user_id) DO NOTHING`;
    const [open] = await sql`SELECT outage_id FROM active_outage_v2 WHERE user_id = ${user.id}`;
    if (open && open.outage_id !== id) return conflict(res, 'Ya tenías un corte abierto');
    return res.json({ ok: true });
  }
  if (req.method === 'DELETE') {
    await sql`DELETE FROM active_outage_v2 WHERE user_id = ${user.id}`;
    return res.json({ ok: true });
  }
  methodNotAllowed(res);
};
