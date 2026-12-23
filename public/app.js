async function initialize() {
    const params     = new URLSearchParams(window.location.search);
    const resetToken = params.get('reset');
    const resetUser  = params.get('user') || '';
    if (resetToken) {
        http.post('/api/auth/logout', {}).catch(function(){});
        authState.resetToken    = resetToken;
        authState.resetUsername = resetUser;
        authState.resetMode     = true;
        authState.isLoading     = false;
        window.history.replaceState({}, '', '/');
        render();
        return;
    }
    try {
        const user = await http.get('/api/auth/me');
        authState.currentUser  = user;
        authState.sessionExpiry = user.expiresAt || null;
        authState.isLoading    = false;
        await loadApplicationData();
    } catch {
        authState.isLoading = false;
        appState.isLoading = false;
        render();
    }
    setInterval(checkSessionExpiry, 60000);
}

const RISK_ALERT_BODIES = {
    morning:  f => `Hoy hay riesgo entre las ${describeHourRanges(f.ranges)} — pico ${f.peakPercent}%.`,
    prehour:  f => `En 1 hora entra la hora pico (${padZero(f.peakHour)}:00) — ${f.peakPercent}%.`,
    peakhour: f => `Hora pico ahora — ${f.peakPercent}% según tu historial.`,
};

// Mismo criterio que los avisos del bot (getDueAlert), una vez por hora.
function checkRiskNotification() {
    // Safari en iPhone (sin instalar la app) no define Notification: tocarla lanza un error.
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!appState.outages.length || appState.activeOutage) return;
    const now  = new Date();
    const hour = caracasGetHours(now);
    if (hour === lastNotifiedHour) return;
    const forecast = buildForecastForDay(buildHeatmap(appState.outages, now), appState.outages, caracasGetDay(now), { details: false });
    const kind = getDueAlert(forecast, appState.outages, now);
    if (!kind) return;
    lastNotifiedHour = hour;
    new Notification('⚡ Riesgo de corte', { body: RISK_ALERT_BODIES[kind](forecast), tag: 'riesgo-corte' });
}

async function loadApplicationData() {
    appState.isLoading = true;
    render();
    const [outages, activeOutage] = await Promise.all([
        http.get('/api/outages'),
        http.get('/api/active'),
    ]);
    appState.outages      = outages;
    appState._cacheVersion++;
    appState.activeOutage = activeOutage;
    appState.isLoading    = false;
    if (activeOutage) {
        appState.endDate = getTodayDate();
        appState.endTime = getCurrentTime();
    }
    render();
    if ('Notification' in window && Notification.permission === 'default') {
        Notification.requestPermission().then(perm => {
            if (perm === 'granted') registerPushSubscription();
        });
    } else if ('Notification' in window && Notification.permission === 'granted') {
        registerPushSubscription();
    }
    checkRiskNotification();
    startRefreshTimer();
}

// Un solo temporizador aunque se cierre sesión y se vuelva a entrar.
let refreshTimer = null;
function startRefreshTimer() {
    if (refreshTimer) return;
    refreshTimer = setInterval(() => {
        if (appState.activeOutage) render();
        checkRiskNotification();
    }, 30000);
}

async function login() {
    authState.errorMessage = '';
    const response = await http.post('/api/auth/login', authState.loginForm);
    const body     = await response.json();
    if (!response.ok) { authState.errorMessage = body.error; render(); return; }
    authState.currentUser  = body.user;
    authState.sessionExpiry = body.expiresAt || null;
    await loadApplicationData();
}

async function register() {
    authState.errorMessage = '';
    const response = await http.post('/api/auth/register', authState.registerForm);
    const body     = await response.json();
    if (!response.ok) { authState.errorMessage = body.error; render(); return; }
    authState.currentUser  = body.user;
    authState.sessionExpiry = body.expiresAt || null;
    await loadApplicationData();
}

async function logout() {
    await http.post('/api/auth/logout', {});
    authState.currentUser = null;
    appState.outages      = [];
    appState._cacheVersion++;
    appState.activeOutage = null;
    profileState.isOpen   = false;
    render();
}

