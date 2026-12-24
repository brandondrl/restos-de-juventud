// Franja en que se va la luz: más corta que el aviso de riesgo, sin tocar la hora pico, e igual en web y bot.
const engine = require('../../public/prediction.js');
const risk = require('../../bot/src/risk.js');
const { loadApp } = require('../__mocks__/web-app');
const { getTodayStartUTC } = require('../../public/timezone.js');

const HOUR = 3600000;
const DAY = 24 * HOUR;
const MIDNIGHT = Date.parse('2026-06-15T04:00:00Z'); // 00:00 en Caracas
const at = hour => new Date(MIDNIGHT + hour * HOUR);
const corte = (daysAgo, hour, minutes = 360, midnight = MIDNIGHT) => {
  const start = new Date(midnight - daysAgo * DAY + hour * HOUR);
  return { id: `c${daysAgo}`, type: 'corte', start: start.toISOString(), end: new Date(+start + minutes * 60000).toISOString(), duration_minutes: minutes };
};
const daily = (hour, midnight) => Array.from({ length: 40 }, (_, i) => corte(i + 2, typeof hour === 'function' ? hour(i) : hour, 360, midnight));

it('señala cuándo se va, no cuándo se está sin luz', () => {
  const [first, last] = engine.getLikelyOnset(daily(14), at(0));
  expect(first).toBeLessThanOrEqual(14);
  expect(last).toBeGreaterThanOrEqual(13);
  expect(last - first + 1).toBeLessThanOrEqual(3);
});

it('cuanto más irregular es la hora, más ancha es la franja', () => {
  const width = ([first, last]) => last - first + 1;
  expect(width(engine.getLikelyOnset(daily(i => 8 + (i % 12)), at(0)))).toBeGreaterThan(width(engine.getLikelyOnset(daily(14), at(0))));
});

it('durante el día descarta las horas que ya pasaron, y calla si ya casi nunca se va', () => {
  const outages = daily(i => 8 + (i % 12));
  expect(engine.getLikelyOnset(outages, at(15), 15)[0]).toBeGreaterThanOrEqual(15);
  expect(engine.getLikelyOnset(daily(8), at(22), 22)).toBeNull();
});

it('pesan más los cortes recientes', () => {
  const [first] = engine.getLikelyOnset(daily(i => (i < 20 ? 18 : 8)), at(0));
  expect(first).toBeGreaterThan(14);
});

it('sin cortes suficientes no inventa: los breves y los que no han terminado no cuentan', () => {
  expect(engine.getLikelyOnset(daily(14).slice(0, 7), at(0))).toBeNull();
  expect(engine.getLikelyOnset(daily(14).map(o => ({ ...o, duration_minutes: 5 })), at(0))).toBeNull();
  expect(engine.getLikelyOnset([], at(0))).toBeNull();
  expect(engine.getDayPlan([], at(0))).toBeNull();
});

it('en una franja ancha señala las 3 horas en que más se va; en una corta calla', () => {
  const wide = daily(i => (i % 5 ? 8 + (i % 12) : 13)); // de 8 a 19, y algo más a la 1
  const { leaves, likeliest } = engine.getDayPlan(wide, at(0));
  expect(leaves[1] - leaves[0]).toBeGreaterThanOrEqual(300);
  expect(likeliest[1] - likeliest[0]).toBe(180);
  expect(likeliest[0]).toBeGreaterThanOrEqual(leaves[0]);
  expect(likeliest[1]).toBeLessThanOrEqual(leaves[1]);
  expect(likeliest[0]).toBeLessThanOrEqual(13 * 60);
  expect(likeliest[1]).toBeGreaterThan(13 * 60);
  expect(engine.getDayPlan(daily(14), at(0)).likeliest).toBeNull();
});

it('lo más pendiente nunca es una hora que ya pasó', () => {
  const outages = daily(i => 8 + (i % 12));
  for (let hour = 0; hour < 24; hour++) {
    const plan = engine.getDayPlan(outages, at(hour), hour);
    if (plan && plan.likeliest) expect(plan.likeliest[0]).toBeGreaterThanOrEqual(hour * 60);
  }
});

it('los cortes rotan: pesa más lo que pasó tras un corte a una hora parecida', () => {
  // Alternan: mañana (8), tarde (17), mañana, tarde…
  const alternate = lastHour => Array.from({ length: 40 }, (_, i) => corte(i + 1, i % 2 === 0 ? lastHour : 25 - lastHour, 180));
  expect(engine.getLikelyOnset(alternate(8), at(0))[0]).toBeGreaterThanOrEqual(15);
  expect(engine.getLikelyOnset(alternate(17), at(0))[1]).toBeLessThanOrEqual(10);
});

