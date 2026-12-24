// Base del motor: constantes calibradas y predicados sobre eventos. Sin DOM, red ni almacenamiento.
// Los módulos de public/engine/ los cargan la web (<script>), el bot (import) y Node (require):
// hay UNA sola implementación de cada cálculo.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else Object.assign(root, factory());
}(typeof self !== 'undefined' ? self : this, function () {
    const HOUR_MS = 3600000;
    const DAY_MS = 86400000;

    // 'decay': patrón por hora con más peso a lo reciente (por defecto).
    // 'fixed84': modelo anterior (día de la semana × hora, 84 días). Volver atrás = cambiar esta línea.
    const ENGINE_MODE = 'decay';
    // Cada modelo tiene su umbral, calibrado con historial real. Con 0.12, 'decay' avisa de más cortes
    // que 'fixed84' con el mismo porcentaje de horas falsas; con 0.13 perdía aciertos en algún mes.
    const RISK_THRESHOLDS = { decay: 0.12, fixed84: 0.13 };
    const RISK_THRESHOLD = RISK_THRESHOLDS[ENGINE_MODE];
    const MIN_CONFIDENCE = 0.15;
    // Medido en 5 historiales: lo "poco probable" ocurrió 3 de cada 10 días; "puede que", 6; "probable", 8.
    const CHANCE_MEDIUM = 0.4;
    const CHANCE_HIGH = 0.6;
    // Una calma que ya terminó pesa como mucho estos días: si los cortes vuelven tras un mes, no se empieza de cero.
    const MAX_PAST_CALM_DAYS = 4;

    function isCorte(outage) {
        return (outage.type || 'corte') === 'corte';
    }

    function isCompletedCorte(outage) {
        return !!outage.start && !!outage.end && isCorte(outage);
    }

    function isFluctuation(outage) {
        return outage.type === 'fluctuacion';
    }

    // Cortes ya terminados en `now` (Date o milisegundos), del más reciente al más antiguo y con las fechas en milisegundos: { start, end, minutes }.
    // Convertir una vez y ordenar números: ordenar con new Date() en cada comparación hacía 8 veces más lento el bot.
    function pastCortes(outages, now = Infinity) {
        const past = [];
        outages.forEach(o => {
            if (!isCompletedCorte(o)) return;
            const end = +new Date(o.end);
            if (end <= now) past.push({ start: +new Date(o.start), end, minutes: o.duration_minutes || 0 });
        });
        return past.sort((a, b) => b.start - a.start);
    }

    // Cuántos días antes de `today` (inicio del día en Caracas, ms) cayó `time`: 0 = hoy, 1 = ayer. Vale porque Caracas no cambia la hora.
    const daysBefore = (today, time) => Math.ceil((today - time) / DAY_MS);

    function sumMinutes(outages) {
        return outages.reduce((total, o) => total + (o.duration_minutes || 0), 0);
    }

    // Promedio de `values` (del más reciente al más antiguo) en el que cada uno pesa menos que el anterior.
    function recentRate(values, halfLife, prior, priorWeight = 1) {
        let hits = prior * priorWeight;
        let total = priorWeight;
        values.forEach((value, i) => {
            const weight = 0.5 ** ((i + 1) / halfLife);
            hits += weight * value;
            total += weight;
        });
        return hits / total;
    }

    // counts: cortes por día, del más reciente al más antiguo. La calma en curso se deja entera.
    function shortenPastCalm(counts) {
        const current = counts.findIndex(count => count > 0);
        let calm = 0;
        return counts.filter((count, i) => {
            calm = count > 0 ? 0 : calm + 1;
            return i < current || current < 0 || calm <= MAX_PAST_CALM_DAYS;
        });
    }

    function chanceLevel(probability) {
        return probability < CHANCE_MEDIUM ? 'baja' : probability < CHANCE_HIGH ? 'media' : 'alta';
    }

    // Parecido entre dos horas del día (0 a 24), de 1 (la misma) a casi 0; `width` en horas.
    function hourSimilarity(a, b, width) {
        const gap = Math.abs(a - b);
        return Math.exp(-(Math.min(gap, 24 - gap) ** 2) / (2 * width ** 2));
    }

    // Cuantil por interpolación lineal; null sin datos.
    function quantile(values, q) {
        if (!values.length) return null;
        const sorted = [...values].sort((a, b) => a - b);
        const position = (sorted.length - 1) * q;
        const low = Math.floor(position);
        const high = Math.ceil(position);
        return sorted[low] + (sorted[high] - sorted[low]) * (position - low);
    }

    return {
        HOUR_MS, DAY_MS, ENGINE_MODE, RISK_THRESHOLDS, RISK_THRESHOLD, MIN_CONFIDENCE, MAX_PAST_CALM_DAYS,
        isCorte, isCompletedCorte, isFluctuation, pastCortes, daysBefore, sumMinutes, recentRate, shortenPastCalm, chanceLevel, hourSimilarity, quantile,
    };
}));