async function startOutage() {
    const startISO  = parseCaracasDateTime(appState.startDate, appState.startTime).toISOString();
    const newOutage = { id: generateId(), start: startISO };
    const response  = await http.post('/api/active', newOutage).catch(() => null);
    if (!response || !response.ok) { showToast('No se pudo registrar el corte. Reintenta.', 'error'); return; }
    appState.activeOutage = newOutage;
    appState.endDate      = getTodayDate();
    appState.endTime      = getCurrentTime();
    render();
}

async function endOutage() {
    if (!appState.activeOutage) return;
    if (!appState.selectedMood) { showToast('Selecciona cómo te sientes antes de registrar el regreso.', 'warn'); return; }
    if (appState._saving) return;
    appState._saving = true;
    render();
    var startDate  = new Date(appState.activeOutage.start);
    var startLocal = parseCaracasDateTime(caracasDateStr(startDate), caracasTimeStr(startDate));
    var endLocal   = parseCaracasDateTime(appState.endDate, appState.endTime);
    if (isNaN(startLocal) || isNaN(endLocal)) { appState._saving = false; showToast('Fechas inválidas', 'warn'); render(); return; }
    var midnightCrossing = false;
    if (endLocal < startLocal) {
        endLocal = new Date(endLocal.getTime() + 86400000);
        midnightCrossing = true;
    }
    if (endLocal <= startLocal) {
        appState._saving = false;
        showToast('La hora de regreso debe ser posterior a la salida. Usa el botón "Ahora".', 'warn');
        render();
        return;
    }
    if (midnightCrossing) {
        showToast('La hora de finalización se aplicará al día siguiente (' + caracasDateStr(endLocal) + ') porque cruza la medianoche.', 'info');
    }
    var completedOutage = {
        ...appState.activeOutage,
        end:              endLocal.toISOString(),
        duration_minutes: (endLocal - startLocal) / 60000,
        type:             'corte',
        mood:             appState.selectedMood || null,
        notes:            appState.endNotes.trim() || null,
    };
    var response = await http.post('/api/outages', completedOutage);
    if (!response.ok) { appState._saving = false; showToast('Error al guardar. Reintenta.', 'error'); render(); return; }
    await http.delete('/api/active');
    appState.outages.unshift(completedOutage);
    appState._cacheVersion++;
    appState.activeOutage = null;
    appState.endDate      = getTodayDate();
    appState.endTime      = getCurrentTime();
    appState.selectedMood = null;
    appState.endNotes     = '';
    appState._saving = false;
    render();
}

async function recordFluctuation() {
    if (appState.activeOutage) { showToast('No es posible registrar una fluctuación mientras hay un corte activo.', 'warn'); return; }
    const isoTime     = parseCaracasDateTime(appState.startDate, appState.startTime).toISOString();
    const fluctuation = { id: generateId(), start: isoTime, end: isoTime, duration_minutes: 0, type: 'fluctuacion' };
    const response    = await http.post('/api/outages', fluctuation);
    if (!response.ok) { showToast('Error al registrar. Reintenta.', 'error'); return; }
    appState.outages.unshift(fluctuation);
    appState.outages.sort((a, b) => new Date(b.start) - new Date(a.start));
    appState._cacheVersion++;
    const button = document.getElementById('fluctuation-button');
    if (button) {
        button.textContent = '✓ Registrada';
        button.disabled    = true;
        button.style.opacity = '0.6';
        setTimeout(render, 1200);
    } else {
        render();
    }
}

async function saveManualOutage() {
    const { manualDate, manualStartTime, manualEndTime } = appState;
    if (!manualDate) { showToast('Completa todos los campos', 'warn'); return; }
    if (!appState.selectedMood) { showToast('Selecciona cómo te sientes antes de guardar.', 'warn'); return; }
    if (appState._saving) return;
    appState._saving = true;
    render();
    var parsed = parseOutageDateTime(manualDate, manualStartTime, manualEndTime);
    if (!parsed) { appState._saving = false; showToast('La hora de fin debe ser posterior al inicio', 'warn'); render(); return; }
    const outage = {
        id:               generateId(),
        start:            parsed.start.toISOString(),
        end:              parsed.end.toISOString(),
        duration_minutes: parsed.durationMinutes,
        type:             'corte',
        mood:             appState.selectedMood || null,
        notes:            appState.manualNotes.trim() || null,
    };
    const response = await http.post('/api/outages', outage);
    if (!response.ok) { appState._saving = false; showToast('Error al guardar. Reintenta.', 'error'); render(); return; }
    appState.outages.unshift(outage);
    appState.outages.sort((a, b) => new Date(b.start) - new Date(a.start));
    appState._cacheVersion++;
    appState.manualStartTime = '00:00';
    appState.manualEndTime   = '00:00';
    appState.showManualForm  = false;
    appState.selectedMood    = null;
    appState.manualNotes     = '';
    appState._saving = false;
    render();
}

