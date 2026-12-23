function buildMoodPicker() {
    const buttons = MOOD_OPTIONS.map(mood => {
        const isSelected  = appState.selectedMood === mood.value;
        const borderColor = isSelected ? mood.color : 'var(--border)';
        const labelColor  = isSelected ? mood.color : 'var(--text2)';
        return `<button class="mood-btn${isSelected ? ' selected' : ''}"
            style="border-color:${borderColor}"
            data-mood-value="${mood.value}" aria-pressed="${isSelected}"
            onclick="selectMood(${mood.value})">
            <div>${mood.emoji}</div>
            <div style="color:${labelColor}">${mood.label}</div>
        </button>`;
    }).join('');
    const isMissing = appState.moodMissing && !appState.selectedMood;
    return `<div class="mood-picker" style="margin-bottom:12px">
        <div class="hint">¿Cómo te sientes con este corte? Elige una cara.</div>
        ${isMissing ? '<div class="field-error" role="alert">Falta elegir una cara para poder guardar.</div>' : ''}
        <div class="mood-row">${buttons}</div>
    </div>`;
}

function buildMoodGauge(moodData) {
    const cx = 100, cy = 88, outerR = 72, innerR = 50, needleLen = 60;
    const GAP_DEGREES = 2;
    function polarPoint(angleDeg, r) {
        const rad = angleDeg * Math.PI / 180;
        return [cx + r * Math.cos(rad), cy - r * Math.sin(rad)];
    }
    function arcSegment(startAngle, endAngle, color, opacity) {
        const s1 = startAngle - GAP_DEGREES, e1 = endAngle + GAP_DEGREES;
        const f  = v => v.toFixed(2);
        const [ox1,oy1] = polarPoint(s1, outerR), [ox2,oy2] = polarPoint(e1, outerR);
        const [ix1,iy1] = polarPoint(s1, innerR),  [ix2,iy2] = polarPoint(e1, innerR);
        return `<path d="M ${f(ox1)} ${f(oy1)} A ${outerR} ${outerR} 0 0 0 ${f(ox2)} ${f(oy2)} L ${f(ix2)} ${f(iy2)} A ${innerR} ${innerR} 0 0 1 ${f(ix1)} ${f(iy1)} Z" fill="${color}" opacity="${opacity}"/>`;
    }
    const opacity  = moodData ? '0.92' : '0.18';
    const segments = MOOD_OPTIONS.map((mood, i) => arcSegment(180 - i * 36, 180 - (i + 1) * 36, mood.color, opacity)).join('');
    if (!moodData) {
        return `<svg viewBox="0 0 200 138" xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:240px;display:block;margin:0 auto">
            ${segments}
            <circle cx="${cx}" cy="${cy}" r="5" fill="#1e293b" stroke="#334155" stroke-width="2"/>
            <text x="${cx}" y="112" text-anchor="middle" fill="var(--text2)" font-size="12" font-family="system-ui">Sin datos aún</text>
            <text x="${cx}" y="130" text-anchor="middle" fill="var(--text2)" font-size="11" font-family="system-ui">Aparecerá al guardar un corte</text>
        </svg>`;
    }
    const { average, totalCount } = moodData;
    const needleAngle  = 180 - ((average - 1) / 4) * 180;
    const [nx, ny]     = polarPoint(needleAngle, needleLen);
    const moodIndex    = Math.min(4, Math.max(0, Math.round(average) - 1));
    const displayValue = Math.round(((average - 1) / 4) * 100);
    const currentMood  = MOOD_OPTIONS[moodIndex];
    const countLabel   = `${totalCount} registro${totalCount !== 1 ? 's' : ''}`;
    const f = v => v.toFixed(2);
    return `<svg viewBox="0 0 200 138" xmlns="http://www.w3.org/2000/svg" style="width:100%;max-width:240px;display:block;margin:0 auto">
        ${segments}
        <line x1="${cx}" y1="${cy}" x2="${f(nx)}" y2="${f(ny)}" stroke="white" stroke-width="2.5" stroke-linecap="round"/>
        <circle cx="${cx}" cy="${cy}" r="5" fill="white"/>
        <text x="${cx}" y="117" text-anchor="middle" fill="white" font-size="20" font-weight="700" font-family="system-ui">${displayValue}<tspan fill="var(--text2)" font-size="12" font-weight="400"> de 100</tspan></text>
        <text x="${cx}" y="134" text-anchor="middle" fill="${currentMood.color}" font-size="12" font-weight="600" font-family="system-ui">${currentMood.label} &middot; <tspan fill="var(--text2)" font-weight="400">${countLabel}</tspan></text>
    </svg>`;
}

function buildConsecutiveOutageCard(outages) {
    const status = getConsecutiveOutageStatus(outages);
    if (!status) return '';
    const color = status.level === 'bajo' ? 'var(--grn-t)' : status.level === 'moderado' ? 'var(--amber2)' : 'var(--red-t)';
    return `<div class="card">
        <h2 class="slabel">¿Se irá otra vez?</h2>
        <div style="display:flex;align-items:baseline;gap:8px">
            <span style="font-size:28px;font-weight:700;color:${color}">${status.percent}%</span>
            <span class="hint" style="margin:0">de probabilidad de otro corte en las próximas ${status.hoursAhead} h</span>
        </div>
        <div class="ssub">Según ${status.sampleSize} veces que se fue y volvió a irse</div>
    </div>`;
}

function chartSelectedIndex(id) {
    const index = (appState.chartSelection || {})[id];
    return Number.isInteger(index) ? index : undefined;
}

function buildRiskCurve(heatmap, now, day = 'today') {
    const id = day === 'tomorrow' ? 'risk-tomorrow' : 'risk-today';
    return riskLineChart(buildRiskCurveProps({ id, heatmap, now, day, selectedHour: chartSelectedIndex(id) }));
}

// getTomorrowForecast calcula onsetHint (lento con timezone.js); render() corre en cada cuadro
// durante el arrastre de una gráfica, así que se memoiza por datos y por día de mañana.
function cachedTomorrowForecast(heatmap, now) {
    const key = appState._cachedVersion + '_' + tomorrowDayOfWeek(now);
    if (appState._cachedTomorrowKey !== key) {
        appState._cachedTomorrowForecast = getTomorrowForecast(appState.outages, heatmap, now);
        appState._cachedTomorrowKey = key;
    }
    return appState._cachedTomorrowForecast;
}

function buildForecastDayToggle(selected) {
    const option = (day, label) =>
        `<button type="button" class="seg-btn${selected === day ? ' active' : ''}" aria-pressed="${selected === day}" onclick="setForecastDay('${day}')">${label}</button>`;
    return `<div class="seg" role="group" aria-label="Día del pronóstico">${option('today', 'Hoy')}${option('tomorrow', 'Mañana')}</div>`;
}

// Margen de error y duración típica (mismas frases que el bot).
function forecastDetailLines(forecast, dayOfWeek) {
    const line = text => `<div class="hint" style="margin:4px 0 0">${text}</div>`;
    const margin = marginOfErrorText(forecast, dayOfWeek);
    const onset = onsetWindowText(forecast.onsetHint, forecast.peakHour);
    const range = durationRangeText(forecast.estimatedRange);
    return (forecast.estimatedMinutes
        ? line(`Suele durar <strong style="color:var(--text)">${formatDuration(forecast.estimatedMinutes)}</strong>${range ? ` (${range})` : ''}`)
        : '')
        + (onset ? line(`Cuando se va a esa hora, suele ser ${onset}`) : '')
        + (margin ? line(margin.charAt(0).toUpperCase() + margin.slice(1)) : '');
}

function forecastStatusHtml(forecast, color) {
    const today = summarizePeriod(appState.outages, 'day');
    const { title, detail } = forecastStatusText(forecast, today.minutes);
    return `<div style="font-size:15px;font-weight:600;color:${color};margin-bottom:4px">${title}</div>
        ${detail ? `<div style="font-size:13px;color:var(--text2)">${detail}</div>` : ''}`;
}

function buildTomorrowSummary(forecast, dayOfWeek) {
    if (!forecast) return `<div style="margin-top:8px;font-size:12px;color:var(--text2)">Sin datos suficientes para mañana.</div>`;
    if (forecast.type === 'safe') return `<div style="margin-top:8px;font-size:13px;color:var(--grn-t)">Sin riesgo significativo mañana.</div>`;
    const levelColor = forecast.peakLevel === 'alto' ? 'var(--red-t)' : '#fdba74';
    return `<div style="margin-top:8px">
        <div style="font-size:13px;font-weight:600;margin-bottom:4px">Riesgo: ${escapeHtml(forecast.ranges)}</div>
        <div style="font-size:12px;color:${levelColor}">Hora de más riesgo ${padZero(forecast.peakHour)}:00 &middot; ${forecast.peakPercent}% &middot; riesgo ${forecast.peakLevel}</div>
        ${forecastDetailLines(forecast, dayOfWeek)}
    </div>`;
}

