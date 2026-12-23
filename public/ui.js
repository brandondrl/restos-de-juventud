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
    return `<div style="margin-bottom:12px">
        <div style="font-size:12px;color:var(--text2);margin-bottom:6px">¿Cómo te sientes con este corte?</div>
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
        <text x="${cx}" y="117" text-anchor="middle" fill="white" font-size="24" font-weight="700" font-family="system-ui">${displayValue}</text>
        <text x="${cx}" y="134" text-anchor="middle" fill="${currentMood.color}" font-size="12" font-weight="600" font-family="system-ui">${currentMood.label} &middot; <tspan fill="var(--text2)" font-weight="400">${countLabel}</tspan></text>
    </svg>`;
}

function buildConsecutiveOutageCard(outages) {
    const status = getConsecutiveOutageStatus(outages);
    if (!status) return '';
    const color = status.level === 'bajo' ? 'var(--grn-t)' : status.level === 'moderado' ? 'var(--amber2)' : 'var(--red-t)';
    return `<div class="card" style="margin-bottom:12px">
        <div class="slabel">RIESGO DE DOBLE CORTE</div>
        <div style="display:flex;align-items:baseline;gap:8px">
            <span style="font-size:28px;font-weight:700;color:${color}">${status.percent}%</span>
            <span style="font-size:12px;color:var(--text2)">de otro corte en las próximas ${status.hoursAhead}h</span>
        </div>
        <div style="font-size:12px;color:var(--text3);margin-top:4px">Basado en ${status.sampleSize} intervalos entre cortes anteriores</div>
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
    const line = text => `<div style="font-size:12px;color:var(--text2);margin-top:2px">${text}</div>`;
    const margin = marginOfErrorText(forecast, dayOfWeek);
    const onset = onsetWindowText(forecast.onsetHint, forecast.peakHour);
    const range = durationRangeText(forecast.estimatedRange);
    return (margin ? line(margin.charAt(0).toUpperCase() + margin.slice(1)) : '')
        + (onset ? line(`Cuando se va a esa hora, suele ser ${onset}`) : '')
        + (forecast.estimatedMinutes
            ? line(`Duración típica: <strong style="color:var(--text)">${formatDuration(forecast.estimatedMinutes)}</strong>${range ? ` (${range})` : ''}`)
            : '');
}

function forecastStatusHtml(forecast, color) {
    const today = summarizePeriod(appState.outages, 'day');
    const { title, detail } = forecastStatusText(forecast, today.minutes);
    return `<div style="font-size:15px;font-weight:600;color:${color};margin-bottom:4px">${title}</div>
        ${detail ? `<div style="font-size:13px;color:var(--text2)">${detail}</div>` : ''}`;
}

function buildTomorrowSummary(forecast, dayOfWeek) {
    if (!forecast) return `<div style="margin-top:8px;font-size:12px;color:var(--text2)">Sin datos suficientes para mañana.</div>`;
    if (forecast.type === 'safe') return `<div style="margin-top:8px;font-size:13px;color:var(--grn-t)">&#10003; Sin riesgo significativo mañana.</div>`;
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
                <div style="font-size:14px;color:var(--grn-t)">&#10003; Telegram vinculado</div>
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
                <button class="bsm" onclick="navigator.clipboard.writeText('${escapeHtml(telegramToken)}').then(() => { this.textContent = '✓ Copiado'; setTimeout(() => this.textContent = 'Copiar', 1500) })">Copiar</button>
            </div>
            <a class="bsm" href="${deepLink}" target="_blank" rel="noopener">
                <svg viewBox="0 0 24 24" style="width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"><path d="M22 2L11 13M22 2L15 22l-4-9-9-4 20-7z"/></svg>
                Abrir bot en Telegram
            </a>
            <div style="font-size:12px;color:var(--text3);margin-top:6px">Al abrir el bot, el código se enviará automáticamente.</div>
        </div>`;
    }
    return `<div style="padding:12px 0;border-bottom:1px solid var(--border)">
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
            <button class="bmain bdanger" onclick="resetPassword()" ${authState.isSubmitting ? 'disabled' : ''}>${ICONS.bolt}${authState.isSubmitting ? 'Guardando…' : 'Cambiar contraseña'}</button>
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
        <button class="bmain bdanger" style="margin-top:4px" onclick="login()" ${authState.isSubmitting ? 'disabled' : ''}>${ICONS.bolt}${authState.isSubmitting ? 'Entrando…' : 'Entrar'}</button>`;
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
        <button class="bmain bsuccess" onclick="register()" ${authState.isSubmitting ? 'disabled' : ''}>${ICONS.bolt}${authState.isSubmitting ? 'Creando cuenta…' : 'Crear cuenta'}</button>
        <p class="auth-note">Tu actividad será visible en Comunidad si mantienes el perfil público.</p>`;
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
        ${authState.resetSuccess ? `<div style="background:var(--grn-bg);border:1px solid var(--grn-bd);color:var(--grn-t);padding:8px 12px;border-radius:var(--rs);font-size:13px;margin-bottom:12px">&#10003; Contraseña actualizada. Ya puedes entrar.</div>` : ''}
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
    const profileOverlay = profileState.isOpen ? renderProfileOverlay() : '';
    const activeBanner = activeOutage && currentTab !== 'log' ? `
        <div class="active-banner">
            <span>⚡ CORTE ACTIVO — ¿Ya regresó la luz?</span>
            <button onclick="setCurrentTab('log')">Registrar →</button>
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

function renderDashboardTab(now, heatmap, statistics, moodData, todayPredictions, forecast, minutesWithoutPower) {
    if (appState.isLoading) {
        const dayName      = DAYS_FULL[caracasGetDay(now)].toUpperCase();
        const tomorrow     = new Date(now.getTime() + 86400000);
        const tomorrowName = DAYS_FULL[caracasGetDay(tomorrow)].toUpperCase();
        return `
            <div class="forecast-card" style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
                <div>
                    <div class="slabel">PRONÓSTICO — ${dayName}</div>
                    ${skEl('100%','20px')}${skEl('80%','16px','margin-top:6px')}${skEl('60%','16px','margin-top:6px')}
                </div>
                <div style="border-left:1px solid var(--border);padding-left:16px">
                    <div class="slabel">MAÑANA — ${tomorrowName}</div>
                    ${skEl('90%','18px')}${skEl('70%','16px','margin-top:6px')}
                </div>
            </div>
            <div class="card" style="margin-bottom:12px">
                <div class="slabel">RIESGO DE DOBLE CORTE</div>
                <div style="display:flex;align-items:baseline;gap:8px">
                    ${skEl('50px','28px')}${skEl('200px','16px')}
                </div>
                <div style="margin-top:4px">${skEl('180px','14px')}</div>
            </div>
            <div class="sgrid">
                ${[1,2,3,4].map(() =>
                    `<div class="scard">${skEl('60%','24px')}${skEl('50%','16px','margin-top:4px')}${skEl('40%','14px','margin-top:2px')}</div>`
                ).join('')}
            </div>
            <div class="card card-ora" style="margin-bottom:12px">
                <div class="slabel" style="color:var(--ora-t)">FLUCTUACIONES</div>
                <div class="sgrid3">
                    ${[1,2,3].map(() =>
                        `<div class="scard">${skEl('40%','24px')}${skEl('50%','16px','margin-top:4px')}</div>`
                    ).join('')}
                </div>
            </div>
            <div class="rgrid">
                ${['CORTE MÁS LARGO','DÍA MÁS AFECTADO','HORA PICO HISTÓRICA'].map(label =>
                    '<div class="rcard">' +
                        '<div class="slabel">' + label + '</div>' +
                        skEl(label === 'HORA PICO HISTÓRICA' ? '50px' : '80px', '22px', 'margin-top:5px') +
                        skEl('100%','16px','margin-top:3px') +
                    '</div>'
                ).join('')}
            </div>
            <div class="card" style="margin-bottom:12px">
                <div class="slabel">ÍNDICE DE ÁNIMO ANTE CORTES</div>
                <div style="display:flex;flex-direction:column;align-items:center;padding:12px 0">
                    ${skEl('150px','150px','border-radius:50%')}
                    ${skEl('120px','16px','margin-top:12px')}
                </div>
            </div>
            <div class="disclaimer">Herramienta independiente de uso personal. Los datos registrados son exclusivamente tuyos, cifrados en la base de datos y no se cruzan con ningún otro registro. Esta app no pertenece a ningún estudio sociológico, institución ni entidad gubernamental.</div>
            <div class="disclaimer" style="margin-top:8px;text-align:center">
                ¿Prefieres registrar desde el teléfono? Usa el bot de Telegram:
                <a href="https://t.me/RestosDeJuventudBot" target="_blank" style="color:var(--amber);text-decoration:none;font-weight:600">@RestosDeJuventudBot</a>
            </div>
            <button class="fab fab-on" aria-label="Registrar" onclick="setCurrentTab('log')">${ICONS.plus}</button>`;
    }
    const dayName          = DAYS_FULL[caracasGetDay(now)].toUpperCase();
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
                Hora de más riesgo: ${padZero(forecast.peakHour)}:00 &middot; ${forecast.peakPercent}% &middot; riesgo ${forecast.peakLevel}
            </div>
            ${forecastDetailLines(forecast, caracasGetDay(now))}`;
    }
    const typical = appState._cachedTypical;
    const statCards = [
        { label: 'Esta semana', value: formatDuration(statistics.weekMinutes),  sub: `${statistics.weekCount} cortes` },
        { label: 'Este mes',    value: formatDuration(statistics.monthMinutes), sub: `${statistics.monthCount} cortes` },
        { label: 'Este año',    value: formatDuration(statistics.yearMinutes),  sub: `${statistics.yearCount} cortes` },
        { label: 'Por corte',   value: typical ? formatDuration(typical.minutes) : '—', sub: 'típico · 30 días' },
    ];
    const statsGrid = statCards.map(c =>
        `<div class="scard"><div class="sval">${c.value}</div><div class="slb">${c.label}</div><div class="ssub">${c.sub}</div></div>`
    ).join('');
    const fluctCards = [
        { label: 'Hoy',    value: statistics.fluctuationsToday },
        { label: 'Semana', value: statistics.fluctuationsThisWeek },
        { label: 'Mes',    value: statistics.fluctuationsThisMonth },
    ];
    const fluctGrid = fluctCards.map(c =>
        `<div class="scard"><div class="sval-ora">${c.value}</div><div class="slb">${c.label}</div></div>`
    ).join('');
    let recordCards = '';
    if (statistics.longestOutage || statistics.worstDay || statistics.peakHour !== null) {
        const longestCard = statistics.longestOutage ? `<div class="rcard">
            <div class="slabel">CORTE MÁS LARGO</div>
            <div class="rval">${formatDuration(statistics.longestOutage.duration_minutes)}</div>
            <div class="rsub">${formatDate(statistics.longestOutage.start)} &middot; ${formatTime(statistics.longestOutage.start)}&ndash;${formatTime(statistics.longestOutage.end)}</div>
        </div>` : '';
        const worstDayCard = statistics.worstDay ? `<div class="rcard">
            <div class="slabel">DÍA MÁS AFECTADO</div>
            <div class="rval" style="font-size:17px">${caracasLocaleDateStr(statistics.worstDay.date, 'es-ES', { weekday: 'long', day: 'numeric', month: 'short' })}</div>
            <div class="rsub" style="color:var(--amber2)">${formatDuration(statistics.worstDay.minutes)} &middot; ${statistics.worstDay.count} cortes</div>
        </div>` : '';
        const peakHourCard = statistics.peakHour !== null ? `<div class="rcard">
            <div class="slabel">HORA PICO HISTÓRICA</div>
            <div class="rval">${padZero(statistics.peakHour)}:00</div>
            <div class="rsub">más cortes registrados</div>
        </div>` : '';
        recordCards = `<div class="rgrid">${longestCard}${worstDayCard}${peakHourCard}</div>`;
    }
    const tomorrow     = new Date(now.getTime() + 86400000);
    const tomorrowName = DAYS_FULL[caracasGetDay(tomorrow)].toUpperCase();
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
        hourlyBars = `<div class="card card-last">
            ${buildForecastDayToggle(appState.forecastDay)}
            <div class="slabel">${isTomorrowView ? `MAÑANA — ${tomorrowName}` : 'DETALLE POR HORA — HOY'}</div>
            <div class="chart-wrap">${buildRiskCurve(heatmap, now, appState.forecastDay)}</div>
            ${isTomorrowView ? buildTomorrowSummary(tomorrowForecast, tomorrowDayOfWeek(now)) : nowLine}
        </div>`;
    }
    const emptyState     = appState.outages.length === 0
        ? `<div class="empty">${ICONS.plugOff}<p>Sin registros. Toca + para comenzar.</p></div>` : '';
    const floatingButton = `<button class="fab ${appState.activeOutage ? 'fab-off' : 'fab-on'}" aria-label="${appState.activeOutage ? 'Registrar regreso de la luz' : 'Registrar corte o fluctuación'}" onclick="setCurrentTab('log')">${appState.activeOutage ? ICONS.bulb : ICONS.plus}</button>`;
    let tomorrowContent;
    if (!tomorrowForecast) {
        tomorrowContent = `<div style="font-size:12px;color:var(--text3)">Sin datos suficientes.</div>`;
    } else if (tomorrowForecast.type === 'safe') {
        tomorrowContent = `<div style="font-size:13px;color:var(--grn-t)">&#10003; Sin riesgo significativo.</div>`;
    } else {
        const tmLevelColor = tomorrowForecast.peakLevel === 'alto' ? 'var(--red-t)' : '#fdba74';
        tomorrowContent = `
            <div style="font-size:13px;font-weight:600;margin-bottom:4px">${tomorrowForecast.ranges}</div>
            <div style="font-size:12px;color:${tmLevelColor}">${padZero(tomorrowForecast.peakHour)}:00 &middot; ${tomorrowForecast.peakPercent}% &middot; ${tomorrowForecast.peakLevel}</div>`;
    }
    return `
        <div class="forecast-card" style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
            <div>
                <div class="slabel">PRONÓSTICO — ${dayName}</div>
                ${forecastContent}
            </div>
            <div style="border-left:1px solid var(--border);padding-left:16px">
                <div class="slabel">MAÑANA — ${tomorrowName}</div>
                ${tomorrowContent}
            </div>
        </div>
        ${buildConsecutiveOutageCard(appState.outages)}
        <div class="sgrid">${statsGrid}</div>
        <div class="card card-ora" style="margin-bottom:12px">
            <div class="slabel" style="color:var(--ora-t)">FLUCTUACIONES</div>
            <div class="sgrid3">${fluctGrid}</div>
        </div>
        ${recordCards}
        <div class="card" style="margin-bottom:12px">
            <div class="slabel">ÍNDICE DE ÁNIMO ANTE CORTES</div>
            ${buildMoodGauge(moodData)}
        </div>
        ${hourlyBars}
        ${emptyState}
        <div class="disclaimer">
            Herramienta independiente de uso personal. Los datos registrados son exclusivamente tuyos, cifrados en la base de datos y no se cruzan con ningún otro registro. Esta app no pertenece a ningún estudio sociológico, institución ni entidad gubernamental.
        </div>
        <div class="disclaimer" style="margin-top:8px;text-align:center">
            ¿Prefieres registrar desde el teléfono? Usa el bot de Telegram:
            <a href="https://t.me/RestosDeJuventudBot" target="_blank" style="color:var(--amber);text-decoration:none;font-weight:600">@RestosDeJuventudBot</a>
        </div>
        ${floatingButton}`;
}

