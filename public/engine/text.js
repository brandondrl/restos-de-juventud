// Textos del pronóstico. La web y el bot usan estas mismas funciones, así que dicen lo mismo.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory(require('../timezone.js'), require('./core.js'));
    else Object.assign(root, factory(root, root));
}(typeof self !== 'undefined' ? self : this, function (tz, core) {
    const { caracasGetHours, caracasGetMinutes, caracasGetDate, caracasGetMonth } = tz;
    const { chanceLevel } = core;
    const DAY_MINUTES = 1440;
    const SAFE_TOMORROW_TEXT = 'Mañana no se espera que se vaya.';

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

    // "las 2:30pm", "la 1:00am".
    const clockText = (hour, minute) => `${hour % 12 || 12}:${padZero(minute)}${hour < 12 ? 'am' : 'pm'}`;
    const spokenClock = (hour, minute) => `${hour % 12 === 1 ? 'la' : 'las'} ${clockText(hour, minute)}`;
    const spokenTime = date => spokenClock(caracasGetHours(date), caracasGetMinutes(date));
    const shortDate = date => `${caracasGetDate(date)}/${caracasGetMonth(date) + 1}`;

    // En una franja, "12:00am" se lee como mediodía: esas dos horas van con su nombre.
    const namedHour = (hour, minute) => (minute === 0 && { 0: 'la medianoche', 12: 'el mediodía' }[hour]) || '';

    // "entre las 2:00pm y 6:00pm", "entre las 9:00am y el mediodía". Cada extremo: [hora, minuto].
    const betweenText = (from, to) => `entre ${namedHour(...from) || spokenClock(...from)} y ${namedHour(...to) || clockText(...to)}`;
    const minutesToClock = minutes => [Math.floor(minutes / 60) % 24, minutes % 60];
    const betweenMinutes = ([from, to]) => betweenText(minutesToClock(from), minutesToClock(to));

    // "las 2:30pm"; si hace un día o más: "el 20/12 a las 2:30pm".
    function sinceText(start, now = new Date()) {
        const date = new Date(start);
        return new Date(now) - date >= DAY_MINUTES * 60000 ? `el ${shortDate(date)} a ${spokenTime(date)}` : spokenTime(date);
    }

    // La hora pico es cuando más se está sin luz, no cuando se va: por eso puede quedar después de la franja en que se iría.
    const peakHourText = forecast => `Hora pico: ${clockText(forecast.peakHour, 0)} (cuando más veces estás sin luz)`;

    // "A esa hora estuviste sin luz 13 de los últimos 28 días", en qué se basa la hora pico.
    function peakBasisText(forecast, dayOfWeek) {
        if (!forecast || !forecast.peakObservations) return null;
        const sample = forecast.peakBasis === 'days' ? 'días' : DAY_PLURALS[dayOfWeek];
        return `A esa hora estuviste sin luz ${forecast.peakHits} de los últimos ${forecast.peakObservations} ${sample}`;
    }

    // Todas las horas con riesgo de estar sin luz, no solo las más probables de que se vaya. ranges: [[primera hora, última hora], …]
    const riskHoursText = ranges => `Puede faltar la luz ${ranges.map(([first, last]) => betweenText([first, 0], [(last + 1) % 24, 0])).join(' o ')}`;

    const ESTIMATE_NOTICE = 'Es lo más probable, no es seguro: puede irse a otra hora.';

    // Dentro de N minutos: "las 7:40pm"; si falta un día o más: "el 24/12 a las 7:40pm".
    function clockIn(minutes, now) {
        const time = new Date(+new Date(now) + minutes * 60000);
        return minutes >= DAY_MINUTES ? `el ${shortDate(time)} a ${spokenTime(time)}` : spokenTime(time);
    }

    // Entre dentro de N y de M minutos.
    function betweenFromNow([first, last], now) {
        if (last >= DAY_MINUTES) return `entre ${clockIn(first, now)} y ${clockIn(last, now)}`;
        const clock = minutes => { const time = new Date(+new Date(now) + minutes * 60000); return [caracasGetHours(time), caracasGetMinutes(time)]; };
        return betweenText(clock(first), clock(last));
    }

    // Cuándo vuelve la luz, con los resultados de getReturnEstimate y getTypicalDuration. null si no hay cortes previos.
    function returnText(estimate, typical, elapsedMinutes, now = new Date()) {
        if (estimate) {
            const range = estimate.remainingRange;
            return {
                title: `Suele volver cerca de ${clockIn(estimate.remainingMinutes, now)}`.replace('de el ', 'del '),
                detail: !range || range[0] === range[1] ? '' : `Normalmente vuelve ${betweenFromNow(range, now)}.`,
            };
        }
        if (!typical) return null;
        return elapsedMinutes > typical.minutes
            ? { title: 'Ya duró más de lo normal', detail: `Suele durar ${formatDuration(typical.minutes)}. Esta vez no sabemos a qué hora vuelve.` }
            : { title: 'Aún no sabemos a qué hora vuelve', detail: 'Anota unos cortes más y te lo decimos.' };
    }

    // Las dos respuestas de la app, a partir de getDayPlan.
    function planText({ leaves, returns }, level) {
        // Con cortes de un día o más, una hora suelta no diría de qué día es.
        const [low, high] = returns.map((minutes, i) => Math.round((minutes - leaves[i]) / 60));
        return {
            leaves: `${level === 'baja' ? 'Si se va, sería' : 'Se iría'} ${betweenMinutes(leaves)}`,
            returns: returns[1] - leaves[0] < DAY_MINUTES ? `Volvería ${betweenMinutes(returns)}` : `Volvería unas ${low === high ? low : `${low} a ${high}`} horas después`,
        };
    }

    // "Hoy es probable que se vaya la luz", a partir de getDayChance. dayWord: 'Hoy' o 'Mañana'.
    function chanceText({ level, again }, dayWord = 'Hoy') {
        const what = again ? 'otra vez' : 'la luz';
        return `${dayWord} ${{ baja: `es poco probable que se vaya ${what}`, media: `puede irse ${what}`, alta: `es probable que se vaya ${what}` }[level]}`;
    }

    const quietText = days => (days >= 2 ? `Llevas ${days} días sin cortes anotados.` : '');

    // "Ayer dije que se iría entre las 2:00pm y 6:00pm, y se fue a las 2:30pm.", a partir de getYesterdayCheck.
    function yesterdayText({ leaves, level, starts }) {
        const happened = starts.length ? `se fue a ${starts.map(spokenTime).join(' y a ')}` : 'no anotaste cortes';
        if (level === 'baja') return `Ayer dije que era poco probable que se fuera, y ${happened}.`;
        return `Ayer dije que se iría ${betweenMinutes(leaves)}, y ${happened}.`;
    }

    // Próximas horas tras volver la luz, a partir de getConsecutiveOutageStatus.
    function againText({ percent, hoursAhead }) {
        const chance = { baja: 'Es poco probable que se vaya', media: 'Puede irse', alta: 'Es probable que se vaya' }[chanceLevel(percent / 100)];
        return `${chance} la luz en las próximas ${hoursAhead} horas (${percent}%).`;
    }

    // Avisos del teléfono y de Telegram. kind: el de getDueAlert.
    function alertText(kind, { plan, chance, ranges, peakHour }) {
        if (kind === 'morning') {
            const lines = plan ? Object.values(planText(plan, chance.level)) : [riskHoursText(ranges)];
            return { title: `🌅 Buenos días. ${chanceText(chance)}`, lines, body: `${lines.join('. ')}.` };
        }
        const body = `A ${spokenClock(peakHour, 0)} es cuando más veces estás sin luz.`;
        return kind === 'prehour' ? { title: '⏰ Hora pico en 1 hora', body } : { title: '⚡ Hora pico ahora', body: 'Si se va la luz, anótalo.' };
    }

    const UNPLUG_TEXT = 'Si puedes, desenchufa lo delicado.';

    // Avisos suaves de fluctuaciones, a partir de getFluctuationWindow y getFluctuationBurst.
    function fluctuationWindowText({ from, to, days, of }) {
        return {
            title: `Posibles fluctuaciones ${betweenText([from, 0], [to % 24, 0])}`,
            detail: `Las anotaste a esas horas ${days} de los últimos ${of} días. ${UNPLUG_TEXT}`,
        };
    }

    function fluctuationBurstText({ hits, of }) {
        return {
            title: 'Puede venir otra fluctuación',
            detail: `En ${hits} de tus últimas ${of} veces vino otra antes de 2 horas. ${UNPLUG_TEXT}`,
        };
    }

    // Estado de hoy cuando no hay un pronóstico de riesgo por mostrar. chance: el de getDayChance.
    function forecastStatusText(forecast, minutesToday = 0, chance = null) {
        switch (forecast.type) {
            case 'nodata':
                return { title: 'Anota unos cortes más y te decimos a qué hora se iría.', detail: '' };
            case 'safe':
                return { title: 'Hoy no se espera que se vaya.', detail: quietText(chance ? chance.quietDays : 0) };
            case 'already_hit':
                return forecast.active
                    ? { title: '⚡ Sin luz ahora mismo.', detail: chance && chance.level !== 'baja'
                        ? 'Respira. Últimamente se va más de una vez al día: cuando vuelva, aprovecha.'
                        : 'Respira. Lo más probable es que no se vaya de nuevo hoy una vez que regrese.' }
                    : { title: 'Ya se fue. Ya volvió. Fresco.', detail: `Hoy ya estuviste ${formatDuration(minutesToday)} sin luz. Lo más probable es que no se vaya de nuevo hoy.` };
            case 'missed':
                return {
                    title: 'Hoy tocaba, pero no se ha ido.',
                    detail: 'Sospechoso 👀. Igual podría irse más tarde.',
                };
            default:
                return null;
        }
    }

    return {
        DAYS_SHORT, DAYS_FULL, DAY_PLURALS,
        padZero, formatDuration, hourRangeText, describeHourRanges,
        onsetWindowText, spokenTime, sinceText, peakHourText, peakBasisText, riskHoursText, returnText, planText, chanceText, quietText, yesterdayText,
        againText, alertText, fluctuationWindowText, fluctuationBurstText, forecastStatusText, ESTIMATE_NOTICE, SAFE_TOMORROW_TEXT,
    };
}));