function buildTelegramSection() {
    const { profileData, telegramToken, telegramTokenExpiry, telegramTokenLoading } = profileState;
    if (!profileData) return '';
    if (profileData.has_telegram) {
        return `<div class="toggle-row">
            <div>
                <div style="font-size:14px;color:var(--grn-t)">Telegram vinculado</div>
                <div style="font-size:12px;color:var(--text3)">@RestosDeJuventudBot</div>
            </div>
            <button class="bno" onclick="unlinkTelegram()">Desvincular</button>
        </div>`;
    }
    if (telegramToken) {
        const expiryText = telegramTokenExpiry
            ? telegramTokenExpiry.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit' })
            : '';
        const deepLink = `https://t.me/RestosDeJuventudBot?start=${telegramToken}`;
        return `<div style="padding:12px 0;border-bottom:1px solid var(--border)">
            <div style="font-size:12px;color:var(--text2);margin-bottom:8px">
                Código de vinculación
                <span style="color:var(--text3);margin-left:6px">expira a las ${expiryText}</span>
            </div>
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
                <div style="font-size:26px;font-weight:700;letter-spacing:6px;color:var(--amber);font-family:monospace">${escapeHtml(telegramToken)}</div>
                <button class="bsm" onclick="navigator.clipboard.writeText('${escapeHtml(telegramToken)}').then(() => { this.textContent = 'Copiado'; setTimeout(() => this.textContent = 'Copiar', 1500) })">Copiar</button>
            </div>
            <a class="bsm" href="${deepLink}" target="_blank" rel="noopener">
                <svg viewBox="0 0 24 24" style="width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"><path d="M22 2L11 13M22 2L15 22l-4-9-9-4 20-7z"/></svg>
                Abrir bot en Telegram
            </a>
            <div style="font-size:12px;color:var(--text3);margin-top:6px">Al abrir el bot, el código se enviará automáticamente.</div>
        </div>`;
    }
    return `<div style="padding:12px 0;border-bottom:1px solid var(--border)">
        <div class="field"><label>Tu contraseña, para vincular Telegram</label>
            <input aria-label="Contraseña para vincular Telegram" type="password" autocomplete="current-password" value="${escapeHtml(profileState.linkPassword)}" oninput="profileState.linkPassword = this.value"></div>
        <button class="bsm" onclick="generateTelegramToken()" ${telegramTokenLoading ? 'disabled' : ''}>
            <svg viewBox="0 0 24 24" style="width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"><path d="M22 2L11 13M22 2L15 22l-4-9-9-4 20-7z"/></svg>
            ${telegramTokenLoading ? 'Generando…' : 'Vincular Telegram'}
        </button>
        <div style="font-size:12px;color:var(--text3);margin-top:5px">Recibe alertas y registra cortes sin abrir la app.</div>
    </div>`;
}

function skEl(width, height, extra) {
    return '<div class="sk-el" style="width:' + width + ';height:' + height + (extra ? ';' + extra : '') + '"></div>';
}

function authSkeleton() {
    return '<main class="auth-wrap"><div class="auth-card">' +
        '<div style="display:flex;align-items:center;gap:10px;margin-bottom:24px">' +
            skEl('26px', '26px', 'border-radius:50%') +
            skEl('160px', '16px') +
        '</div>' +
        '<div style="display:flex;border-bottom:1px solid var(--border);margin-bottom:20px">' +
            skEl('50%', '36px', 'border-radius:0;margin:0') +
            skEl('50%', '36px', 'border-radius:0;margin:0') +
        '</div>' +
        skEl('60px', '12px', 'margin-bottom:4px') +
        skEl('100%', '42px', 'margin-bottom:12px;border-radius:var(--rs)') +
        skEl('70px', '12px', 'margin-bottom:4px') +
        skEl('100%', '42px', 'margin-bottom:16px;border-radius:var(--rs)') +
        skEl('100%', '50px', 'border-radius:var(--rs)') +
    '</div></div>';
}

function render() {
    const container = document.getElementById('app');
    if (authState.isLoading) {
        patchHtml(container, authSkeleton());
        return;
    }
    patchHtml(container, authState.currentUser ? renderApp() : renderAuthScreen());
}

function renderAuthScreen() {
    if (authState.resetMode) {
        const resetErrorBanner = authState.resetError
            ? `<div class="auth-err" role="alert">${escapeHtml(authState.resetError)}</div>`
            : '';
        return `<main class="auth-wrap"><div class="auth-card">
            <div class="auth-logo">
                <svg viewBox="0 0 24 24" style="width:26px;height:26px;stroke:#f59e0b;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"><polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                <div>
                    <h1 class="auth-title">Nueva contraseña</h1>
                    <div style="font-size:12px;color:var(--text2)">${authState.resetUsername ? 'Cuenta: @' + escapeHtml(authState.resetUsername) : 'Restos de Juventud'}</div>
                </div>
            </div>
            ${resetErrorBanner}
            <div class="field"><label>Contraseña nueva <span style="color:var(--text3)">(mín. 6 caracteres)</span></label>
                <div style="position:relative">
                    <input aria-label="Contraseña nueva" id="reset-pass" type="password" value="${escapeHtml(authState.resetPassword)}"
                        oninput="authState.resetPassword = this.value"
                        onkeydown="if (event.key === 'Enter') resetPassword()"
                        style="padding-right:52px;width:100%">
                    <button type="button" class="bicon bicon-in" aria-label="Mostrar u ocultar la contraseña"
                        onclick="togglePasswordVisibility('reset-pass')">${ICONS.eye}</button>
                </div>
            </div>
            <button class="bmain bprimary" onclick="resetPassword()" ${authState.isSubmitting ? 'disabled' : ''}>${ICONS.bolt}${authState.isSubmitting ? 'Guardando…' : 'Cambiar contraseña'}</button>
        </div></main>`;
    }
    const isLoginTab  = authState.activeTab === 'login';
    const errorBanner = authState.errorMessage
        ? `<div class="auth-err" role="alert">${escapeHtml(authState.errorMessage)}</div>`
        : '';
    const loginForm = `
        <div class="field"><label>Usuario</label>
            <input aria-label="Usuario" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="tu_usuario" value="${escapeHtml(authState.loginForm.username)}"
                oninput="authState.loginForm.username = this.value">
        </div>
        <div class="field"><label>Contraseña</label>
            <div style="position:relative">
                <input aria-label="Contraseña" id="login-pass" type="password" autocomplete="current-password" value="${escapeHtml(authState.loginForm.password)}"
                    oninput="authState.loginForm.password = this.value"
                    onkeydown="if (event.key === 'Enter') login()"
                    style="padding-right:52px;width:100%">
                <button type="button" class="bicon bicon-in" aria-label="Mostrar u ocultar la contraseña"
                    onclick="togglePasswordVisibility('login-pass')">${ICONS.eye}</button>
            </div>
        </div>
        <button class="bmain bprimary" style="margin-top:4px" onclick="login()" ${authState.isSubmitting ? 'disabled' : ''}>${ICONS.bolt}${authState.isSubmitting ? 'Entrando…' : 'Entrar'}</button>`;
    const registerForm = `
        <div class="field"><label>Usuario</label>
            <input aria-label="Usuario" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" placeholder="mi_usuario" value="${escapeHtml(authState.registerForm.username)}"
                oninput="authState.registerForm.username = this.value">
        </div>
        <div class="field"><label>Contraseña <span style="color:var(--text3)">(mín. 6 caracteres)</span></label>
            <div style="position:relative">
                <input aria-label="Contraseña" id="reg-pass" type="password" autocomplete="new-password" value="${escapeHtml(authState.registerForm.password)}"
                    oninput="authState.registerForm.password = this.value"
                    style="padding-right:52px;width:100%">
                <button type="button" class="bicon bicon-in" aria-label="Mostrar u ocultar la contraseña"
                    onclick="togglePasswordVisibility('reg-pass')">${ICONS.eye}</button>
            </div>
        </div>
        <div class="trow" style="margin-bottom:12px">
            <div class="field" style="margin:0"><label>Ciudad</label>
                ${buildCitySelect('authState.registerForm.city', authState.registerForm.city)}
            </div>
            <div class="field" style="margin:0"><label>Zona <span style="color:var(--text3)">(opcional)</span></label>
                ${buildZoneSelect('authState.registerForm.zone', authState.registerForm.zone)}
            </div>
        </div>
        <button class="bmain bprimary" onclick="register()" ${authState.isSubmitting ? 'disabled' : ''}>${ICONS.bolt}${authState.isSubmitting ? 'Creando cuenta…' : 'Crear cuenta'}</button>
        <p class="auth-note">Con el perfil público, tus vecinos ven las horas de tus cortes. Puedes hacerlo privado en tu perfil.</p>`;
    return `<main class="auth-wrap"><div class="auth-card">
        <div class="auth-logo">
            <svg viewBox="0 0 24 24" style="width:26px;height:26px;stroke:#f59e0b;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"><polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            <div>
                <h1 class="auth-title">Restos de Juventud</h1>
                <div style="font-size:12px;color:var(--text2)">Monitor de cortes eléctricos</div>
            </div>
        </div>
        <div class="auth-tabs">
            <button class="auth-tab ${isLoginTab ? 'active' : ''}" onclick="updateAuthState('activeTab', 'login')">Entrar</button>
            <button class="auth-tab ${!isLoginTab ? 'active' : ''}" onclick="updateAuthState('activeTab', 'register')">Registrarse</button>
        </div>
        ${authState.resetSuccess ? `<div style="background:var(--grn-bg);border:1px solid var(--grn-bd);color:var(--grn-t);padding:8px 12px;border-radius:var(--rs);font-size:13px;margin-bottom:12px">Contraseña actualizada. Ya puedes entrar.</div>` : ''}
        ${errorBanner}
        ${isLoginTab ? loginForm : registerForm}
        <p class="auth-note" style="margin-top:18px">
            ¿Olvidaste tu contraseña? Usa /resetpass en <a href="https://t.me/RestosDeJuventudBot" target="_blank" style="color:var(--amber)">@RestosDeJuventudBot</a>
            <br>¿Algún problema? <a href="https://t.me/RestosDeJuventudBot" target="_blank" style="color:var(--text2)">Contáctame por Telegram</a>
        </p>
    </div></main>`;
}