async function deleteOutage(id) {
    if (appState._saving) return;
    appState._saving = true;
    render();
    const response = await http.delete(`/api/outages/${id}`);
    if (!response.ok) { appState._saving = false; showToast('Error al borrar. Reintenta.', 'error'); render(); return; }
    appState.outages       = appState.outages.filter(o => o.id !== id);
    appState._cacheVersion++;
    appState.confirmDeleteId = null;
    appState._saving = false;
    render();
}

async function openProfile() {
    profileState.isOpen               = true;
    profileState.isLoading            = true;
    profileState.passwordError        = '';
    profileState.passwordUpdated      = false;
    profileState.changesSaved         = false;
    profileState.confirmDelete        = false;
    profileState.telegramToken        = null;
    profileState.telegramTokenExpiry  = null;
    profileState.telegramTokenLoading = false;
    profileState.currentPassword      = '';
    profileState.newPassword          = '';
    render();
    profileState.profileData = null;
    try {
        const data = await http.get('/api/profile');
        profileState.profileData = data;
        profileState.editCity    = VENEZUELA_CITIES.includes(data.city) ? data.city : '';
        profileState.editZone    = data.zone;
        profileState.isPublic    = data.is_public;
    } catch {
        showToast('Error al cargar perfil. Reintenta.', 'error');
    }
    profileState.isLoading = false;
    render();
}

async function saveProfile() {
    profileState.isSaving       = true;
    profileState.changesSaved   = false;
    profileState.passwordError  = '';
    render();
    try {
        const payload = { city: profileState.editCity, zone: profileState.editZone, is_public: profileState.isPublic };
        if (profileState.newPassword) {
            payload.currentPassword = profileState.currentPassword;
            payload.newPassword     = profileState.newPassword;
        }
        const response = await http.put('/api/profile', payload);
        const body     = await response.json();
        if (!response.ok) { profileState.passwordError = body.error; profileState.isSaving = false; render(); return; }
        profileState.currentPassword = '';
        profileState.newPassword     = '';
        profileState.passwordError   = '';
        profileState.passwordUpdated = !!payload.newPassword;
        profileState.changesSaved    = !payload.newPassword || profileState.editCity !== (authState.currentUser?.city || '') || profileState.editZone !== (authState.currentUser?.zone || '') || profileState.isPublic !== (authState.currentUser?.is_public ?? true);
        if (authState.currentUser) {
            authState.currentUser.city      = profileState.editCity;
            authState.currentUser.zone      = profileState.editZone;
            authState.currentUser.is_public = profileState.isPublic;
        }
        profileState.isSaving = false;
        render();
    } catch {
        showToast('Error de red. Reintenta.', 'error');
        profileState.isSaving = false;
        render();
    }
}

async function deleteAccount() {
    if (!profileState.confirmDelete) { profileState.confirmDelete = true; render(); return; }
    try {
        const response = await http.delete('/api/account');
        if (!response.ok) { showToast('Error al borrar la cuenta. Reintenta.', 'error'); profileState.confirmDelete = false; render(); return; }
        authState.currentUser = null;
        appState.outages      = [];
        appState.activeOutage = null;
        profileState.isOpen   = false;
        render();
    } catch {
        showToast('Error de red. Reintenta.', 'error');
        profileState.confirmDelete = false;
        render();
    }
}

