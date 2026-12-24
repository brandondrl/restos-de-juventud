// Pide otra vez la contraseña antes de un cambio delicado: tener la sesión abierta no basta (teléfono prestado o robado).
const bcrypt = require('bcryptjs');
const { isRateLimited, recordAttempt, refundAttempt } = require('./_rate-limit');

const PASSWORD_LIMIT = 10;

// Devuelve { status, message } si no se puede seguir, o null si la contraseña es la de la cuenta.
async function checkCurrentPassword(sql, userId, password) {
  if (!password || typeof password !== 'string') return { status: 400, message: 'Contraseña actual requerida' };
  const key = `password:${userId}`;
  if (isRateLimited(key, PASSWORD_LIMIT)) return { status: 429, message: 'Demasiados intentos. Espera 15 minutos.' };
  recordAttempt(key); // antes de comprobar: así no se cuelan peticiones simultáneas
  const [row] = await sql`SELECT password_hash FROM users WHERE id = ${userId}`;
  if (!row || !await bcrypt.compare(password, row.password_hash)) return { status: 400, message: 'Contraseña actual incorrecta' };
  refundAttempt(key);
  return null;
}

// Cierra todas las sesiones abiertas y anula los códigos pendientes de recuperar la cuenta o vincular Telegram.
// Exige lo que autorizó el cambio (la versión de la sesión o el código de recuperar): si otro cambio se adelantó, no devuelve fila.
function setPassword(sql, userId, hash, { sessionVersion = null, resetToken = null }) {
  return sql`
    UPDATE users
    SET password_hash = ${hash}, session_version = session_version + 1,
        reset_token = NULL, reset_token_expires_at = NULL,
        telegram_link_token = NULL, telegram_link_token_expires_at = NULL
    WHERE id = ${userId}
      AND (${sessionVersion}::int IS NULL OR session_version = ${sessionVersion}::int)
      AND (${resetToken}::text IS NULL OR reset_token = ${resetToken}::text)
    RETURNING id, username, session_version, telegram_chat_id
  `;
}

module.exports = { checkCurrentPassword, setPassword };