// Cuánto falta para que vuelva la luz, según los cortes recientes que ya duraron más que este.
function buildReturnCard(minutesWithoutPower) {
    const typical = getTypicalDuration(appState.outages);
    if (!typical) return '';
    const estimate = getReturnEstimate(appState.outages, minutesWithoutPower);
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
    const estimateHtml = estimate
        ? `<div style="font-size:12px;color:var(--text2);margin-bottom:7px;font-weight:600;letter-spacing:.05em">PROBABILIDAD DE QUE VUELVA EN LOS PRÓXIMOS</div>
           <div style="display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px">${cells}</div>
           <div style="font-size:12px;color:var(--text3);line-height:1.5">Suele volver en unas ${formatDuration(estimate.remainingMinutes)}. Basado en ${estimate.sampleSize} cortes recientes que duraron más que este.</div>`
        : `<div style="font-size:12px;color:var(--text2)">Ya duró más que casi todos tus cortes recientes: no hay con qué estimar cuándo vuelve.</div>`;
    return `<div class="card" style="margin-bottom:12px">
        <div class="slabel">ESTIMACIÓN DE RETORNO</div>
        <div style="margin-bottom:10px">
            <div style="display:flex;justify-content:space-between;font-size:12px;color:var(--text2);margin-bottom:5px">
                <span>${overdue ? '⚠ Superó la duración típica' : 'Tiempo actual vs. duración típica'}</span>
                <span style="color:${overdue ? 'var(--red-t)' : 'var(--text2)'}">${formatDuration(minutesWithoutPower)} / ~${formatDuration(typical.minutes)}</span>
            </div>
            <div style="height:8px;background:var(--bg3);border-radius:4px;overflow:hidden">
                <div style="height:100%;width:${percent}%;background:${overdue ? 'var(--red-bd)' : 'var(--amber)'};border-radius:4px"></div>
            </div>
        </div>
        ${estimateHtml}
    </div>`;
}

