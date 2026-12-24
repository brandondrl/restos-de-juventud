const bcrypt = require('bcryptjs');
const { getSql } = require('./_db');
const { requireAuth, openSession } = require('./_auth');
const { isBotConfigured, callBot } = require('./_bot');
const { badRequest, unauthorized, notFound, methodNotAllowed, log } = require('./_http');
const { isValidCity, isValidZone } = require('./_cities');
const { validatePassword } = require('./_validation');
const { checkCurrentPassword, setPassword } = require('./_password-check');

// Cambia la contraseña y deja abierta solo esta sesión. Telegram también se desconecta: desde ahí se puede cambiar la contraseña.
// null si otra sesión la cambió un instante antes.
async function changePassword(res, sql, session, hash) {
  const userId = session.id;
  const [user] = await setPassword(sql, userId, hash, { sessionVersion: session.v || 0 });
  if (!user) return null;
  const { expiresAt } = openSession(res, user);
  const chatId = user.telegram_chat_id;
  if (chatId) {
    await sql`UPDATE users SET telegram_chat_id = NULL, telegram_linked_at = NULL WHERE id = ${userId}`;
    // La sesión del bot ya no vale; esto solo la borra de su memoria, así que un fallo no deja nada abierto.
    if (isBotConfigured()) {
      await callBot('/invalidate', { chat_id: chatId }).catch(error => log('warn', 'profile.bot_invalidate_failed', { userId, error: error.message }));
    }
  }
  return { expiresAt, telegramClosed: !!chatId };
}

module.exports = async (req, res) => {
  const sql  = getSql();
  const user = await requireAuth(req, res);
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
        const denied = await checkCurrentPassword(sql, user.id, currentPassword);
        if (denied) return res.status(denied.status).json({ error: denied.message });
        hash = await bcrypt.hash(newPassword, 10);
      }
      await sql`UPDATE users SET city = ${city || ''}, zone = ${zone || ''} WHERE id = ${user.id}`;
      if (is_public !== undefined) {
        await sql`UPDATE users SET is_public = ${is_public} WHERE id = ${user.id}`;
      }
      if (!hash) return res.json({ ok: true });
      const changed = await changePassword(res, sql, user, hash);
      return changed ? res.json({ ok: true, ...changed }) : unauthorized(res);
    } catch (e) {
      console.error('PUT /api/profile error', e);
      return res.status(500).json({ error: 'Error interno del servidor' });
    }
  }

  methodNotAllowed(res);
};
