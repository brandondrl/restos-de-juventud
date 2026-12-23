// La respuesta de un día (¿se va?, ¿a qué hora?, ¿cuándo vuelve?) ya redactada: la web y el bot solo le dan formato.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory(require('../timezone.js'), require('./core.js'), require('./onset.js'), require('./chance.js'), require('./text.js'), require('./forecast.js'),
            require('./fluctuations.js'));
    } else Object.assign(root, factory(root, root, root, root, root, root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core, onset, chances, text, forecasts, fluctuations) {
    const { caracasGetDay, caracasGetHours } = tz;
    const { DAY_MS } = core;
    const { getDayPlan } = onset;
    const { getDayChance } = chances;
    const { buildForecastForDay } = forecasts;
    const { getFluctuationWindow, getFluctuationBurst } = fluctuations;
    const { formatDuration, planText, chanceText, quietText, riskHoursText, peakHourText, peakBasisText, forecastStatusText, fluctuationWindowText, fluctuationBurstText,
        ESTIMATE_NOTICE, SAFE_TOMORROW_TEXT } = text;

    const status = (tone, { title, detail }) => ({ tone, title, detail, lines: [], peak: '', notice: '', extra: [] });

    function fullAnswer({ forecast, ranges, plan, chance, day, dayWord }) {
        const lines = plan ? Object.values(planText(plan, chance.level)) : [riskHoursText(ranges)];
        return {
            tone: { baja: 'good', media: 'warn', alta: 'bad' }[chance.level],
            title: `${chanceText(chance, dayWord)}.`,
            detail: quietText(chance.quietDays),
            lines,
            peak: forecast.type === 'risk' ? peakHourText(forecast) : '',
            notice: ESTIMATE_NOTICE,
            extra: [
                forecast.estimatedMinutes ? `Suele durar ${formatDuration(forecast.estimatedMinutes)}.` : '',
                forecast.type === 'risk' ? `${peakBasisText(forecast, day)}.` : '',
                plan && ranges.length ? `${riskHoursText(ranges)}.` : '',
            ].filter(Boolean),
        };
    }

    // forecast: el de getDayForecast. tone: 'good' | 'warn' | 'bad' | 'plain'.
    function getTodayAnswer(forecast, outages, { now = new Date(), activeOutage = null, minutesToday = 0 } = {}) {
        const chance = getDayChance(outages, now, { activeOutage });
        const plan = getDayPlan(outages, now, caracasGetHours(now));
        // Sin horas de riesgo, o si hoy ya se fue, solo se da una hora cuando la racha dice que puede irse.
        const mayStillGo = !forecast.active && chance && chance.level !== 'baja' && plan;
        if (chance && (forecast.type === 'risk' || (['safe', 'already_hit'].includes(forecast.type) && mayStillGo))) {
            return fullAnswer({ forecast, ranges: forecast.ranges || [], plan, chance, day: caracasGetDay(now), dayWord: 'Hoy' });
        }
        const tone = forecast.active ? 'bad' : ['safe', 'already_hit'].includes(forecast.type) ? 'good' : 'plain';
        return status(tone, forecastStatusText(forecast, minutesToday, chance));
    }

    // El aviso de fluctuaciones que toca ahora ({ title, detail }) o null: si acaba de haber una, que pueden venir más;
    // si no, la franja de hoy en que suelen pasar, mientras no haya terminado.
    function getFluctuationNotice(outages, { now = new Date(), activeOutage = null } = {}) {
        if (activeOutage) return null;
        const burst = getFluctuationBurst(outages, now);
        if (burst) return fluctuationBurstText(burst);
        const window = getFluctuationWindow(outages, now);
        return window && caracasGetHours(now) < window.to ? fluctuationWindowText(window) : null;
    }

    // forecast: el de getTomorrowForecast.
    function getTomorrowAnswer(forecast, outages, { heatmap, now = new Date(), activeOutage = null } = {}) {
        const chance = getDayChance(outages, now, { tomorrow: true, activeOutage });
        if (!forecast || !chance) return status('plain', { title: 'Anota unos cortes más y te decimos a qué hora se iría mañana.', detail: '' });
        const plan = getDayPlan(outages, now);
        if (forecast.type === 'safe' && !(chance.level !== 'baja' && plan)) return status('good', { title: SAFE_TOMORROW_TEXT, detail: '' });
        const day = caracasGetDay(new Date(+now + DAY_MS));
        const { ranges } = buildForecastForDay(heatmap, outages, day, { details: false });
        return { ...fullAnswer({ forecast, ranges, plan, chance, day, dayWord: 'Mañana' }), detail: '' };
    }

    return { getTodayAnswer, getTomorrowAnswer, getFluctuationNotice };
}));