async function generateTelegramToken() {
    profileState.telegramTokenLoading = true;
    profileState.telegramToken = '';
    profileState.telegramError = '';
    render();
    try {
        const response = await http.post('/api/auth/telegram-token', {});
        profileState.telegramTokenLoading = false;
        if (!response.ok) {
            const body = await response.json();
            profileState.telegramError = body.error || 'Error al generar código';
            render();
            return;
        }
        const body = await response.json();
        profileState.telegramToken = body.token;
        profileState.telegramTokenExpiry = new Date(body.expiresAt);
        profileState.telegramError = '';
    } catch {
        profileState.telegramTokenLoading = false;
        profileState.telegramError = 'Error de red. Reintenta.';
    }
    render();
}

async function unlinkTelegram() {
    try {
        const response = await http.post('/api/auth/telegram-unlink', {});
        if (!response.ok) {
            const body = await response.json();
            profileState.telegramError = body.error || 'Error al desvincular';
            render();
            showToast(profileState.telegramError, 'error');
            return;
        }
        profileState.profileData.has_telegram = false;
        profileState.profileData.telegram_chat_id = null;
        profileState.telegramToken = null;
        profileState.telegramTokenExpiry = null;
        profileState.telegramError = '';
        showToast('Telegram desvinculado', 'success');
    } catch {
        profileState.telegramError = 'Error de red. Reintenta.';
        showToast(profileState.telegramError, 'error');
    }
    render();
}

async function refreshCommunity() {
    communityState.isLoading = true;
    render();
    communityState.data      = await http.get('/api/community');
    communityState.isLoading = false;
    render();
}

function setCurrentTab(tab) {
    appState.currentTab      = tab;
    appState.confirmDeleteId = null;
    appState.historyPage     = 1;
    appState.startDate       = getTodayDate();
    appState.startTime       = getCurrentTime();
    if (tab === 'community' && !communityState.data) refreshCommunity();
    render();
}

function setForecastDay(day) {
    let storage = null;
    try { storage = window.localStorage; } catch { storage = null; }
    if (saveForecastDayChoice(appState, day, storage)) render();
}

function updateAppState(key, value) { appState[key] = value; render(); }
function updateAuthState(key, value) { authState[key] = value; authState.errorMessage = ''; render(); }

function setTimeHour(stateKey, hour) {
    const parts = (appState[stateKey] || '00:00').split(':');
    appState[stateKey] = `${hour}:${parts[1] || '00'}`;
    render();
}

function setTimeMinute(stateKey, minute) {
    const parts = (appState[stateKey] || '00:00').split(':');
    appState[stateKey] = `${parts[0] || '00'}:${minute}`;
    render();
}

function requestDeleteConfirmation(id) { appState.confirmDeleteId = id; render(); }
function cancelDeleteRequest() { appState.confirmDeleteId = null; render(); }
function syncEndTimeToNow() { appState.endDate = getTodayDate(); appState.endTime = getCurrentTime(); render(); }

function startEditOutage(outage) {
    const s = new Date(outage.start);
    const e = outage.end ? new Date(outage.end) : null;
    appState.editOutageId  = outage.id;
    appState.editDate      = caracasDateStr(s);
    appState.editStartTime = caracasTimeStr(s);
    appState.editEndTime   = e ? caracasTimeStr(e) : '00:00';
    appState.editMood      = outage.mood || null;
    appState.editNotes     = outage.notes || '';
    appState.confirmDeleteId = null;
    render();
}

function cancelEdit() { appState.editOutageId = null; render(); }

async function saveEditOutage() {
    const { editOutageId, editDate, editStartTime, editEndTime, editMood, editNotes } = appState;
    var parsed = parseOutageDateTime(editDate, editStartTime, editEndTime);
    if (!parsed) { showToast('La hora de fin debe ser posterior al inicio', 'warn'); return; }
    if (appState._saving) return;
    appState._saving = true;
    render();
    const updated = {
        id: editOutageId,
        start: parsed.start.toISOString(),
        end: parsed.end.toISOString(),
        duration_minutes: parsed.durationMinutes,
        type: 'corte',
        mood: editMood,
        notes: editNotes.trim() || null,
    };
    const response = await http.post('/api/outages', updated);
    if (!response.ok) { appState._saving = false; showToast('Error al guardar. Reintenta.', 'error'); render(); return; }
    const idx = appState.outages.findIndex(o => o.id === editOutageId);
    if (idx !== -1) { appState.outages[idx] = { ...appState.outages[idx], ...updated }; appState._cacheVersion++; }
    appState.editOutageId = null;
    appState._saving = false;
    render();
}

