// Probabilidad de otro corte poco después de que volvió la luz.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('./core.js'));
    else Object.assign(root, factory(root));
}(typeof self !== 'undefined' ? self : this, function (core) {
    const { HOUR_MS, isCompletedCorte } = core;

    const CONSECUTIVE_OUTAGE_MIN_SAMPLE = 4;
    const CONSECUTIVE_OUTAGE_WINDOW_HOURS = 12;
    const CONSECUTIVE_OUTAGE_MAX_ELAPSED_HOURS = 36;

    function computeRecoveryGaps(outages) {
        const completed = outages
            .filter(isCompletedCorte)
            .map(o => ({ start: new Date(o.start), end: new Date(o.end) }))
            .sort((a, b) => a.start - b.start);
        const gaps = [];
        for (let i = 1; i < completed.length; i++) {
            const hours = (completed[i].start - completed[i - 1].end) / HOUR_MS;
            if (hours >= 0) gaps.push(hours);
        }
        return { gaps, completed };
    }

    function getConsecutiveOutageStatus(outages, now = new Date()) {
        const { gaps, completed } = computeRecoveryGaps(outages);
        if (gaps.length < CONSECUTIVE_OUTAGE_MIN_SAMPLE || completed.length === 0) return null;

        const lastEnd = completed[completed.length - 1].end;
        const hoursElapsed = (now - lastEnd) / HOUR_MS;
        if (hoursElapsed < 0 || hoursElapsed > CONSECUTIVE_OUTAGE_MAX_ELAPSED_HOURS) return null;

        const eligible = gaps.filter(g => g >= hoursElapsed);
        if (eligible.length < CONSECUTIVE_OUTAGE_MIN_SAMPLE) return null;

        const within = eligible.filter(g => g <= hoursElapsed + CONSECUTIVE_OUTAGE_WINDOW_HOURS).length;
        let probability = (within + 0.5) / (eligible.length + 1);

        const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)];
        if (hoursElapsed > median) {
            probability *= Math.exp(-(hoursElapsed - median) / median);
        }

        const percent = Math.round(probability * 100);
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
