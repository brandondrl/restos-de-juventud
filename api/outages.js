const { getSql, initDb } = require('./_db');
const { requireAuth } = require('./_auth');
const { badRequest, conflict, methodNotAllowed, forbidden } = require('./_http');
const { validateOutage } = require('./_validation');

module.exports = async (req, res) => {
  const sql = getSql();
  await initDb(sql);
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const rows = await sql`SELECT * FROM outages WHERE user_id = ${user.id} ORDER BY start_time DESC`;
    return res.json(rows.map(row => ({
      id: row.id,
      start: row.start_time,
      end: row.end_time,
      duration_minutes: row.duration_minutes,
      type: row.type || 'corte',
      mood: row.mood || null,
      notes: row.notes || null,
    })));
  }

  if (req.method === 'POST') {
    const outage = req.body || {};
    const error = validateOutage(outage);
    if (error) return badRequest(res, error);
    const { id, start, end, type, mood, notes } = outage;
    // La duración sale de las horas: así nunca se contradicen y el motor aprende de datos coherentes.
    const duration = end != null ? (Date.parse(end) - Date.parse(start)) / 60000 : null;
    const [existing] = await sql`SELECT user_id FROM outages WHERE id = ${id}`;
    if (existing && existing.user_id !== user.id) return forbidden(res, 'Este outage no te pertenece');
    // `closing`: terminar un corte que ya se terminó en otro lado no cambia su hora de regreso.
    if (existing && outage.closing === true) return conflict(res, 'Ese corte ya estaba cerrado');
    await sql`
      INSERT INTO outages (id, user_id, start_time, end_time, duration_minutes, type, mood, notes)
      VALUES (${id}, ${user.id}, ${start}, ${end ?? null}, ${duration}, ${type ?? 'corte'}, ${mood ?? null}, ${notes ?? null})
      ON CONFLICT (id) DO UPDATE
        SET start_time = EXCLUDED.start_time,
            end_time = EXCLUDED.end_time,
            duration_minutes = EXCLUDED.duration_minutes,
            mood = EXCLUDED.mood,
            notes = EXCLUDED.notes
        WHERE outages.user_id = EXCLUDED.user_id
    `;
    // Terminar un corte lo cierra también como activo, en la misma petición.
    if (end != null) await sql`DELETE FROM active_outage_v2 WHERE user_id = ${user.id} AND outage_id = ${id}`;
    return res.json({ ok: true });
  }

  if (req.method === 'DELETE') {
    const id = req.query.id;
    if (!id) return badRequest(res, 'id requerido');
    await sql`DELETE FROM outages WHERE id = ${id} AND user_id = ${user.id}`;
    return res.json({ ok: true });
  }

  methodNotAllowed(res);
};