function togglePasswordVisibility(id) {
    const input = document.getElementById(id);
    if (!input) return;
    input.type = input.type === 'password' ? 'text' : 'password';
}

async function resetPassword() {
    authState.resetError = '';
    if (!authState.resetPassword || authState.resetPassword.length < 6) {
        authState.resetError = 'Mínimo 6 caracteres';
        render();
        return;
    }
    const response = await http.post('/api/auth/reset-password', {
        token: authState.resetToken,
        password: authState.resetPassword,
    });
    const body = await response.json();
    if (!response.ok) { authState.resetError = body.error; render(); return; }
    authState.resetSuccess = true;
    authState.resetMode    = false;
    authState.resetToken   = '';
    authState.resetPassword = '';
    render();
}

async function refreshToken() {
    try {
        const response = await http.post('/api/auth/refresh', {});
        if (!response.ok) {
            authState.sessionExpiring = true;
            render();
            return false;
        }
        const body = await response.json();
        authState.sessionExpiry   = body.expiresAt;
        authState.sessionExpiring = false;
        authState.sessionExpired  = false;
        render();
        return true;
    } catch {
        authState.sessionExpiring = true;
        render();
        return false;
    }
}

function checkSessionExpiry() {
    if (!authState.sessionExpiry) return;
    const remaining = new Date(authState.sessionExpiry) - Date.now();
    if (remaining <= 0) {
        authState.sessionExpired  = true;
        authState.sessionExpiring = false;
        render();
        return;
    }
    if (remaining < 86400000) {
        if (!authState.sessionExpiring) {
            authState.sessionExpiring = true;
            render();
        }
        refreshToken();
    }
}

window.addEventListener('beforeunload', e => {
    if (appState.activeOutage) { e.preventDefault(); e.returnValue = ''; }
});

async function registerPushSubscription() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
    const VAPID_PUBLIC_KEY = window.VAPID_PUBLIC_KEY;
    if (!VAPID_PUBLIC_KEY || VAPID_PUBLIC_KEY === 'REPLACE_WITH_YOUR_VAPID_PUBLIC_KEY') return;
    try {
        const reg = await navigator.serviceWorker.register('/sw.js');
        await navigator.serviceWorker.ready;
        const existing = await reg.pushManager.getSubscription();
        if (existing) return;
        const sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY),
        });
        await http.post('/api/push', { subscription: sub.toJSON() });
    } catch (e) {
        console.error('Push subscription failed', e);
    }
}

function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - base64String.length % 4) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(base64);
    return new Uint8Array([...raw].map(c => c.charCodeAt(0)));
}

async function unsubscribePush() {
    if (!('serviceWorker' in navigator)) return;
    const reg = await navigator.serviceWorker.getRegistration('/sw.js');
    if (reg) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) await sub.unsubscribe();
    }
    await http.delete('/api/push');
}

function selectMood(value) {
    appState.selectedMood = appState.selectedMood === value ? null : value;
    document.querySelectorAll('.mood-btn').forEach(btn => {
        var val = parseInt(btn.dataset.moodValue, 10);
        if (isNaN(val)) return;
        var isSelected = appState.selectedMood === val;
        var mood = MOOD_OPTIONS.find(function(m) { return m.value === val; });
        if (!mood) return;
        btn.classList.toggle('selected', isSelected);
        btn.style.borderColor = isSelected ? mood.color : 'var(--border)';
        var label = btn.querySelector('div:last-child');
        if (label) label.style.color = isSelected ? mood.color : 'var(--text3)';
    });
}

function selectEditMood(value) {
    appState.editMood = appState.editMood === value ? null : value;
    var editBtns = document.querySelectorAll('.edit-mood-btn');
    editBtns.forEach(function(btn) {
        var val = parseInt(btn.dataset.moodValue, 10);
        if (isNaN(val)) return;
        var isSelected = appState.editMood === val;
        var mood = MOOD_OPTIONS.find(function(m) { return m.value === val; });
        if (!mood) return;
        btn.classList.toggle('selected', isSelected);
        btn.style.borderColor = isSelected ? mood.color : 'var(--border)';
        var label = btn.querySelector('div:last-child');
        if (label) label.style.color = isSelected ? mood.color : 'var(--text3)';
    });
}

