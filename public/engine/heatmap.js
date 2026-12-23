// Probabilidad de estar sin luz por día de la semana y hora (hora de Caracas).
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('../timezone.js'), require('./core.js'));
    else Object.assign(root, factory(root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core) {
    const { caracasGetDay, caracasGetHours, getStartOfDayUTC } = tz;
    const { HOUR_MS, DAY_MS, ENGINE_MODE, RISK_THRESHOLD, MIN_CONFIDENCE, isCompletedCorte, daysBefore, recentRate, shortenPastCalm } = core;

    const HEATMAP_WINDOW_DAYS = 84;
    const WEEKS_FOR_FULL_CONFIDENCE = 4;

    // Parámetros de 'decay' (calibrados con scripts/calibrate.js → docs/backtest-decay.json).
    const DECAY_WINDOW_DAYS = 120;
    const DECAY_HALF_LIFE_DAYS = 14;        // peso de cada día para la forma horaria
    const DECAY_WEEKDAY_HALF_LIFE_DAYS = 60; // peso para "¿los domingos hay menos cortes?"
    const DECAY_PRIOR_DAYS = 3;             // días ficticios con el promedio del usuario
    const DECAY_WEEKDAY_PRIOR = 8;          // semanas ficticias sin diferencia entre días
    const DECAY_DAYS_FOR_FULL_CONFIDENCE = 7;  // con 7 días ya supera al modelo anterior con 84
    const DECAY_EVIDENCE_DAYS = 28;         // "se fue a esa hora X de Y días recientes"
    const DECAY_MAX_PROBABILITY = 0.95;
    // Cuando los cortes vuelven tras una calma, los días tranquilos ya no frenan el riesgo.
    const RETURN_HALF_LIFE_DAYS = 5;

    // Cuánto más seguido se va en los últimos días que en las últimas semanas; nunca baja de 1.
    function comebackFactor(days, halfLifeDays) {
        const cutDays = days.map(day => (day.startHours.size ? 1 : 0));
        return Math.max(1, recentRate(shortenPastCalm(cutDays), RETURN_HALF_LIFE_DAYS, 0.5) / recentRate(cutDays, halfLifeDays, 0.5, DECAY_PRIOR_DAYS));
    }

    const slotKey = (day, hour) => `${day}_${hour}`;
    const smoothHours = values => values.map((center, h) =>
        (values[(h + 23) % 24] + center * 2 + values[(h + 1) % 24]) / 4);

    function getHourlySlots(outage) {
        const slots = [];
        const cursor = new Date(outage.start);
        cursor.setUTCMinutes(0, 0, 0); // Caracas es UTC−4 fijo: la hora en punto UTC es la de Caracas
        const endTime = new Date(outage.end);
        while (cursor < endTime) {
            slots.push({ dayOfWeek: caracasGetDay(cursor), hour: caracasGetHours(cursor) });
            cursor.setTime(cursor.getTime() + HOUR_MS);
        }
        return slots;
    }

    function buildFixedHeatmap(completed, now, windowDays) {
        const earliest = Math.min(...completed.flatMap(o => [new Date(o.start).getTime(), new Date(o.end).getTime()]));
        const windowStart = new Date(now);
        windowStart.setUTCDate(windowStart.getUTCDate() - windowDays);
        windowStart.setUTCHours(0, 0, 0, 0);
        const effectiveStart = new Date(Math.max(earliest, windowStart.getTime()));

        const observationCount = {};
        const hitCount = {};
        const startHitCount = {};
        const increment = (counter, key) => { counter[key] = (counter[key] || 0) + 1; };

        const cursor = new Date(effectiveStart);
        cursor.setUTCHours(0, 0, 0, 0);
        while (cursor <= now) {
            for (let hour = 0; hour < 24; hour++) {
                const slot = new Date(cursor.getTime() + hour * HOUR_MS);
                increment(observationCount, slotKey(caracasGetDay(slot), caracasGetHours(slot)));
            }
            cursor.setUTCDate(cursor.getUTCDate() + 1);
        }

        completed.filter(o => new Date(o.start) >= effectiveStart).forEach(outage => {
            getHourlySlots(outage).forEach(({ dayOfWeek, hour }) => increment(hitCount, slotKey(dayOfWeek, hour)));
            const start = new Date(outage.start);
            increment(startHitCount, slotKey(caracasGetDay(start), caracasGetHours(start)));
        });

        const heatmap = {};
        for (let day = 0; day < 7; day++) {
            const raw = Array.from({ length: 24 }, (_, hour) => {
                const observations = observationCount[slotKey(day, hour)] || 0;
                const hits = hitCount[slotKey(day, hour)] || 0;
                return observations > 0 ? (hits + 0.5) / (observations + 1) : 0;
            });
            smoothHours(raw).forEach((probability, hour) => {
                const key = slotKey(day, hour);
                const observations = observationCount[key] || 0;
                heatmap[key] = {
                    probability,
                    confidence: Math.min(observations / WEEKS_FOR_FULL_CONFIDENCE, 1),
                    hits: hitCount[key] || 0,
                    startHits: startHitCount[key] || 0,
                    observations,
                };
            });
        }
        return heatmap;
    }

    // Días completos anteriores a hoy (hora de Caracas), del más reciente al más antiguo.
    function collectDays(completed, now, windowDays) {
        const today = getStartOfDayUTC(now).getTime();
        const past = completed
            .map(o => ({ start: new Date(o.start).getTime(), end: Math.min(new Date(o.end).getTime(), today) }))
            .filter(o => o.start < today);
        if (!past.length) return [];
        const dayOf = time => today - daysBefore(today, time) * DAY_MS;
        const firstDay = dayOf(past.reduce((min, o) => Math.min(min, o.start), today));
        const oldest = today - windowDays * DAY_MS;

        const occupied = new Set(); // horas sin luz: dos registros solapados cuentan una sola vez
        const starts = new Map();   // inicio del día → horas en las que empezó algún corte
        past.filter(o => o.end > oldest).forEach(({ start, end }) => {
            for (let hour = Math.floor(start / HOUR_MS) * HOUR_MS; hour < end; hour += HOUR_MS) occupied.add(hour);
            const day = dayOf(start);
            if (!starts.has(day)) starts.set(day, new Set());
            starts.get(day).add(Math.floor((start - day) / HOUR_MS));
        });

        const weekdayToday = caracasGetDay(new Date(today));
        const days = [];
        for (let age = 1; age <= windowDays && today - age * DAY_MS >= firstDay; age++) {
            const dayStart = today - age * DAY_MS;
            days.push({
                age,
                dayOfWeek: (((weekdayToday - age) % 7) + 7) % 7,
                out: Array.from({ length: 24 }, (_, hour) => (occupied.has(dayStart + hour * HOUR_MS) ? 1 : 0)),
                startHours: starts.get(dayStart) || new Set(),
            });
        }
        return days;
    }

    // P(sin luz a la hora h) = forma horaria reciente (todos los días juntos) × factor del día de la semana.
    // Juntar los días da 7 veces más muestra por hora que separarlos: aprende antes y con menos ruido.
    function buildDecayHeatmap(completed, now, { windowDays, halfLifeDays }) {
        const days = collectDays(completed, now, windowDays);
        const hourWeight = Array(24).fill(0);
        const weekdayTotal = Array(7).fill(0);
        const weekdayHits = Array(7).fill(0);
        let totalWeight = 0;
        days.forEach(({ age, dayOfWeek, out, startHours }) => {
            const weight = 0.5 ** (age / halfLifeDays);
            const weekdayWeight = 0.5 ** (age / DECAY_WEEKDAY_HALF_LIFE_DAYS);
            totalWeight += weight;
            out.forEach((value, hour) => { hourWeight[hour] += weight * value; });
            weekdayTotal[dayOfWeek] += weekdayWeight;
            if (startHours.size) weekdayHits[dayOfWeek] += weekdayWeight;
        });

        const sum = values => values.reduce((total, v) => total + v, 0);
        const baseRate = totalWeight ? sum(hourWeight) / 24 / totalWeight : 0;
        const profile = smoothHours(hourWeight)
            .map(weight => (weight + DECAY_PRIOR_DAYS * baseRate) / (totalWeight + DECAY_PRIOR_DAYS));
        const dayRate = days.length ? sum(weekdayHits) / sum(weekdayTotal) : 0;
        const weekdayFactor = weekdayTotal.map((total, day) => dayRate
            ? (weekdayHits[day] + DECAY_WEEKDAY_PRIOR * dayRate) / (total + DECAY_WEEKDAY_PRIOR) / dayRate
            : 1);

        const comeback = comebackFactor(days, halfLifeDays);
        const recent = days.slice(0, DECAY_EVIDENCE_DAYS);
        const confidence = Math.min(days.length / DECAY_DAYS_FOR_FULL_CONFIDENCE, 1);
        const heatmap = {};
        for (let hour = 0; hour < 24; hour++) {
            const hits = recent.reduce((total, d) => total + d.out[hour], 0);
            const startHits = days.reduce((total, d) => total + (d.startHours.has(hour) ? 1 : 0), 0);
            for (let day = 0; day < 7; day++) {
                heatmap[slotKey(day, hour)] = {
                    probability: Math.min(profile[hour] * weekdayFactor[day] * comeback, DECAY_MAX_PROBABILITY),
                    confidence, hits, startHits, observations: recent.length, basis: 'days',
                };
            }
        }
        return heatmap;
    }

    // `now` es opcional (reloj real). options: { mode, windowDays, halfLifeDays }.
    function buildHeatmap(outages, now, options = {}) {
        const completed = outages.filter(isCompletedCorte);
        if (!completed.length) return null;
        const reference = now ? new Date(now) : new Date();
        if ((options.mode || ENGINE_MODE) === 'fixed84') {
            return buildFixedHeatmap(completed, reference, options.windowDays || HEATMAP_WINDOW_DAYS);
        }
        return buildDecayHeatmap(completed, reference, {
            windowDays: options.windowDays || DECAY_WINDOW_DAYS,
            halfLifeDays: options.halfLifeDays || DECAY_HALF_LIFE_DAYS,
        });
    }

    function adjustedProbability(rawProbability, confidence) {
        return confidence < MIN_CONFIDENCE ? 0 : rawProbability * confidence;
    }

    // Regla única de "hora de riesgo". De 00 a 04 solo cuenta si algún corte empezó a esa hora.
    function isRiskyHour(prediction, threshold = RISK_THRESHOLD) {
        if (adjustedProbability(prediction.probability, prediction.confidence) < threshold) return false;
        return prediction.hour > 4 || (prediction.startHits || 0) > 0;
    }

    function computeTrainingProgress(outages, now = new Date()) {
        const starts = outages.filter(isCompletedCorte).map(o => new Date(o.start).getTime());
        const daysNeeded = ENGINE_MODE === 'fixed84' ? WEEKS_FOR_FULL_CONFIDENCE * 7 : DECAY_DAYS_FOR_FULL_CONFIDENCE;
        if (!starts.length) return { days: 0, daysNeeded, percent: 0, isReady: false };
        const elapsed = (now - Math.min(...starts)) / DAY_MS;
        return {
            days: Math.floor(elapsed),
            daysNeeded,
            percent: Math.min(Math.round((elapsed / daysNeeded) * 100), 100),
            isReady: elapsed >= daysNeeded,
        };
    }

    return {
        HEATMAP_WINDOW_DAYS, WEEKS_FOR_FULL_CONFIDENCE, DECAY_HALF_LIFE_DAYS, DECAY_DAYS_FOR_FULL_CONFIDENCE,
        getHourlySlots, buildHeatmap, adjustedProbability, isRiskyHour, computeTrainingProgress,
    };
}));
