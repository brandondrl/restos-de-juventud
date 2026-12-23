// Vincular y desvincular la cuenta de Telegram.
const { requireAuth, signToken } = require('../_auth');
const { badRequest, unauthorized, forbidden, log } = require('../_http');
const { isInternalRequest, randomCode } = require('../_security');
const { isBotConfigured, callBot } = require('../_bot');

const LINK_CODE_LENGTH = 6;
const LINK_CODE_MS = 10 * 60 * 1000;

async function createLinkCode(req, res, sql) {
  const user = requireAuth(req, res);
  if (!user) return undefined;
  const token = randomCode(LINK_CODE_LENGTH);
  const expiresAt = new Date(Date.now() + LINK_CODE_MS).toISOString();
  await sql`UPDATE users SET telegram_link_token = ${token}, telegram_link_token_expires_at = ${expiresAt} WHERE id = ${user.id}`;
  return res.json({ token, expiresAt });
}

// Canjea el código por una sesión de un año: solo puede hacerlo el bot, que garantiza quién es chat_id.
async function verifyLinkCode(req, res, sql) {
  if (!isInternalRequest(req)) return forbidden(res);
  const { token, chat_id } = req.body || {};
  if (!token || !chat_id) return badRequest(res, 'Faltan datos');
  if (typeof token !== 'string') return badRequest(res, 'Token inválido');
  const [user] = await sql`
    UPDATE users
    SET telegram_chat_id = ${String(chat_id)},
        telegram_linked_at = NOW()::text,
        telegram_link_token = NULL,
        telegram_link_token_expires_at = NULL
    WHERE telegram_link_token = ${token.toUpperCase()}
      AND telegram_link_token_expires_at::timestamptz > NOW()
    RETURNING id, username
  `;
  if (!user) {
    log('warn', 'auth.telegram_verify.failed', { token: token.slice(0, 3) + '***' });
    return unauthorized(res, 'Código inválido o expirado');
  }
  return res.json({ ok: true, token: signToken({ id: user.id, username: user.username }, '365d'), username: user.username });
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
  const user = requireAuth(req, res);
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
