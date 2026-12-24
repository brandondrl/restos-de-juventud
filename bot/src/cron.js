// Tarea cada 5 min: recordatorios de cortes abiertos, avisos del día (buenos días y fluctuaciones) y sesiones por vencer.
const { getJson, internalHeaders, request } = require('./api.js');
const { REMINDERS } = require('./messages.js');
const { send } = require('./telegram.js');
const { loadSession } = require('./session.js');
const { buildMorningAlert, buildFluctuationAlert, caracasGetHours, engine } = require('./risk.js');
const { caracasDateStr } = require('../../public/timezone.js');

const REMINDER_TTL_SECONDS = 7 * 86400;
const ALERT_TTL_SECONDS = 86400;
const FIRST_ALERT_HOUR = 5; // a esta hora se calcula el aviso de fluctuaciones del día
const FLUCTUATION_MINUTE = 40; // 20 minutos antes de que empiece la franja
const fluctuationKey = (hour, chatId) => `fluct_due:${hour}:${chatId}`;
const RENEW_BUTTON = [[{ text: '🔄 Renovar sesión', callback_data: '/renovar' }]];

// Un usuario con error no debe dejar sin avisos a los demás.
async function forEachSafely(items, task) {
  for (const item of items) {
    try {
      await task(item);
    } catch (error) {
      console.error(JSON.stringify({ level: 'error', message: 'cron.user_failed', error: error.message }));
    }
  }
}

async function readSentReminders(env, key, outageId) {
  try {
    const stored = JSON.parse(await env.KV.get(key));
    return stored && stored.outageId === outageId ? stored.sent : [];
  } catch {
    return [];
  }
}

async function remindActiveOutage(env, { telegram_chat_id: chatId, start_time: start, outage_id: outageId }, now) {
  const elapsed = (now - new Date(start)) / 60000;
  if (elapsed < REMINDERS[0].minutes) return;
  const key = `reminded:${chatId}`;
  const sent = await readSentReminders(env, key, outageId);
  const due = REMINDERS.find(r => elapsed >= r.minutes && !sent.includes(r.minutes));
  if (!due) return;
  const message = due.messages[Math.floor(Math.random() * due.messages.length)];
  await send(env, chatId, message(engine.formatDuration(elapsed)));
  await env.KV.put(key, JSON.stringify({ outageId, sent: [...sent, due.minutes] }), { expirationTtl: REMINDER_TTL_SECONDS });
}

async function warnExpiringSession(env, chatId) {
  const key = `renew_notified:${chatId}`;
  if (await env.KV.get(key)) return;
  await send(env, chatId, `🔑 Tu sesión expira en menos de 24h. Usa el botón para renovarla automáticamente.`, RENEW_BUTTON);
  await env.KV.put(key, '1', { expirationTtl: 86400 });
}

async function sendPush(env, subscription, { title, body }) {
  if (!subscription) return;
  try {
    await request('/api/push', {
      method: 'POST', headers: internalHeaders(env), body: { subscription: JSON.parse(subscription), title, body },
    });
  } catch (error) {
    console.error(JSON.stringify({ level: 'warn', message: 'cron.push_failed', error: error.message }));
  }
}

async function sendMorningAlert(env, { telegram_chat_id: chatId, push_subscription: subscription }, { token, outages, now }) {
  const alert = buildMorningAlert(outages, now);
  if (!alert) return;
  const key = `notif:${chatId}:${caracasDateStr(now)}:morning`;
  if (await env.KV.get(key)) return;
  const active = await request('/api/active', { token });
  if (!active.ok || await active.json()) return; // sin luz, o no se sabe

  await send(env, chatId, alert.telegram);
  await sendPush(env, subscription, alert);
  await env.KV.put(key, '1', { expirationTtl: ALERT_TTL_SECONDS });
}

async function alertUser(env, user, now) {
  const chatId = user.telegram_chat_id;
  const { token, expiring } = await loadSession(env, chatId);
  if (expiring) await warnExpiringSession(env, chatId);
  // Solo a esas dos horas hace falta el historial: antes se descargaba y se calculaba el de todos en cada una.
  const isFirstHour = caracasGetHours(now) === FIRST_ALERT_HOUR;
  if (!token || !(isFirstHour || engine.isMorningAlertHour(now))) return;
  const outages = await getJson('/api/outages', { token });
  if (!outages) return;
  await sendMorningAlert(env, user, { token, outages, now });

  // No cambia durante el día: se calcula una vez y queda escrito hasta su hora (Cloudflare limita el cálculo de cada ejecución).
  const fluctuation = isFirstHour && buildFluctuationAlert(outages, now);
  if (fluctuation) await env.KV.put(fluctuationKey(fluctuation.hour, chatId), fluctuation.message, { expirationTtl: ALERT_TTL_SECONDS });
}

// Un solo mensaje al día por persona: se escribe uno al día y se borra antes de enviar.
async function sendFluctuationAlert(env, key, chatId) {
  const message = await env.KV.get(key);
  await env.KV.delete(key);
  const { token } = await loadSession(env, chatId);
  if (!message || !token) return;
  const active = await request('/api/active', { token });
  if (!active.ok || await active.json()) return; // sin luz, o no se sabe
  await send(env, chatId, message);
}

async function handleCron(env, now = new Date()) {
  const internal = { headers: internalHeaders(env) };
  await forEachSafely(await getJson('/api/active-sessions', internal) || [], row => remindActiveOutage(env, row, now));

  const minute = now.getUTCMinutes();
  if (minute >= FLUCTUATION_MINUTE && minute < FLUCTUATION_MINUTE + 5) {
    const prefix = fluctuationKey(caracasGetHours(now), '');
    const { keys } = await env.KV.list({ prefix });
    await forEachSafely(keys, ({ name }) => sendFluctuationAlert(env, name, name.slice(prefix.length)));
  }

  // Lo de cada usuario se revisa solo al empezar la hora.
  if (minute >= 5 || caracasGetHours(now) < FIRST_ALERT_HOUR) return;
  await forEachSafely(await getJson('/api/telegram-users', internal) || [], user => alertUser(env, user, now));
}

module.exports = { handleCron };