function renderLogTab(minutesWithoutPower) {
    const { activeOutage, startDate, startTime, endDate, endTime, showManualForm, manualDate, manualStartTime, manualEndTime } = appState;
    const startCard = `<div class="card card-red">
        <div class="slabel">REGISTRAR SALIDA DE LUZ</div>
        <div class="trow">
            <div class="ff"><label>Fecha</label><input aria-label="Fecha" type="date" value="${startDate}" onchange="updateAppState('startDate', this.value)"></div>
            <div class="ff"><label>Hora</label>${buildTimePicker('startTime', startTime)}</div>
        </div>
        <button class="bmain bdanger" onclick="startOutage()" ${appState._saving ? 'disabled' : ''}>${appState._saving ? ICONS.clock + 'Guardando…' : ICONS.boltOff + 'Se fue la luz'}</button>
    </div>`;
    const endCard = `<div class="card card-red">
        <div class="abanner">
            <div class="al">Corte activo desde las ${formatTime(activeOutage ? activeOutage.start : '')}</div>
            <div class="ad">${formatDuration(minutesWithoutPower)} sin luz</div>
        </div>
        <div class="slabel">REGISTRAR REGRESO DE LUZ</div>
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
        <button class="bmain bsuccess" style="margin-top:10px" onclick="endOutage()" ${appState._saving ? 'disabled' : ''}>${appState._saving ? ICONS.clock + 'Guardando…' : ICONS.bulb + 'Volvió la luz'}</button>
    </div>`;
    let survivalCard = '';
    if (activeOutage) {
        survivalCard = buildReturnCard(minutesWithoutPower);
    }
    const fluctuationDisabled = !!activeOutage;
    const disabledWarning = `<div style="display:flex;align-items:center;gap:8px;padding:8px 10px;background:rgba(239,68,68,.1);border-radius:var(--rs);margin-bottom:10px;font-size:13px;color:var(--red-t)">
        <svg viewBox="0 0 24 24" style="width:16px;height:16px;stroke:currentColor;fill:none;stroke-width:1.5;flex-shrink:0"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
        No se pueden registrar fluctuaciones con un corte activo.
    </div>`;
    const fluctuationFields = `<p style="font-size:13px;color:var(--text2);margin-bottom:10px">Bajón, pico o microcorte que disparó el protector (&lt;1 min).</p>
        <div class="trow">
            <div class="ff"><label>Fecha</label><input aria-label="Fecha" type="date" value="${startDate}" onchange="updateAppState('startDate', this.value)"></div>
            <div class="ff"><label>Hora</label>${buildTimePicker('startTime', startTime)}</div>
        </div>`;
    const fluctuationCard = `<div class="card card-ora" style="${fluctuationDisabled ? 'opacity:.6' : ''}">
        <div class="slabel" style="color:var(--ora-t)">REGISTRAR FLUCTUACIÓN</div>
        ${fluctuationDisabled ? disabledWarning : fluctuationFields}
        <button class="bmain borange" onclick="recordFluctuation()" ${fluctuationDisabled || appState._saving ? 'disabled' : ''}>${ICONS.zap}${appState._saving && !fluctuationDisabled ? 'Guardando…' : 'Registrar fluctuación'}</button>
    </div>`;
    let manualFormContent = '';
    if (showManualForm) {
        const manualStart     = new Date(`${manualDate}T${manualStartTime}`);
        const manualEnd       = new Date(`${manualDate}T${manualEndTime}`);
        const duration        = !isNaN(manualStart) && !isNaN(manualEnd) ? (manualEnd - manualStart) / 60000 : 0;
        const durationPreview = duration > 0
            ? `<div style="font-size:12px;color:var(--text2);margin-bottom:10px">Duración: ${formatDuration(duration)}</div>` : '';
        manualFormContent = `<div style="margin-top:14px">
            <div class="trow3">
                <div class="field" style="margin:0"><label>Fecha</label><input aria-label="Fecha" type="date" value="${manualDate}" onchange="updateAppState('manualDate', this.value)"></div>
                <div class="field" style="margin:0"><label>Inicio</label>${buildTimePicker('manualStartTime', manualStartTime)}</div>
                <div class="field" style="margin:0"><label>Fin</label>${buildTimePicker('manualEndTime', manualEndTime)}</div>
            </div>
            ${durationPreview}
            ${buildMoodPicker()}
            <textarea class="notes-input" aria-label="Nota opcional" maxlength="120" placeholder="Nota opcional..."
                oninput="appState.manualNotes = this.value">${escapeHtml(appState.manualNotes)}</textarea>
            <button class="bsm" style="margin-top:10px" onclick="saveManualOutage()" ${appState._saving ? 'disabled' : ''}>${appState._saving ? 'Guardando…' : 'Guardar'}</button>
        </div>`;
    }
    const toggleIcon = showManualForm ? ICONS.chevUp : ICONS.chevDown;
    const manualCard = `<div class="card card-last">
        <button class="bghost" onclick="appState.showManualForm = !appState.showManualForm; render()">${toggleIcon}Registrar corte pasado completo</button>
        ${manualFormContent}
    </div>`;
    return (activeOutage ? endCard : startCard) + survivalCard + fluctuationCard + manualCard;
}

