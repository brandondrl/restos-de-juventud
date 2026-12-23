// Entrar, registrarse y mantener la sesión.
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { getUser, getUserFromBearer, requireAuth, signToken, setCookie, clearCookie } = require('../_auth');
const { badRequest, unauthorized, notFound, conflict, log } = require('../_http');
const { isValidCity, isValidZone } = require('../_cities');
const { getClientIp, isRateLimited, recordAttempt, refundAttempt } = require('../_rate-limit');
const { ADMIN_USERNAME } = require('../_security');
const { validatePassword } = require('../_validation');

// Hash de una contraseña al azar: se compara aunque el usuario no exista, para que ambos casos tarden lo mismo.
const DUMMY_HASH = '$2a$10$xYVhaA8iizh0X3ex5.bgI.HR9hHbl6M9FGF/E0ICK/bwG3O.yb4bq';
const SESSION_MS = 90 * 24 * 60 * 60 * 1000;
const LOGIN_LIMIT = 10;
const REGISTER_LIMIT = 5;
const REFRESH_LIMIT = 5;

function openSession(res, user) {
  const token = signToken({ id: user.id, username: user.username });
  setCookie(res, token);
  return { token, expiresAt: new Date(Date.now() + SESSION_MS).toISOString() };
}

function tooManyAttempts(res, ip, action, message) {
  log('warn', 'auth.rate_limited', { ip, action });
  return res.status(429).json({ error: message });
}

async function login(req, res, sql) {
  const { username, password } = req.body || {};
  if (!username || !password) return badRequest(res, 'Datos requeridos');
  if (typeof username !== 'string' || typeof password !== 'string') return badRequest(res, 'Datos inválidos');
  const ip = getClientIp(req);
  const key = `login:${ip}`;
  if (isRateLimited(key, LOGIN_LIMIT)) {
    return tooManyAttempts(res, ip, 'login', 'Demasiados intentos fallidos. Espera 15 minutos.');
  }

  recordAttempt(key); // antes de comprobar: así no se cuelan peticiones simultáneas

  const name = username.toLowerCase();
  const [user] = await sql`SELECT * FROM users WHERE username = ${name}`;
  const valid = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
  if (!user || !valid) {
    log('warn', 'auth.login.failed', { username: name, ip, reason: user ? 'wrong_password' : 'user_not_found' });
    return unauthorized(res, 'Usuario o contraseña incorrectos');
  }

  // Entrar con una cuenta propia no borra los fallos contra otras desde la misma IP.
  refundAttempt(key);
  log('info', 'auth.login.success', { username: user.username, ip });
  const { expiresAt } = openSession(res, user);
  const { id, city, zone, is_public } = user;
  return res.json({ ok: true, user: { id, username: user.username, city, zone, is_public }, expiresAt });
}

function validateRegistration({ username, password, city, zone }) {
  if (!username || !password) return 'Usuario y contraseña requeridos';
  if (typeof username !== 'string') return 'El usuario debe ser texto';
  if (username.length < 3)  return 'El usuario debe tener al menos 3 caracteres';
  if (username.length > 30) return 'El usuario no puede superar 30 caracteres';
  if (!/^[a-zA-Z0-9_]+$/.test(username)) return 'Solo letras, números y guión bajo';
  if (!isValidCity(city)) return 'Ciudad no válida';
  if (!isValidZone(zone)) return 'Zona no válida';
  return validatePassword(password);
}

async function register(req, res, sql) {
  const ip = getClientIp(req);
  const key = `register:${ip}`;
  if (isRateLimited(key, REGISTER_LIMIT)) {
    return tooManyAttempts(res, ip, 'register', 'Demasiados intentos. Espera 15 minutos.');
  }
  const { username, password, city = '', zone = '' } = req.body || {};
  const error = validateRegistration({ username, password, city, zone });
  if (error) return badRequest(res, error);

  const name = username.toLowerCase();
  const [existing] = await sql`SELECT id FROM users WHERE username = ${name}`;
  // El nombre del administrador nunca se puede registrar, aunque esa cuenta se borre.
  if (existing || name === ADMIN_USERNAME) return conflict(res, 'Ese usuario ya existe');
  recordAttempt(key);

  const id = crypto.randomUUID();
  const passwordHash = await bcrypt.hash(password, 10);
  await sql`INSERT INTO users (id, username, password_hash, city, zone) VALUES (${id}, ${name}, ${passwordHash}, ${city}, ${zone})`;
  log('info', 'auth.register.success', { username: name, ip });
  const { expiresAt } = openSession(res, { id, username: name });
  return res.json({ ok: true, user: { id, username: name, city, zone, is_public: true }, expiresAt });
}

function logout(req, res) {
  clearCookie(res);
  return res.json({ ok: true });
}

async function me(req, res, sql) {
  const auth = requireAuth(req, res);
  if (!auth) return undefined;
  const [user] = await sql`SELECT id, username, city, zone, is_public FROM users WHERE id = ${auth.id}`;
  if (!user) return notFound(res, 'Usuario no encontrado');
  return res.json({ ...user, expiresAt: new Date(auth.exp * 1000).toISOString() });
}

// La web se identifica con la cookie; el bot, con Authorization: Bearer.
async function refresh(req, res, sql) {
  const auth = getUser(req) || getUserFromBearer(req);
  if (!auth) return unauthorized(res);
  const key = `refresh:${auth.id}`;
  if (isRateLimited(key, REFRESH_LIMIT)) return res.status(429).json({ error: 'Demasiadas solicitudes. Espera 15 minutos.' });
  recordAttempt(key);
  const [user] = await sql`SELECT id, username FROM users WHERE id = ${auth.id}`;
  if (!user) return unauthorized(res); // cuenta borrada: el token viejo no se renueva
  return res.json({ ok: true, ...openSession(res, user) });
}

module.exports = {
  login:    { method: 'POST', run: login },
  register: { method: 'POST', run: register },
  logout:   { method: 'POST', run: logout },
  me:       { run: me },
  refresh:  { method: 'POST', run: refresh },
};
