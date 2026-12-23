const { getSql, initDb } = require('./_db');
const { requireAuth } = require('./_auth');
const { badRequest, conflict, methodNotAllowed, forbidden } = require('./_http');
const { toIso, validateOutage } = require('./_validation');
const { CONFLICTS, findOpenOutage, findSavingConflict } = require('./_conflicts');

const removeFromOpen = (sql, userId, id) => sql`DELETE FROM active_outage_v2 WHERE user_id = ${userId} AND outage_id = ${id}`;

// Terminar el corte abierto. Si ya se terminó (o se descartó) en otro lado, no cambia nada: gana el primero.
async function closeOutage(sql, res, userId, { id, start, end, mood, notes }, duration, existing) {
  const open = await findOpenOutage(sql, userId);
  if (existing || open?.outage_id !== id) {
    if (existing) await removeFromOpen(sql, userId, id);
    return conflict(res, CONFLICTS.alreadyClosed);
  }
  const saved = await sql`
    INSERT INTO outages (id, user_id, start_time, end_time, duration_minutes, type, mood, notes)
    VALUES (${id}, ${userId}, ${start}, ${end}, ${duration}, ${'corte'}, ${mood ?? null}, ${notes ?? null})
    ON CONFLICT (id) DO NOTHING
    RETURNING id
  `;
  await removeFromOpen(sql, userId, id);
  return saved?.length ? res.json({ ok: true }) : conflict(res, CONFLICTS.alreadyClosed);
}

module.exports = async (req, res) => {
  const sql = getSql();
  await initDb(sql);
  const user = await requireAuth(req, res);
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
    const error = validateOutage(req.body || {});
    if (error) return badRequest(res, error);
    const outage = { ...req.body, start: toIso(req.body.start), end: req.body.end == null ? null : toIso(req.body.end) };
    const { id, start, end, type, mood, notes } = outage;
    // La duración sale de las horas: así nunca se contradicen y el motor aprende de datos coherentes.
    const duration = end != null ? (Date.parse(end) - Date.parse(start)) / 60000 : null;
    const [existing] = await sql`SELECT user_id, start_time, end_time FROM outages WHERE id = ${id}`;
    if (existing && existing.user_id !== user.id) return forbidden(res, 'Este outage no te pertenece');
    if (outage.closing === true && end != null) return closeOutage(sql, res, user.id, outage, duration, existing);
    const reason = await findSavingConflict(sql, user.id, outage, existing);
    if (reason) return conflict(res, reason);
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
    if (end != null) await removeFromOpen(sql, user.id, id); // versiones anteriores de la web y el bot, sin `closing`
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
