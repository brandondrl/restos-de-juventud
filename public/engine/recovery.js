// Probabilidad de que se vaya en las próximas 12 horas. Promedia dos cuentas: cuánto duró la luz otras veces que volvió a
// una hora parecida, y lo que se espera para lo que queda de hoy y el comienzo de mañana. Medido en 2.931 momentos: juntas
// fallan menos que cada una, y la tarjeta ya no dice "probable" cuando la de hoy dice "poco probable" (pasaba solo el 24 %).
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('../timezone.js'), require('./core.js'), require('./duration.js'), require('./onset.js'), require('./chance.js'));
    else Object.assign(root, factory(root, root, root, root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core, durations, onset, chances) {
    const { caracasGetHours } = tz;
    const { HOUR_MS, DAY_MS, pastCortes, hourSimilarity } = core;
    const { hourOfDay } = durations;
    const { getOnsetShares } = onset;
    const { getDayChance } = chances;

    const CONSECUTIVE_OUTAGE_MIN_SAMPLE = 4;
    const CONSECUTIVE_OUTAGE_WINDOW_HOURS = 12;
    const CONSECUTIVE_OUTAGE_MAX_ELAPSED_HOURS = 36;
    // Si la luz vuelve a las 6 de la tarde, casi nunca se va esa noche; si vuelve de madrugada, sí por la mañana.
    // Por eso pesan más las veces en que volvió a una hora parecida, y las recientes.
    const GAP_SIMILAR_HOURS = 3;
    const GAP_BASE_WEIGHT = 0.05;
    const GAP_HALF_LIFE_DAYS = 30;

    function computeRecoveryGaps(outages) {
        const completed = pastCortes(outages).reverse().map(({ start, end }) => ({ start: new Date(start), end: new Date(end) }));
        const gaps = [];
        for (let i = 1; i < completed.length; i++) {
            const hours = (completed[i].start - completed[i - 1].end) / HOUR_MS;
            if (hours >= 0) gaps.push({ hours, returnedAt: completed[i - 1].end });
        }
        return { gaps, completed };
    }

    // De aquí a 12 horas según las respuestas de hoy y de mañana. null sin historial suficiente.
    function chanceFromDays(outages, now) {
        const shares = getOnsetShares(outages, now);
        if (!shares) return null;
        const between = (from, to) => shares.slice(from, to).reduce((sum, share) => sum + share, 0);
        const hour = caracasGetHours(now);
        const today = getDayChance(outages, now).probability;
        const end = hour + CONSECUTIVE_OUTAGE_WINDOW_HOURS;
        if (end < 24) return between(hour, 24) ? today * between(hour, end) / between(hour, 24) : today;
        const tomorrow = getDayChance(outages, now, { tomorrow: true }).probability;
        return 1 - (1 - today) * (1 - tomorrow * between(0, end - 24));
    }

    function getConsecutiveOutageStatus(outages, now = new Date()) {
        const { gaps, completed } = computeRecoveryGaps(outages);
        if (gaps.length < CONSECUTIVE_OUTAGE_MIN_SAMPLE || completed.length === 0) return null;

        const lastEnd = completed[completed.length - 1].end;
        const hoursElapsed = (now - lastEnd) / HOUR_MS;
        if (hoursElapsed < 0 || hoursElapsed > CONSECUTIVE_OUTAGE_MAX_ELAPSED_HOURS) return null;

        const eligible = gaps.filter(gap => gap.hours >= hoursElapsed);
        if (eligible.length < CONSECUTIVE_OUTAGE_MIN_SAMPLE) return null;

        let within = 0.5;
        let total = 1;
        eligible.forEach(({ hours, returnedAt }) => {
            const similar = GAP_BASE_WEIGHT + hourSimilarity(hourOfDay(returnedAt), hourOfDay(lastEnd), GAP_SIMILAR_HOURS);
            const weight = 0.5 ** ((lastEnd - returnedAt) / DAY_MS / GAP_HALF_LIFE_DAYS) * similar;
            total += weight;
            if (hours <= hoursElapsed + CONSECUTIVE_OUTAGE_WINDOW_HOURS) within += weight;
        });
        const fromGaps = within / total;
        const fromDays = chanceFromDays(outages, new Date(now));
        const percent = Math.round((fromDays === null ? fromGaps : (fromGaps + fromDays) / 2) * 100);
        const level = percent < 15 ? 'bajo' : percent < 35 ? 'moderado' : 'alto';

        return {
            percent,
            level,
            hoursAhead: CONSECUTIVE_OUTAGE_WINDOW_HOURS,
            hoursElapsed: Math.round(hoursElapsed * 10) / 10,
            sampleSize: eligible.length,
        };
    }

    return { computeRecoveryGaps, getConsecutiveOutageStatus };
}));
