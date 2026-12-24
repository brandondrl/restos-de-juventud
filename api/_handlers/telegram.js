// Vincular y desvincular la cuenta de Telegram.
const { requireAuth, telegramToken } = require('../_auth');
const { badRequest, unauthorized, forbidden, log } = require('../_http');
const { isInternalRequest, randomCode } = require('../_security');
const { isBotConfigured, callBot } = require('../_bot');
const { checkCurrentPassword } = require('../_password-check');
const { isRateLimited, recordAttempt } = require('../_rate-limit');

const LINK_CODE_LENGTH = 6;
const LINK_CODE_MS = 10 * 60 * 1000;
const LINK_LIMIT = 10;

// Desde el Telegram vinculado se puede cambiar la contraseña: por eso vincular la pide.
async function createLinkCode(req, res, sql) {
  const user = await requireAuth(req, res);
  if (!user) return undefined;
  const denied = await checkCurrentPassword(sql, user.id, req.body?.password);
  if (denied) return res.status(denied.status).json({ error: denied.message });
  const token = randomCode(LINK_CODE_LENGTH);
  const expiresAt = new Date(Date.now() + LINK_CODE_MS).toISOString();
  // La versión se exige al escribir: si la contraseña cambió mientras tanto, esta sesión ya no puede vincular.
  const [saved] = await sql`
    UPDATE users SET telegram_link_token = ${token}, telegram_link_token_expires_at = ${expiresAt}
    WHERE id = ${user.id} AND session_version = ${user.v || 0}
    RETURNING id
  `;
  if (!saved) return unauthorized(res);
  return res.json({ token, expiresAt });
}

// Canjea el código por una sesión de un año: solo puede hacerlo el bot, que garantiza quién es chat_id.
async function verifyLinkCode(req, res, sql) {
  if (!isInternalRequest(req)) return forbidden(res);
  const { token, chat_id } = req.body || {};
  if (!token || !chat_id) return badRequest(res, 'Faltan datos');
  if (typeof token !== 'string') return badRequest(res, 'Token inválido');
  const key = `link:${chat_id}`;
  if (isRateLimited(key, LINK_LIMIT)) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });

  // Al cambiar de Telegram, el anterior pierde el acceso: su sesión del bot duraría un año más.
  const [owner] = await sql`
    SELECT id, telegram_chat_id FROM users
    WHERE telegram_link_token = ${token.toUpperCase()} AND telegram_link_token_expires_at::timestamptz > NOW()
  `;
  const previousChat = owner?.telegram_chat_id;
  if (previousChat && previousChat !== String(chat_id) && !await invalidateBotSession(owner.id, previousChat)) {
    return res.status(502).json({ error: 'No se pudo cerrar la sesión del Telegram anterior. Reintenta.' });
  }

  const [user] = owner ? await sql`
    UPDATE users
    SET telegram_chat_id = ${String(chat_id)},
        telegram_linked_at = NOW()::text,
        telegram_link_token = NULL,
        telegram_link_token_expires_at = NULL
    WHERE telegram_link_token = ${token.toUpperCase()}
      AND telegram_link_token_expires_at::timestamptz > NOW()
    RETURNING id, username, session_version
  ` : [];
  if (!user) {
    recordAttempt(key);
    log('warn', 'auth.telegram_verify.failed', { token: token.slice(0, 3) + '***' });
    return unauthorized(res, 'Código inválido o expirado');
  }
  // Un Telegram, una cuenta: si no, los avisos y enlaces de la cuenta anterior seguirían llegando a este chat.
  await sql`UPDATE users SET telegram_chat_id = NULL, telegram_linked_at = NULL WHERE telegram_chat_id = ${String(chat_id)} AND id <> ${user.id}`;
  return res.json({ ok: true, token: telegramToken(user), username: user.username });
}

// Devuelve false si el bot debía cerrar la sesión y no lo confirmó.
async function invalidateBotSession(userId, chatId) {
  if (!chatId || !isBotConfigured()) {
    log('info', 'auth.unlink_skip', { userId, hasChatId: !!chatId, botConfigured: isBotConfigured() });
    return true;
  }
  try {
    const r = await callBot('/invalidate', { chat_id: chatId });
    log(r.ok ? 'info' : 'warn', r.ok ? 'auth.unlink_invalidate_ok' : 'auth.unlink_invalidate_failed', { userId, status: r.status });
    return r.ok;
  } catch (error) {
    log('warn', 'auth.unlink_invalidate_failed', { userId, error: error.message });
    return false;
  }
}

async function unlink(req, res, sql) {
  const user = await requireAuth(req, res);
  if (!user) return undefined;
  const [row] = await sql`SELECT telegram_chat_id FROM users WHERE id = ${user.id}`;
  if (!await invalidateBotSession(user.id, row?.telegram_chat_id)) {
    // Se conserva el vínculo: decir "desvinculado" con la sesión del bot viva sería falso.
    return res.status(502).json({ error: 'No se pudo cerrar la sesión de Telegram. Reintenta.' });
  }
  await sql`UPDATE users SET telegram_chat_id = NULL, telegram_linked_at = NULL WHERE id = ${user.id}`;
  return res.json({ ok: true });
}

module.exports = {
  'telegram-token':  { method: 'POST', run: createLinkCode },
  'telegram-verify': { method: 'POST', run: verifyLinkCode },
  'telegram-unlink': { method: 'POST', run: unlink },
};
