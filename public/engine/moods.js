// Estados de ánimo, en el orden en que se muestran: de la rabia que explota a la que apaga. Los usan la web y el bot.
// `value` es lo guardado en cada corte: no se cambia ni se reutiliza, o los cortes viejos dirían otra cosa.
(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else Object.assign(root, factory());
}(typeof self !== 'undefined' ? self : this, function () {
    const MOOD_OPTIONS = [
        { value: 1, emoji: '😡', label: 'Arrecho',   color: '#f87171' },
        { value: 3, emoji: '😤', label: 'Frustrado', color: '#fb923c' },
        { value: 4, emoji: '😑', label: 'Resignado', color: '#fbbf24' }, // antes "Normal"
        { value: 6, emoji: '😩', label: 'Agotado',   color: '#c084fc' },
        { value: 2, emoji: '😢', label: 'Triste',    color: '#60a5fa' },
    ];
    // Ya no se puede elegir ni cuenta en el arco; en el historial se sigue viendo.
    const RETIRED_MOOD = { value: 5, emoji: '😊', label: 'Feliz' };

    const findMood = value => [...MOOD_OPTIONS, RETIRED_MOOD].find(mood => mood.value === value) || null;

    return { MOOD_OPTIONS, findMood };
}));
