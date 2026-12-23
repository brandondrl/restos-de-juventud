// Sesión de cada usuario de Telegram: un JWT de la app guardado en KV.
const { request, internalHeaders } = require('./api.js');

const SESSION_TTL_SECONDS = 31536000;
const REFRESH_BEFORE_SECONDS = 86400;

const sessionKey = userId => `session:${userId}`;

function saveSession(env, userId, token) {
  return env.KV.put(sessionKey(userId), token, { expirationTtl: SESSION_TTL_SECONDS });
}

function secondsToExpiry(token) {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.exp ? payload.exp - Math.floor(Date.now() / 1000) : Infinity;
  } catch {
    return Infinity;
  }
}

async function refreshSession(env, userId, currentToken) {
  const r = await request('/api/auth?action=refresh', {
    method: 'POST', body: {}, headers: { Authorization: `Bearer ${currentToken}` },
  });
  if (!r.ok) return null;
  const { token } = await r.json();
  if (!token) return null;
  await saveSession(env, userId, token);
  return token;
}

// Token vigente (renovado si le queda menos de un día) o null. `expiring`: no se pudo renovar.
async function loadSession(env, userId) {
  const token = await env.KV.get(sessionKey(userId));
  if (!token) return { token: null, expiring: false };
  const remaining = secondsToExpiry(token);
  if (remaining >= REFRESH_BEFORE_SECONDS) return { token, expiring: false };
  const refreshed = await refreshSession(env, userId, token);
  if (refreshed) return { token: refreshed, expiring: false };
  return { token: remaining > 0 ? token : null, expiring: remaining > 0 };
}

async function linkAccount(env, userId, code) {
  const r = await request('/api/auth/telegram-verify', {
    method: 'POST', headers: internalHeaders(env), body: { token: code.toUpperCase(), chat_id: userId },
  });
  if (!r.ok) return null;
  const data = await r.json();
  if (!data.ok) return null;
  await saveSession(env, userId, data.token);
  return data.username;
}

async function replaceSession(env, userId, token) {
  if (await env.KV.get(sessionKey(userId))) await saveSession(env, userId, token);
}

async function clearSession(env, userId) {
  await Promise.all([
    env.KV.delete(sessionKey(userId)),
    env.KV.delete(`pending_mood:${userId}`),
    env.KV.delete(`reminded:${userId}`),
  ]);
}

module.exports = { loadSession, refreshSession, linkAccount, replaceSession, clearSession };
