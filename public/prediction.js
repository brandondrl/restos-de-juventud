// Punto de entrada del motor para Node y el bot. El navegador carga public/engine/*.js con <script>.
module.exports = {
    ...require('./engine/core.js'),
    ...require('./engine/heatmap.js'),
    ...require('./engine/duration.js'),
    ...require('./engine/onset.js'),
    ...require('./engine/chance.js'),
    ...require('./engine/recovery.js'),
    ...require('./engine/fluctuations.js'),
    ...require('./engine/text.js'),
    ...require('./engine/forecast.js'),
    ...require('./engine/answer.js'),
    ...require('./engine/moods.js'),
    ...require('./engine/statistics.js'),
};
