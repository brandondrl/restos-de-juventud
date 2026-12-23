const { getSql, initDb } = require('./_db');
const { requireAuth } = require('./_auth');
const { badRequest, conflict, methodNotAllowed } = require('./_http');
const { toIso, validateEventStart } = require('./_validation');
const { CONFLICTS, findOpenOutage, findOpeningConflict } = require('./_conflicts');

module.exports = async (req, res) => {
  const sql = getSql();
  await initDb(sql);
  const user = await requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const rows = await sql`SELECT * FROM active_outage_v2 WHERE user_id = ${user.id}`;
    return res.json(rows.length ? { id: rows[0].outage_id, start: rows[0].start_time } : null);
  }
  if (req.method === 'POST') {
    const error = validateEventStart(req.body || {});
    if (error) return badRequest(res, error);
    const { id } = req.body;
    const start = toIso(req.body.start);
    const reason = await findOpeningConflict(sql, user.id, { id, start });
    if (reason) return conflict(res, reason);
    // Si la web y el bot abren a la vez, gana el primero y conserva su hora.
    await sql`INSERT INTO active_outage_v2 (user_id, outage_id, start_time) VALUES (${user.id}, ${id}, ${start}) ON CONFLICT (user_id) DO NOTHING`;
    const open = await findOpenOutage(sql, user.id);
    if (open && open.outage_id !== id) return conflict(res, CONFLICTS.alreadyOpen);
    return res.json({ ok: true });
  }
  if (req.method === 'DELETE') {
    // Con id, solo ese corte: si ya hay otro abierto, no se toca.
    const id = req.query?.id;
    if (id) await sql`DELETE FROM active_outage_v2 WHERE user_id = ${user.id} AND outage_id = ${id}`;
    else await sql`DELETE FROM active_outage_v2 WHERE user_id = ${user.id}`;
    return res.json({ ok: true });
  }
  methodNotAllowed(res);
};