// Mismo renglón para la fecha y el estado de los datos: avisar no mueve la pantalla.
function buildHeaderNote(now) {
    if (appState.syncStatus === 'syncing') return 'Actualizando…';
    if (appState.syncStatus === 'offline') {
        const at = appState.syncedAt ? new Date(appState.syncedAt) : null;
        if (!at) return 'Sin conexión';
        const isToday = caracasDateStr(at) === caracasDateStr(now);
        return `Sin conexión · datos ${isToday ? `de las ${caracasTimeStr(at)}` : `del ${caracasLocaleDateStr(at, 'es-ES', { day: 'numeric', month: 'short' })}`}`;
    }
    return caracasLocaleDateStr(now, 'es-ES', { weekday: 'short', day: 'numeric', month: 'long' });
}

// Solo se ve la primera vez que se entra en un teléfono: después la app abre con lo último guardado.
function dataSkeleton() {
    const block = height => `<div class="card" aria-hidden="true">${skEl('45%', '16px')}${skEl('100%', height, 'margin-top:10px')}</div>`;
    return `<div role="status" class="hint">Cargando tus registros…</div>${block('106px')}${block('150px')}${block('230px')}${block('64px')}`;
}

function renderApp() {
    const now = new Date();
    const { outages, activeOutage, currentTab } = appState;
    const minutesWithoutPower = activeOutage ? (now - new Date(activeOutage.start)) / 60000 : 0;
    if (appState._cacheVersion !== appState._cachedVersion) {
        appState._cachedHeatmap    = buildHeatmap(outages);
        appState._cachedStatistics = computeStatistics(outages);
        appState._cachedMoodData   = computeAverageMood(outages);
        appState._cachedTypical    = getTypicalDuration(outages, now);
        appState._cachedVersion    = appState._cacheVersion;
    }
    const heatmap          = appState._cachedHeatmap;
    const statistics       = appState._cachedStatistics;
    const moodData         = appState._cachedMoodData;
    const todayPredictions = heatmap
        ? Array.from({ length: 24 }, (_, hour) => ({ hour, ...(heatmap[`${caracasGetDay(now)}_${hour}`] || { probability: 0, confidence: 0 }) }))
        : [];
    window._activeOutage = activeOutage;
    appState.forecastDay = resolveForecastDay({
        stored: appState.forecastDayStored, manual: appState.forecastDayManual, heatmap, now,
    });
    const forecast = heatmap ? getDayForecast(todayPredictions, outages) : { type: 'nodata' };
    const navTabs = [
        { id: 'dashboard', icon: ICONS.dashboard, label: 'Panel' },
        { id: 'log',       icon: ICONS.plus,      label: 'Registrar' },
        { id: 'predict',   icon: ICONS.chart,     label: 'Predicción' },
        { id: 'community', icon: ICONS.users,     label: 'Comunidad' },
        { id: 'history',   icon: ICONS.history,   label: 'Historial' },
    ];
    const tabButtons  = navTabs.map(tab =>
        `<button class="tab ${currentTab === tab.id ? 'active' : ''}" ${currentTab === tab.id ? 'aria-current="page"' : ''} onclick="setCurrentTab('${tab.id}')">${tab.icon}${tab.label}</button>`
    ).join('');
    const badgeClass  = activeOutage ? 'badge boff' : 'badge bon';
    const badgeText   = activeOutage ? `Sin luz &middot; ${formatDuration(minutesWithoutPower)}` : 'Con luz';
    let tabContent = '';
    if (currentTab === 'dashboard') tabContent = renderDashboardTab(now, heatmap, statistics, moodData, todayPredictions, forecast, minutesWithoutPower);
    if (currentTab === 'log')       tabContent = renderLogTab(minutesWithoutPower);
    if (currentTab === 'predict')   tabContent = renderPredictTab(now, heatmap);
    if (currentTab === 'community') tabContent = renderCommunityTab(now);
    if (currentTab === 'history')   tabContent = renderHistoryTab(now);
    if (appState.isLoading && ['dashboard', 'predict', 'history'].includes(currentTab)) tabContent = dataSkeleton();
    const profileOverlay = profileState.isOpen ? renderProfileOverlay() : '';
    const activeBanner = activeOutage && !['log', 'dashboard'].includes(currentTab) ? `
        <div class="active-banner">
            <span>⚡ Tienes un corte abierto. ¿Ya volvió la luz?</span>
            <button onclick="setCurrentTab('log')">Sí, volvió</button>
        </div>` : '';
    const sessionBanner = authState.sessionExpired
        ? `<div style="background:var(--red-bg);border:1px solid var(--red-bd);color:var(--red-t);padding:8px 12px;font-size:13px;text-align:center">Sesión expirada. <a href="/" style="color:var(--red-t);font-weight:600">Cierra sesión</a> y vuelve a entrar.</div>`
        : authState.sessionExpiring
            ? `<div style="background:rgba(245,158,11,.12);border:1px solid rgba(245,158,11,.3);color:#fdba74;padding:8px 12px;font-size:13px;text-align:center">La sesión está por expirar. Reintentando renovación automática…</div>`
            : '';
    return `
        <header class="header">
            <div class="hleft">
                <svg viewBox="0 0 24 24" style="width:20px;height:20px;stroke:#f59e0b;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"><polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
                <div>
                    <h1 class="htitle">Monitor de Cortes</h1>
                    <div class="hsub" role="status">${buildHeaderNote(now)}</div>
                </div>
            </div>
            <div class="hright">
                <div class="${badgeClass}"><div class="dot"></div>${badgeText}</div>
                <button class="profile-btn" aria-label="Perfil de @${escapeHtml(authState.currentUser.username)}" onclick="openProfile()"><span class="profile-initial">${escapeHtml(authState.currentUser.username.charAt(0).toUpperCase())}</span><span class="profile-name">@${escapeHtml(authState.currentUser.username)}</span></button>
            </div>
        </header>
        <nav class="tabs" aria-label="Secciones">${tabButtons}</nav>
        <main data-key="${currentTab}">
            ${sessionBanner}
            ${activeBanner}
            <div class="content">${tabContent}</div>
        </main>
        ${profileOverlay}`;
}

// Lo más usado, a un toque y a media pantalla, donde llega el pulgar.
function buildQuickActions(minutesWithoutPower) {
    const { activeOutage, _saving } = appState;
    if (activeOutage) {
        const estimate = getReturnEstimate(appState.outages, minutesWithoutPower);
        return `<div class="card card-red">
            <div class="al">Sin luz desde ${formatSince(activeOutage.start)}</div>
            <div class="ad">${formatDuration(minutesWithoutPower)} sin luz</div>
            ${estimate ? `<div class="return-title">${returnText(estimate, null, minutesWithoutPower).title}</div>` : ''}
            <button class="bmain bsuccess" style="margin-top:12px" onclick="setCurrentTab('log')" ${_saving ? 'disabled' : ''}>${ICONS.bulb}${_saving ? 'Guardando…' : 'Volvió la luz'}</button>
            ${buildDiscardControls()}
        </div>`;
    }
    return `<div class="quick-actions">
        <button class="bmain bdanger" onclick="startOutageNow()" ${_saving ? 'disabled' : ''}>${ICONS.boltOff}${_saving ? 'Guardando…' : 'Se fue la luz'}</button>
        <button class="bmain borange" onclick="recordFluctuationNow()" ${_saving ? 'disabled' : ''}>${ICONS.zap}Fluctuación</button>
        <button class="blink" onclick="setCurrentTab('log')">¿Fue a otra hora? Cámbiala aquí</button>
    </div>`;
}

