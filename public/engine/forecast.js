// Pronóstico de un día: horas de riesgo, pico, margen de error, duración y avisos.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory(require('../timezone.js'), require('./core.js'), require('./heatmap.js'), require('./duration.js'), require('./text.js'));
    } else Object.assign(root, factory(root, root, root, root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core, heatmaps, durations, text) {
    const { caracasGetDay, caracasGetHours, getTodayStartUTC } = tz;
    const { DAY_MS, MIN_CONFIDENCE, isCorte, isCompletedCorte } = core;
    const { buildHeatmap, adjustedProbability, isRiskyHour } = heatmaps;
    const { getTypicalDuration } = durations;
    const { describeHourRanges } = text;

    const WILSON_Z = 1.96;
    const ONSET_HINT_MIN_SAMPLES = 3;
    const MORNING_ALERT_HOUR = 9;
    const adjusted = p => adjustedProbability(p.probability, p.confidence);

    function computeMarginOfError(hits, observations) {
        if (!observations || observations <= 0) return null;
        const pHat = hits / observations;
        const z2 = WILSON_Z * WILSON_Z;
        const denominator = 1 + z2 / observations;
        const margin = (WILSON_Z * Math.sqrt((pHat * (1 - pHat)) / observations + z2 / (4 * observations * observations))) / denominator;
        return Math.round(margin * 100);
    }

    // Se usan como barra y como texto: contraste ≥ 4,5 sobre el fondo de las tarjetas (WCAG 1.4.3).
    function riskColor(probability) {
        if (probability < 0.05) return '#8c9bb2';
        if (probability < 0.2)  return '#76b32b';
        if (probability < 0.4)  return '#e08a1e';
        if (probability < 0.6)  return '#f0705a';
        return '#ff5c5c';
    }

    function riskLabel(probability, confidence) {
        if (confidence < MIN_CONFIDENCE) return 'Sin datos';
        if (probability < 0.05) return 'Sin riesgo';
        if (probability < 0.2)  return 'Bajo';
        if (probability < 0.4)  return 'Moderado';
        if (probability < 0.6)  return 'Alto';
        return 'Muy alto';
    }

    // Cuarto de hora típico de inicio. Solo lo usa 'fixed84': medido en 567 cortes reales acertó
    // 28 % (azar: 25 %), así que el modelo actual no lo muestra.
    function getOnsetHint(outages, dayOfWeek, hour) {
        const minutes = outages
            .filter(isCompletedCorte)
            .map(o => new Date(o.start))
            .filter(start => caracasGetDay(start) === dayOfWeek && caracasGetHours(start) === hour)
            .map(start => start.getUTCMinutes())
            .sort((a, b) => a - b);
        if (minutes.length < ONSET_HINT_MIN_SAMPLES) return null;
        const median = minutes[Math.floor(minutes.length / 2)];
        if (median < 15) return 'primeros 15 min';
        if (median < 30) return 'segundo cuarto';
        if (median < 45) return 'tercer cuarto';
        return 'últimos 15 min';
    }

    function groupHourRanges(hours) {
        const ranges = [];
        hours.forEach(hour => {
            const last = ranges[ranges.length - 1];
            if (last && hour === last[1] + 1) last[1] = hour;
            else ranges.push([hour, hour]);
        });
        return ranges;
    }

    function dayPredictionsFromHeatmap(heatmap, dayOfWeek) {
        return Array.from({ length: 24 }, (_, hour) => ({
            hour,
            ...((heatmap && heatmap[`${dayOfWeek}_${hour}`]) || { probability: 0, confidence: 0, startHits: 0 }),
        }));
    }

    // 24 puntos listos para gráficas y listas: probabilidad ajustada, confianza y nivel en texto.
    function getDayPredictions(heatmap, dayOfWeek) {
        return dayPredictionsFromHeatmap(heatmap, dayOfWeek).map(slot => ({
            hour: slot.hour,
            adjusted: adjusted(slot),
            confidence: slot.confidence,
            observations: slot.observations || 0,
            level: riskLabel(adjusted(slot), slot.confidence),
        }));
    }

    function forecastDetails(outages, dayOfWeek, peak, now) {
        const typical = getTypicalDuration(outages, now);
        return {
            estimatedMinutes: typical ? typical.minutes : null,
            estimatedRange: typical ? [typical.low, typical.high] : null,
            onsetHint: peak.basis === 'days' ? null : getOnsetHint(outages, dayOfWeek, peak.hour),
        };
    }

    // Núcleo común de hoy, mañana y el bot. `options.predictions`: las 24 predicciones ya armadas;
    // `options.details: false` omite duración e inicio típico; `options.now`: reloj real por defecto.
    function buildForecastForDay(heatmap, outages, targetDayOfWeek, options = {}) {
        const predictions = options.predictions || dayPredictionsFromHeatmap(heatmap, targetDayOfWeek);
        if (!predictions.some(p => p.confidence >= MIN_CONFIDENCE)) {
            return { hasData: false, predictions, riskyHours: [], ranges: [] };
        }

        const riskyHours = predictions.filter(p => isRiskyHour(p));
        const ranges = groupHourRanges(riskyHours.map(p => p.hour));
        if (riskyHours.length === 0) return { hasData: true, predictions, riskyHours, ranges };

        const peak = riskyHours.reduce((best, current) => (adjusted(current) > adjusted(best) ? current : best));
        return {
            hasData: true,
            predictions,
            riskyHours,
            ranges,
            peak,
            peakHour: peak.hour,
            peakPercent: Math.round(adjusted(peak) * 100),
            peakLevel: adjusted(peak) < 0.4 ? 'moderado' : 'alto',
            marginOfError: computeMarginOfError(peak.hits, peak.observations),
            ...(options.details === false ? {} : forecastDetails(outages, targetDayOfWeek, peak, options.now)),
        };
    }

    // Campos que muestran la web y el bot cuando hay riesgo.
    function riskSummary(forecast) {
        const { peak } = forecast;
        return {
            peakHour: forecast.peakHour,
            peakPercent: forecast.peakPercent,
            peakLevel: forecast.peakLevel,
            estimatedMinutes: forecast.estimatedMinutes,
            estimatedRange: forecast.estimatedRange,
            onsetHint: forecast.onsetHint,
            marginOfError: forecast.marginOfError,
            peakHits: peak.hits,
            peakObservations: peak.observations,
            ...(peak.basis ? { peakBasis: peak.basis } : {}),
        };
    }

    function hadCorteToday(outages, now) {
        const startOfToday = getTodayStartUTC(undefined, now);
        return outages.some(o => o.end && isCorte(o) && new Date(o.start) >= startOfToday);
    }

    // `options.now` y `options.activeOutage` son opcionales: reloj real y `window._activeOutage`.
    function getDayForecast(predictions, outages, options = {}) {
        const now = options.now ? new Date(options.now) : new Date();
        const forecast = buildForecastForDay(null, outages, caracasGetDay(now), { predictions, now });
        if (!forecast.hasData) return { type: 'nodata' };
        if (forecast.riskyHours.length === 0) return { type: 'safe' };

        const activeOutage = options.activeOutage !== undefined
            ? options.activeOutage
            : (typeof window !== 'undefined' ? window._activeOutage : null);
        const { ranges, peakHour, riskyHours } = forecast;

        if (activeOutage || hadCorteToday(outages, now)) {
            return { type: 'already_hit', ranges, peakHour, active: !!activeOutage };
        }
        if (caracasGetHours(now) > riskyHours[riskyHours.length - 1].hour) {
            return { type: 'missed', ranges, peakHour };
        }
        return {
            type: 'risk',
            ranges,
            message: `Es probable que se vaya la luz entre ${describeHourRanges(ranges, 'las ')}.`,
            ...riskSummary(forecast),
        };
    }

    function getTomorrowForecast(outages, existingHeatmap, now) {
        const reference = now ? new Date(now) : new Date();
        const heatmap = existingHeatmap || buildHeatmap(outages, now);
        if (!heatmap) return null;

        const tomorrow = caracasGetDay(new Date(reference.getTime() + DAY_MS));
        const forecast = buildForecastForDay(heatmap, outages, tomorrow, { now: reference });
        if (!forecast.hasData) return null;
        if (forecast.riskyHours.length === 0) return { type: 'safe' };
        return { type: 'risk', ranges: describeHourRanges(forecast.ranges), ...riskSummary(forecast) };
    }

    // Qué aviso toca a esta hora (mismo criterio en la web y en el cron del bot): a las 9, una hora
    // antes del pico y en el pico. null si no toca o si hoy ya hubo corte.
    function getDueAlert(forecast, outages, now = new Date()) {
        if (!forecast.riskyHours.length || hadCorteToday(outages, now)) return null;
        const hour = caracasGetHours(now);
        if (hour === forecast.peakHour) return 'peakhour';
        if (hour === forecast.peakHour - 1) return 'prehour';
        return hour === MORNING_ALERT_HOUR ? 'morning' : null;
    }

    return {
        computeMarginOfError, riskColor, riskLabel, getOnsetHint, groupHourRanges, hadCorteToday,
        dayPredictionsFromHeatmap, getDayPredictions, buildForecastForDay, getDayForecast, getTomorrowForecast, getDueAlert,
    };
}));
