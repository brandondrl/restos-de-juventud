// Mensajes de riesgo del bot. No calcula nada: todos los números y frases salen del mismo motor
// que carga la web (public/engine/), así que ambos dan siempre el mismo resultado.
const engine = require('../../public/prediction.js');
const { caracasGetDay, caracasGetHours } = require('../../public/timezone.js');

const { DAY_MS, DAYS_FULL, formatDuration } = engine;

const todayPredictions = (outages, now) => engine.dayPredictionsFromHeatmap(engine.buildHeatmap(outages, now), caracasGetDay(now));

function todayForecast(outages, activeOutage, now = new Date(), predictions = todayPredictions(outages, now)) {
  return engine.getDayForecast(predictions, outages, { now, activeOutage: activeOutage || null });
}

// Lo mismo que muestra la tarjeta del pronóstico en la web (answerHtml en public/ui.js).
function formatAnswer({ title, detail, lines, peak, notice, extra }, { heading = '', yesterday = null } = {}) {
  return [
    ...(heading ? [`🔮 *${heading}*`, ''] : []),
    `*${title}*`,
    ...(detail ? [detail] : []),
    ...(lines.length ? ['', ...lines.map((line, i) => `${i ? '👀' : '⚡'} *${line}*`)] : []),
    ...(peak ? [`📈 ${peak}`] : []),
    ...(notice ? ['', `_${notice}_`, '', ...extra] : []),
    ...(yesterday ? ['', engine.yesterdayText(yesterday)] : []),
  ].join('\n');
}

function buildTodayRiskMessage(outages, activeOutage, now = new Date()) {
  const predictions = todayPredictions(outages, now);
  const forecast = todayForecast(outages, activeOutage, now, predictions);
  const minutesToday = engine.summarizePeriod(outages, 'day', now).minutes;
  const answer = engine.getTodayAnswer(forecast, outages, { now, activeOutage, minutesToday });
  const message = formatAnswer(answer, {
    heading: answer.lines.length ? 'Predicción para hoy' : '',
    yesterday: forecast.type === 'nodata' ? null : engine.getYesterdayCheck(outages, now, activeOutage),
  });
  const isRiskNow = forecast.type === 'risk' && answer.tone !== 'good' && engine.isRiskyHour(predictions[caracasGetHours(now)]);
  return `${isRiskNow ? '⚠️ *Estás en una hora de riesgo ahora mismo.*\n\n' : ''}${message}${buildFluctuationLine(outages, now, activeOutage)}${activeOutage ? '\n\nUsa /volvio cuando regrese.' : ''}`;
}

function buildTomorrowRiskMessage(outages, now = new Date(), activeOutage = null) {
  const dayName = DAYS_FULL[caracasGetDay(new Date(now.getTime() + DAY_MS))].toLowerCase();
  const heatmap = engine.buildHeatmap(outages, now);
  const answer = engine.getTomorrowAnswer(engine.getTomorrowForecast(outages, heatmap, now), outages, { heatmap, now, activeOutage });
  return formatAnswer(answer, { heading: `Predicción para mañana (${dayName})` });
}

// Mismo aviso y mismas frases que la tarjeta de la web (buildFluctuationNotice en public/ui.js).
function buildFluctuationLine(outages, now = new Date(), activeOutage = null) {
  const notice = engine.getFluctuationNotice(outages, { now, activeOutage });
  return notice ? `\n\n🔌 *${notice.title}*\n${notice.detail}` : '';
}

// El aviso de hoy: { hour: hora en la que se envía, 20 minutos antes de la franja, message }. null sin horario claro.
function buildFluctuationAlert(outages, now = new Date()) {
  const window = engine.getFluctuationWindow(outages, now);
  if (!window) return null;
  const { title, detail } = engine.fluctuationWindowText(window);
  return { hour: window.from - 1, message: `🔌 *En 20 minutos: ${title.replace('Posibles', 'posibles')}*\n\n${detail}` };
}

function buildConsecutiveLine(outages, now = new Date()) {
  const status = engine.getConsecutiveOutageStatus(outages, now);
  if (!status) return '';
  return `\n\n${engine.chanceLevel(status.percent / 100) === 'baja' ? '💤' : '⚠️'} ${engine.againText(status)}`;
}

function buildReturnLine(outages, elapsedMinutes, now = new Date()) {
  const text = engine.returnText(engine.getReturnEstimate(outages, elapsedMinutes, now), engine.getTypicalDuration(outages, now), elapsedMinutes, now);
  return text ? `\n⏳ *${text.title}*${text.detail ? `\n${text.detail}` : ''}` : '';
}

function buildDaySummary(outages, now = new Date()) {
  const { count, minutes, fluctuations } = engine.summarizePeriod(outages, 'day', now);
  if (!count && !fluctuations) return `📋 Hoy: sin cortes registrados aún.`;
  const parts = [];
  if (count) parts.push(`${count} corte${count !== 1 ? 's' : ''} · ${formatDuration(minutes)}`);
  if (fluctuations) parts.push(`${fluctuations} fluctuaci${fluctuations !== 1 ? 'ones' : 'ón'}`);
  return `📋 Hoy: ${parts.join(' · ')}`;
}

// Aviso que toca a esta hora ({ kind, telegram, title, body }) o null.
function buildDueAlert(outages, now = new Date()) {
  if (engine.hadCorteToday(outages, now)) return null; // no toca: así no se calcula el mapa de todos cada hora
  const forecast = engine.buildForecastForDay(engine.buildHeatmap(outages, now), outages, caracasGetDay(now), { details: false });
  const kind = engine.getDueAlert(forecast, outages, now);
  if (!kind) return null;
  const { title, body, lines = [body] } = engine.alertText(kind, { ...forecast, plan: engine.getDayPlan(outages, now, caracasGetHours(now)), chance: engine.getDayChance(outages, now) });
  const closing = { morning: '_Ojo al piojo y pilas con el bombillo_', prehour: 'Por si las moscas.', peakhour: 'Usa /corte para registrarlo.' }[kind];
  return { kind, title, body, telegram: `*${title}*\n\n${lines.join('\n')}\n\n${closing}` };
}

module.exports = {
  engine, caracasGetHours, todayForecast, buildTodayRiskMessage, buildTomorrowRiskMessage,
  buildFluctuationLine, buildFluctuationAlert, buildConsecutiveLine, buildReturnLine, buildDaySummary, buildDueAlert,
};
