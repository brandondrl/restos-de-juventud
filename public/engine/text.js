// Textos del pronóstico. La web y el bot usan estas mismas funciones, así que dicen lo mismo.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('../timezone.js'));
    else Object.assign(root, factory(root));
}(typeof self !== 'undefined' ? self : this, function (tz) {
    const { caracasTimeStr, caracasGetHours, caracasGetDate, caracasGetMonth } = tz;
    const DAY_MINUTES = 1440;

    const DAYS_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    const DAYS_FULL = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
    const DAY_PLURALS = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];
    const ONSET_QUARTER_START = { 'primeros 15 min': 0, 'segundo cuarto': 15, 'tercer cuarto': 30, 'últimos 15 min': 45 };

    function padZero(number) {
        return String(number).padStart(2, '0');
    }

    function formatDuration(totalMinutes) {
        if (!totalMinutes || totalMinutes <= 0) return '0m';
        const total = Math.round(totalMinutes);
        const hours = Math.floor(total / 60);
        const minutes = total % 60;
        if (hours && minutes) return `${hours}h ${minutes}m`;
        return hours ? `${hours}h` : `${minutes}m`;
    }

    function hourRangeText([start, end]) {
        return start === end ? `${padZero(start)}:00` : `${padZero(start)}:00–${padZero(end + 1)}:00`;
    }

    function describeHourRanges(ranges, prefix = '') {
        const texts = ranges.map(range => prefix + hourRangeText(range));
        return texts.length === 1 ? texts[0] : texts.slice(0, -1).join(', ') + ' y ' + texts.slice(-1);
    }

    // "entre 13:00 y 13:15" a partir del cuarto de hora de getOnsetHint y la hora del pico.
    function onsetWindowText(onsetHint, hour) {
        if (!(onsetHint in ONSET_QUARTER_START)) return null;
        const start = hour * 60 + ONSET_QUARTER_START[onsetHint];
        const clock = total => `${padZero(Math.floor(total / 60) % 24)}:${padZero(total % 60)}`;
        return `entre ${clock(start)} y ${clock(start + 15)}`;
    }

    // "margen de error ±18% · se fue a esa hora 12 de 28 días recientes"
    function marginOfErrorText(forecast, dayOfWeek) {
        if (!forecast || forecast.marginOfError == null) return null;
        const sample = forecast.peakBasis === 'days' ? 'días recientes' : DAY_PLURALS[dayOfWeek];
        return `margen de error ±${forecast.marginOfError}% · se fue a esa hora ${forecast.peakHits} de ${forecast.peakObservations} ${sample}`;
    }

    // "la mitad dura entre 5h 30m y 6h 5m"
    function durationRangeText(range) {
        if (!range || range[0] === range[1]) return null;
        return `la mitad dura entre ${formatDuration(range[0])} y ${formatDuration(range[1])}`;
    }

    // "las 19:40", "la 01:10"; si falta un día o más: "el 24/12 a las 19:40".
    function clockIn(minutes, now) {
        const time = new Date(+new Date(now) + minutes * 60000);
        const clock = `${caracasGetHours(time) === 1 ? 'la' : 'las'} ${caracasTimeStr(time)}`;
        return minutes >= DAY_MINUTES ? `el ${caracasGetDate(time)}/${caracasGetMonth(time) + 1} a ${clock}` : clock;
    }

    // Cuándo vuelve la luz, con los resultados de getReturnEstimate y getTypicalDuration. null si no hay cortes previos.
    function returnText(estimate, typical, elapsedMinutes, now = new Date()) {
        if (estimate) {
            const [first, last] = (estimate.remainingRange || []).map(minutes => clockIn(minutes, now));
            return {
                title: `Suele volver cerca de ${clockIn(estimate.remainingMinutes, now)}`.replace('de el ', 'del '),
                detail: first === last ? '' : `2 de cada 3 veces vuelve entre ${first} y ${last}.`,
            };
        }
        if (!typical) return null;
        return elapsedMinutes > typical.minutes
            ? { title: 'Ya duró más que casi todos tus cortes recientes', detail: `Suelen durar ${formatDuration(typical.minutes)}. No hay con qué estimar a qué hora vuelve.` }
            : { title: 'Aún no sabemos a qué hora vuelve', detail: 'Faltan cortes registrados para estimarlo.' };
    }

    // Estado de hoy cuando no hay un pronóstico de riesgo por mostrar.
    function forecastStatusText(forecast, minutesToday = 0) {
        switch (forecast.type) {
            case 'nodata':
                return { title: 'Aún no hay datos suficientes para predecir.', detail: '' };
            case 'safe':
                return { title: '✓ Sin periodos de riesgo significativo para hoy.', detail: '' };
            case 'already_hit':
                return forecast.active
                    ? { title: '⚡ Sin luz ahora mismo.', detail: 'Respira. Lo más probable es que no se vaya de nuevo hoy una vez que regrese.' }
                    : { title: '✓ Ya se fue. Ya volvió. Fresco.', detail: `Hoy ya estuviste ${formatDuration(minutesToday)} sin luz. Lo más probable es que no se vaya de nuevo hoy.` };
            case 'missed':
                return {
                    title: `Era probable que se fuera entre las ${describeHourRanges(forecast.ranges)}…`,
                    detail: 'pero no se fue. Sospechoso 👀 — igual podría irse a otra hora.',
                };
            default:
                return null;
        }
    }

    return {
        DAYS_SHORT, DAYS_FULL, DAY_PLURALS,
        padZero, formatDuration, hourRangeText, describeHourRanges,
        onsetWindowText, marginOfErrorText, durationRangeText, returnText, forecastStatusText,
    };
}));
