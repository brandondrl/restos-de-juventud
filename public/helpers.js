function escapeHtml(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function setNestedValue(path, value) {
    const parts = path.split('.');
    let obj = window;
    for (let i = 0; i < parts.length - 1; i++) {
        obj = obj[parts[i]];
        if (!obj) return;
    }
    obj[parts[parts.length - 1]] = value;
}

function buildCitySelect(stateExpr, currentValue) {
    const escaped = escapeHtml(currentValue || '');
    return `<div class="city-select-wrap" data-expr="${stateExpr}">
        <input type="text" class="city-input" aria-label="Ciudad"
            placeholder="Buscar ciudad..."
            value="${escaped}"
            autocomplete="off"
            spellcheck="false"
            oninput="onCityInput(this)"
            onfocus="onCityFocus(this)"
            onblur="onCityBlur(this)">
        <div class="city-dropdown" style="display:none"></div>
    </div>`;
}

function onCityInput(input) {
    const wrap    = input.closest('.city-select-wrap');
    const drop    = wrap.querySelector('.city-dropdown');
    const query   = input.value.trim().toLowerCase();
    setNestedValue(wrap.dataset.expr, input.value);
    if (query.length < 1) { drop.style.display = 'none'; return; }
    const results = VENEZUELA_CITIES.filter(c => c.toLowerCase().includes(query)).slice(0, 10);
    if (!results.length) {
        drop.innerHTML = `<div class="city-no-results">Sin resultados</div>`;
        drop.style.display = 'block';
        return;
    }
    drop.innerHTML = results.map(c =>
        `<div class="city-option" data-city="${escapeHtml(c)}" onmousedown="onCitySelect(this)">${escapeHtml(c)}</div>`
    ).join('');
    drop.style.display = 'block';
}

function onCityFocus(input) {
    if (input.value.trim().length >= 1) onCityInput(input);
}

function onCityBlur(input) {
    const wrap = input.closest('.city-select-wrap');
    const drop = wrap.querySelector('.city-dropdown');
    setTimeout(() => {
        drop.style.display = 'none';
        const value = input.value.trim();
        if (value && !VENEZUELA_CITIES.includes(value)) {
            input.value = '';
            setNestedValue(wrap.dataset.expr, '');
        }
    }, 200);
}

function onCitySelect(optionEl) {
    const wrap  = optionEl.closest('.city-select-wrap');
    const input = wrap.querySelector('.city-input');
    const drop  = wrap.querySelector('.city-dropdown');
    const city  = optionEl.dataset.city;
    input.value = city;
    drop.style.display = 'none';
    setNestedValue(wrap.dataset.expr, city);
}

function generateId() {
    const bytes = crypto.getRandomValues(new Uint8Array(12));
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function parseOutageDateTime(dateStr, startTimeStr, endTimeStr) {
    var start = parseCaracasDateTime(dateStr, startTimeStr);
    var end   = parseCaracasDateTime(dateStr, endTimeStr);
    if (isNaN(start) || isNaN(end)) return null;
    if (end <= start) {
        end = new Date(end.getTime() + 86400000);
    }
    return { start: start, end: end, durationMinutes: (end - start) / 60000 };
}

// Hora de regreso de la luz. Con `isNow` es el instante actual; si no, la escrita a mano, que pasa al día
// siguiente si quedó antes de la salida. null si no hay un regreso posterior a la salida.
function resolveReturnTime(startIso, { date, time, isNow }, now = new Date()) {
    const start = new Date(startIso);
    if (isNow) return now > start ? { end: now, crossesMidnight: false } : null;
    const written = parseCaracasDateTime(date, time);
    if (isNaN(written)) return null;
    const crossesMidnight = written < start;
    const end = crossesMidnight ? new Date(written.getTime() + DAY_MS) : written;
    return end > start ? { end, crossesMidnight } : null;
}

function formatDate(isoString) {
    if (!isoString) return '';
    return caracasLocaleDateStr(new Date(isoString), 'es-ES', { weekday: 'short', day: '2-digit', month: '2-digit', year: '2-digit' });
}

function formatTime(isoString) {
    if (!isoString) return '';
    return caracasTimeStr(new Date(isoString));
}

function getTodayDate() {
    return caracasDateStr(new Date());
}

function getCurrentTime() {
    return caracasTimeStr(new Date());
}

function buildZoneSelect(stateExpr, currentValue) {
    const opts = `<option value="">Sin zona</option>` +
        ZONE_OPTIONS.map(z => `<option value="${z}"${currentValue === z ? ' selected' : ''}>${z}</option>`).join('');
    return `<select aria-label="Zona" onchange="${stateExpr} = this.value">${opts}</select>`;
}

function buildTimePicker(stateKey, currentValue) {
    const parts       = (currentValue || '00:00').split(':');
    const currentHour = parts[0] || '00';
    const currentMin  = parts[1] || '00';
    return `<div class="time-picker">
        <input type="number" inputmode="numeric" aria-label="Hora" min="0" max="23" value="${currentHour}"
            onchange="setTimeHour('${stateKey}', padZero(Math.min(23,Math.max(0,+this.value))))">
        <span>:</span>
        <input type="number" inputmode="numeric" aria-label="Minutos" min="0" max="59" value="${currentMin}"
            onchange="setTimeMinute('${stateKey}', padZero(Math.min(59,Math.max(0,+this.value))))">
    </div>`;
}
