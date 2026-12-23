// La web y el bot comparten motor (ver "un solo motor" en engine.integrity.test.js). Aquí se comprueba
// lo que falta: que los MENSAJES del bot muestran exactamente lo que calcula y escribe la web.
const fs = require('fs');
const path = require('path');
const engine = require('../../public/prediction.js');
const { predictionsForDay, tomorrowDayOfWeek } = require('../../public/chart-data.js');
const { caracasGetDay } = require('../../public/timezone.js');
const bot = require('../../bot/src/risk.js');
const { STRINGS } = require('../../bot/src/messages.js');

const DAY = 86400000;
const loadFixture = name => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `${name}.json`), 'utf8'));
const NAMES = ['a-usuario-nuevo', 'b-seis-semanas', 'c-cambio-patron', 'd-cruce-medianoche', 'e-fluctuaciones'];
const hourText = hour => `${engine.padZero(hour)}:00`;

const cases = NAMES.flatMap(name => {
  const { outages, now } = loadFixture(name);
  return Array.from({ length: 7 }, (_, k) => [`${name} +${k} d`, outages, new Date(Date.parse(now) + k * DAY)]);
});

function expectSameNumbers(message, ranges, forecast, day) {
  expect(message).toContain(`Riesgo: *${ranges}*`);
  expect(message).toContain(`*${hourText(forecast.peakHour)}* — ${forecast.peakPercent}%`);
  expect(message).toContain(engine.marginOfErrorText(forecast, day));
  expect(message).toContain(`Duración típica: *${engine.formatDuration(forecast.estimatedMinutes)}*`);
}

describe.each(cases)('%s', (_, outages, now) => {
  // Igual que renderApp en public/ui.js.
  const heatmap = engine.buildHeatmap(outages, now);
  const webToday = engine.getDayForecast(predictionsForDay(heatmap, caracasGetDay(now)), outages, { now, activeOutage: null });

  it('/probabilidad dice lo mismo que el pronóstico de hoy de la web', () => {
    const message = bot.buildTodayRiskMessage(outages, null, now);
    if (webToday.type === 'risk') {
      expectSameNumbers(message, engine.describeHourRanges(webToday.ranges), webToday, caracasGetDay(now));
      return;
    }
    const { title, detail } = engine.forecastStatusText(webToday, engine.summarizePeriod(outages, 'day', now).minutes);
    expect(message).toContain(title);
    expect(message).toContain(detail);
  });

  it('/manana dice lo mismo que el pronóstico de mañana de la web', () => {
    const web = engine.getTomorrowForecast(outages, heatmap, now);
    const message = bot.buildTomorrowRiskMessage(outages, now);
    if (!web) expect(message).toMatch(/Sin datos suficientes/);
    else if (web.type === 'safe') expect(message).toMatch(/Sin riesgo significativo/);
    else expectSameNumbers(message, web.ranges, web, tomorrowDayOfWeek(now));
  });

  it('/hoy, /semana y /mes suman lo mismo que las tarjetas del panel', () => {
    const stats = engine.computeStatistics(outages, now);
    const [week, month] = ['week', 'month'].map(period => engine.summarizePeriod(outages, period, now));
    expect([week.count, week.minutes, week.fluctuations]).toEqual([stats.weekCount, stats.weekMinutes, stats.fluctuationsThisWeek]);
    expect([month.count, month.minutes, month.fluctuations]).toEqual([stats.monthCount, stats.monthMinutes, stats.fluctuationsThisMonth]);
  });
});

it('la comparación no es vacía: hay casos con riesgo hoy y mañana', () => {
  const today = cases.filter(([, outages, now]) => bot.todayForecast(outages, null, now).type === 'risk');
  const tomorrow = cases.filter(([, outages, now]) => (engine.getTomorrowForecast(outages, null, now) || {}).type === 'risk');
  expect(today.length).toBeGreaterThan(10);
  expect(tomorrow.length).toBeGreaterThan(10);
});

describe('mensajes', () => {
  const { outages, now } = loadFixture('c-cambio-patron');
  const at = new Date(now); // viernes 06:00 VET

  it('/manana completo', () => {
    expect(bot.buildTomorrowRiskMessage(outages, at)).toMatchSnapshot();
  });

  it('avisa si la hora actual es de riesgo, y solo entonces', () => {
    const seen = new Set();
    cases.forEach(([, outages, now]) => Array.from({ length: 24 }, (_, h) => new Date(+now + h * 3600000)).forEach(time => {
      const forecast = bot.todayForecast(outages, null, time);
      if (forecast.type !== 'risk') return;
      const slot = predictionsForDay(engine.buildHeatmap(outages, time), caracasGetDay(time))[bot.caracasGetHours(time)];
      const message = bot.buildTodayRiskMessage(outages, null, time);
      expect(/^⚠️ \*Estás en una hora de riesgo/.test(message)).toBe(engine.isRiskyHour(slot));
      seen.add(engine.isRiskyHour(slot));
    }));
    expect(seen.size).toBe(2);
  });

  it('con un corte activo dice "Sin luz ahora mismo", como la web', () => {
    expect(bot.buildTodayRiskMessage(outages, { id: 'x', start: now }, at)).toMatch(/Sin luz ahora mismo[^]*\/volvio/);
  });

  it('sábado 21:00 VET (domingo 01:00 UTC) → habla del domingo', () => {
    expect(bot.buildTomorrowRiskMessage([], new Date('2026-06-14T01:00:00Z'))).toMatch(/mañana \(domingo\)/);
  });

  it('sin `now` usa el reloj real', () => {
    jest.useFakeTimers();
    jest.setSystemTime(at);
    try {
      expect(bot.buildTomorrowRiskMessage(outages)).toBe(bot.buildTomorrowRiskMessage(outages, at));
    } finally {
      jest.useRealTimers();
    }
  });

  it('/ayuda lista los comandos de riesgo', () => {
    expect(STRINGS.help).toMatch(/\/probabilidad/);
    expect(STRINGS.help).toMatch(/\/manana — Riesgo de corte mañana/);
  });

  it('onsetWindowText: los 4 cuartos, incluido 23:45 → 00:00', () => {
    expect(engine.onsetWindowText('primeros 15 min', 13)).toBe('entre 13:00 y 13:15');
    expect(engine.onsetWindowText('segundo cuarto', 0)).toBe('entre 00:15 y 00:30');
    expect(engine.onsetWindowText('últimos 15 min', 23)).toBe('entre 23:45 y 00:00');
    expect(engine.onsetWindowText(null, 5)).toBeNull();
  });
});
