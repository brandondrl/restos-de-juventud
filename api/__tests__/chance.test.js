// Las rachas reales: calma de días o meses, cortes que vuelven, a diario y varios al día.
const engine = require('../../public/prediction.js');
const risk = require('../../bot/src/risk.js');

const HOUR = 3600000;
const DAY = 24 * HOUR;
const FIRST_DAY = Date.parse('2026-01-05T04:00:00Z'); // 00:00 en Caracas
const at = (day, hour) => new Date(FIRST_DAY + day * DAY + hour * HOUR);
const corte = (day, hour, minutes = 390) => {
  const start = at(day, hour);
  return { id: `${day}-${hour}`, type: 'corte', start: start.toISOString(), end: new Date(+start + minutes * 60000).toISOString(), duration_minutes: minutes };
};
const days = (from, count, hours = [14], minutes) => Array.from({ length: count }, (_, i) => hours.map(hour => corte(from + i, hour, minutes))).flat();
const chance = (outages, day, hour = 6, options) => engine.getDayChance(outages, at(day, hour), options);
const today = (outages, day, hour = 6) => risk.buildTodayRiskMessage(outages.filter(o => new Date(o.end) <= at(day, hour)), null, at(day, hour));

const daily = days(0, 40);

it('cortes a diario: probable; y cuanto más dura la calma, menos', () => {
  expect(chance(daily, 40).level).toBe('alta');
  const calm = [1, 3, 7, 10, 30, 100].map(quiet => chance(daily, 40 + quiet).probability);
  expect([...calm].sort((a, b) => b - a)).toEqual(calm);
  expect(chance(daily, 50)).toMatchObject({ level: 'baja', quietDays: 10 });
});

it('10 días de calma: lo dice, y aun así da la hora por si acaso', () => {
  const message = today(daily, 50);
  expect(message).toContain('Hoy es poco probable que se vaya la luz.');
  expect(message).toContain('Llevas 10 días sin cortes anotados.');
  expect(message).toMatch(/Si se va, sería entre/);
});

it.each([45, 200])('%i días de calma: no espera cortes, y no olvida a qué hora se iba', quiet => {
  expect(today(daily, 40 + quiet)).toContain(`Hoy no se espera que se vaya.*\nLlevas ${quiet} días sin cortes anotados.`);
  expect(engine.getDayPlan(daily, at(40 + quiet, 0)).leaves).toEqual(engine.getDayPlan(daily, at(40, 0)).leaves);
});

it.each([30, 200])('si vuelve tras %i días, reacciona en 3 cortes, como si la calma hubiera sido corta', quiet => {
  const back = 40 + quiet;
  const outages = [...daily, ...days(back, 3)];
  expect(chance(outages, back + 3).level).not.toBe('baja');
  expect(today(outages, back + 3)).toMatch(/Hoy (puede irse|es probable que se vaya) la luz\.\*[^]*Se iría entre/);
});

it('dos días seguidos, uno sin corte y otro con corte: sigue avisando', () => {
  const outages = [...daily, ...[50, 51, 53].map(day => corte(day, 14))];
  expect(chance(outages, 54).level).not.toBe('baja');
});

it('varios cortes al día: tras el primero avisa del siguiente y da la hora', () => {
  const outages = [...daily, ...days(40, 6, [6, 13, 20], 180)];
  expect(chance(outages, 45, 10)).toMatchObject({ again: true, level: 'alta' });
  const message = today(outages, 45, 10);
  expect(message).toContain('Hoy es probable que se vaya otra vez.');
  expect(message).not.toContain('Lo más probable es que no se vaya de nuevo');
});

it('un segundo corte suelto no alarma: con uno al día, tras volver dice que lo normal es que no se vaya más', () => {
  const outages = [...days(0, 38, [8], 300), corte(38, 8, 300), corte(38, 18, 120), corte(39, 8, 300)];
  expect(chance(outages, 39, 14)).toMatchObject({ again: true, level: 'baja' });
  expect(today(outages, 39, 14)).toContain('Lo más probable es que no se vaya de nuevo hoy');
});

it('según pasan las horas sin que se vaya, baja', () => {
  const byHour = [6, 14, 16, 20].map(hour => chance(daily, 40, hour).probability);
  expect([...byHour].sort((a, b) => b - a)).toEqual(byHour);
  expect(byHour[3]).toBeLessThan(0.1);
});

it('un apagón de varios días no parece una calma', () => {
  const blackout = { id: 'x', start: at(40, 10).toISOString() };
  expect(chance(daily, 44, 6, { activeOutage: blackout })).toMatchObject({ quietDays: 0 });
  expect(chance([...daily, corte(40, 10, 4 * 1440)], 45).level).toBe('alta');
});

it('un corte breve corta la racha de calma, y sin registros no hay nada que decir', () => {
  expect(chance([...daily, corte(49, 10, 20)], 50).quietDays).toBe(0);
  expect(engine.getDayChance([], at(40, 6))).toBeNull();
});

it('quien solo tiene cortes breves también recibe respuesta', () => {
  const brief = days(0, 20, [14], 25);
  expect(chance(brief, 20).level).toBe('alta');
  expect(risk.buildTomorrowRiskMessage(brief, at(20, 9))).toMatch(/Mañana (es|puede|no se espera)/);
});

it('la probabilidad siempre está entre 0 y 1, y mañana no depende de la hora si hoy ya se fue', () => {
  const outages = [...daily, corte(40, 5, 120)];
  const tomorrow = [9, 15, 22].map(hour => chance(outages, 40, hour, { tomorrow: true }).probability);
  expect(new Set(tomorrow).size).toBe(1);
  Array.from({ length: 60 }, (_, i) => chance(daily, 30 + i, i % 24).probability).forEach(value => {
    expect(value).toBeGreaterThanOrEqual(0);
    expect(value).toBeLessThan(1);
  });
});

describe('próximas 12 horas', () => {
  it('compara con las veces en que la luz volvió a una hora parecida', () => {
    // De mañana se va y vuelve a las 14:00 (no se repite hasta el día siguiente); si vuelve a la 1:00, se va a las 8:00.
    const outages = Array.from({ length: 30 }, (_, i) => [corte(2 * i, 8, 360), corte(2 * i + 1, 19, 360)]).flat();
    const after = (list, last) => engine.getConsecutiveOutageStatus([...list, last], new Date(+new Date(last.end) + HOUR)).percent;
    expect(after(outages, corte(60, 8, 360))).toBeLessThan(20);
    expect(after(outages, corte(61, 19, 360))).toBeGreaterThan(60);
  });

  it('por la tarde no dice "probable" si la tarjeta de hoy dice "poco probable"', () => {
    const outages = Array.from({ length: 90 }, (_, i) => (i % 5 === 4 ? [] : [corte(i, [8, 15, 10, 13, 18, 9, 14][i % 7], 360)])).flat();
    const clashes = [];
    let compared = 0;
    for (let hour = 30 * 24; hour < 90 * 24; hour++) {
      const now = at(0, hour);
      if (hour % 24 < 12 || outages.some(o => new Date(o.start) <= now && new Date(o.end) > now)) continue;
      const past = outages.filter(o => new Date(o.end) <= now);
      const status = engine.getConsecutiveOutageStatus(past, now);
      if (!status) continue;
      compared += 1;
      if (engine.getDayChance(past, now).level === 'baja' && engine.chanceLevel(status.percent / 100) === 'alta') clashes.push(hour);
    }
    expect(compared).toBeGreaterThan(300);
    expect(clashes).toEqual([]);
  });
});