function renderDashboardTab(now, heatmap, statistics, moodData, todayPredictions, forecast, minutesWithoutPower) {
    const dayName          = DAYS_FULL[caracasGetDay(now)].toLowerCase();
    const tomorrowForecast = cachedTomorrowForecast(heatmap, now);
    let forecastContent;
    if (forecast.type === 'nodata') {
        const progress = computeTrainingProgress(appState.outages, now);
        const daysLeft = Math.max(0, progress.daysNeeded - progress.days);
        forecastContent = progress.percent === 0 && !appState.outages.length
            ? `<div style="font-size:13px;color:var(--text3)">Registra tu primer corte para empezar a calibrar el modelo.</div>`
            : `<div>
                <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
                    <span style="font-size:13px;color:var(--text2)">Calibrando el modelo…</span>
                    <span style="font-size:13px;font-weight:600;color:var(--amber)">${progress.percent}%</span>
                </div>
                <div style="height:6px;background:var(--bg3);border-radius:3px;overflow:hidden">
                    <div style="height:100%;width:${progress.percent}%;background:var(--amber);border-radius:3px"></div>
                </div>
                <div style="font-size:12px;color:var(--text3);margin-top:5px">
                    Día ${progress.days} de ${progress.daysNeeded} — ${daysLeft === 1 ? 'falta ~1 día' : `faltan ~${daysLeft} días`} para predicciones confiables
                </div>
            </div>`;
    } else if (forecast.type === 'safe') {
        forecastContent = forecastStatusHtml(forecast, 'var(--grn-t)');
    } else if (forecast.type === 'already_hit') {
        forecastContent = forecastStatusHtml(forecast, forecast.active ? 'var(--red-t)' : 'var(--grn-t)');
    } else if (forecast.type === 'missed') {
        forecastContent = forecastStatusHtml(forecast, 'var(--text)');
    } else {
        const levelColor  = forecast.peakLevel === 'alto' ? 'var(--red-t)' : '#fdba74';
        forecastContent = `
            <div style="font-size:15px;font-weight:600;margin-bottom:6px">${escapeHtml(forecast.message)}</div>
            <div style="font-size:12px;color:${levelColor};margin-bottom:2px">
                Hora de más riesgo: ${padZero(forecast.peakHour)}:00 (${forecast.peakPercent}%, riesgo ${forecast.peakLevel})
            </div>
            ${forecastDetailLines(forecast, caracasGetDay(now))}`;
    }
    const typical = appState._cachedTypical;
    const outageCount = n => `${n} corte${n !== 1 ? 's' : ''}`;
    const statCards = [
        { label: 'Esta semana', value: formatDuration(statistics.weekMinutes),  sub: outageCount(statistics.weekCount) },
        { label: 'Este mes',    value: formatDuration(statistics.monthMinutes), sub: outageCount(statistics.monthCount) },
        { label: 'Este año',    value: formatDuration(statistics.yearMinutes),  sub: outageCount(statistics.yearCount) },
        { label: 'Lo que suele durar', value: typical ? formatDuration(typical.minutes) : '—', sub: 'por corte, últimos 30 días' },
    ];
    const statsGrid = statCards.map(c =>
        `<div class="scard"><div class="slb">${c.label}</div><div class="sval">${c.value}</div><div class="ssub">${c.sub}</div></div>`
    ).join('');
    const fluctCards = [
        { label: 'Hoy',         value: statistics.fluctuationsToday },
        { label: 'Esta semana', value: statistics.fluctuationsThisWeek },
        { label: 'Este mes',    value: statistics.fluctuationsThisMonth },
    ];
    const fluctGrid = fluctCards.map(c =>
        `<div class="stat-cell"><div class="slb">${c.label}</div><div class="sval-ora">${c.value}</div></div>`
    ).join('');
    const recordRow = (label, value, detail) =>
        `<div class="record-row"><div><div>${label}</div><div class="ssub">${detail}</div></div><strong>${value}</strong></div>`;
    const { longestOutage, worstDay, peakHour } = statistics;
    const recordRows = (longestOutage ? recordRow('Corte más largo', formatDuration(longestOutage.duration_minutes),
        `${formatDate(longestOutage.start)}, ${formatTimeRange(longestOutage.start, longestOutage.end)}`) : '')
        + (worstDay ? recordRow('Día con más horas sin luz', formatDuration(worstDay.minutes),
            `${caracasLocaleDateStr(worstDay.date, 'es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}, ${outageCount(worstDay.count)}`) : '')
        + (peakHour !== null ? recordRow('Hora en que más se va', `${padZero(peakHour)}:00`, 'en todo tu historial') : '');
    const recordCards = recordRows ? `<div class="card"><h2 class="slabel">Tus récords</h2>${recordRows}</div>` : '';
    const tomorrow     = new Date(now.getTime() + 86400000);
    const tomorrowName = DAYS_FULL[caracasGetDay(tomorrow)].toLowerCase();
    let hourlyBars = '';
    if (heatmap) {
        const isTomorrowView = appState.forecastDay === 'tomorrow';
        const currentSlot = heatmap[`${caracasGetDay(now)}_${caracasGetHours(now)}`] || { probability: 0, confidence: 0 };
        const currentProb = adjustedProbability(currentSlot.probability, currentSlot.confidence);
        const confidenceInfo = currentSlot.confidence >= 0.15 ? ` &middot; ${Math.round(currentProb * 100)}%` : '';
        const nowLine = `<div style="margin-top:8px;font-size:12px;color:var(--text2)">
                Ahora (${padZero(caracasGetHours(now))}:00):
                <span style="font-weight:600;color:${riskColor(currentProb)}">${riskLabel(currentProb, currentSlot.confidence)}${confidenceInfo}</span>
            </div>`;
        hourlyBars = `<div class="card">
            ${buildForecastDayToggle(appState.forecastDay)}
            <h2 class="slabel">Hora por hora: ${isTomorrowView ? `mañana, ${tomorrowName}` : `hoy, ${dayName}`}</h2>
            <div class="hint">Más alto = más probable estar sin luz. Toca la gráfica para ver cada hora.</div>
            <div class="chart-wrap">${buildRiskCurve(heatmap, now, appState.forecastDay)}</div>
            ${isTomorrowView ? buildTomorrowSummary(tomorrowForecast, tomorrowDayOfWeek(now)) : nowLine}
        </div>`;
    }
    let tomorrowContent;
    if (!tomorrowForecast) {
        tomorrowContent = `<div style="font-size:12px;color:var(--text3)">Sin datos suficientes.</div>`;
    } else if (tomorrowForecast.type === 'safe') {
        tomorrowContent = `<div style="font-size:13px;color:var(--grn-t)">Sin riesgo significativo.</div>`;
    } else {
        const tmLevelColor = tomorrowForecast.peakLevel === 'alto' ? 'var(--red-t)' : '#fdba74';
        tomorrowContent = `
            <div style="font-size:15px;font-weight:600;margin-bottom:4px">Riesgo entre las ${tomorrowForecast.ranges}</div>
            <div style="font-size:12px;color:${tmLevelColor}">Hora de más riesgo: ${padZero(tomorrowForecast.peakHour)}:00 (${tomorrowForecast.peakPercent}%, riesgo ${tomorrowForecast.peakLevel})</div>`;
    }
    return `
        <div class="forecast-card">
            <h2 class="slabel">Hoy, ${dayName}</h2>
            ${forecastContent}
            <div class="forecast-tomorrow">
                <h2 class="slabel">Mañana, ${tomorrowName}</h2>
                ${tomorrowContent}
            </div>
        </div>
        ${buildQuickActions(minutesWithoutPower)}
        ${hourlyBars}
        ${buildConsecutiveOutageCard(appState.outages)}
        <h2 class="slabel section-title">Tiempo sin luz</h2>
        <div class="sgrid">${statsGrid}</div>
        <div class="card card-ora">
            <h2 class="slabel" style="color:var(--ora-t)">Fluctuaciones</h2>
            <div class="sgrid3">${fluctGrid}</div>
        </div>
        ${recordCards}
        <div class="card">
            <h2 class="slabel">Tu ánimo con los cortes</h2>
            ${buildMoodGauge(moodData)}
        </div>
        <div class="disclaimer">
            Herramienta independiente de uso personal, sin relación con ninguna institución ni entidad gubernamental. Tu historial solo lo ves tú. Si tu perfil es público, tus vecinos ven a qué hora se te fue y te volvió la luz; tu usuario solo aparece mientras tienes un corte abierto.
        </div>
        <div class="disclaimer" style="margin-top:8px;text-align:center">
            ¿Prefieres Telegram? Registra los cortes con
            <a href="https://t.me/RestosDeJuventudBot" target="_blank" style="color:var(--amber);font-weight:600">@RestosDeJuventudBot</a>
        </div>`;
}

