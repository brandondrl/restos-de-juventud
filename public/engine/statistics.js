// Totales y récords del historial (hora de Caracas).
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('../timezone.js'), require('./core.js'), require('./heatmap.js'), require('./moods.js'));
    else Object.assign(root, factory(root, root, root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core, heatmaps, moods) {
    const { MOOD_OPTIONS } = moods;
    const { getTodayStartUTC, getWeekStartUTC, getMonthStartUTC, getYearStartUTC, caracasToDateString } = tz;
    const { DAY_MS, isCompletedCorte, isFluctuation, sumMinutes } = core;
    const { getHourlySlots } = heatmaps;

    const MOOD_SAMPLE = 20;
    const PERIOD_START = { day: getTodayStartUTC, week: getWeekStartUTC, month: getMonthStartUTC, year: getYearStartUTC };

    // Cortes, minutos y fluctuaciones desde el inicio del periodo: 'day' | 'week' | 'month' | 'year'.
    function summarizePeriod(outages, period, now = new Date()) {
        const since = PERIOD_START[period](undefined, now);
        const inPeriod = outages.filter(o => new Date(o.start) >= since);
        const cortes = inPeriod.filter(isCompletedCorte);
        return { count: cortes.length, minutes: sumMinutes(cortes), fluctuations: inPeriod.filter(isFluctuation).length };
    }

    function computeStatistics(outages, now = new Date()) {
        const completed = outages.filter(o => isCompletedCorte(o) && o.duration_minutes != null);
        const [day, week, month, year] = ['day', 'week', 'month', 'year'].map(p => summarizePeriod(outages, p, now));

        const longestOutage = completed.reduce(
            (longest, o) => (o.duration_minutes || 0) > (longest?.duration_minutes || 0) ? o : longest,
            null
        );

        const byDay = {};
        const slotFrequency = {};
        completed.forEach(o => {
            const start = new Date(o.start);
            const key = caracasToDateString(start);
            if (!byDay[key]) byDay[key] = { minutes: 0, count: 0, date: start };
            byDay[key].minutes += o.duration_minutes || 0;
            byDay[key].count++;
            getHourlySlots(o).forEach(({ hour }) => { slotFrequency[hour] = (slotFrequency[hour] || 0) + 1; });
        });
        const worstDay = Object.values(byDay).sort((a, b) => b.minutes - a.minutes)[0] || null;
        const peakEntry = Object.entries(slotFrequency).sort((a, b) => b[1] - a[1])[0];

        const daysTracked = completed.length > 0
            ? Math.max(1, Math.ceil((now - Math.min(...completed.map(o => new Date(o.start).getTime()))) / DAY_MS))
            : 1;

        return {
            weekMinutes:   week.minutes,   weekCount:  week.count,
            monthMinutes:  month.minutes,  monthCount: month.count,
            yearMinutes:   year.minutes,   yearCount:  year.count,
            longestOutage,
            worstDay,
            peakHour:      peakEntry ? +peakEntry[0] : null,
            dailyAverage:  sumMinutes(completed) / daysTracked,
            fluctuationsToday:     day.fluctuations,
            fluctuationsThisWeek:  week.fluctuations,
            fluctuationsThisMonth: month.fluctuations,
        };
    }

    // Cómo quedaste en los últimos cortes: { counts: { ánimo: veces }, total, main: el más repetido (si empatan, el más reciente) }.
    function getMoodSummary(outages) {
        const recent = outages.filter(o => MOOD_OPTIONS.some(({ value }) => value === o.mood) && isCompletedCorte(o))
            .sort((a, b) => new Date(b.start) - new Date(a.start)).slice(0, MOOD_SAMPLE).map(o => o.mood);
        if (!recent.length) return null;
        const counts = {};
        recent.forEach(mood => { counts[mood] = (counts[mood] || 0) + 1; });
        const main = recent.reduce((top, mood) => (counts[mood] > counts[top] ? mood : top));
        return { counts, total: recent.length, main };
    }

    return { summarizePeriod, computeStatistics, getMoodSummary };
}));
