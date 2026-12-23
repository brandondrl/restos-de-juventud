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

    function isCorte(outage) {
        return (outage.type || 'corte') === 'corte';
    }

    function isCompletedCorte(outage) {
        return !!outage.start && !!outage.end && isCorte(outage);
    }

    function isFluctuation(outage) {
        return outage.type === 'fluctuacion';
    }

    function sumMinutes(outages) {
        return outages.reduce((total, o) => total + (o.duration_minutes || 0), 0);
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
        HOUR_MS, DAY_MS, ENGINE_MODE, RISK_THRESHOLDS, RISK_THRESHOLD, MIN_CONFIDENCE,
        isCorte, isCompletedCorte, isFluctuation, sumMinutes, quantile,
    };
}));