function renderPredictTab(now, heatmap) {
    if (!heatmap) {
        return `<div class="empty">${ICONS.chart}<p>Necesitas al menos 1 corte para ver predicciones.</p></div>`;
    }
    const isTomorrowView = appState.forecastDay === 'tomorrow';
    const shownDay = isTomorrowView ? tomorrowDayOfWeek(now) : caracasGetDay(now);
    const dayName  = DAYS_FULL[shownDay].toUpperCase();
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
        <div class="slabel">${isTomorrowView ? 'MAÑANA' : 'HOY'} — ${dayName} — RIESGO POR HORA</div>
        ${hourRows}
    </div>
    <div class="card card-last">
        <div class="slabel">MAPA DE CALOR SEMANAL</div>
        <div class="chart-wrap">${weeklyGrid}</div>
        <div class="infobox">Solo cortes alimentan el modelo. El modelo aprende de los últimos 4 meses y da más peso a las últimas semanas.</div>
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

function renderCommunityTab(now) {
    if (communityState.isLoading) return communitySkeleton();
    if (!communityState.data) {
        return `<div class="empty">${ICONS.users}<p>No se pudo cargar Comunidad.</p>
            <button class="bmore" onclick="refreshCommunity()">Reintentar</button></div>`;
    }
    const { active: activeUsers, todayOutages, totals } = communityState.data;
    const myCity = authState.currentUser?.city || '';
    const totalsGrid = `<div class="community-totals-grid">
        <div class="scard"><div class="sval-grn">${totals.total_users}</div><div class="slb">Usuarios registrados</div></div>
        <div class="scard"><div class="${totals.active_now > 0 ? 'sval-ora' : 'sval-grn'}">${totals.active_now}</div><div class="slb">Sin luz ahora</div></div>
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
                    <div class="community-user-location" style="margin-top:2px">desde las ${formatTime(user.start_time)}</div>
                </div>
            </div>`;
        }).join('');
        activeUsersCard = `<div class="card" style="margin-bottom:12px"><div class="slabel">SIN LUZ AHORA</div>${userRows}</div>`;
    } else {
        activeUsersCard = `<div class="card card-grn" style="margin-bottom:12px"><div style="font-size:14px;color:var(--grn-t)">&#10003; Nadie sin luz ahora mismo.</div></div>`;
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
            const isMyCity   = city === myCity;
            const zoneBlocks = citiesMap[city].map(({ zone, outages }) => {
                const totalMins   = outages.reduce((s, o) => s + (o.duration_minutes || 0), 0);
                const outageItems = outages.map(o =>
                    `<div class="community-outage-item">
                        <span class="community-outage-time">${formatTime(o.start_time)} – ${formatTime(o.end_time)}</span>
                        <span class="community-outage-dur">${formatDuration(o.duration_minutes)}</span>
                    </div>`
                ).join('');
                return `<div class="community-zone-block">
                    <div class="community-zone-header">
                        <span class="community-zone-name">${escapeHtml(zone)}</span>
                        <span class="community-zone-summary">${outages.length} corte${outages.length !== 1 ? 's' : ''} · ${formatDuration(totalMins)}</span>
                    </div>
                    <div class="community-outage-list">${outageItems}</div>
                </div>`;
            }).join('');
            return `<div class="community-city-block">
                <div class="community-city-name ${isMyCity ? 'community-city-mine' : ''}">${isMyCity ? '📍 ' : ''}${escapeHtml(city)}</div>
                ${zoneBlocks}
            </div>`;
        }).join('');
        cityTimelineCard = `<div class="card card-last"><div class="slabel">HOY POR CIUDAD Y ZONA</div>${blocks}</div>`;
    }
    return totalsGrid + activeUsersCard + cityTimelineCard + `<button class="bmore" onclick="refreshCommunity()">&#8635; Actualizar</button>`;
}