// Abre WhatsApp con el mensaje escrito; quien comparte lo ve y lo puede cambiar antes de enviarlo.
function buildWhatsAppLink(text) {
    return `<a class="bsm share-link" href="https://wa.me/?text=${encodeURIComponent(text)}" target="_blank" rel="noopener">${ICONS.share}Compartir por WhatsApp</a>`;
}

// Nunca lleva usuario, ciudad ni zona.
function outageShareText(estimateText) {
    const since = formatSince(appState.activeOutage.start).replace(/^las/, 'a las');
    return `⚡ Se me fue la luz ${since}.${estimateText ? ` ${estimateText}.` : ''} ¿A ti también se te fue? Anótalo aquí: ${APP_URL}`;
}

const INVITE_TEXT = `Estoy anotando los cortes de luz con esta página: te dice a qué hora es más probable que se vaya. Mientras más vecinos anotemos, mejor sabremos dónde no hay luz: ${APP_URL}`;

// Cuánto falta para que vuelva la luz, según los cortes recientes que ya duraron más que este.
function buildReturnCard(minutesWithoutPower) {
    const typical = getTypicalDuration(appState.outages);
    if (!typical) return '';
    const estimate = getReturnEstimate(appState.outages, minutesWithoutPower);
    const text     = returnText(estimate, typical, minutesWithoutPower);
    const overdue  = minutesWithoutPower > typical.minutes;
    const percent  = Math.min((minutesWithoutPower / typical.minutes) * 100, 100);
    const cells = estimate ? estimate.horizons.map(({ minutes, probability }) => {
        const p     = Math.round(probability * 100);
        const color = p >= 70 ? 'var(--grn-t)' : p >= 40 ? 'var(--amber2)' : 'var(--text2)';
        return `<div style="text-align:center;padding:8px 4px;background:var(--bg3);border-radius:var(--rs)">
            <div style="font-size:15px;font-weight:700;color:${color}">${p}%</div>
            <div style="font-size:12px;color:var(--text2);margin-top:2px">${minutes < 60 ? `${minutes} min` : `${minutes / 60}h`}</div>
        </div>`;
    }).join('') : '';
    const chances = estimate ? `<details>
            <summary style="font-size:13px;color:var(--text2);cursor:pointer">Ver las probabilidades</summary>
            <div style="font-size:12px;color:var(--text2);margin-bottom:7px;font-weight:600">Probabilidad de que vuelva en los próximos</div>
            <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px">${cells}</div>
            <div style="font-size:12px;color:var(--text3);line-height:1.5">Basado en ${estimate.sampleSize} cortes recientes que duraron más que este.</div>
        </details>` : '';
    return `<div class="card">
        <h2 class="slabel">¿Cuándo volverá?</h2>
        <div class="return-title">${text.title}</div>
        ${text.detail ? `<div class="hint" style="margin-bottom:12px">${text.detail}</div>` : ''}
        <div style="margin-bottom:10px">
            <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text2);margin-bottom:5px">
                <span>${overdue ? '⚠ Ya duró más de lo normal' : 'Lleva / suele durar'}</span>
                <span style="color:${overdue ? 'var(--red-t)' : 'var(--text2)'}">${formatDuration(minutesWithoutPower)} / ~${formatDuration(typical.minutes)}</span>
            </div>
            <div style="height:8px;background:var(--bg3);border-radius:4px;overflow:hidden">
                <div style="height:100%;width:${percent}%;background:${overdue ? 'var(--red-bd)' : 'var(--amber)'};border-radius:4px"></div>
            </div>
        </div>
        ${chances}
        ${buildWhatsAppLink(outageShareText(estimate && text.title))}
    </div>`;
}

function renderLogTab(minutesWithoutPower) {
    return (appState.activeOutage ? buildEndCard(minutesWithoutPower) + buildReturnCard(minutesWithoutPower) : buildStartCard())
        + buildManualCard();
}

function buildStartCard() {
    const { startDate, startTime, startIsNow, showStartTime, _saving } = appState;
    const atTime = startIsNow ? '' : ` a las ${startTime}`;
    const timeFields = showStartTime
        ? `<div class="trow">
            <div class="ff"><label>Fecha</label><input aria-label="Fecha" type="date" max="${getTodayDate()}" value="${startDate}" onchange="updateAppState('startDate', this.value)"></div>
            <div class="ff"><label>Hora</label>${buildTimePicker('startTime', startTime)}</div>
        </div>
        <button class="bnow" style="margin-bottom:12px" onclick="useCurrentStartTime()">${ICONS.clock}Usar la hora actual</button>`
        : `<div class="time-now"><span>Se guarda con la hora actual: <strong>${startTime}</strong></span>
            <button class="bnow" onclick="appState.showStartTime = true; render()">${ICONS.clock}Cambiar hora</button></div>`;
    return `<div class="card">
        <h2 class="slabel">¿Qué pasó?</h2>
        ${timeFields}
        <button class="bmain bdanger" onclick="startOutage()" ${_saving ? 'disabled' : ''}>${_saving ? ICONS.clock + 'Guardando…' : `${ICONS.boltOff}Se fue la luz${atTime}`}</button>
        <button class="bmain borange" style="margin-top:12px" onclick="recordFluctuation()" ${_saving ? 'disabled' : ''}>${_saving ? ICONS.clock + 'Guardando…' : `${ICONS.zap}Fluctuación${atTime}`}</button>
        <div class="hint" style="margin:8px 0 0">Fluctuación: un bajón, pico o microcorte de menos de 1 minuto.</div>
    </div>`;
}

// Un solo toque, y solo durante los primeros 30 segundos (canDiscardOutage).
function buildDiscardControls() {
    if (!canDiscardOutage()) return '';
    return `<button class="blink" onclick="cancelOutage()" ${appState._saving ? 'disabled' : ''}>¿Lo tocaste por error? Descartar este corte</button>`;
}

// Salida y regreso con su fecha, para cortes de minutos o de varios días. `form` es 'manual' o 'edit'.
function buildPastOutageFields(form) {
    const startDate = appState[`${form}Date`], startTime = appState[`${form}StartTime`];
    const endDate   = appState[`${form}EndDate`], endTime = appState[`${form}EndTime`];
    const dateField = (label, key, value) => `<div class="ff"><label>${label}</label><input aria-label="${label}: fecha" type="date" max="${getTodayDate()}" value="${value}" onchange="updateAppState('${key}', this.value)"></div>`;
    const timeField = (key, value) => `<div class="ff"><label>Hora</label>${buildTimePicker(key, value)}</div>`;
    const parsed  = parseOutageDateTime(startDate, startTime, endTime, endDate);
    const isLong  = parsed && parsed.durationMinutes >= 1440;
    const nextDay = parsed && caracasDateStr(parsed.end) !== endDate;
    const preview = !parsed ? 'El regreso debe ser después de la salida.'
        : `Duró ${formatDuration(parsed.durationMinutes)}${isLong ? ` (más de ${Math.floor(parsed.durationMinutes / 1440)} día${parsed.durationMinutes >= 2880 ? 's' : ''})` : ''}${nextDay ? ' y volvió al día siguiente' : ''}.`;
    return `<div class="trow">${dateField('Se fue', `${form}Date`, startDate)}${timeField(`${form}StartTime`, startTime)}</div>
        <div class="trow">${dateField('Volvió', `${form}EndDate`, endDate)}${timeField(`${form}EndTime`, endTime)}</div>
        <div class="hint">${preview}</div>`;
}

function buildEndCard(minutesWithoutPower) {
    const { activeOutage, endDate, endTime, _saving } = appState;
    return `<div class="card card-red">
        <div class="abanner">
            <div class="al">Corte activo desde ${formatSince(activeOutage.start)}</div>
            <div class="ad">${formatDuration(minutesWithoutPower)} sin luz</div>
        </div>
        <h2 class="slabel">¿Cuándo volvió la luz?</h2>
        <div class="trow-now">
            <div class="ff input-fecha">
                <label>Fecha</label>
                <input aria-label="Fecha" type="date" value="${endDate}" onchange="updateAppState('endDate', this.value)">
            </div>
            <div class="ff">
                <label>Hora</label>
                <div class="hora-action-group">
                    ${buildTimePicker('endTime', endTime)}
                    <button class="bnow" onclick="syncEndTimeToNow()">${ICONS.clock}Ahora</button>
                </div>
            </div>
        </div>
        ${buildMoodPicker()}
        <textarea class="notes-input" aria-label="Nota opcional" maxlength="120" placeholder="Nota opcional..."
            oninput="appState.endNotes = this.value">${escapeHtml(appState.endNotes)}</textarea>
        <button class="bmain bsuccess" style="margin-top:10px" onclick="endOutage()" ${_saving ? 'disabled' : ''}>${_saving ? ICONS.clock + 'Guardando…' : ICONS.bulb + 'Volvió la luz'}</button>
        ${buildDiscardControls()}
        <div class="hint" style="margin:8px 0 0">Las fluctuaciones se registran cuando hay luz.</div>
    </div>`;
}

