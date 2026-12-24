// Salvaguardas del motor de predicción: propiedades que deben cumplirse con CUALQUIER historial,
// que aprende rápido, que no empeora y que la web y el bot ejecutan el mismo código.
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const engine = require('../../public/prediction.js');
const { walkForward } = require('../../public/backtest-core.js');

const ROOT = path.join(__dirname, '..', '..');
const HOUR = 3600000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-06-15T16:00:00Z'); // lunes 12:00 VET
const FIXTURES = ['a-usuario-nuevo', 'b-seis-semanas', 'c-cambio-patron', 'd-cruce-medianoche', 'e-fluctuaciones']
  .map(name => [name, JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `${name}.json`), 'utf8'))]);

function corte(start, minutes) {
  const at = new Date(start);
  return { id: `c${at.getTime()}`, start: at.toISOString(), end: new Date(at.getTime() + minutes * 60000).toISOString(), duration_minutes: minutes, type: 'corte' };
}

// Generador con semilla (mulberry32): azar reproducible.
function random(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6D2B79F5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Racionamiento parecido al real: ~85 % de los días, un corte de ~6 h que empieza entre 8:00 y 19:00 VET.
function rationing(days, seed, { until = NOW, startHour = r => 8 + r() * 11 } = {}) {
  const next = random(seed);
  const today = Date.parse(`${until.toISOString().slice(0, 10)}T04:00:00Z`);
  const outages = [];
  for (let age = days; age >= 1; age--) {
    if (next() > 0.85) continue;
    outages.push(corte(today - age * DAY + startHour(next) * HOUR, 330 + Math.round(next() * 50)));
  }
  return outages;
}

const messyHistories = Array.from({ length: 25 }, (_, seed) => {
  const next = random(seed + 1);
  const outages = Array.from({ length: Math.floor(next() * 120) + 1 }, () =>
    corte(NOW.getTime() - next() * 200 * DAY, Math.ceil(next() ** 3 * 2800)));
  return [seed, outages]; // solapes, cortes de 1 min y de 46 h, huecos largos
});

describe('invariantes con historiales al azar', () => {
  it.each(messyHistories)('semilla %i', (_, outages) => {
    const before = JSON.stringify(outages);
    ['decay', 'fixed84'].forEach(mode => {
      const heatmap = engine.buildHeatmap(outages, NOW, { mode });
      expect(Object.keys(heatmap)).toHaveLength(168);
      Object.values(heatmap).forEach(slot => {
        expect(Number.isFinite(slot.probability)).toBe(true);
        expect(slot.probability).toBeGreaterThanOrEqual(0);
        if (mode === 'decay') {
          expect(slot.probability).toBeLessThanOrEqual(0.95); // nunca promete certeza
          expect(slot.hits).toBeLessThanOrEqual(slot.observations);
        }
        expect(slot.confidence).toBeGreaterThanOrEqual(0);
        expect(slot.confidence).toBeLessThanOrEqual(1);
      });
    });
    const typical = engine.getTypicalDuration(outages, NOW);
    expect(typical.low).toBeLessThanOrEqual(typical.minutes);
    expect(typical.minutes).toBeLessThanOrEqual(typical.high);
    [0, 60, 300, 900].forEach(elapsed => {
      const estimate = engine.getReturnEstimate(outages, elapsed, NOW);
      if (!estimate) return;
      expect(estimate.remainingMinutes).toBeGreaterThanOrEqual(0);
      estimate.horizons.reduce((previous, { probability }) => {
        expect(probability).toBeGreaterThanOrEqual(previous);
        expect(probability).toBeLessThan(1);
        return probability;
      }, 0);
    });
    expect(JSON.stringify(outages)).toBe(before); // no modifica los datos del usuario
  });

  it('el orden de los registros no cambia el resultado', () => {
    const outages = rationing(60, 3);
    expect(engine.buildHeatmap([...outages].reverse(), NOW)).toEqual(engine.buildHeatmap(outages, NOW));
    expect(engine.getTypicalDuration([...outages].reverse(), NOW)).toEqual(engine.getTypicalDuration(outages, NOW));
  });

  it('registrar dos veces el mismo corte no infla la probabilidad', () => {
    const outages = rationing(60, 3);
    const doubled = engine.buildHeatmap([...outages, ...outages.map(o => ({ ...o, id: `${o.id}-bis` }))], NOW);
    expect(doubled).toEqual(engine.buildHeatmap(outages, NOW));
  });

  it('las fluctuaciones no alimentan el modelo', () => {
    const outages = rationing(60, 3);
    const flucs = outages.map(o => ({ ...o, id: `f${o.id}`, type: 'fluctuacion' }));
    expect(engine.buildHeatmap([...outages, ...flucs], NOW)).toEqual(engine.buildHeatmap(outages, NOW));
    expect(engine.buildHeatmap(flucs, NOW)).toBeNull();
  });

  it('no mira el futuro: lo que pasa hoy o después no cambia el pronóstico de hoy', () => {
    const outages = rationing(60, 3);
    const future = [corte('2026-06-15T09:00:00Z', 300), corte('2026-06-16T15:00:00Z', 300), corte('2026-07-01T15:00:00Z', 300)];
    expect(engine.buildHeatmap([...outages, ...future], NOW)).toEqual(engine.buildHeatmap(outages, NOW));
  });

  it('el pronóstico es el mismo a cualquier hora del día', () => {
    const outages = rationing(60, 3);
    const at = hour => engine.buildHeatmap(outages, new Date(Date.parse('2026-06-15T04:00:00Z') + hour * HOUR));
    expect(at(23.9)).toEqual(at(0));
  });
});

describe('modelo actual (decay)', () => {
  it('es el modo por defecto y su salida está congelada (golden)', () => {
    expect(engine.ENGINE_MODE).toBe('decay');
    const [, fixture] = FIXTURES[2];
    const now = new Date(fixture.now);
    const heatmap = engine.buildHeatmap(fixture.outages, now);
    expect(heatmap).toEqual(engine.buildHeatmap(fixture.outages, now, { mode: 'decay' }));
    const rounded = Object.fromEntries(Object.entries(heatmap).filter(([key]) => /^[05]_/.test(key))
      .map(([key, s]) => [key, `${s.probability.toFixed(4)} conf ${s.confidence} · ${s.hits}/${s.observations} · ${s.startHits}`]));
    expect(rounded).toMatchSnapshot();
    expect(engine.getTomorrowForecast(fixture.outages, heatmap, now)).toMatchSnapshot();
  });

  it('tras un cambio de horario, se adapta en 3 semanas y el modelo anterior no', () => {
    const morning = rationing(60, 5, { until: new Date(NOW.getTime() - 21 * DAY), startHour: () => 7 });
    const evening = rationing(21, 6, { startHour: () => 17 });
    const outages = [...morning, ...evening];
    const at = (mode, hour) => engine.buildHeatmap(outages, NOW, { mode })[`1_${hour}`].probability;
    expect(at('decay', 19)).toBeGreaterThan(at('decay', 9));
    expect(at('fixed84', 19)).toBeLessThan(at('fixed84', 9));
  });

  it('aprende que un día de la semana tiene menos cortes', () => {
    const outages = rationing(84, 7).filter(o => new Date(o.start).getUTCDay() !== 0); // nunca domingo
    const heatmap = engine.buildHeatmap(outages, NOW);
    expect(heatmap['0_13'].probability).toBeLessThan(heatmap['1_13'].probability * 0.7);
  });

  it('la calibración llega al 100 % en 7 días', () => {
    const outages = [corte(NOW.getTime() - 7 * DAY, 300)];
    expect(engine.computeTrainingProgress(outages, NOW)).toMatchObject({ days: 7, daysNeeded: 7, percent: 100, isReady: true });
    expect(engine.computeTrainingProgress(outages, new Date(NOW.getTime() - 5 * DAY)).percent).toBe(29);
    expect(engine.computeTrainingProgress([], NOW)).toMatchObject({ percent: 0, isReady: false });
  });
});

// Si un cambio futuro empeora la predicción, esto falla antes de llegar a producción.
describe('calidad: walk-forward sobre racionamiento simulado (3 historiales)', () => {
  const histories = [11, 22, 33].map(seed => rationing(120, seed));
  const brier = (mode, historyDays) => {
    const from = new Date(NOW.getTime() - 25 * DAY);
    const values = histories.map(outages => {
      const known = historyDays ? outages.filter(o => new Date(o.start) >= from.getTime() - historyDays * DAY) : outages;
      const to = historyDays ? new Date(from.getTime() + 2 * DAY) : new Date(NOW.getTime() - DAY);
      return walkForward(known, { mode, from: from.toISOString().slice(0, 10), to: to.toISOString().slice(0, 10), now: NOW }).summary.brier;
    });
    return values.reduce((sum, v) => sum + v, 0) / values.length;
  };

  it('el modelo actual gana al anterior y no pasa del tope de error', () => {
    expect(brier('decay')).toBeLessThan(brier('fixed84'));
    expect(brier('decay')).toBeLessThan(0.17);
  });

  it('no pierde cortes ni da más horas falsas que el anterior', () => {
    const from = new Date(NOW.getTime() - 60 * DAY).toISOString().slice(0, 10);
    const to = new Date(NOW.getTime() - DAY).toISOString().slice(0, 10);
    histories.forEach(outages => {
      const [current, previous] = ['decay', 'fixed84'].map(mode => walkForward(outages, { mode, from, to, now: NOW }).summary);
      expect(current.hitRate).toBeGreaterThanOrEqual(previous.hitRate);
      expect(current.falseAlarmRate).toBeLessThanOrEqual(previous.falseAlarmRate + 0.03); // tolerancia del ROADMAP 2.5
    });
  });

  it('con 7–9 días de datos predice mejor que el anterior con los mismos datos', () => {
    expect(brier('decay', 7)).toBeLessThan(brier('fixed84', 7));
  });
});

describe('duración', () => {
  const recent = [330, 357, 365, 340, 362, 370].map((minutes, i) => corte(NOW.getTime() - (i + 1) * DAY, minutes));
  const old = Array.from({ length: 60 }, (_, i) => corte(NOW.getTime() - (60 + i) * DAY, 180));
  const brief = [1, 2, 3].map(i => corte(NOW.getTime() - i * DAY - 8 * HOUR, 2));

  it('caso reportado: cortes viejos cortos y microcortes ya no bajan la duración a 4 h', () => {
    const outages = [...recent, ...old, ...brief];
    const mean = outages.reduce((sum, o) => sum + o.duration_minutes, 0) / outages.length;
    expect(mean).toBeLessThan(240);
    expect(engine.getTypicalDuration(outages, NOW)).toEqual({ minutes: 359, low: 344, high: 364, sampleSize: 6 });
  });

  it('un registro olvidado abierto 46 h no mueve la duración típica más de unos minutos', () => {
    const { minutes } = engine.getTypicalDuration([...recent, corte(NOW.getTime() - 3 * DAY, 2796)], NOW);
    expect(Math.abs(minutes - 360)).toBeLessThanOrEqual(5);
  });

  it('sin cortes recientes usa los últimos 5; solo microcortes los usa; sin datos → null', () => {
    expect(engine.getTypicalDuration(old, NOW)).toMatchObject({ minutes: 180, sampleSize: 5 });
    expect(engine.getTypicalDuration(brief, NOW)).toMatchObject({ minutes: 2 });
    expect(engine.getTypicalDuration([], NOW)).toBeNull();
  });

  it('retorno: a las 5 h es mucho más probable que vuelva en 1 h que recién ida', () => {
    const inOneHour = elapsed => engine.getReturnEstimate(recent, elapsed, NOW).horizons.find(h => h.minutes === 60).probability;
    expect(inOneHour(300)).toBeCloseTo(0.5, 9); // 3 de 6 volvieron antes de las 6 h
    expect(inOneHour(0)).toBeLessThan(0.1);
  });

  it('retorno: si duró más que casi todos, no inventa una estimación', () => {
    expect(engine.getReturnEstimate(recent, 600, NOW)).toBeNull();
  });
});

describe('isMorningAlertDue (el aviso de la web y del bot)', () => {
  const forecast = { riskyHours: [{ hour: 14 }], peakHour: 14 };
  const at = hour => new Date(Date.parse('2026-06-15T04:00:00Z') + hour * HOUR);
  it('sale solo a las 9: ni una hora antes de la hora pico ni en la hora pico', () => {
    const due = Array.from({ length: 24 }, (_, hour) => hour).filter(hour => engine.isMorningAlertDue(forecast, [], at(hour)));
    expect(due).toEqual([9]);
  });
  it.each([9, 10])('si la hora pico es a las %i, a las 9 sale el de buenos días', peakHour => {
    expect(engine.isMorningAlertDue({ ...forecast, peakHour }, [], at(9))).toBe(true);
  });
  it('no avisa si hoy ya hubo corte o si no hay horas de riesgo', () => {
    expect(engine.isMorningAlertDue(forecast, [corte(at(6), 60)], at(9))).toBe(false);
    expect(engine.isMorningAlertDue({ riskyHours: [] }, [], at(9))).toBe(false);
  });
});

describe('un solo motor', () => {
  const scripts = [...fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8').matchAll(/<script src="\/([^"]+)"/g)].map(m => m[1]);
  const upTo = name => scripts.slice(0, scripts.indexOf(name) + 1);

  // Carga los <script> en el orden de index.html, sin `module` ni `require`, como el navegador.
  function loadAsBrowser() {
    const sandbox = { console, Intl };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    vm.createContext(sandbox);
    upTo('helpers.js').filter(file => !file.startsWith('lib/')).forEach(file =>
      vm.runInContext(fs.readFileSync(path.join(ROOT, 'public', file), 'utf8'), sandbox, { filename: file }));
    return sandbox;
  }

  it('index.html carga todos los módulos de public/engine/', () => {
    const modules = fs.readdirSync(path.join(ROOT, 'public', 'engine')).map(file => `engine/${file}`);
    expect(scripts.filter(file => file.startsWith('engine/')).sort()).toEqual(modules.sort());
  });

  it('el navegador expone todo lo que exporta el motor en Node', () => {
    const browser = loadAsBrowser();
    Object.keys(engine).forEach(name => expect([name, typeof browser[name]]).toEqual([name, typeof engine[name]]));
  });

  it.each(FIXTURES)('navegador == Node (el motor del bot) — %s', (_, fixture) => {
    const browser = loadAsBrowser();
    const now = new Date(fixture.now);
    const plain = value => JSON.parse(JSON.stringify(value));
    const run = e => {
      const heatmap = e.buildHeatmap(fixture.outages, now);
      return plain([
        heatmap, e.getTomorrowForecast(fixture.outages, heatmap, now), e.computeStatistics(fixture.outages, now),
        e.getTypicalDuration(fixture.outages, now), e.getReturnEstimate(fixture.outages, 45, now),
        e.getConsecutiveOutageStatus(fixture.outages, now),
      ]);
    };
    expect(run(browser)).toEqual(run(engine));
  });

  it('el bot usa el mismo objeto motor y no define cálculos propios', () => {
    const { engine: botEngine } = require('../../bot/src/risk.js');
    expect(botEngine).toBe(engine);
    const sources = ['worker.js', ...fs.readdirSync(path.join(ROOT, 'bot', 'src')).map(f => `src/${f}`)]
      .map(file => fs.readFileSync(path.join(ROOT, 'bot', file), 'utf8')).join('\n');
    expect(sources).not.toMatch(/0\.13|0\.5\)|Math\.(exp|sqrt)|TZ_OFFSET|getUTCDay/);
  });
});

it('rendimiento: heatmap y estadísticas con 2.000 cortes en menos de 100 ms', () => {
  const outages = Array.from({ length: 2000 }, (_, i) => corte(NOW.getTime() - (i + 1) * 10 * HOUR, 300));
  engine.buildHeatmap(outages, NOW);
  const start = performance.now();
  engine.buildHeatmap(outages, NOW);
  engine.computeStatistics(outages, NOW);
  expect(performance.now() - start).toBeLessThan(100);
});
