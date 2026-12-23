// Límite de intentos por clave. Vive en memoria de cada instancia: frena ráfagas, no un ataque distribuido.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_KEYS = 5000;
const attempts = new Map();

function getClientIp(req) {
  const forwarded = (req.headers || {})['x-forwarded-for']; // Vercel lo sobrescribe: no lo controla el cliente
  return forwarded ? forwarded.split(',')[0].trim() : 'unknown';
}

function current(key) {
  const entry = attempts.get(key);
  if (entry && Date.now() <= entry.resetAt) return entry;
  attempts.delete(key);
  return null;
}

function isRateLimited(key, limit) {
  const entry = current(key);
  return !!entry && entry.count >= limit;
}

function recordAttempt(key) {
  const entry = current(key);
  if (entry) { entry.count++; return; }
  if (attempts.size >= MAX_KEYS) attempts.delete(attempts.keys().next().value);
  attempts.set(key, { count: 1, resetAt: Date.now() + WINDOW_MS });
}

// Devuelve un intento que resultó legítimo. No borra los fallos anteriores de la misma clave.
function refundAttempt(key) {
  const entry = current(key);
  if (entry && entry.count > 0) entry.count--;
}

module.exports = { getClientIp, isRateLimited, recordAttempt, refundAttempt };
