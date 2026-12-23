// Hora de regreso, "no sabemos" y compartir: lo que se afirma tiene que estar respaldado por los registros.
const engine = require('../../public/prediction.js');
const risk = require('../../bot/src/risk.js');
const { loadApp } = require('../__mocks__/web-app');

const HOUR = 3600000;
const DAY = 24 * HOUR;
const NOW = new Date('2026-06-15T16:00:00Z'); // 12:00 en Caracas

function cortes(durations, now = NOW) {
  return durations.map((minutes, i) => {
    const start = new Date(+now - (i + 2) * DAY);
    return { id: `c${i}`, type: 'corte', start: start.toISOString(), end: new Date(+start + minutes * 60000).toISOString(), duration_minutes: minutes };
  });
}
const say = (durations, elapsed, now = NOW) => {
  const outages = cortes(durations, now);
  return engine.returnText(engine.getReturnEstimate(outages, elapsed, now), engine.getTypicalDuration(outages, now), elapsed, now);
};

describe('texto de la hora de regreso', () => {
  it('da una hora del reloj y un rango', () => {
    expect(say([330, 345, 360, 360, 375, 390], 60)).toEqual({
      title: 'Suele volver cerca de las 17:00',
      detail: '2 de cada 3 veces vuelve entre las 16:38 y las 17:23.',
    });
  });

  it('con menos de 5 cortes no promete un rango: medido, ahí acertaba 4 de cada 10', () => {
    expect(engine.getReturnEstimate(cortes([350, 360, 370, 380]), 60, NOW).remainingRange).toBeNull();
    expect(say([350, 360, 370, 380], 60).detail).toBe('');
  });

  it('si todos duraron igual no repite la misma hora dos veces', () => {
    expect(say([360, 360, 360, 360, 360], 60).detail).toBe('');
  });

  it('a la una dice "la 01:10", no "las"', () => {
    expect(say([130, 130, 130, 130, 130], 60, new Date('2026-06-16T04:00:00Z')).title).toBe('Suele volver cerca de la 01:10');
  });

  it('en un apagón de días da también la fecha', () => {
    expect(say(Array(5).fill(3 * 1440), 60).title).toBe('Suele volver cerca del 18/6 a las 11:00');
  });

  it('si ya duró más que casi todos, o faltan registros, lo dice en vez de inventar una hora', () => {
    expect(say([360, 360, 360, 360, 360], 2 * 1440).title).toMatch(/Ya duró más que casi todos/);
    expect(say([360, 360], 60).title).toBe('Aún no sabemos a qué hora vuelve');
    expect(say([], 60)).toBeNull();
  });

  it('el rango contiene la hora estimada y nunca queda en el pasado', () => {
    [0, 60, 200, 350].forEach(elapsed => {
      const { remainingMinutes, remainingRange: [first, last] } = engine.getReturnEstimate(cortes([90, 200, 340, 355, 360, 372, 380, 500]), elapsed, NOW)
        || { remainingMinutes: 0, remainingRange: [0, 0] };
      expect(first).toBeGreaterThanOrEqual(0);
      expect(first).toBeLessThanOrEqual(remainingMinutes);
      expect(remainingMinutes).toBeLessThanOrEqual(last);
    });
  });

  it('el bot dice exactamente lo mismo que la web', () => {
    [[330, 345, 360, 360, 375, 390], [350, 360, 370], [360, 360]].forEach(durations => {
      const { title, detail } = say(durations, 60);
      const line = risk.buildReturnLine(cortes(durations), 60, NOW);
      expect(line).toContain(title);
      expect(line).toContain(detail);
    });
    expect(risk.buildReturnLine([], 60, NOW)).toBe('');
  });
});

describe('en la web', () => {
  const withOutage = (elapsed, durations = [350, 355, 360, 365, 370, 375]) => {
    const page = loadApp();
    const now = new Date();
    page.state.outages = cortes(durations, now);
    page.state.activeOutage = { id: 'a', start: new Date(+now - elapsed * 60000).toISOString() };
    page.app.setCurrentTab('log');
    return page;
  };
  const message = html => decodeURIComponent(html.match(/https:\/\/wa\.me\/\?text=([^"]+)/)[1]);

  it('la hora se ve en Registrar y en el panel; los porcentajes siguen, plegados', () => {
    const { app, html } = withOutage(60);
    expect(html()).toMatch(/Suele volver cerca de/);
    expect(html()).toMatch(/<details>[\s\S]*Probabilidad de que vuelva en los próximos[\s\S]*5h[\s\S]*<\/details>/);
    app.setCurrentTab('dashboard');
    expect(html()).toMatch(/Suele volver cerca de/);
  });

  it('el mensaje de WhatsApp lleva la hora y el enlace, sin usuario, ciudad ni zona', () => {
    const { app, html } = withOutage(60);
    app.updateAuthState('currentUser', { id: 'u1', username: 'ana_privada', city: 'Cabudare', zone: 'Los Cedros', is_public: true });
    app.render();
    expect(message(html())).toMatch(/^⚡ Se me fue la luz a las \d\d:\d\d\. Suele volver cerca de .+ https:\/\/restos-de-juventud\.vercel\.app$/);
    expect(message(html())).not.toMatch(/ana_privada|Cabudare|Los Cedros/);
  });

  it('en un apagón de días el mensaje dice la fecha y no inventa hora de regreso', () => {
    const text = message(withOutage(3 * 1440).html());
    expect(text).toMatch(/^⚡ Se me fue la luz el \d+\/\d+ a las \d\d:\d\d\. ¿A ti también/);
  });
});

describe('Comunidad', () => {
  const community = active => {
    const { app, html } = loadApp();
    app.communityState.data = { active, todayOutages: [], totals: { total_users: 9, active_now: active.length } };
    app.setCurrentTab('community');
    return html();
  };

  it('sin avisos no da a entender que hay luz', () => {
    const html = community([]);
    expect(html).toMatch(/Nadie ha avisado de un corte ahora mismo/);
    expect(html).toMatch(/Puede haber zonas sin luz/);
    expect(html).not.toMatch(/Nadie sin luz/);
  });

  it('con avisos muestra a quién y desde cuándo, y siempre deja invitar vecinos', () => {
    const html = community([{ username: 'luis', city: 'Cabudare', zone: 'Norte', start_time: new Date(Date.now() - HOUR).toISOString() }]);
    expect(html).toMatch(/@luis/);
    expect(html).not.toMatch(/Nadie ha avisado/);
    expect(html).toMatch(/wa\.me/);
    expect(decodeURIComponent(html.match(/wa\.me\/\?text=([^"]+)/)[1])).not.toMatch(/luis|Cabudare/);
  });
});
