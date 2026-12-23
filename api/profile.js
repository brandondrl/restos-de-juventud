const bcrypt = require('bcryptjs');
const { getSql } = require('./_db');
const { requireAuth } = require('./_auth');
const { badRequest, notFound, methodNotAllowed } = require('./_http');
const { isValidCity, isValidZone } = require('./_cities');
const { validatePassword } = require('./_validation');

module.exports = async (req, res) => {
  const sql  = getSql();
  const user = requireAuth(req, res);
  if (!user) return;

  if (req.method === 'GET') {
    const [profile] = await sql`
      SELECT id, username, city, zone, is_public, created_at,
             telegram_chat_id,
             (telegram_chat_id IS NOT NULL) AS has_telegram
      FROM users WHERE id = ${user.id}
    `;
    if (!profile) return notFound(res, 'No encontrado');
    const [stats] = await sql`
      SELECT
        COUNT(*) FILTER (WHERE type = 'corte' AND end_time IS NOT NULL)::int  AS total_cortes,
        COALESCE(SUM(duration_minutes) FILTER (WHERE type = 'corte'), 0)::int AS total_mins,
        COUNT(*) FILTER (WHERE type = 'fluctuacion')::int                     AS total_flucs
      FROM outages WHERE user_id = ${user.id}
    `;
    return res.json({ ...profile, stats });
  }

  if (req.method === 'PUT') {
    try {
      const { city, zone, is_public, currentPassword, newPassword } = req.body || {};
      if (is_public !== undefined && typeof is_public !== 'boolean') return badRequest(res, 'is_public debe ser booleano');
      if (city !== undefined && typeof city !== 'string') return badRequest(res, 'city debe ser texto');
      if (zone !== undefined && typeof zone !== 'string') return badRequest(res, 'zone debe ser texto');
      if (!isValidCity(city))    return badRequest(res, 'Ciudad no válida');
      if (!isValidZone(zone))    return badRequest(res, 'Zona no válida');
      let hash;
      if (newPassword) {
        if (!currentPassword || typeof currentPassword !== 'string') return badRequest(res, 'Contraseña actual requerida');
        const error = validatePassword(newPassword);
        if (error) return badRequest(res, error);
        const [row]  = await sql`SELECT password_hash FROM users WHERE id = ${user.id}`;
        const valid  = await bcrypt.compare(currentPassword, row.password_hash);
        if (!valid)  return badRequest(res, 'Contraseña actual incorrecta');
        hash = await bcrypt.hash(newPassword, 10);
      }
      await sql`UPDATE users SET city = ${city || ''}, zone = ${zone || ''} WHERE id = ${user.id}`;
      if (is_public !== undefined) {
        await sql`UPDATE users SET is_public = ${is_public} WHERE id = ${user.id}`;
      }
      if (newPassword) {
        await sql`UPDATE users SET password_hash = ${hash} WHERE id = ${user.id}`;
      }
      return res.json({ ok: true });
    } catch (e) {
      console.error('PUT /api/profile error', e);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  }

  methodNotAllowed(res);
};
