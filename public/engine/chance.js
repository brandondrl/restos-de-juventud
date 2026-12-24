// ¿Se va hoy o no? Sigue las rachas: una semana de calma, cortes a diario o varios al día.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory(require('../timezone.js'), require('./core.js'), require('./duration.js'), require('./onset.js'));
    } else Object.assign(root, factory(root, root, root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core, durations, onset) {
    const { caracasGetHours, getStartOfDayUTC } = tz;
    const { DAY_MS, HOUR_MS, isCorte, pastCortes, daysBefore, recentRate, shortenPastCalm, chanceLevel } = core;
    const { FULL_OUTAGE_MINUTES } = durations;
    const { getDayPlan, onsetShareLeft } = onset;

    const CHANCE_WINDOW_DAYS = 120;
    // Medido: con 5 días acierta más que con 3, 7 o 14.
    const FIRST = { halfLifeDays: 5, prior: 0.5, priorWeight: 1 };
    // Un segundo corte el mismo día es raro (3 %): hacen falta dos días seguidos así para avisarlo.
    const AGAIN = { halfLifeDays: 2, prior: 0.05, priorWeight: 0.5 };
    const BLACKOUT_HOURS = 12;
    // Si hoy ya hubo un corte breve, el largo llega menos de lo normal: 12 de 35 veces, cuando se esperaban 18.
    const AFTER_BRIEF_FACTOR = 0.65;

    // Los breves solo cuentan para quien no tiene otros.
    function fullCortes(past) {
        const full = past.filter(o => o.minutes >= FULL_OUTAGE_MINUTES);
        return full.length ? full : past;
    }

    // Cortes que empezaron cada día, de hoy hacia atrás. Un día casi entero a oscuras cuenta como uno.
    function countByDay(cortes, now) {
        const today = +getStartOfDayUTC(now);
        const counts = new Map();
        cortes.forEach(({ start, end }) => {
            const first = today - daysBefore(today, start) * DAY_MS;
            counts.set(first, (counts.get(first) || 0) + 1);
            for (let day = first + DAY_MS; day < end; day += DAY_MS) {
                if (Math.min(end, day + DAY_MS) - day >= BLACKOUT_HOURS * HOUR_MS && !counts.has(day)) counts.set(day, 1);
            }
        });
        if (!counts.size) return [];
        const length = Math.min(Math.round((today - Math.min(...counts.keys())) / DAY_MS), CHANCE_WINDOW_DAYS) + 1;
        return Array.from({ length }, (_, age) => counts.get(today - age * DAY_MS) || 0);
    }

    const rate = (values, { halfLifeDays, prior, priorWeight }) => recentRate(values, halfLifeDays, prior, priorWeight);

    // Probabilidad de que se vaya (otra vez, si hoy ya se fue) en lo que queda del día.
    function chanceForRestOfToday(outages, cortes, [today, ...before], now) {
        const lastStart = today ? Math.max(...cortes.map(({ start }) => start)) : null;
        const chance = today
            ? rate(before.filter(count => count >= today).map(count => (count > today ? 1 : 0)), AGAIN)
            : rate(shortenPastCalm(before.map(count => (count ? 1 : 0))), FIRST);
        // Lo que ya pasó del día sin que se fuera la hace menos probable.
        const left = onsetShareLeft(outages, now, caracasGetHours(now), lastStart ? Math.min(caracasGetHours(new Date(lastStart)) + 1, 23) : 0);
        return (chance * left) / (1 - chance + chance * left);
    }

    // { probability, level: 'baja' | 'media' | 'alta', again, quietDays } o null sin cortes.
    function getDayChance(outages, now = new Date(), { tomorrow = false, activeOutage = null } = {}) {
        const reference = new Date(now);
        const today = +getStartOfDayUTC(reference);
        const past = pastCortes(outages, reference);
        const open = activeOutage && new Date(activeOutage.start) < reference ? [{ start: +new Date(activeOutage.start), end: +reference }] : [];
        const cortes = [...fullCortes(past), ...open];
        const counts = countByDay(cortes, reference);
        if (!counts.length) return null;

        const [cutsToday, ...before] = counts;
        const hadBrief = !cutsToday && past.some(o => o.start >= today);
        const restOfToday = chanceForRestOfToday(outages, cortes, counts, reference) * (hadBrief ? AFTER_BRIEF_FACTOR : 1);
        const cutDays = shortenPastCalm(before.map(count => (count ? 1 : 0)));
        const probability = tomorrow ? rate([cutsToday ? 1 : restOfToday, ...cutDays], FIRST) : restOfToday;
        const lastEnd = open.length ? +reference : Math.max(...past.map(o => o.end));
        return {
            probability,
            level: chanceLevel(probability),
            again: !tomorrow && (cutsToday > 0 || hadBrief),
            // Días completos seguidos sin ningún corte, tampoco breve.
            quietDays: Math.max(0, Math.round((today - getStartOfDayUTC(new Date(lastEnd))) / DAY_MS) - 1),
        };
    }

    // Lo que se dijo ayer (solo con lo que se sabía ayer a las 00:00) y a qué hora se fue. null si no hay nada que comparar.
    function getYesterdayCheck(outages, now = new Date(), activeOutage = null) {
        const today = +getStartOfDayUTC(new Date(now));
        const dayStart = today - DAY_MS;
        const plan = getDayPlan(outages, new Date(dayStart));
        const chance = plan && getDayChance(outages, new Date(dayStart));
        if (!chance) return null;
        const cortes = [...outages.filter(isCorte), ...(activeOutage ? [activeOutage] : [])].map(o => [+new Date(o.start), o.end ? +new Date(o.end) : +new Date(now)]);
        const starts = cortes.map(([start]) => start).filter(start => start >= dayStart && start < today).sort((a, b) => a - b);
        // Si ya estabas a oscuras desde antes, ese día no dice nada de la predicción.
        const alreadyOut = cortes.some(([start, end]) => start < dayStart && Math.min(end, today) - dayStart >= BLACKOUT_HOURS * HOUR_MS);
        return starts.length || !alreadyOut ? { leaves: plan.leaves, level: chance.level, starts: starts.map(start => new Date(start)) } : null;
    }

    return { getDayChance, getYesterdayCheck };
}));
