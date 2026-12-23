// Punto de entrada del motor para Node y el bot. El navegador carga public/engine/*.js con <script>.
module.exports = {
    ...require('./engine/core.js'),
    ...require('./engine/heatmap.js'),
    ...require('./engine/duration.js'),
    ...require('./engine/recovery.js'),
    ...require('./engine/text.js'),
    ...require('./engine/forecast.js'),
    ...require('./engine/statistics.js'),
};
