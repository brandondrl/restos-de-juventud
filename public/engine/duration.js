// Cuánto dura un corte y cuándo suele volver la luz, según los cortes recientes.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
    else Object.assign(root, factory(root));
}(typeof self !== 'undefined' ? self : this, function (core) {
    const { DAY_MS, isCompletedCorte, quantile } = core;

    const DURATION_WINDOW_DAYS = 30;
    const DURATION_MIN_SAMPLES = 5;
    const FULL_OUTAGE_MINUTES = 60;  // por debajo es una interrupción breve, no un racionamiento
    const RETURN_WINDOW_DAYS = 60;
    const RETURN_MIN_SAMPLES = 3;
    // Medido con cortes reales: este rango acierta 2 de cada 3 veces (no 8 de 10); con menos de 5 cortes, solo 4 de 10.
    const RETURN_RANGE = [0.1, 0.9];
    const RETURN_RANGE_MIN_SAMPLES = 5;
    const RETURN_HORIZONS_MINUTES = [30, 60, 120, 180, 240, 300];

    function completedByRecency(outages, now) {
        return outages
            .filter(o => isCompletedCorte(o) && o.duration_minutes > 0 && new Date(o.end) <= now)
            .sort((a, b) => new Date(b.start) - new Date(a.start));
    }

    // Los de la ventana; si son pocos, los últimos `minSamples` aunque sean más viejos.
    function recentDurations(sorted, now, windowDays, minSamples) {
        const inWindow = sorted.filter(o => now - new Date(o.start) <= windowDays * DAY_MS);
        return (inWindow.length >= minSamples ? inWindow : sorted.slice(0, minSamples)).map(o => o.duration_minutes);
    }

    // Duración típica: mediana (un registro raro no la mueve) y el rango donde cae la mitad de los cortes.
    // El promedio de todo el historial mezclaba cortes breves y meses viejos: decía 4 h cuando duran 6 h.
    function getTypicalDuration(outages, now = new Date()) {
        const reference = new Date(now);
        const all = completedByRecency(outages, reference);
        const full = all.filter(o => o.duration_minutes >= FULL_OUTAGE_MINUTES);
        const pool = full.length >= RETURN_MIN_SAMPLES ? full : all;
        if (!pool.length) return null;
        const durations = recentDurations(pool, reference, DURATION_WINDOW_DAYS, DURATION_MIN_SAMPLES);
        return {
            minutes: Math.round(quantile(durations, 0.5)),
            low: Math.round(quantile(durations, 0.25)),
            high: Math.round(quantile(durations, 0.75)),
            sampleSize: durations.length,
        };
    }

    // Con `elapsedMinutes` ya sin luz: de los cortes recientes que duraron más que eso, ¿cuántos
    // volvieron en los siguientes N minutos? null si casi ninguno duró tanto (no hay con qué estimar).
    function getReturnEstimate(outages, elapsedMinutes, now = new Date()) {
        const reference = new Date(now);
        const durations = recentDurations(completedByRecency(outages, reference), reference, RETURN_WINDOW_DAYS, DURATION_MIN_SAMPLES);
        const longer = durations.filter(d => d > elapsedMinutes);
        if (longer.length < RETURN_MIN_SAMPLES) return null;
        return {
            remainingMinutes: Math.round(quantile(longer, 0.5) - elapsedMinutes),
            remainingRange: longer.length < RETURN_RANGE_MIN_SAMPLES ? null
                : RETURN_RANGE.map(q => Math.round(quantile(longer, q) - elapsedMinutes)),
            sampleSize: longer.length,
            horizons: RETURN_HORIZONS_MINUTES.map(minutes => {
                const back = longer.filter(d => d <= elapsedMinutes + minutes).length;
                return { minutes, probability: (back + 0.5) / (longer.length + 1) };
            }),
        };
    }

    return { getTypicalDuration, getReturnEstimate, FULL_OUTAGE_MINUTES, DURATION_WINDOW_DAYS };
}));
