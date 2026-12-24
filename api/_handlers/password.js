// Cambio de contraseña con enlace de un solo uso.
const bcrypt = require('bcryptjs');
const { requireAuth, clearCookie, telegramToken } = require('../_auth');
const { badRequest, unauthorized, notFound, forbidden, log } = require('../_http');
const { randomCode, isAdmin, isInternalRequest } = require('../_security');
const { getClientIp, isRateLimited, recordAttempt } = require('../_rate-limit');
const { validatePassword } = require('../_validation');
const { setPassword } = require('../_password-check');
const { isBotConfigured, callBot } = require('../_bot');

const RESET_CODE_LENGTH = 12;
const RESET_CODE_MS = 15 * 60 * 1000;
const RESET_LIMIT = 10;
const DEFAULT_HOST = 'restos-de-juventud.vercel.app';

// null si la sesión que lo pide dejó de valer mientras tanto. El administrador no lleva versión.
async function saveResetCode(sql, userId, sessionVersion = null) {
  const token = randomCode(RESET_CODE_LENGTH);
  const expiresAt = new Date(Date.now() + RESET_CODE_MS).toISOString();
  const [saved] = await sql`
    UPDATE users SET reset_token = ${token}, reset_token_expires_at = ${expiresAt}
    WHERE id = ${userId} AND (${sessionVersion}::int IS NULL OR session_version = ${sessionVersion}::int)
    RETURNING id
  `;
  return saved ? token : null;
}

// Solo el bot: entrega el enlace en el chat vinculado (vincular otro pide la contraseña).
async function createResetCode(req, res, sql) {
  if (!isInternalRequest(req)) return forbidden(res);
  const user = await requireAuth(req, res);
  if (!user) return undefined;
  const token = await saveResetCode(sql, user.id, user.v || 0);
  return token ? res.json({ token }) : unauthorized(res);
}

async function resetPassword(req, res, sql) {
  const { token, password } = req.body || {};
  if (!token || !password) return badRequest(res, 'Datos requeridos');
  if (typeof token !== 'string') return badRequest(res, 'Token inválido o expirado');
  const passwordError = validatePassword(password);
  if (passwordError) return badRequest(res, passwordError);

  const key = `reset:${getClientIp(req)}`;
  if (isRateLimited(key, RESET_LIMIT)) return res.status(429).json({ error: 'Demasiados intentos. Espera 15 minutos.' });

  const [user] = await sql`
    SELECT id FROM users
    WHERE reset_token = ${token}
    AND reset_token_expires_at::timestamptz > NOW()
  `;
  if (!user) {
    recordAttempt(key);
    return badRequest(res, 'Token inválido o expirado');
  }
  const hash = await bcrypt.hash(password, 10);
  const [updated] = await setPassword(sql, user.id, hash, { resetToken: token });
  if (!updated) return badRequest(res, 'Token inválido o expirado');
  await renewBotSession(updated);
  clearCookie(res);
  log('info', 'auth.reset_password.success', { userId: user.id });
  return res.json({ ok: true });
}

// El enlace llega por el Telegram vinculado: ese chat sigue conectado, o no habría cómo recuperar la cuenta otra vez.
async function renewBotSession(user) {
  if (!user?.telegram_chat_id || !isBotConfigured()) return;
  try {
    const r = await callBot('/session', { chat_id: user.telegram_chat_id, token: telegramToken(user) });
    if (!r.ok) log('warn', 'auth.reset_bot_session_failed', { userId: user.id, status: r.status });
  } catch (error) {
    log('warn', 'auth.reset_bot_session_failed', { userId: user.id, error: error.message });
  }
}

async function sendResetLink(target, resetUrl) {
  if (!target.telegram_chat_id || !isBotConfigured()) return false;
  try {
    return (await callBot('/send-reset-link', { chat_id: target.telegram_chat_id, resetUrl, username: target.username })).ok;
  } catch (error) {
    log('warn', 'auth.admin_reset_telegram_fail', { error: error.message });
    return false;
  }
}

async function adminResetPassword(req, res, sql) {
  const admin = await requireAuth(req, res);
  if (!admin) return undefined;
  if (!isAdmin(admin)) return forbidden(res, 'Solo el administrador');
  const { userId } = req.body || {};
  if (!userId) return badRequest(res, 'ID de usuario requerido');
  const [target] = await sql`SELECT id, username, telegram_chat_id FROM users WHERE id = ${userId}`;
  if (!target) return notFound(res, 'Usuario no encontrado');

  const token = await saveResetCode(sql, userId);
  if (!token) return notFound(res, 'Usuario no encontrado');
  const host = req.headers['x-forwarded-host'] || req.headers.host || DEFAULT_HOST;
  const protocol = req.headers['x-forwarded-proto'] || 'https';
  const resetUrl = `${protocol}://${host}?reset=${token}&user=${encodeURIComponent(target.username)}`;
  const sentViaTelegram = await sendResetLink(target, resetUrl);
  log('info', 'auth.admin_reset_password', {
    adminUsername: admin.username, targetUserId: userId, targetUsername: target.username, via: sentViaTelegram ? 'telegram' : 'manual',
  });
  return res.json({ ok: true, resetUrl, sentViaTelegram, username: target.username });
}

module.exports = {
  'reset-token':          { method: 'POST', run: createResetCode },
  'reset-password':       { method: 'POST', run: resetPassword },
  'admin-reset-password': { method: 'POST', run: adminResetPassword },
};
