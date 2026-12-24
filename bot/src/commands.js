// Comandos del bot. Agregar uno = agregar una función a COMMANDS.
const { API, request, getJson, internalHeaders } = require('./api.js');
const { STRINGS, MOOD_MAP, MOOD_LABELS, escapeMarkdown } = require('./messages.js');
const { send, answerCallback } = require('./telegram.js');
const { loadSession, refreshSession, linkAccount, clearSession } = require('./session.js');
const risk = require('./risk.js');

const { formatDuration, summarizePeriod, isCompletedCorte, sumMinutes } = risk.engine;
const PENDING_MOOD_TTL_SECONDS = 86400;
const DEDUPE_SECONDS = 90;
const APP_BUTTON = [[{ text: '🌐 Ir a la app', url: API }]];
const BACK_BUTTON = [[{ text: '💡 Ya volvió la luz', callback_data: '/volvio' }]];

const minutesBetween = (start, end) => (new Date(end) - new Date(start)) / 60000;

function generateId() {
  return crypto.randomUUID().replace(/-/g, '').slice(0, 20);
}

const dedupeKey = (userId, action) => `dedup:${userId}:${action}:${Math.floor(Date.now() / (DEDUPE_SECONDS * 1000))}`;

// Lo que no se guardó se puede reintentar enseguida.
async function forgetAction(env, userId, action) {
  await env.KV.delete(dedupeKey(userId, action));
}

async function isDuplicate(env, userId, action) {
  const key = dedupeKey(userId, action);
  if (await env.KV.get(key)) return true;
  await env.KV.put(key, '1', { expirationTtl: DEDUPE_SECONDS });
  return false;
}

// Escritura en la API; si falla avisa al usuario y devuelve false.
async function write({ env, chatId, session }, path, options) {
  const r = await request(path, { method: 'POST', token: session, ...options });
  if (r.ok) return true;
  if (r.status === 409) await send(env, chatId, `ℹ️ ${(await r.json()).error}.`); // la web cambió algo justo antes
  else await send(env, chatId, r.status === 401 ? STRINGS.unauthorized : STRINGS.error);
  return false;
}

// Corte abierto (null si no hay), o undefined tras avisar del error: un fallo nunca se toma por "hay luz".
async function requireActive({ env, chatId, session }) {
  const r = await request('/api/active', { token: session });
  if (r.ok) return r.json();
  await send(env, chatId, r.status === 401 ? STRINGS.unauthorized : STRINGS.error);
  return undefined;
}

// Lista de eventos, o null tras avisar del error.
async function requireOutages({ env, chatId, session }) {
  const outages = await getJson('/api/outages', { token: session });
  if (!outages) await send(env, chatId, STRINGS.error);
  return outages;
}

// --- Comandos sin sesión ---

async function start(ctx) {
  const { env, userId, chatId, args } = ctx;
  if (!args[0]) return send(env, chatId, STRINGS.welcome, APP_BUTTON);
  const username = await linkAccount(env, userId, args[0]);
  return username
    ? send(env, chatId, STRINGS.linked(username))
    : send(env, chatId, STRINGS.invalidToken, APP_BUTTON);
}

function help({ env, chatId }) {
  return send(env, chatId, STRINGS.help);
}

// --- Registro ---

async function startOutage(ctx) {
  const { env, userId, chatId, session } = ctx;
  if (await isDuplicate(env, userId, 'start')) return send(env, chatId, STRINGS.duplicate);
  const active = await requireActive(ctx);
  if (active === undefined) return forgetAction(env, userId, 'start');
  if (active) return send(env, chatId, STRINGS.outageAlreadyActive(risk.engine.sinceText(active.start)));
  const now = new Date();
  if (!await write(ctx, '/api/active', { body: { id: generateId(), start: now.toISOString() } })) return forgetAction(env, userId, 'start');
  await env.KV.delete(`reminded:${userId}`);
  const outages = await getJson('/api/outages', { token: session });
  const back = outages ? risk.buildReturnLine(outages, 0, now) : '';
  return send(env, chatId, STRINGS.outageStarted(risk.engine.spokenTime(now), back, outages ? risk.buildDaySummary(outages, now) : ''), BACK_BUTTON);
}

// La hora de regreso es la de /volvio, no la de cuando se contesta el ánimo.
async function endOutage(ctx) {
  const { env, userId, chatId, session } = ctx;
  if (await isDuplicate(env, userId, 'end')) return send(env, chatId, STRINGS.duplicate);
  const active = await requireActive(ctx);
  if (active === undefined) return forgetAction(env, userId, 'end');
  if (!active) return send(env, chatId, STRINGS.noActiveOutage);
  const pending = await readPendingMood(env, userId);
  if (!pending || pending.outageId !== active.id) {
    await env.KV.put(
      `pending_mood:${userId}`,
      JSON.stringify({ outageId: active.id, outageStart: active.start, outageEnd: new Date().toISOString() }),
      { expirationTtl: PENDING_MOOD_TTL_SECONDS }
    );
  }
  return send(env, chatId, STRINGS.askMood);
}