// Interacción de gráficas (fase 2.1): un único handler delegado en #app para todas.
// La selección vive en appState.chartSelection = { [id]: index } y sobrevive al re-render.
const chartPointer = { id: null, pointerId: null, previous: {}, lastAt: 0 };
let chartRenderQueued = false;

function chartTargetAt(node) {
    const el = node && node.closest ? node.closest('[data-chart][data-index]') : null;
    return el ? { id: el.getAttribute('data-chart'), index: Number(el.getAttribute('data-index')) } : null;
}

// Una sola gráfica con selección a la vez. Devuelve true si cambió algo.
function setChartSelection(id, index) {
    const next = id !== undefined && Number.isInteger(index) ? { [id]: index } : {};
    const current = appState.chartSelection || {};
    const same = Object.keys(next).length === Object.keys(current).length
        && Object.keys(next).every(key => current[key] === next[key]);
    if (same) return false;
    appState.chartSelection = next;
    return true;
}

function queueChartRender() {
    if (chartRenderQueued) return;
    chartRenderQueued = true;
    requestAnimationFrame(() => { chartRenderQueued = false; render(); });
}

function setupChartInteractions() {
    const app = document.getElementById('app');
    app.addEventListener('pointerdown', e => {
        const target = chartTargetAt(e.target);
        if (!target) return;
        chartPointer.id        = target.id;
        chartPointer.pointerId = e.pointerId;
        chartPointer.previous  = appState.chartSelection || {};
        chartPointer.lastAt    = Date.now();
        // La captura va en #app (que nunca se reemplaza): el arrastre sigue aunque render() cambie el SVG.
        try { app.setPointerCapture(e.pointerId); } catch { /* sin captura, el tap sigue funcionando */ }
        if (setChartSelection(target.id, target.index)) queueChartRender();
    });
    app.addEventListener('pointermove', e => {
        if (e.pointerId !== chartPointer.pointerId) return;
        const target = chartTargetAt(document.elementFromPoint(e.clientX, e.clientY));
        if (target && target.id === chartPointer.id && setChartSelection(target.id, target.index)) queueChartRender();
    });
    const endDrag = cancelled => e => {
        if (e.pointerId !== chartPointer.pointerId) return;
        chartPointer.pointerId = null;
        chartPointer.lastAt    = Date.now();
        try { app.releasePointerCapture(e.pointerId); } catch { /* ya liberada */ }
        // pointercancel = el navegador tomó el gesto para hacer scroll: se deshace la selección provisional.
        if (cancelled) { appState.chartSelection = chartPointer.previous; queueChartRender(); }
    };
    app.addEventListener('pointerup', endDrag(false));
    app.addEventListener('pointercancel', endDrag(true));
    // Tocar fuera de una gráfica cierra el tooltip (los onclick de botones ya corrieron antes).
    app.addEventListener('click', e => {
        if (Date.now() - chartPointer.lastAt < 500) return;
        if (!e.target.closest || e.target.closest('[data-chart-root]')) return;
        // En un campo de texto no se re-renderiza (perdería el foco); el tooltip se va en el próximo render.
        if (setChartSelection() && !e.target.closest('input,textarea,select')) render();
    });
    app.addEventListener('keydown', e => {
        const root = e.target.closest && e.target.closest('[data-chart-root]');
        if (!root) return;
        const id      = root.getAttribute('data-chart-root');
        const count   = Number(root.getAttribute('data-count')) || 0;
        const current = (appState.chartSelection || {})[id];
        const has     = Number.isInteger(current);
        let next;
        if (e.key === 'ArrowRight')     next = has ? Math.min(current + 1, count - 1) : 0;
        else if (e.key === 'ArrowLeft') next = has ? Math.max(current - 1, 0) : count - 1;
        else if (e.key === 'Escape')    next = undefined;
        else return;
        if (!count) return;
        e.preventDefault();
        setChartSelection(next === undefined ? undefined : id, next);
        render();
        const again = document.querySelector(`[data-chart-root="${CSS.escape(id)}"]`);
        if (again) again.focus();
    });
}

setupChartInteractions();
initialize();
