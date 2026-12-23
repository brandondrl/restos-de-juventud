// Mensajes de riesgo del bot. No calcula nada: todos los números y frases salen del mismo motor
// que carga la web (public/engine/), así que ambos dan siempre el mismo resultado.
const engine = require('../../public/prediction.js');
const { caracasGetDay, caracasGetHours } = require('../../public/timezone.js');

const { DAY_MS, DAYS_FULL, padZero, formatDuration } = engine;
const hourText = hour => `${padZero(hour)}:00`;

const todayPredictions = (outages, now) => engine.dayPredictionsFromHeatmap(engine.buildHeatmap(outages, now), caracasGetDay(now));

function todayForecast(outages, activeOutage, now = new Date(), predictions = todayPredictions(outages, now)) {
  return engine.getDayForecast(predictions, outages, { now, activeOutage: activeOutage || null });
}

function formatRiskMessage(title, day, ranges, forecast) {
  const lines = [
    `🔮 *${title}*`,
    '',
    `⏰ Riesgo: *${ranges}*`,
    `📈 Hora de más riesgo: *${hourText(forecast.peakHour)}* — ${forecast.peakPercent}%`,
  ];
  const margin = engine.marginOfErrorText(forecast, day);
  if (margin) lines.push(`      _${margin}_`);
  const onset = engine.onsetWindowText(forecast.onsetHint, forecast.peakHour);
  if (onset) lines.push(`🕐 Cuando se va a esa hora, suele ser ${onset}`);
  if (forecast.estimatedMinutes) {
    const range = engine.durationRangeText(forecast.estimatedRange);
    lines.push(`⏱ Duración típica: *${formatDuration(forecast.estimatedMinutes)}*${range ? ` (${range})` : ''}`);
  }
  lines.push('', '_Basado en tus registros recientes._');
  return lines.join('\n');
}

function buildTodayRiskMessage(outages, activeOutage, now = new Date()) {
  const predictions = todayPredictions(outages, now);
  const forecast = todayForecast(outages, activeOutage, now, predictions);
  if (forecast.type === 'risk') {
    const isRiskNow = engine.isRiskyHour(predictions[caracasGetHours(now)]);
    return (isRiskNow ? '⚠️ *Estás en una hora de riesgo ahora mismo.*\n\n' : '') + formatRiskMessage('Predicción para hoy', caracasGetDay(now), engine.describeHourRanges(forecast.ranges), forecast);
  }
  const status = engine.forecastStatusText(forecast, engine.summarizePeriod(outages, 'day', now).minutes);
  return `*${status.title}*${status.detail ? `\n${status.detail}` : ''}${activeOutage ? '\n\nUsa /volvio cuando regrese.' : ''}`;
}

function buildTomorrowRiskMessage(outages, now = new Date()) {
  const day = caracasGetDay(new Date(now.getTime() + DAY_MS));
  const dayName = DAYS_FULL[day].toLowerCase();
  const forecast = engine.getTomorrowForecast(outages, null, now);
  if (!forecast) return `ℹ️ Sin datos suficientes para mañana (${dayName}).`;
  if (forecast.type === 'safe') return `✅ Sin riesgo significativo mañana (${dayName}) según tu historial.`;
  return formatRiskMessage(`Predicción para mañana (${dayName})`, day, forecast.ranges, forecast);
}

function buildConsecutiveLine(outages, now = new Date()) {
  const status = engine.getConsecutiveOutageStatus(outages, now);
  if (!status) return '';
  return `\n\n${status.level === 'bajo' ? '💤' : '⚠️'} Históricamente, *${status.percent}%* de probabilidad de otro corte en las próximas ${status.hoursAhead}h.`;
}

function buildReturnLine(outages, elapsedMinutes, now = new Date()) {
  const estimate = engine.getReturnEstimate(outages, elapsedMinutes, now);
  if (estimate) return `\n⏳ Suele volver en unas *${formatDuration(estimate.remainingMinutes)}*`;
  const typical = engine.getTypicalDuration(outages, now);
  return typical ? `\n⚠️ Ya duró más que casi todos tus cortes recientes (típico: *${formatDuration(typical.minutes)}*)` : '';
}

function buildDaySummary(outages, now = new Date()) {
  const { count, minutes, fluctuations } = engine.summarizePeriod(outages, 'day', now);
  if (!count && !fluctuations) return `📋 Hoy: sin cortes registrados aún.`;
  const parts = [];
  if (count) parts.push(`${count} corte${count !== 1 ? 's' : ''} · ${formatDuration(minutes)}`);
  if (fluctuations) parts.push(`${fluctuations} fluctuaci${fluctuations !== 1 ? 'ones' : 'ón'}`);
  return `📋 Hoy: ${parts.join(' · ')}`;
}

const ALERTS = {
  morning: ({ ranges, hour, percent }) => ({
    telegram: `🌅 *Buenos días*\n\nSegún tu historial, hoy hay riesgo entre las *${ranges}*\nPico: *${hour}* (${percent}%)\n\n_Ojo al piojo y pilas con el bombillo_`,
    title: '🌅 Riesgo de corte hoy',
    body: `Según tu historial: ${ranges} — pico ${percent}%`,
  }),
  prehour: ({ hour, percent }) => ({
    telegram: `⏰ En 1 hora entra la hora pico (*${hour}*) según tu historial. Por si las moscas.`,
    title: '⏰ Hora pico en 1 hora',
    body: `${hour} — ${percent}% de probabilidad`,
  }),
  peakhour: ({ percent }) => ({
    telegram: `⚡ *Hora pico ahora* (${percent}%)\n\nSi se va, usa /corte para registrarlo.`,
    title: '⚡ Hora pico ahora',
    body: `${percent}% de probabilidad. Si se va, registra el corte.`,
  }),
};

// Aviso que toca a esta hora ({ kind, telegram, title, body }) o null.
function buildDueAlert(outages, now = new Date()) {
  const forecast = engine.buildForecastForDay(engine.buildHeatmap(outages, now), outages, caracasGetDay(now), { details: false });
  const kind = engine.getDueAlert(forecast, outages, now);
  if (!kind) return null;
  return {
    kind,
    ...ALERTS[kind]({
      ranges: engine.describeHourRanges(forecast.ranges), hour: hourText(forecast.peakHour), percent: forecast.peakPercent,
    }),
  };
}

module.exports = {
  engine, caracasGetHours, todayForecast, formatRiskMessage, buildTodayRiskMessage, buildTomorrowRiskMessage,
  buildConsecutiveLine, buildReturnLine, buildDaySummary, buildDueAlert,
};