function renderHistoryTab(now) {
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
    const visibleOutages = appState.outages.slice(0, appState.historyPage * HISTORY_PAGE_SIZE);
    const hasMorePages   = appState.outages.length > visibleOutages.length;
    const remainingCount = appState.outages.length - visibleOutages.length;
    const outageRows = visibleOutages.map(outage => {
        const isFluctuation   = (outage.type || 'corte') === 'fluctuacion';
        const isActive        = appState.activeOutage && outage.id === appState.activeOutage.id;
        const activeMinutes   = isActive ? (now - new Date(outage.start)) / 60000 : 0;
        const moodOption      = outage.mood ? MOOD_OPTIONS.find(m => m.value === outage.mood) : null;
        const isPendingDelete = appState.confirmDeleteId === outage.id;
        const isEditing       = appState.editOutageId === outage.id;
        const moodEmoji       = moodOption ? `<span title="${escapeHtml(moodOption.label)}" style="font-size:14px">${moodOption.emoji}</span>` : '';
        const fluctuationTag  = isFluctuation ? `<span class="tag tag-fluc">FLUCTUACIÓN</span>` : '';
        const timeRange       = isFluctuation ? '' : ` &ndash; ${outage.end ? formatTime(outage.end) : 'en curso'}`;
        const durationText    = isFluctuation
            ? `<div class="hdur-fluc">&#9889;</div>`
            : `<div class="hdur">
                ${outage.end ? formatDuration(outage.duration_minutes) : formatDuration(activeMinutes)}
                ${!outage.end ? '<div class="hactive">en curso</div>' : ''}
              </div>`;
        const canEdit = !isFluctuation && !isActive && outage.end;
        const deleteControls = isPendingDelete
            ? `<div class="hactions">
                <button class="byes" onclick="deleteOutage('${escapeHtml(outage.id)}')" ${appState._saving ? 'disabled' : ''}>${appState._saving ? 'Borrando…' : 'Sí'}</button>
                <button class="bno"  onclick="cancelDeleteRequest()">No</button>
              </div>`
            : `<div class="hactions">
                ${canEdit ? `<button class="bicon" aria-label="Editar" onclick="startEditOutage(JSON.parse(decodeURIComponent('${encodeURIComponent(JSON.stringify(outage))}')))">${ICONS.pencil}</button>` : ''}
                <button class="bicon" aria-label="Borrar" onclick="requestDeleteConfirmation('${escapeHtml(outage.id)}')">${ICONS.trash}</button>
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
                    <div class="trow3">
                        <div class="field" style="margin:0"><label>Fecha</label><input aria-label="Fecha" type="date" value="${appState.editDate}" onchange="appState.editDate = this.value; render()"></div>
                        <div class="field" style="margin:0"><label>Inicio</label>${buildTimePicker('editStartTime', appState.editStartTime)}</div>
                        <div class="field" style="margin:0"><label>Fin</label>${buildTimePicker('editEndTime', appState.editEndTime)}</div>
                    </div>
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
                <div class="htime">${formatTime(outage.start)}${timeRange}</div>
                ${outage.notes ? `<div class="hnotes">${escapeHtml(outage.notes)}</div>` : ''}
            </div>
            ${durationText}
            ${deleteControls}
        </div>`;
    }).join('');
    const loadMoreButton = hasMorePages
        ? `<button class="bmore" onclick="appState.historyPage++; render()">Cargar ${Math.min(remainingCount, HISTORY_PAGE_SIZE)} más &middot; ${remainingCount} restantes</button>`
        : '';
    return summary + `<div class="hlist">${outageRows}</div>` + loadMoreButton;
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
        const savedMessage    = profileState.changesSaved    ? `<div style="color:var(--grn-t);font-size:13px;margin-bottom:10px">&#10003; Cambios guardados</div>` : '';
        const passwordSuccess = profileState.passwordUpdated ? `<div style="color:var(--grn-t);font-size:13px;margin-bottom:8px">&#10003; Contraseña actualizada</div>` : '';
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
                <div style="font-size:12px;color:var(--text2)">Tu actividad es visible en Comunidad</div>
            </div>
            <button class="toggle ${profileState.isPublic ? 'on' : 'off'}" role="switch" aria-checked="${profileState.isPublic}" aria-label="Perfil público" onclick="profileState.isPublic = !profileState.isPublic; render()"></button>
        </div>
        ${buildTelegramSection()}
        ${profileState.telegramError ? `<div class="auth-err" role="alert">${escapeHtml(profileState.telegramError)}</div>` : ''}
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
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:4px">
            <button class="bsm" onclick="saveProfile()" ${profileState.isSaving ? 'disabled' : ''}>${profileState.isSaving ? 'Guardando…' : 'Guardar cambios'}</button>
            <a class="bsm" href="/api/export" download>${ICONS.download}Exportar CSV</a>
            <button class="bsm" style="color:var(--red-t);border-color:var(--red-bd)" onclick="logout()">${ICONS.logout}Cerrar sesión</button>
            ${authState.currentUser?.username === 'brandon' ? `<a class="bsm" href="/api/admin" target="_blank" style="color:var(--amber);border-color:var(--amber)"><svg viewBox="0 0 24 24" style="width:15px;height:15px;stroke:currentColor;fill:none;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>Admin</a>` : ''}
        </div>
        <div class="danger-zone">
            <div class="danger-title">ZONA DE PELIGRO</div>
            <div class="danger-desc">Borra tu cuenta y todos tus registros permanentemente. Sin vuelta atrás.</div>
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