async function readPendingMood(env, userId) {
  try {
    return JSON.parse(await env.KV.get(`pending_mood:${userId}`));
  } catch {
    return null;
  }
}

async function answerMood(ctx, pending) {
  const { env, userId, chatId, session, text } = ctx;
  const mood = MOOD_MAP[text];
  if (!mood) return send(env, chatId, STRINGS.moodInvalid);

  // Si el corte ya se cerró por la web (o hay otro abierto), no se pisa ese registro.
  const active = await requireActive(ctx);
  if (active === undefined) return undefined;
  if (!active || active.id !== pending.outageId) {
    await env.KV.delete(`pending_mood:${userId}`);
    return send(env, chatId, STRINGS.moodStale);
  }

  const end = pending.outageEnd || new Date().toISOString();
  const minutes = minutesBetween(pending.outageStart, end);
  const outage = { id: pending.outageId, start: pending.outageStart, end, duration_minutes: minutes, type: 'corte', mood };
  const saved = await request('/api/outages', { method: 'POST', token: session, body: { ...outage, closing: true } });
  if (saved.status === 409) {
    await env.KV.delete(`pending_mood:${userId}`);
    return send(env, chatId, STRINGS.moodStale);
  }
  if (!saved.ok) return send(env, chatId, saved.status === 401 ? STRINGS.unauthorized : STRINGS.error);
  await request(`/api/active?id=${encodeURIComponent(outage.id)}`, { method: 'DELETE', token: session });
  await env.KV.delete(`pending_mood:${userId}`);
  await env.KV.delete(`reminded:${userId}`);

  const outages = await getJson('/api/outages', { token: session }) || [];
  const now = new Date();
  return send(env, chatId, STRINGS.outageEnded(formatDuration(minutes), mood, risk.buildDaySummary(outages, now)) + risk.buildConsecutiveLine(outages, now));
}

async function fluctuation(ctx) {
  const { env, userId, chatId, session } = ctx;
  if (await isDuplicate(env, userId, 'fluc')) return send(env, chatId, STRINGS.duplicate);
  const active = await requireActive(ctx);
  if (active === undefined) return forgetAction(env, userId, 'fluc');
  if (active) return send(env, chatId, STRINGS.fluctuationDuringOutage);
  const now = new Date();
  const at = now.toISOString();
  if (!await write(ctx, '/api/outages', { body: { id: generateId(), start: at, end: at, duration_minutes: 0, type: 'fluctuacion' } })) return forgetAction(env, userId, 'fluc');
  const outages = await getJson('/api/outages', { token: session });
  return send(env, chatId, STRINGS.fluctuationSaved(risk.engine.spokenTime(now)) + (outages ? risk.buildFluctuationLine(outages, now) : ''));
}

// --- Consultas ---

async function status(ctx) {
  const { env, chatId, session } = ctx;
  const active = await requireActive(ctx);
  if (active === undefined) return undefined;
  if (!active) return send(env, chatId, STRINGS.statusOff);
  const elapsed = minutesBetween(active.start, new Date());
  const outages = await getJson('/api/outages', { token: session }) || [];
  return send(env, chatId,
    `⚡ Sin luz desde *${risk.engine.sinceText(active.start)}*\nLlevas *${formatDuration(elapsed)}* sin luz${risk.buildReturnLine(outages, elapsed)}`,
    BACK_BUTTON);
}

async function today(ctx) {
  const outages = await requireOutages(ctx);
  if (!outages) return undefined;
  const active = await requireActive(ctx);
  if (active === undefined) return undefined;
  const { count, minutes, fluctuations } = summarizePeriod(outages, 'day');
  const lines = ['📅 *Hoy*', ''];
  if (active) lines.push(`⚡ Corte activo desde ${risk.engine.sinceText(active.start)}`);
  lines.push(`🔴 Cortes: *${count}* · ${formatDuration(minutes)}`, `🔌 Fluctuaciones: *${fluctuations}*`);
  if (!count && !fluctuations && !active) lines.push('', '✅ Sin incidencias hoy.');
  return send(ctx.env, ctx.chatId, lines.join('\n'));
}