function buildManualCard() {
    const { showManualForm, _saving } = appState;
    let form = `<button class="blink" onclick="showNeighborHistory()">¿No recuerdas la hora? Mira los cortes de tus vecinos</button>`;
    if (showManualForm) {
        form += `<div style="margin-top:8px">${buildPastOutageFields('manual')}</div>
            ${buildMoodPicker()}
            <textarea class="notes-input" aria-label="Nota opcional" maxlength="120" placeholder="Nota opcional..."
                oninput="appState.manualNotes = this.value">${escapeHtml(appState.manualNotes)}</textarea>
            <button class="bmain bprimary" style="margin-top:10px" onclick="saveManualOutage()" ${_saving ? 'disabled' : ''}>${_saving ? 'Guardando…' : 'Guardar corte pasado'}</button>`;
    }
    return `<div class="card card-last" id="manual-card">
        <button class="bghost" aria-expanded="${showManualForm}" onclick="appState.showManualForm = !appState.showManualForm; render()">${showManualForm ? ICONS.chevUp : ICONS.chevDown}Anotar un corte que ya pasó</button>
        ${form}
    </div>`;
}

function renderPredictTab(now, heatmap) {
    if (!heatmap) {
        return `<div class="empty">${ICONS.chart}<p>Necesitas al menos 1 corte para ver predicciones.</p></div>`;
    }
    const isTomorrowView = appState.forecastDay === 'tomorrow';
    const shownDay = isTomorrowView ? tomorrowDayOfWeek(now) : caracasGetDay(now);
    const dayName  = DAYS_FULL[shownDay].toLowerCase();
    // Las 24 horas: los cortes de madrugada (00–04) también se ven, igual que en la curva y el mapa.
    const hourRows = getDayPredictions(heatmap, shownDay)
        .map(({ hour, adjusted: prob, confidence, level }) => {
            const isCurrentHour = !isTomorrowView && hour === caracasGetHours(now);
            const percentText   = confidence >= 0.15 ? `${Math.round(prob * 100)}%` : '—';
            return `<div class="prow ${isCurrentHour ? 'now' : ''}">
                <div class="phour ${isCurrentHour ? 'now' : ''}">${padZero(hour)}:00${isCurrentHour ? ' ◀' : ''}</div>
                <div class="ptrack"><div class="pfill" style="width:${Math.round(prob * 100)}%;background:${riskColor(prob)}"></div></div>
                <div class="ppct">${percentText}</div>
                <div class="plabel" style="color:${riskColor(prob)}">${level}</div>
            </div>`;
        }).join('');
    const weeklyGrid = heatGrid(buildWeeklyHeatGridProps({
        id: 'heat-week', heatmap, now, dayLabels: DAYS_SHORT, selectedIndex: chartSelectedIndex('heat-week'),
        highlightDay: shownDay,
    }));
    return `<div class="card">
        ${buildForecastDayToggle(appState.forecastDay)}
        <h2 class="slabel">${isTomorrowView ? 'Mañana' : 'Hoy'}, ${dayName}</h2>
        <div class="hint">Probabilidad de estar sin luz a cada hora.</div>
        ${hourRows}
    </div>
    <div class="card card-last">
        <h2 class="slabel">Tu semana típica</h2>
        <div class="hint">Más rojo = más probable. Toca un cuadro para ver el detalle.</div>
        <div class="chart-wrap">${weeklyGrid}</div>
        <div class="infobox">Se calcula con tus cortes de los últimos 4 meses (las fluctuaciones no cuentan) y pesan más las últimas semanas.</div>
    </div>`;
}

function communitySkeleton() {
    return '<div class="community-totals-grid" style="margin-bottom:12px">' +
        '<div class="scard">' + skEl('50%', '18px') + skEl('60%', '12px', 'margin-top:4px') + '</div>' +
        '<div class="scard">' + skEl('30%', '18px') + skEl('60%', '12px', 'margin-top:4px') + '</div>' +
    '</div>' +
    '<div class="card card-grn" style="margin-bottom:12px;display:flex;align-items:center">' +
        skEl('16px', '16px', 'border-radius:50%;margin-right:8px') +
        skEl('160px', '14px') +
    '</div>' +
    '<button class="bmore" disabled>&#8635; Cargando...</button>';
}

// Cortes de una zona con sus horas exactas. `action` añade algo al final de cada uno.
function buildZoneBlock(zone, outages, action = () => '') {
    const minutesOf = o => (new Date(o.end) - new Date(o.start)) / 60000;
    const items = outages.map(o => `<div class="community-outage-item">
            <span class="community-outage-time">${formatTimeRange(o.start, o.end)}</span>
            <span class="community-outage-dur">${formatDuration(minutesOf(o))}</span>
            ${action(o)}
        </div>`).join('');
    return `<div class="community-zone-block">
        <div class="community-zone-header">
            <span class="community-zone-name">${escapeHtml(zone || 'Sin zona')}</span>
            <span class="community-zone-summary">${outages.length} corte${outages.length !== 1 ? 's' : ''}</span>
        </div>
        <div class="community-outage-list">${items}</div>
    </div>`;
}