describe('frases', () => {
  const plan = (leaves, likeliest = null, level = 'alta') => engine.planLines({ leaves, likeliest }, level);

  it('dice las horas cortas, con am y pm', () => {
    expect(plan([14 * 60, 19 * 60], [15 * 60, 18 * 60])).toEqual(['Se iría entre las 2:00pm y 7:00pm', 'Más pendiente entre las 3:00pm y 6:00pm']);
    expect(plan([9 * 60, 15 * 60], [9 * 60, 12 * 60])[1]).toBe('Más pendiente entre las 9:00am y el mediodía');
    expect(plan([60, 5 * 60], null, 'baja')).toEqual(['Si se va, sería entre la 1:00am y 5:00am']);
    expect(plan([20 * 60, 24 * 60])).toEqual(['Se iría entre las 8:00pm y la medianoche']);
  });

  it('cada hora del día se dice de una sola manera', () => {
    const spoken = Array.from({ length: 24 }, (_, hour) => engine.spokenTime(at(hour)));
    expect(new Set(spoken).size).toBe(24);
  });

  it('nada de jerga: ni porcentajes, ni márgenes, ni "riesgo significativo" en las respuestas', () => {
    const { title, body } = engine.alertText('morning', { plan: { leaves: [840, 1140], likeliest: [840, 1020] }, chance: { level: 'alta' }, ranges: [[10, 23]], peakHour: 19 });
    const chances = ['baja', 'media', 'alta'].flatMap(level => [false, true].map(again => engine.chanceText({ level, again })));
    const texts = [...chances, ...plan([840, 1140], [840, 1020]), engine.ESTIMATE_NOTICE, engine.SAFE_TOMORROW_TEXT, engine.peakHourText({ peakHour: 19 }), title, body];
    texts.forEach(text => expect(text).not.toMatch(/%|margen|probabilidad|significativo|modelo|históric/i));
  });
});

it('antes del corte no se dice a qué hora volvería: ni en el aviso, ni en la web, ni en los comandos', () => {
  const now = new Date();
  const outages = daily(i => 8 + (i % 12), +getTodayStartUTC());
  const { app, state, html } = loadApp();
  state.outages = outages;
  state._cacheVersion++;
  app.setCurrentTab('dashboard');
  const morning = engine.alertText('morning', { plan: engine.getDayPlan(outages, now), chance: { level: 'alta' }, ranges: [], peakHour: 14 });
  expect(morning.lines).toEqual([expect.stringMatching(/^Se iría entre /), expect.stringMatching(/^Más pendiente entre /)]);
  [html(), morning.body, risk.buildTodayRiskMessage(outages, null, now), risk.buildTomorrowRiskMessage(outages, now)]
    .forEach(text => expect(text).not.toMatch(/Volvería|Se estima que llegue/));
});

describe('ayer', () => {
  const said = 'Ayer dije que se iría entre ';
  const text = (outages, active) => { const check = engine.getYesterdayCheck(outages, at(12), active); return check && engine.yesterdayText(check); };

  it('dice lo que dijo y la hora exacta en que se fue', () => {
    expect(text([...daily(14), corte(1, 14.35)])).toMatch(new RegExp(`^${said}.+, y se fue a las 2:21pm\\.$`));
    expect(text(daily(14))).toMatch(/, y no anotaste cortes\.$/);
  });

  it('lo que dijo sale solo de lo que se sabía antes de ayer', () => {
    const before = engine.getYesterdayCheck(daily(14), at(12)).leaves;
    expect(engine.getYesterdayCheck([...daily(14), corte(1, 3)], at(12)).leaves).toEqual(before);
  });

  it('un corte de ayer que sigue abierto cuenta; un día entero a oscuras no se juzga', () => {
    expect(text(daily(14), { id: 'a', start: corte(1, 14).start })).toMatch(/se fue a las 2:00pm/);
    expect(text(daily(14).slice(3), { id: 'a', start: corte(3, 14).start })).toBeNull();
    expect(text([])).toBeNull();
  });
});

describe('web y bot dicen lo mismo, palabra por palabra', () => {
  const now = new Date();
  const outages = daily(14, +getTodayStartUTC());
  const { app, state, html } = loadApp();
  state.outages = outages;
  state._cacheVersion++;
  app.setCurrentTab('dashboard');

  it.each([['/manana', () => risk.buildTomorrowRiskMessage(outages, now)], ['/probabilidad', () => risk.buildTodayRiskMessage(outages, null, now)]])('%s', (_, build) => {
    const phrases = build().split('\n').map(line => line.replace(/^[^\wÁ-ú]+|[*_]/gu, '').trim()).filter(line => /iría|Más pendiente|Hora pico|Es lo más|Hoy tocaba|Ayer/.test(line) && !/Predicción/.test(line));
    expect(phrases.length).toBeGreaterThan(0);
    phrases.forEach(phrase => expect(html()).toContain(phrase));
  });

  it('la hora pico sigue en los dos', () => {
    [html(), risk.buildTomorrowRiskMessage(outages, now)].forEach(text => expect(text).toContain('Hora pico: '));
  });
});
