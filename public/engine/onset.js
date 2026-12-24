// A qué hora se VA la luz. La hora pico dice otra cosa: a qué hora es más probable ESTAR sin luz, y cae más tarde.
// Medido en 676 días con corte: esta franja, de unas 6 h y media, contiene el inicio el 64 % de las veces. Con el mismo
// ancho, "a la misma hora que la última vez" acierta el 37 % y "el promedio de la última semana", el 55 %.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'), require('./duration.js'));
    else Object.assign(root, factory(root, root));
}(typeof self !== 'undefined' ? self : this, function (core, durations) {
    const { DAY_MS, MAX_PAST_CALM_DAYS, pastCortes, hourSimilarity } = core;
    const { FULL_OUTAGE_MINUTES, hourOfDay } = durations;

    const ONSET_WINDOW_DAYS = 120;
    const ONSET_HALF_LIFE_DAYS = 28;
    const ONSET_SMOOTHING_HOURS = 0.75; // los cortes repiten horas: con 1,5 se perdía precisión
    const ONSET_MIN_SAMPLES = 8;
    const ONSET_SHARE = 0.55;
    const ONSET_MIN_REMAINING = 0.05;
    // Dentro de una franja ancha, las horas seguidas en que más se va. Una sola hora acertaba 12 de cada 100 veces; tres, 38 (al azar, 32).
    const LIKELIEST_HOURS = 3;
    const LIKELIEST_MIN_WINDOW_HOURS = 5;
    // Los cortes van rotando de turno: pesa el doble lo que pasó tras un corte a una hora parecida a la del último.
    const ROTATION_HOURS = 3;
    const ROTATION_MAX_GAP_DAYS = 4;
    const ROTATION_WEIGHT = 0.5;


    function rotationWeight(outage, previous, latest) {
        const follows = previous && outage.start - previous.start < ROTATION_MAX_GAP_DAYS * DAY_MS;
        const similar = follows ? hourSimilarity(previous.hour, latest.hour, ROTATION_HOURS) : 0;
        return 1 - ROTATION_WEIGHT + ROTATION_WEIGHT * similar;
    }

    // Peso de cada hora como hora de inicio: cuentan más los cortes recientes, y cada uno reparte algo a las horas vecinas.
    function onsetWeights(outages, now) {
        const recent = pastCortes(outages, now).filter(o => o.minutes >= FULL_OUTAGE_MINUTES)
            .map(o => ({ start: o.start, hour: hourOfDay(new Date(o.start)) }));
        if (recent.length < ONSET_MIN_SAMPLES) return null;
        const weights = Array(24).fill(0);
        let age = 0; // días desde el último corte, sin contar enteras las calmas: tras meses de luz no se aprende de cero
        recent.forEach((o, i) => {
            if (i) age += Math.min((recent[i - 1].start - o.start) / DAY_MS, MAX_PAST_CALM_DAYS + 1);
            if (age > ONSET_WINDOW_DAYS) return;
            const weight = 0.5 ** (age / ONSET_HALF_LIFE_DAYS) * rotationWeight(o, recent[i + 1], recent[0]);
            weights.forEach((_, hour) => { weights[hour] += weight * hourSimilarity(hour + 0.5, o.hour, ONSET_SMOOTHING_HOURS); });
        });
        return weights;
    }

    const sum = values => values.reduce((total, value) => total + value, 0);

    // Qué parte de los cortes empieza a cada hora (suman 1), o null sin historial suficiente.
    function getOnsetShares(outages, now) {
        const weights = onsetWeights(outages, new Date(now));
        const total = weights ? sum(weights) : 0;
        return total ? weights.map(weight => weight / total) : null;
    }

    // De los cortes que empiezan desde `sinceHour`, qué parte empieza desde `fromHour`. Sin historial suficiente: 1.
    function onsetShareLeft(outages, now, fromHour, sinceHour = 0) {
        const weights = onsetWeights(outages, new Date(now));
        const total = weights ? sum(weights.slice(sinceHour)) : 0;
        return total ? sum(weights.slice(Math.max(fromHour, sinceHour))) / total : 1;
    }

    // La franja más corta que reúne algo más de la mitad de los inicios, [primera hora, última hora], desde `fromHour`
    // (lo que ya pasó del día no cuenta). null si faltan cortes o si a esta hora ya casi nunca se va.
    function shortestWindow(weights, fromHour) {
        if (!weights) return null;
        const remaining = sum(weights.slice(fromHour));
        if (remaining < sum(weights) * ONSET_MIN_REMAINING) return null;
        for (let length = 1; length <= 24 - fromHour; length++) {
            let best = null;
            for (let start = fromHour; start + length <= 24; start++) {
                const share = sum(weights.slice(start, start + length)) / remaining;
                if (share >= ONSET_SHARE && (!best || share > best.share)) best = { share, range: [start, start + length - 1] };
            }
            if (best) return best.range;
        }
        return null;
    }

    const getLikelyOnset = (outages, now = new Date(), fromHour = 0) => shortestWindow(onsetWeights(outages, new Date(now)), fromHour);

    // Las horas seguidas con más inicios dentro de la franja, o null si la franja ya es corta y diría casi lo mismo.
    function likeliestHours(weights, [first, last]) {
        if (last - first + 1 < LIKELIEST_MIN_WINDOW_HOURS) return null;
        const shareFrom = start => sum(weights.slice(start, start + LIKELIEST_HOURS));
        let best = first;
        for (let start = first + 1; start + LIKELIEST_HOURS <= last + 1; start++) if (shareFrom(start) > shareFrom(best)) best = start;
        return [best * 60, (best + LIKELIEST_HOURS) * 60];
    }

    // Lo que la app responde, en minutos desde las 00:00 de ese día: entre qué horas se iría (`leaves`) y, si la franja
    // es ancha, en qué parte es más probable (`likeliest`). La hora de llegada se dice al marcar el corte.
    function getDayPlan(outages, now = new Date(), fromHour = 0) {
        const weights = onsetWeights(outages, new Date(now));
        const range = shortestWindow(weights, fromHour);
        return range && { leaves: [range[0] * 60, (range[1] + 1) * 60], likeliest: likeliestHours(weights, range) };
    }

    return { getOnsetShares, getLikelyOnset, getDayPlan, onsetShareLeft };
}));