const periodSummary = (period, label) => async ctx => {
  const outages = await requireOutages(ctx);
  if (!outages) return undefined;
  const { count, minutes, fluctuations } = summarizePeriod(outages, period);
  return send(ctx.env, ctx.chatId,
    `📊 *Resumen ${label}*\n\n⚡ Cortes: *${count}*\n⏱ Total sin luz: *${formatDuration(minutes)}*\n🔌 Fluctuaciones: *${fluctuations}*`);
};

async function riskToday(ctx) {
  const outages = await requireOutages(ctx);
  if (!outages) return undefined;
  const active = await requireActive(ctx);
  if (active === undefined) return undefined;
  return send(ctx.env, ctx.chatId, risk.buildTodayRiskMessage(outages, active));
}

async function riskTomorrow(ctx) {
  const outages = await requireOutages(ctx);
  if (!outages) return undefined;
  const active = await requireActive(ctx);
  if (active === undefined) return undefined;
  return send(ctx.env, ctx.chatId, risk.buildTomorrowRiskMessage(outages, new Date(), active));
}

// --- Cuenta ---

async function resetPassword({ env, chatId, session }) {
  const data = await getJson('/api/auth/reset-token', { method: 'POST', token: session, headers: internalHeaders(env), body: {} });
  if (!data) return send(env, chatId, STRINGS.error);
  return send(env, chatId, `🔑 *Cambio de contraseña*\n\nAbre este enlace (válido 15 min):\n${API}?reset=${data.token}\n\n_No lo compartas con nadie._`);
}

async function renew({ env, userId, chatId, session }) {
  return send(env, chatId, await refreshSession(env, userId, session) ? STRINGS.renewOk : STRINGS.renewFail);
}

async function disconnect({ env, userId, chatId, session }) {
  const outages = await getJson('/api/outages', { token: session });
  const completed = (outages || []).filter(isCompletedCorte);
  const summary = outages ? `Registraste *${completed.length}* cortes · *${formatDuration(sumMinutes(completed))}* sin luz en total.` : '';
  const unlinked = await request('/api/auth/telegram-unlink', { method: 'POST', token: session, body: {} });
  if (!unlinked.ok) return send(env, chatId, STRINGS.error);
  await clearSession(env, userId);
  return send(env, chatId, STRINGS.disconnected(summary));
}

// `session: false` no exige cuenta vinculada; `privateOnly` nunca responde en un grupo.
const COMMANDS = {
  '/start':        { run: start, session: false, privateOnly: true },
  '/ayuda':        { run: help, session: false },
  '/corte':        { run: startOutage },
  '/volvio':       { run: endOutage },
  '/fluctuacion':  { run: fluctuation },
  '/estado':       { run: status },
  '/hoy':          { run: today },
  '/semana':       { run: periodSummary('week', 'esta semana') },
  '/mes':          { run: periodSummary('month', 'este mes') },
  '/probabilidad': { run: riskToday },
  '/manana':       { run: riskTomorrow },
  '/mañana':       { run: riskTomorrow },
  '/resetpass':    { run: resetPassword, privateOnly: true },
  '/renovar':      { run: renew },
  '/desconectar':  { run: disconnect },
};

async function handleMessage(env, { userId, chatId, isGroup, text }) {
  const [rawCommand, ...args] = text.trim().split(/\s+/);
  const name = rawCommand.toLowerCase().replace(`@${(env.BOT_USERNAME || '').toLowerCase()}`, '');
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : null;
  const ctx = { env, userId, chatId, args, text: text.trim() };

  if (command && command.privateOnly && isGroup) {
    return send(env, chatId, `${STRINGS.groupOnly} @${escapeMarkdown(env.BOT_USERNAME)}`);
  }
  if (command && command.session === false) return command.run(ctx);

  ctx.session = (await loadSession(env, userId)).token;
  if (!ctx.session) return send(env, chatId, STRINGS.notLinked, APP_BUTTON);

  if (!name.startsWith('/')) {
    const pending = await readPendingMood(env, userId);
    if (pending) return answerMood(ctx, pending);
  }
  return command ? command.run(ctx) : send(env, chatId, STRINGS.unknown);
}

async function handleUpdate(env, update) {
  if (update.callback_query) {
    const { id, from, message, data } = update.callback_query;
    await answerCallback(env, id);
    if (!message || !data) return;
    await handleMessage(env, { userId: from.id, chatId: message.chat.id, isGroup: message.chat.type !== 'private', text: data });
    return;
  }
  const { message } = update;
  if (!message || !message.text || !message.from) return;
  await handleMessage(env, {
    userId: message.from.id, chatId: message.chat.id, isGroup: message.chat.type !== 'private', text: message.text,
  });
}

module.exports = { handleUpdate, COMMANDS };
