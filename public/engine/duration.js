// Cuánto dura un corte y cuándo suele volver la luz, según los cortes recientes.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('../timezone.js'), require('./core.js'));
    else Object.assign(root, factory(root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core) {
    const { caracasGetHours, caracasGetMinutes } = tz;
    const { DAY_MS, pastCortes, hourSimilarity } = core;

    const DURATION_WINDOW_DAYS = 30;
    const DURATION_MIN_SAMPLES = 5;
    const DURATION_HALF_LIFE_DAYS = 21; // medido: con menos días empeora en los últimos meses
    const FULL_OUTAGE_MINUTES = 60;  // por debajo es una interrupción breve, no un racionamiento
    const RETURN_WINDOW_DAYS = 60;
    const RETURN_MIN_SAMPLES = 3;
    const RETURN_SIMILAR_HOURS = 3; // los que empiezan de noche duran menos: pesan más los de hora parecida
    const RETURN_BASE_WEIGHT = 0.1;
    // Medido con cortes reales: este rango acierta 2 de cada 3 veces (no 8 de 10); con menos de 5 cortes, solo 4 de 10.
    const RETURN_RANGE = [0.1, 0.9];
    const RETURN_RANGE_MIN_SAMPLES = 5;
    const RETURN_HORIZONS_MINUTES = [30, 60, 120, 180, 240, 300];

    function completedByRecency(outages, now) {
        return pastCortes(outages, now).filter(o => o.minutes > 0);
    }

    // Los de la ventana; si son pocos, los últimos `minSamples` aunque sean más viejos.
    function recentOutages(sorted, now, windowDays, minSamples) {
        const inWindow = sorted.filter(o => now - o.start <= windowDays * DAY_MS);
        return inWindow.length >= minSamples ? inWindow : sorted.slice(0, minSamples);
    }

    const hourOfDay = date => caracasGetHours(date) + caracasGetMinutes(date) / 60;

    function similarHourWeight(outage, startedAt) {
        return RETURN_BASE_WEIGHT + hourSimilarity(hourOfDay(new Date(outage.start)), startedAt, RETURN_SIMILAR_HOURS);
    }

    // Como quantile, pero cada valor cuenta según su peso (con pesos iguales da lo mismo). items: [{ value, weight }]
    function weightedQuantile(items, q) {
        const sorted = [...items].sort((a, b) => a.value - b.value);
        const positions = [0];
        for (let i = 1; i < sorted.length; i++) positions.push(positions[i - 1] + (sorted[i - 1].weight + sorted[i].weight) / 2);
        const target = q * positions[positions.length - 1];
        const next = positions.findIndex(position => position >= target);
        if (next <= 0) return sorted[0].value;
        const share = (target - positions[next - 1]) / (positions[next] - positions[next - 1]);
        return sorted[next - 1].value + (sorted[next].value - sorted[next - 1].value) * share;
    }

    // Duración típica: mediana (un registro raro no la mueve) y el rango donde cae la mitad de los cortes.
    // El promedio de todo el historial mezclaba cortes breves y meses viejos: decía 4 h cuando duran 6 h.
    function getTypicalDuration(outages, now = new Date()) {
        const reference = new Date(now);
        const all = completedByRecency(outages, reference);
        const full = all.filter(o => o.minutes >= FULL_OUTAGE_MINUTES);
        const pool = full.length >= RETURN_MIN_SAMPLES ? full : all;
        if (!pool.length) return null;
        const durations = recentOutages(pool, reference, DURATION_WINDOW_DAYS, DURATION_MIN_SAMPLES).map(o => ({
            value: o.minutes, weight: 0.5 ** ((reference - o.start) / DAY_MS / DURATION_HALF_LIFE_DAYS),
        }));
        const at = q => Math.round(weightedQuantile(durations, q));
        return {
            minutes: at(0.5),
            low: at(0.25),
            high: at(0.75),
            sampleSize: durations.length,
        };
    }

    // Con `elapsedMinutes` ya sin luz: de los cortes recientes que duraron más que eso, ¿cuántos
    // volvieron en los siguientes N minutos? null si casi ninguno duró tanto (no hay con qué estimar).
    function getReturnEstimate(outages, elapsedMinutes, now = new Date()) {
        const reference = new Date(now);
        const startedAt = hourOfDay(new Date(+reference - elapsedMinutes * 60000));
        const longer = recentOutages(completedByRecency(outages, reference), reference, RETURN_WINDOW_DAYS, DURATION_MIN_SAMPLES)
            .filter(o => o.minutes > elapsedMinutes)
            .map(o => ({ value: o.minutes, weight: similarHourWeight(o, startedAt) }));
        if (longer.length < RETURN_MIN_SAMPLES) return null;
        const averageWeight = longer.reduce((sum, { weight }) => sum + weight, 0) / longer.length;
        return {
            remainingMinutes: Math.round(weightedQuantile(longer, 0.5) - elapsedMinutes),
            remainingRange: longer.length < RETURN_RANGE_MIN_SAMPLES ? null
                : RETURN_RANGE.map(q => Math.round(weightedQuantile(longer, q) - elapsedMinutes)),
            sampleSize: longer.length,
            horizons: RETURN_HORIZONS_MINUTES.map(minutes => {
                const back = longer.filter(({ value }) => value <= elapsedMinutes + minutes).reduce((sum, { weight }) => sum + weight, 0);
                return { minutes, probability: (back / averageWeight + 0.5) / (longer.length + 1) };
            }),
        };
    }

    return { getTypicalDuration, getReturnEstimate, hourOfDay, FULL_OUTAGE_MINUTES, DURATION_WINDOW_DAYS };
}));
