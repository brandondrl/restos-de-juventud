// Fluctuaciones: a qué hora suelen pasar y si, tras una, vienen más. Son las que dañan aparatos.
// Medido en 837 registros: tras una fluctuación hay otra en 2 h el 41 % de las veces (lo normal a esa hora, 13 %).
// La franja horaria es una señal más débil (se cumple 1 de cada 3 días): por eso se dice con cuántos días cuenta.
// El día de la semana no influye.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('../timezone.js'), require('./core.js'));
    else Object.assign(root, factory(root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core) {
    const { caracasGetHours, getStartOfDayUTC } = tz;
    const { DAY_MS, HOUR_MS, isFluctuation, daysBefore, recentRate } = core;

    const WINDOW_HOURS = 3;
    const FIRST_START_HOUR = 6;
    const HISTORY_DAYS = 30;
    const HALF_LIFE_DAYS = 14;
    const MIN_DAYS_WITH_FLUCTUATION = 5;
    const MIN_RATE = 0.3;
    const MIN_LIFT = 1.8; // frente al resto de las franjas del día
    const BURST_HOURS = 2;
    const SAME_EVENT_MS = 2 * 60000; // dos toques seguidos son la misma, no "vino otra"
    const BURST_SAMPLE = 40;
    const BURST_MIN_SAMPLES = 10;
    const BURST_MIN_RATE = 0.25;

    const startsOf = (outages, now) => outages.filter(isFluctuation).map(o => +new Date(o.start)).filter(start => start <= now).sort((a, b) => a - b);

    // La franja de 3 h de hoy en que suele haber fluctuaciones: { from, to, days, of } (horas; `days` de los últimos `of` días).
    // null si los registros no muestran un horario claro. Hoy no cuenta: el aviso no cambia durante el día.
    function getFluctuationWindow(outages, now = new Date()) {
        const today = +getStartOfDayUTC(new Date(now));
        const starts = startsOf(outages, today - 1);
        if (!starts.length) return null;
        const age = time => daysBefore(today, time);
        const length = Math.min(HISTORY_DAYS, age(starts[0]));
        const hours = Array.from({ length }, () => new Set());
        starts.filter(start => age(start) <= length).forEach(start => hours[age(start) - 1].add(caracasGetHours(new Date(start))));
        const windows = [];
        for (let from = FIRST_START_HOUR; from + WINDOW_HOURS <= 24; from++) {
            const hits = hours.map(set => ([...set].some(hour => hour >= from && hour < from + WINDOW_HOURS) ? 1 : 0));
            windows.push({ from, days: hits.reduce((sum, hit) => sum + hit, 0), rate: recentRate(hits, HALF_LIFE_DAYS, 0, 2) });
        }
        const best = windows.reduce((top, item) => (item.rate > top.rate ? item : top));
        const average = windows.reduce((sum, item) => sum + item.rate, 0) / windows.length;
        if (best.days < MIN_DAYS_WITH_FLUCTUATION || best.rate < MIN_RATE || best.rate < MIN_LIFT * average) return null;
        return { from: best.from, to: best.from + WINDOW_HOURS, days: best.days, of: length };
    }

    // Tras una fluctuación reciente: { until, hits, of } (en `hits` de las últimas `of` veces vino otra en 2 h). null si no aplica.
    function getFluctuationBurst(outages, now = new Date()) {
        const starts = startsOf(outages, +new Date(now));
        const latest = starts[starts.length - 1];
        const window = BURST_HOURS * HOUR_MS;
        if (latest === undefined || +new Date(now) - latest >= window) return null;
        const past = starts.filter((start, i) => (!i || start - starts[i - 1] > window) && start + window <= +new Date(now)).slice(-BURST_SAMPLE);
        const hits = past.filter(start => starts.some(other => other >= start + SAME_EVENT_MS && other <= start + window)).length;
        if (past.length < BURST_MIN_SAMPLES || hits / past.length < BURST_MIN_RATE) return null;
        return { until: new Date(latest + window), hits, of: past.length };
    }

    return { getFluctuationWindow, getFluctuationBurst };
}));