function neighborDayLabel(date, now) {
    if (date === caracasDateStr(now)) return 'Hoy';
    const label = caracasLocaleDateStr(new Date(`${date}T12:00:00-04:00`), 'es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    return date === caracasDateStr(new Date(now - DAY_MS)) ? `Ayer, ${label}` : label.charAt(0).toUpperCase() + label.slice(1);
}

// Los cortes de los últimos días en mi ciudad, para anotar con la hora exacta uno que olvidé.
function renderNeighborHistory(now) {
    const { neighbors, neighborsStatus } = communityState;
    if (!neighbors && neighborsStatus === 'loading') return communitySkeleton();
    if (!neighbors) {
        return `<div class="empty">${ICONS.users}<p>No se pudieron cargar los cortes de tus vecinos.</p>
            <button class="bmore" onclick="refreshNeighbors()">Reintentar</button></div>`;
    }
    if (!neighbors.city) {
        return `<div class="empty">${ICONS.users}<p>Pon tu ciudad en tu perfil para ver los cortes de tus vecinos.</p>
            <button class="bmore" onclick="openProfile()">Abrir mi perfil</button></div>`;
    }
    const mine = appState.outages.filter(o => o.end && (o.type || 'corte') === 'corte');
    const isMine = o => mine.some(own => overlapMinutes(own, o) > 5)
        || Boolean(appState.activeOutage && new Date(appState.activeOutage.start) < new Date(o.end));
    const action = o => `${o.same_circuit ? '<span class="tag tag-same">Se te va a la vez</span>' : ''}
        ${isMine(o) ? '' : `<button class="bnow" onclick="copyNeighborOutage(${jsArg(o.start)}, ${jsArg(o.end)})">Anotar</button>`}`;
    const byDay = {};
    neighbors.outages.forEach(o => { const day = caracasDateStr(new Date(o.start)); (byDay[day] = byDay[day] || []).push(o); });
    const days = Array.from({ length: neighbors.days + 1 }, (_, i) => caracasDateStr(new Date(now - i * DAY_MS)));
    const olderDays = Object.keys(byDay).filter(day => !days.includes(day)).sort().reverse(); // cortes largos que empezaron antes
    const cards = [...days, ...olderDays].map(day => {
        const outages = byDay[day] || [];
        const zones = [...new Set(outages.map(o => o.zone))].sort();
        const content = outages.length
            ? zones.map(zone => buildZoneBlock(zone, outages.filter(o => o.zone === zone), action)).join('')
            : '<div class="hint" style="margin:0">Ningún vecino registró cortes.</div>';
        return `<div class="card"><h2 class="slabel">${neighborDayLabel(day, now)}</h2>${content}</div>`;
    }).join('');
    return `<div class="hint">Cortes de perfiles públicos en ${escapeHtml(neighbors.city)}, con su hora exacta. Toca “Anotar” para copiar a tu historial uno que te falte.</div>${cards}`;
}

function renderCommunityTab(now) {
    if (!communityState.data && communityState.isLoading) return communitySkeleton();
    if (!communityState.data) {
        return `<div class="empty">${ICONS.users}<p>No se pudo cargar Comunidad.</p>
            <button class="bmore" onclick="refreshCommunity()">Reintentar</button></div>`;
    }
    const { active: activeUsers, todayOutages, totals } = communityState.data;
    const myCity = authState.currentUser?.city || '';
    const totalsGrid = `<div class="community-totals-grid">
        <div class="scard"><div class="sval-grn">${totals.total_users}</div><div class="slb">Usuarios registrados</div></div>
        <div class="scard"><div class="${totals.active_now > 0 ? 'sval-ora' : 'sval'}">${totals.active_now}</div><div class="slb">Avisan que no tienen luz</div></div>
    </div>`;
    let activeUsersCard;
    if (activeUsers.length > 0) {
        const userRows = activeUsers.map(user => {
            const minutesActive = (now - new Date(user.start_time)) / 60000;
            const isMe  = user.username === authState.currentUser?.username;
            const meTag = isMe ? ' <span class="community-me-tag">(tú)</span>' : '';
            return `<div class="comm-user">
                <div class="comm-dot"></div>
                <div class="community-user-info">
                    <div class="community-user-name">@${escapeHtml(user.username)}${meTag}</div>
                    <div class="community-user-location">${escapeHtml(user.city)}${user.zone ? ' · ' + escapeHtml(user.zone) : ''}</div>
                </div>
                <div style="display:flex;flex-direction:column;align-items:flex-end">
                    <div class="community-user-elapsed">${formatDuration(minutesActive)}</div>
                    <div class="community-user-location" style="margin-top:2px">desde ${formatSince(user.start_time, now)}</div>
                </div>
            </div>`;
        }).join('');
        activeUsersCard = `<div class="card" style="margin-bottom:12px"><h2 class="slabel">Sin luz ahora</h2>${userRows}</div>`;
    } else {
        activeUsersCard = `<div class="card" style="margin-bottom:12px"><div style="font-size:14px">Nadie ha avisado de un corte ahora mismo.</div>
            <div class="hint" style="margin:6px 0 0">Puede haber zonas sin luz: aquí solo se ve a quienes lo registran.</div></div>`;
    }
    let cityTimelineCard = '';
    if (todayOutages && todayOutages.length > 0) {
        const grouped = {};
        todayOutages.forEach(row => {
            const key = `${row.city}||${row.zone}`;
            if (!grouped[key]) grouped[key] = { city: row.city, zone: row.zone, outages: [] };
            grouped[key].outages.push(row);
        });
        const cityZoneKeys = Object.keys(grouped).sort((a, b) => {
            const cityA = grouped[a].city, cityB = grouped[b].city;
            if (cityA === myCity && cityB !== myCity) return -1;
            if (cityB === myCity && cityA !== myCity) return 1;
            return cityA.localeCompare(cityB);
        });
        const citiesMap = {}, cityOrder = [];
        cityZoneKeys.forEach(key => {
            const { city, zone, outages } = grouped[key];
            if (!citiesMap[city]) { citiesMap[city] = []; cityOrder.push(city); }
            citiesMap[city].push({ zone, outages });
        });
        const blocks = cityOrder.map(city => {
            const isMyCity = city === myCity;
            return `<div class="community-city-block">
                <div class="community-city-name ${isMyCity ? 'community-city-mine' : ''}">${isMyCity ? '📍 ' : ''}${escapeHtml(city)}</div>
                ${citiesMap[city].map(({ zone, outages }) => buildZoneBlock(zone, outages.map(o => ({ start: o.start_time, end: o.end_time })))).join('')}
            </div>`;
        }).join('');
        cityTimelineCard = `<div class="card"><h2 class="slabel">Hoy, por ciudad y zona</h2>${blocks}</div>`;
    }
    return totalsGrid + activeUsersCard + cityTimelineCard + `
        <button class="bmore" style="margin-top:0" onclick="showNeighborHistory()">${ICONS.history}Ver los cortes de días anteriores</button>
        <button class="bmore" onclick="refreshCommunity()" ${communityState.isLoading ? 'disabled' : ''}>&#8635; ${communityState.isLoading ? 'Actualizando…' : 'Actualizar'}</button>
        ${buildWhatsAppLink(INVITE_TEXT)}`;
}

function renderHistoryTab(now) {
    const { historyView } = appState;
    const option = (view, label) =>
        `<button type="button" class="seg-btn${historyView === view ? ' active' : ''}" aria-pressed="${historyView === view}" onclick="setHistoryView('${view}')">${label}</button>`;
    return `<div class="seg" role="group" aria-label="De quién">${option('mine', 'Mis registros')}${option('neighbors', 'Vecinos')}</div>`
        + (historyView === 'neighbors' ? renderNeighborHistory(now) : renderMyHistory(now));
}

function renderMyHistory(now) {
    const completedOutages = appState.outages.filter(o => o.end && (o.type || 'corte') === 'corte');
    const fluctuations     = appState.outages.filter(o => (o.type || 'corte') === 'fluctuacion');
    const totalMinutes     = completedOutages.reduce((sum, o) => sum + (o.duration_minutes || 0), 0);
    const summary = `<div style="font-size:13px;color:var(--text2);margin-bottom:12px">
        ${completedOutages.length} corte${completedOutages.length !== 1 ? 's' : ''}
        &middot; ${formatDuration(totalMinutes)} sin luz
        &middot; ${fluctuations.length} ${fluctuations.length !== 1 ? 'fluctuaciones' : 'fluctuación'}
    </div>`;
    if (appState.outages.length === 0) {
        return summary + `<div class="empty">${ICONS.history}<p>Sin registros aún.</p></div>`;
    }
    const { historyFilter } = appState;
    const chosen = historyFilter === 'all' ? appState.outages : appState.outages.filter(o => (o.type || 'corte') === historyFilter);
    const filters = [['all', 'Todo'], ['corte', 'Cortes'], ['fluctuacion', 'Fluctuaciones']].map(([value, label]) =>
        `<button class="chip${historyFilter === value ? ' active' : ''}" aria-pressed="${historyFilter === value}" onclick="setHistoryFilter('${value}')">${label}</button>`).join('');
    const visibleOutages = chosen.slice(0, appState.historyPage * HISTORY_PAGE_SIZE);
    const hasMorePages   = chosen.length > visibleOutages.length;
    const remainingCount = chosen.length - visibleOutages.length;
    const outageRows = visibleOutages.map(outage => {
        const isFluctuation   = (outage.type || 'corte') === 'fluctuacion';
        const isActive        = appState.activeOutage && outage.id === appState.activeOutage.id;
        const activeMinutes   = isActive ? (now - new Date(outage.start)) / 60000 : 0;
        const moodOption      = outage.mood ? MOOD_OPTIONS.find(m => m.value === outage.mood) : null;
        const isPendingDelete = appState.confirmDeleteId === outage.id;
        const isEditing       = appState.editOutageId === outage.id;
        const moodEmoji       = moodOption ? `<span title="${escapeHtml(moodOption.label)}" style="font-size:14px">${moodOption.emoji}</span>` : '';
        const fluctuationTag  = isFluctuation ? `<span class="tag tag-fluc">FLUCTUACIÓN</span>` : '';
        const timeRange       = isFluctuation ? formatTime(outage.start)
            : outage.end ? formatTimeRange(outage.start, outage.end) : `${formatTime(outage.start)} – en curso`;
        const durationText    = isFluctuation
            ? `<div class="hdur-fluc">&#9889;</div>`
            : `<div class="hdur">
                ${outage.end ? formatDuration(outage.duration_minutes) : formatDuration(activeMinutes)}
                ${!outage.end ? '<div class="hactive">en curso</div>' : ''}
              </div>`;
        const canEdit = !isFluctuation && !isActive && outage.end;
        const deleteControls = isPendingDelete
            ? `<div class="hactions" role="alert"><span class="confirm-text">¿Borrar?</span>
                <button class="byes" onclick="deleteOutage(${jsArg(outage.id)})" ${appState._saving ? 'disabled' : ''}>${appState._saving ? 'Borrando…' : 'Sí'}</button>
                <button class="bno"  onclick="cancelDeleteRequest()">No</button>
              </div>`
            : `<div class="hactions">
                ${canEdit ? `<button class="bicon" aria-label="Editar" onclick="startEditOutage(${jsArg(outage)})">${ICONS.pencil}</button>` : ''}
                <button class="bicon" aria-label="Borrar" onclick="requestDeleteConfirmation(${jsArg(outage.id)})">${ICONS.trash}</button>
              </div>`;

        if (isEditing) {
            const editMoodButtons = MOOD_OPTIONS.map(mood => {
                const sel = appState.editMood === mood.value;
                return `<button class="mood-btn edit-mood-btn${sel ? ' selected' : ''}"
                    style="border-color:${sel ? mood.color : 'var(--border)'}"
                    data-mood-value="${mood.value}" aria-pressed="${sel}"
                    onclick="selectEditMood(${mood.value})">
                    <div>${mood.emoji}</div>
                    <div style="color:${sel ? mood.color : 'var(--text2)'}">${mood.label}</div>
                </button>`;
            }).join('');
            return `<div class="hitem">
                <div style="width:100%">
                    <h2 class="slabel">Editar corte</h2>
                    ${buildPastOutageFields('edit')}
                    <div class="mood-row">${editMoodButtons}</div>
                    <textarea class="notes-input" aria-label="Nota opcional" placeholder="Nota opcional..." maxlength="120" oninput="appState.editNotes = this.value">${escapeHtml(appState.editNotes)}</textarea>
                    <div style="display:flex;gap:8px;margin-top:10px">
                        <button class="bsm" onclick="saveEditOutage()" ${appState._saving ? 'disabled' : ''}>${appState._saving ? 'Guardando…' : 'Guardar'}</button>
                        <button class="bno" onclick="cancelEdit()">Cancelar</button>
                    </div>
                </div>
            </div>`;
        }

        return `<div class="hitem ${isFluctuation ? 'hitem-fluc' : ''}">
            <div class="hmeta">
                <div class="hdate">${formatDate(outage.start)}${fluctuationTag}${moodEmoji}</div>
                <div class="htime">${timeRange}</div>
                ${outage.notes ? `<div class="hnotes">${escapeHtml(outage.notes)}</div>` : ''}
            </div>
            ${durationText}
            ${deleteControls}
        </div>`;
    }).join('');
    const loadMoreButton = hasMorePages
        ? `<button class="bmore" onclick="appState.historyPage++; render()">Cargar ${Math.min(remainingCount, HISTORY_PAGE_SIZE)} más &middot; ${remainingCount} restantes</button>`
        : '';
    return `<div class="chips" role="group" aria-label="Qué mostrar">${filters}</div>` + summary + `<div class="hlist">${outageRows}</div>` + loadMoreButton;
}

function renderProfileOverlay() {
    const stats = profileState.profileData?.stats;
    let content;
    if (profileState.isLoading) {
        content = '<div class="sgrid3" style="margin-bottom:16px">' +
            '<div class="scard">' + skEl('50%','18px') + skEl('60%','12px','margin-top:4px') + '</div>' +
            '<div class="scard">' + skEl('50%','18px') + skEl('60%','12px','margin-top:4px') + '</div>' +
            '<div class="scard">' + skEl('30%','18px') + skEl('60%','12px','margin-top:4px') + '</div>' +
        '</div>' +
        '<div class="trow" style="margin-bottom:12px">' +
            '<div class="field" style="margin:0"><label>Ciudad</label>' + skEl('100%','38px') + '</div>' +
            '<div class="field" style="margin:0"><label>Zona</label>' + skEl('100%','38px') + '</div>' +
        '</div>' +
        '<div class="toggle-row">' +
            '<div><div style="font-size:14px">' + skEl('100px','14px') + '</div><div style="font-size:12px;margin-top:4px">' + skEl('160px','12px') + '</div></div>' +
            skEl('48px','26px','border-radius:13px') +
        '</div>';
    } else if (profileState.profileData) {
        const savedMessage    = profileState.changesSaved    ? `<div style="color:var(--grn-t);font-size:13px;margin-bottom:10px">Cambios guardados</div>` : '';
        const passwordSuccess = profileState.passwordUpdated ? `<div style="color:var(--grn-t);font-size:13px;margin-bottom:8px">Contraseña actualizada. Se cerró la sesión en tus demás dispositivos${profileState.telegramClosed ? ' y en Telegram: vuelve a vincularlo para seguir recibiendo avisos' : ''}.</div>` : '';
        const passwordError   = profileState.passwordError   ? `<div class="auth-err" role="alert">${escapeHtml(profileState.passwordError)}</div>` : '';
        const deleteConfirm   = profileState.confirmDelete
            ? `<div style="font-size:13px;color:var(--red-t);margin-bottom:8px;font-weight:600">¿Seguro? Se borrarán ${stats.total_cortes} cortes y ${stats.total_flucs} fluctuaciones.</div>
               <div class="hactions">
                   <button class="byes" onclick="deleteAccount()">Sí, borrar todo</button>
                   <button class="bno"  onclick="profileState.confirmDelete = false; render()">Cancelar</button>
               </div>`
            : `<button class="bdel-account" onclick="deleteAccount()">Borrar mi cuenta</button>`;
        content = `<div class="sgrid3" style="margin-bottom:16px">
            <div class="scard"><div class="sval" style="font-size:16px">${stats.total_cortes}</div><div class="slb">Cortes</div></div>
            <div class="scard"><div class="sval" style="font-size:16px">${formatDuration(stats.total_mins)}</div><div class="slb">Sin luz</div></div>
            <div class="scard"><div class="sval-ora" style="font-size:16px">${stats.total_flucs}</div><div class="slb">Fluctuac.</div></div>
        </div>
        <div class="trow" style="margin-bottom:12px">
            <div class="field" style="margin:0"><label>Ciudad</label>
                ${buildCitySelect('profileState.editCity', profileState.editCity)}
            </div>
            <div class="field" style="margin:0"><label>Zona</label>
                ${buildZoneSelect('profileState.editZone', profileState.editZone)}
            </div>
        </div>
        <div class="toggle-row">
            <div>
                <div style="font-size:14px">Perfil público</div>
                <div style="font-size:12px;color:var(--text2)">Tus vecinos ven las horas de tus cortes. Tu usuario solo se ve mientras tienes un corte abierto.</div>
            </div>
            <button class="toggle ${profileState.isPublic ? 'on' : 'off'}" role="switch" aria-checked="${profileState.isPublic}" aria-label="Perfil público" onclick="profileState.isPublic = !profileState.isPublic; render()"></button>
        </div>
        <details style="margin-bottom:14px">
            <summary style="cursor:pointer;font-size:13px;color:var(--text2);padding:8px 0">Cambiar contraseña</summary>
            <div style="margin-top:10px">
                <div class="field"><label>Contraseña actual</label>
                    <input aria-label="Contraseña actual" type="password" value="${escapeHtml(profileState.currentPassword)}" oninput="profileState.currentPassword = this.value">
                </div>
                <div class="field"><label>Nueva contraseña</label>
                    <input aria-label="Nueva contraseña" type="password" value="${escapeHtml(profileState.newPassword)}" oninput="profileState.newPassword = this.value">
                </div>
                ${passwordError}${passwordSuccess}
            </div>
        </details>
        ${savedMessage}
        <button class="bmain bprimary" style="margin-bottom:12px" onclick="saveProfile()" ${profileState.isSaving ? 'disabled' : ''}>${profileState.isSaving ? 'Guardando…' : 'Guardar cambios'}</button>
        ${buildTelegramSection()}
        ${profileState.telegramError ? `<div class="auth-err" role="alert">${escapeHtml(profileState.telegramError)}</div>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin:12px 0 4px">
            <a class="bsm" href="/api/export" download>${ICONS.download}Descargar mis datos (CSV)</a>
            <button class="bsm" style="color:var(--red-t);border-color:var(--red-bd)" onclick="logout()">${ICONS.logout}Cerrar sesión</button>
            ${authState.currentUser?.username === 'brandon' ? `<a class="bsm" href="/api/admin" target="_blank" style="color:var(--amber);border-color:var(--amber)"><svg viewBox="0 0 24 24" style="width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>Admin</a>` : ''}
        </div>
        <div class="danger-zone">
            <div class="danger-title">Borrar cuenta</div>
            <div class="danger-desc">Borra tu cuenta y todos tus registros para siempre. No se puede deshacer.</div>
            ${deleteConfirm}
        </div>`;
    } else {
        content = `<p style="color:var(--text3);font-size:14px">Error al cargar perfil. Intenta de nuevo.</p>`;
    }
    return `<div class="overlay" onclick="if (event.target.classList.contains('overlay')) { profileState.isOpen = false; render(); }">
        <div class="overlay-card" role="dialog" aria-modal="true" aria-label="Perfil">
            <div class="overlay-header">
                <h2 class="overlay-title">@${escapeHtml(authState.currentUser.username)}</h2>
                <button class="bicon" aria-label="Cerrar" onclick="profileState.isOpen = false; render()">${ICONS.close}</button>
            </div>
            ${content}
        </div>
    </div>`;
}

let _toast;
function showToast(msg, type = 'success') {
    if (!_toast) {
        _toast = new Notyf({
            duration: 3000,
            position: { x: 'right', y: 'bottom' },
            dismissible: true,
            types: [
                { type: 'success', backgroundColor: '#15803d', icon: false },
                { type: 'error', backgroundColor: '#b91c1c', icon: false },
                { type: 'warn', backgroundColor: '#b45309', icon: false },
                { type: 'info', backgroundColor: '#1d4ed8', icon: false },
            ]
        });
    }
    if (type === 'error') _toast.error(msg);
    else if (type === 'warn') _toast.open({ type: 'warn', message: msg });
    else if (type === 'info') _toast.open({ type: 'info', message: msg });
    else _toast.success(msg);
}
