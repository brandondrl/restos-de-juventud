const jwt = require('jsonwebtoken');
const { getSql, initDb } = require('./_db');
const { unauthorized } = require('./_http');
const config = require('./_config');

const SESSION_MS = 90 * 24 * 60 * 60 * 1000;
const TELEGRAM_SESSION = '365d';

function getSecret() {
  if (!config.JWT_SECRET) {
    console.error('[Config] JWT_SECRET no configurado');
    throw new Error('Error de configuración del servidor. Contacta con el administrador.');
  }
  return config.JWT_SECRET;
}

function verifyToken(token) {
  try {
    return token ? jwt.verify(token, getSecret(), { algorithms: ['HS256'] }) : null;
  } catch {
    return null;
  }
}

// La firma no basta: cambiar la contraseña sube session_version y deja fuera las sesiones anteriores.
// Las creadas antes de existir ese número no lo llevan y valen como 0. Si la base falla, lanza (500):
// un 401 haría que la web cerrara la sesión por un problema pasajero.
async function currentSession(claims) {
  if (!claims) return null;
  const sql = getSql();
  await initDb(sql);
  const [user] = await sql`SELECT session_version FROM users WHERE id = ${claims.id}`;
  return user && user.session_version === (claims.v || 0) ? claims : null;
}

function getUser(req) {
  const match = (req.headers.cookie || '').match(/(?:^|;\s*)auth=([^;]+)/);
  return currentSession(verifyToken(match && match[1]));
}

async function requireAuth(req, res) {
  const user = await getUser(req);
  if (!user) { unauthorized(res); return null; }
  return user;
}

function signToken(payload, expiresIn = '90d') {
  return jwt.sign(payload, getSecret(), { expiresIn });
}

function setCookie(res, token) {
  const secure = config.VERCEL_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `auth=${token}; HttpOnly; Path=/; SameSite=Lax; Max-Age=7776000${secure}`);
}

function clearCookie(res) {
  res.setHeader('Set-Cookie', 'auth=; HttpOnly; Path=/; Max-Age=0');
}

function getUserFromBearer(req) {
  const header = req.headers.authorization || '';
  return currentSession(verifyToken(header.startsWith('Bearer ') && header.slice(7)));
}

const sessionClaims = user => ({ id: user.id, username: user.username, v: user.session_version || 0 });

function openSession(res, user) {
  const token = signToken(sessionClaims(user));
  setCookie(res, token);
  return { token, expiresAt: new Date(Date.now() + SESSION_MS).toISOString() };
}

const telegramToken = user => signToken(sessionClaims(user), TELEGRAM_SESSION);

module.exports = { getUser, requireAuth, signToken, setCookie, clearCookie, getUserFromBearer, openSession, telegramToken };
