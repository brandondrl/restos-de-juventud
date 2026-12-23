// Piezas de seguridad compartidas por los endpoints.
const crypto = require('crypto');
const config = require('./_config');

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin caracteres que se confundan (I, L, O, 0, 1)
const ADMIN_USERNAME = 'brandon';

const sha256 = value => crypto.createHash('sha256').update(String(value)).digest();

// Petición del bot. Falla cerrado: sin ADMIN_SECRET configurado, nadie es interno.
function isInternalRequest(req) {
  const received = (req.headers || {})['x-internal-secret'];
  if (!config.ADMIN_SECRET || typeof received !== 'string') return false;
  return crypto.timingSafeEqual(sha256(received), sha256(config.ADMIN_SECRET));
}

function randomCode(length) {
  return Array.from({ length }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join('');
}

function isAdmin(user) {
  return !!user && user.username === ADMIN_USERNAME;
}

module.exports = { isInternalRequest, randomCode, isAdmin, ADMIN_USERNAME };
