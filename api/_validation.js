// Validación de entradas. Cada función devuelve el mensaje de error, o null si es válida.
const MAX_ID_LENGTH = 64;
const MAX_NOTES_LENGTH = 120;
const MAX_OUTAGE_DAYS = 31;
const FUTURE_TOLERANCE_MS = 24 * 3600000;
const EARLIEST_MS = Date.UTC(2000, 0, 1);
const MIN_PASSWORD_LENGTH = 6;
const MAX_PASSWORD_LENGTH = 72; // bcrypt ignora lo que pase de 72 bytes
const EVENT_TYPES = ['corte', 'fluctuacion'];

// Servicios de push de los navegadores: el servidor hace peticiones a este endpoint, así que no puede ser cualquiera (SSRF).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/];

// JavaScript acepta como fecha textos que Postgres rechaza; se guarda siempre en un único formato.
const toIso = value => new Date(value).toISOString();
const ID_PATTERN = /^[\w.:-]+$/;

const isValidDate = value => typeof value === 'string' && !isNaN(Date.parse(value));

function validateEventStart({ id, start }) {
  if (!id || !start) return 'id y start requeridos';
  if (typeof id !== 'string') return 'id debe ser texto';
  if (id.length > MAX_ID_LENGTH) return 'id demasiado largo';
  if (!ID_PATTERN.test(id)) return 'id con caracteres no válidos';
  if (!isValidDate(start)) return 'start debe ser una fecha válida';
  const time = Date.parse(start);
  if (time < EARLIEST_MS || time > Date.now() + FUTURE_TOLERANCE_MS) return 'start fuera de rango';
  return null;
}

function validateOutage(outage) {
  const { start, end, duration_minutes, type, mood, notes } = outage;
  const startError = validateEventStart(outage);
  if (startError) return startError;
  if (end != null) {
    if (!isValidDate(end)) return 'end debe ser una fecha válida';
    const elapsed = Date.parse(end) - Date.parse(start);
    if (elapsed < 0) return 'end no puede ser anterior a start';
    if (elapsed > MAX_OUTAGE_DAYS * 86400000) return 'el corte es demasiado largo';
  }
  if (duration_minutes != null && (typeof duration_minutes !== 'number' || !(duration_minutes >= 0))) return 'duration_minutes debe ser un número válido';
  if (type != null && !EVENT_TYPES.includes(type)) return 'type debe ser corte o fluctuacion';
  if (mood != null && (!Number.isInteger(mood) || mood < 1 || mood > 6)) return 'mood debe ser un entero entre 1 y 6';
  if (notes != null && (typeof notes !== 'string' || notes.length > MAX_NOTES_LENGTH)) return `notes no puede superar ${MAX_NOTES_LENGTH} caracteres`;
  return null;
}

function validatePassword(password) {
  if (typeof password !== 'string') return 'La contraseña debe ser texto';
  if (password.length < MIN_PASSWORD_LENGTH) return `Mínimo ${MIN_PASSWORD_LENGTH} caracteres`;
  if (Buffer.byteLength(password) > MAX_PASSWORD_LENGTH) return `Máximo ${MAX_PASSWORD_LENGTH} caracteres`;
  return null;
}

function validatePushSubscription(subscription) {
  if (typeof subscription?.endpoint !== 'string') return 'subscription inválida';
  // Sobre el texto y no con new URL(): web-push usa otro analizador, y con un host como "malo.com{.push.apple.com"
  // cada uno entiende un destino distinto. Sin usuario, puerto ni caracteres raros, ambos leen lo mismo.
  const [, host] = /^https:\/\/([a-z0-9.-]+)\/[\x21-\x7e]*$/.exec(subscription.endpoint) || [];
  return host && PUSH_HOSTS.some(allowed => allowed.test(host)) ? null : 'subscription inválida';
}

module.exports = { toIso, validateEventStart, validateOutage, validatePassword, validatePushSubscription };
