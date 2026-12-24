async function initialize() {
    const params     = new URLSearchParams(window.location.search);
    const resetToken = params.get('reset');
    const resetUser  = params.get('user') || '';
    if (resetToken) {
        http.post('/api/auth/logout', {});
        clearSnapshot();
        authState.resetToken    = resetToken;
        authState.resetUsername = resetUser;
        authState.resetMode     = true;
        authState.isLoading     = false;
        window.history.replaceState({}, '', '/');
        render();
        return;
    }
    const saved = readSnapshot();
    if (saved) { showData(saved); authState.isLoading = false; render(); }
    await syncFromServer();
    if (authState.currentUser) startSession();
    setInterval(checkSessionExpiry, 60000);
    keepAppUpdated(); // al final: en una red lenta, primero los datos
}

function showData({ user, sessionExpiry, outages, activeOutage, syncedAt }) {
    const isSame = JSON.stringify([appState.outages, appState.activeOutage]) === JSON.stringify([outages, activeOutage]);
    authState.currentUser   = user;
    authState.sessionExpiry = sessionExpiry || null;
    appState.syncedAt       = syncedAt;
    appState.isLoading      = false;
    if (isSame) return;
    appState.outages      = outages;
    appState.activeOutage = activeOutage;
    appState._cacheVersion++;
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const SLOW_SYNC_MS = 800; // si tarda menos, no vale la pena decir "Actualizando…"
const STALE_MS = 30000;
let localChanges = 0; // cambios hechos en este teléfono desde que se abrió
let sessionId = 0;           // cambia al entrar y al salir: lo pedido en otra sesión se descarta
let syncingSession = null;
let passwordChanges = 0;

// Trae lo del servidor sin interrumpir. Lo que llega solo se muestra si nadie registró nada mientras tanto;
// si lo hizo, esa respuesta ya es vieja: se descarta y se pide otra vez cuando termina de guardarse.
async function syncFromServer() {
    const session = sessionId;
    if (syncingSession === session) return;
    syncingSession = session;
    const passwordsBefore = passwordChanges;
    const slowNotice = setTimeout(() => { if (session === sessionId) setSyncStatus('syncing'); }, SLOW_SYNC_MS);
    let status = 'ok';
    try {
        let fresh, changesBefore;
        do {
            while (appState._saving) await wait(100);
            changesBefore = localChanges;
            const [user, outages, activeOutage] = await Promise.all(
                ['/api/auth/me', '/api/outages', '/api/active'].map(http.get));
            fresh = { user, sessionExpiry: user.expiresAt, outages, activeOutage, syncedAt: Date.now() };
            while (appState._saving || (!appState.isLoading && isInteracting())) await wait(200);
        } while (session === sessionId && localChanges !== changesBefore);
        if (session !== sessionId) { clearTimeout(slowNotice); return; }
        showData(fresh);
        saveSnapshot();
    } catch (error) {
        if (session !== sessionId) { clearTimeout(slowNotice); return; }
        if (error?.status === 401 && (profileState.isSaving || passwordsBefore !== passwordChanges)) {
            // Se pidió con la sesión de antes de cambiar la contraseña: aquí sigue abierta con la nueva.
            while (profileState.isSaving) await wait(100);
            clearTimeout(slowNotice);
            syncingSession = null;
            return syncFromServer();
        }
        if (error && (error.status === 401 || error.status === 404)) { // sesión cerrada o cuenta borrada
            clearSession();
        } else {
            status = 'offline';
            if (!authState.currentUser) authState.errorMessage = 'Sin conexión. Revisa tu internet y recarga la página.';
        }
    }
    clearTimeout(slowNotice);
    syncingSession = null;
    authState.isLoading = false;
    appState.isLoading  = false;
    appState.syncStatus = status;
    syncClockFields();
    render();
}

function setSyncStatus(status) { appState.syncStatus = status; render(); }

function clearSession() {
    sessionId++;
    clearSnapshot();
    clearPasswords();
    Object.assign(authState, { currentUser: null, sessionExpiry: null, sessionExpiring: false, sessionExpired: false });
    Object.assign(appState, {
        outages: [], activeOutage: null, openedHere: null, currentTab: 'dashboard', syncStatus: 'ok', syncedAt: null, _saving: false,
        selectedMood: null, endNotes: '', manualNotes: '', showManualForm: false, editOutageId: null, editNotes: '', confirmDeleteId: null,
    });
    appState._cacheVersion++;
    Object.assign(communityState, { data: null, neighbors: null, neighborsStatus: 'ok' });
    Object.assign(profileState, { isOpen: false, profileData: null, telegramToken: null, confirmDelete: false });
}

function clearPasswords() {
    authState.loginForm    = { username: '', password: '' };
    authState.registerForm = { username: '', password: '', city: '', zone: '' };
    Object.assign(profileState, { currentPassword: '', newPassword: '', linkPassword: '' });
}

// La app guardada en el teléfono (sw.js) abre sin esperar a la red. Una versión nueva se descarga completa por
// detrás y se estrena en la siguiente apertura: nunca se mezclan archivos de dos versiones.
async function keepAppUpdated() {
    if (!('serviceWorker' in navigator)) return;
    try {
        const registration = await navigator.serviceWorker.register('/sw.js');
        const activate = worker => {
            if (!worker) return;
            worker.postMessage('activate');
            // Si se vuelve a una versión de antes de este sistema, su sw.js no entiende el aviso y se quedaría esperando:
            // se quita lo guardado para que la siguiente apertura venga de la red.
            setTimeout(() => { if (worker.state === 'installed') registration.unregister(); }, 10000);
        };
        const activateWhenReady = worker => worker && worker.addEventListener('statechange', () => {
            if (worker.state === 'installed') activate(worker);
        });
        activate(registration.waiting);
        activateWhenReady(registration.installing); // el navegador pudo empezar a descargarla antes
        registration.addEventListener('updatefound', () => activateWhenReady(registration.installing));
        await registration.update(); // el navegador puede tardar un día en mirar por su cuenta
    } catch (error) { console.error('Service worker no disponible', error); }
}

// Chrome en Android no permite `new Notification` y lanza un error: ahí la muestra el service worker.
function showNotification(title, options) {
    try { new Notification(title, options); } catch {
        navigator.serviceWorker?.ready.then(registration => registration.showNotification(title, options)).catch(() => {});
    }
}

// El mismo aviso de la mañana que manda el bot (isMorningAlertDue), una vez.
function checkRiskNotification() {
    // Safari en iPhone (sin instalar la app) no define Notification: tocarla lanza un error.
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    if (!appState.outages.length || appState.activeOutage) return;
    const now  = new Date();
    if (!isMorningAlertHour(now) || lastNotifiedDay === caracasDateStr(now)) return;
    const forecast = buildForecastForDay(buildHeatmap(appState.outages, now), appState.outages, caracasGetDay(now), { details: false });
    if (!isMorningAlertDue(forecast, appState.outages, now)) return;
    lastNotifiedDay = caracasDateStr(now);
    const { title, body } = morningAlertText({ ...forecast, plan: getDayPlan(appState.outages, now, caracasGetHours(now)), chance: getDayChance(appState.outages, now) });
    showNotification(title, { body, tag: 'riesgo-corte' });
}

async function loadApplicationData() {
    appState.isLoading = true;
    render();
    await syncFromServer();
    if (authState.currentUser) startSession();
}

function startSession() {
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
        refreshView();
        checkRiskNotification();
    }, 30000);
}

// Los campos de hora siguen al reloj hasta que alguien escribe otra hora.
function syncClockFields() {
    if (appState.startIsNow) { appState.startDate = getTodayDate(); appState.startTime = getCurrentTime(); }
    if (appState.endIsNow)   { appState.endDate   = getTodayDate(); appState.endTime   = getCurrentTime(); }
}

let isTouching = false;
document.addEventListener('pointerdown', () => { isTouching = true; }, { passive: true });
['pointerup', 'pointercancel'].forEach(type =>
    document.addEventListener(type, () => setTimeout(() => { isTouching = false; }, 300), { passive: true }));
document.addEventListener('touchstart', () => {}, { passive: true }); // sin esto, Safari en iPhone no aplica :active

// Los redibujados automáticos esperan a que se termine de escribir o de tocar.
function isInteracting() {
    return isTouching || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
}

function refreshView() {
    if (!authState.currentUser || isInteracting() || appState._saving) return;
    syncClockFields();
    render();
}
// Al volver a la app: lo que se haya registrado por Telegram o en otro teléfono aparece solo.
document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    refreshView();
    if (authState.currentUser && Date.now() - (appState.syncedAt || 0) > STALE_MS) syncFromServer();
});
window.addEventListener('online', () => { if (authState.currentUser) syncFromServer(); });
document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && profileState.isOpen) { profileState.isOpen = false; render(); }
});

async function authenticate(url, form) {
    if (authState.isSubmitting) return;
    authState.errorMessage = '';
    authState.isSubmitting = true;
    render();
    const response = await http.post(url, form);
    const body     = await response.json();
    authState.isSubmitting = false;
    if (!response.ok) { authState.errorMessage = body.error; render(); return; }
    sessionId++;
    clearPasswords();
    authState.currentUser   = body.user;
    authState.sessionExpiry = body.expiresAt || null;
    await loadApplicationData();
}

function login()    { return authenticate('/api/auth/login', authState.loginForm); }
function register() { return authenticate('/api/auth/register', authState.registerForm); }

async function logout() {
    const response = await http.post('/api/auth/logout', {});
    // La cookie solo la borra el servidor: sin su confirmación, la sesión sigue abierta en este teléfono.
    if (!response.ok) { showToast('No se pudo cerrar la sesión. Revisa tu conexión y reintenta.', 'error'); return; }
    clearSession();
    render();
}

// Guarda sin hacer esperar: muestra el cambio al instante, lo envía y, si el servidor no lo confirma, lo deshace.
// `apply` cambia appState (sin modificar los arreglos existentes); `send` hace la petición.
async function saveChange({ apply, send, success, failure }) {
    if (appState._saving) return;
    const session = sessionId;
    const before = { ...appState };
    appState._saving = true;
    localChanges++;
    apply();
    const changed = Object.keys(appState).filter(key => key !== '_saving' && appState[key] !== before[key]);
    appState._cacheVersion++;
    render();
    const response = await send();
    if (session !== sessionId) return; // se cerró la sesión mientras tanto
    appState._saving = false;
    if (response.ok) {
        saveSnapshot();
        showToast(success, 'success');
    } else {
        changed.forEach(key => { appState[key] = before[key]; });
        appState._cacheVersion++;
        const isConflict = response.status === 409; // ya estaba registrado por Telegram o en otro teléfono
        showToast(isConflict ? `${(await response.json()).error}. Te mostramos ese registro.`
            : response.status === 0 ? 'Sin conexión: no se guardó. Reintenta.' : failure, isConflict ? 'info' : 'error');
        if (isConflict) syncFromServer();
    }
    render();
}

function withOutage(outage) {
    return [outage, ...appState.outages.filter(o => o.id !== outage.id)]
        .sort((a, b) => new Date(b.start) - new Date(a.start));
}

function chosenStart() {
    return appState.startIsNow ? new Date() : parseCaracasDateTime(appState.startDate, appState.startTime);
}

function useCurrentStartTime() {
    appState.startIsNow = true;
    appState.showStartTime = false;
    syncClockFields();
}

const FUTURE_TOLERANCE_MS = 5 * 60000;
const isFuture = date => date - Date.now() > FUTURE_TOLERANCE_MS;

// Botones del panel: siempre con la hora actual.
function startOutageNow()       { useCurrentStartTime(); return startOutage(); }
function recordFluctuationNow() { useCurrentStartTime(); return recordFluctuation(); }

async function startOutage() {
    const start = chosenStart();
    if (isNaN(start)) { showToast('Fecha u hora inválida', 'warn'); return; }
    if (isFuture(start)) { showToast('Esa hora todavía no ha llegado. Revisa la fecha y la hora.', 'warn'); return; }
    const outage = { id: generateId(), start: start.toISOString() };
    setTimeout(render, DISCARD_MS + 100); // quita a tiempo la opción de descartar
    await saveChange({
        apply: () => { appState.activeOutage = outage; appState.openedHere = { id: outage.id, at: Date.now() }; appState.endIsNow = true; useCurrentStartTime(); },
        send: () => http.post('/api/active', outage),
        success: 'Corte registrado',
        failure: 'No se pudo registrar el corte. Reintenta.',
    });
}

// El aviso sale junto a las caras y no solo en un mensaje que desaparece.
function askForMood() {
    appState.moodMissing = true;
    render();
    document.querySelector('.mood-picker')?.scrollIntoView({ block: 'center' });
}

async function endOutage() {
    const { activeOutage, selectedMood, endDate, endTime, endIsNow, endNotes } = appState;
    if (!activeOutage) return;
    if (!selectedMood) { askForMood(); return; }
    const result = resolveReturnTime(activeOutage.start, { date: endDate, time: endTime, isNow: endIsNow });
    if (!result) { showToast('La hora de regreso debe ser posterior a la salida. Usa el botón "Ahora".', 'warn'); return; }
    if (result.crossesMidnight) {
        showToast(`La hora de regreso se aplicará al día siguiente (${caracasDateStr(result.end)}) porque cruza la medianoche.`, 'info');
    }
    const outage = {
        ...activeOutage,
        end:              result.end.toISOString(),
        duration_minutes: (result.end - new Date(activeOutage.start)) / 60000,
        type:             'corte',
        mood:             selectedMood,
        notes:            endNotes.trim() || null,
    };
    await saveChange({
        apply: () => {
            appState.outages      = withOutage(outage);
            appState.activeOutage = null;
            appState.selectedMood = null;
            appState.endNotes     = '';
            appState.endIsNow     = true;
        },
        send: () => http.post('/api/outages', { ...outage, closing: true }), // el servidor cierra también el corte activo
        success: `Corte guardado: ${formatDuration(outage.duration_minutes)}`,
        failure: 'Error al guardar. Reintenta.',
    });
}

// "Se fue la luz" tocado por error: se puede descartar solo durante los primeros 30 segundos. Horas después sería
// perder un corte real por un toque; entonces se cierra con "Volvió la luz" y, si sobra, se borra en Historial.
const DISCARD_MS = 30000;

function canDiscardOutage(now = Date.now()) {
    const { activeOutage, openedHere } = appState;
    if (!activeOutage) return false;
    const openedAt = openedHere?.id === activeOutage.id ? openedHere.at : +new Date(activeOutage.start);
    return now - openedAt < DISCARD_MS;
}

async function cancelOutage() {
    const { activeOutage } = appState;
    if (!activeOutage) return;
    if (!canDiscardOutage()) { showToast('Ya pasaron 30 segundos. Usa "Volvió la luz" y, si sobra, bórralo en Historial.', 'warn'); render(); return; }
    await saveChange({
        apply: () => { appState.activeOutage = null; appState.startIsNow = true; syncClockFields(); },
        send: () => http.delete(`/api/active?id=${encodeURIComponent(activeOutage.id)}`),
        success: 'Corte descartado',
        failure: 'No se pudo descartar. Reintenta.',
    });
    syncFromServer(); // si en otro teléfono o en el bot había un corte más nuevo, se muestra
}

async function recordFluctuation() {
    if (appState.activeOutage) { showToast('No es posible registrar una fluctuación mientras hay un corte activo.', 'warn'); return; }
    const at = chosenStart();
    if (isNaN(at)) { showToast('Fecha u hora inválida', 'warn'); return; }
    if (isFuture(at)) { showToast('Esa hora todavía no ha llegado. Revisa la fecha y la hora.', 'warn'); return; }
    const fluctuation = { id: generateId(), start: at.toISOString(), end: at.toISOString(), duration_minutes: 0, type: 'fluctuacion' };
    await saveChange({
        apply: () => { appState.outages = withOutage(fluctuation); useCurrentStartTime(); },
        send: () => http.post('/api/outages', fluctuation),
        success: 'Fluctuación registrada',
        failure: 'Error al registrar. Reintenta.',
    });
}

// Horas de un corte terminado, o null tras decir qué está mal.
function parsePastOutage(startDate, startTime, endTime, endDate) {
    const parsed = parseOutageDateTime(startDate, startTime, endTime, endDate);
    if (!parsed) { showToast('Revisa cuándo se fue y cuándo volvió: el regreso debe ser después.', 'warn'); return null; }
    if (isFuture(parsed.end)) { showToast('Ese corte terminaría en el futuro. Revisa la fecha y las horas.', 'warn'); return null; }
    return parsed;
}

async function saveManualOutage() {
    const { manualDate, manualStartTime, manualEndDate, manualEndTime, manualNotes, selectedMood } = appState;
    if (!manualDate) { showToast('Completa todos los campos', 'warn'); return; }
    if (!selectedMood) { askForMood(); return; }
    const parsed = parsePastOutage(manualDate, manualStartTime, manualEndTime, manualEndDate);
    if (!parsed) return;
    const outage = {
        id:               generateId(),
        start:            parsed.start.toISOString(),
        end:              parsed.end.toISOString(),
        duration_minutes: parsed.durationMinutes,
        type:             'corte',
        mood:             selectedMood,
        notes:            manualNotes.trim() || null,
    };
    await saveChange({
        apply: () => {
            appState.outages         = withOutage(outage);
            appState.manualStartTime = '00:00';
            appState.manualEndTime   = '00:00';
            appState.manualDate      = appState.manualEndDate = getTodayDate();
            appState.showManualForm  = false;
            appState.selectedMood    = null;
            appState.manualNotes     = '';
        },
        send: () => http.post('/api/outages', outage),
        success: `Corte guardado: ${formatDuration(outage.duration_minutes)}`,
        failure: 'Error al guardar. Reintenta.',
    });
}

async function deleteOutage(id) {
    await saveChange({
        apply: () => { appState.outages = appState.outages.filter(o => o.id !== id); appState.confirmDeleteId = null; },
        send: () => http.delete(`/api/outages/${id}`),
        success: 'Registro borrado',
        failure: 'Error al borrar. Reintenta.',
    });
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
    profileState.linkPassword         = '';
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
        if (payload.newPassword) passwordChanges++;
        profileState.telegramClosed  = !!body.telegramClosed;
        if (body.expiresAt) authState.sessionExpiry = body.expiresAt;
        if (body.telegramClosed) Object.assign(profileState.profileData || {}, { has_telegram: false, telegram_chat_id: null });
        profileState.changesSaved    = !payload.newPassword || profileState.editCity !== (authState.currentUser?.city || '') || profileState.editZone !== (authState.currentUser?.zone || '') || profileState.isPublic !== (authState.currentUser?.is_public ?? true);
        if (authState.currentUser) {
            authState.currentUser.city      = profileState.editCity;
            authState.currentUser.zone      = profileState.editZone;
            authState.currentUser.is_public = profileState.isPublic;
            communityState.data = communityState.neighbors = null; // dependen de la ciudad
            saveSnapshot();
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
        clearSession();
        render();
    } catch {
        showToast('Error de red. Reintenta.', 'error');
        profileState.confirmDelete = false;
        render();
    }
}

async function generateTelegramToken() {
    if (!profileState.linkPassword) { showToast('Escribe tu contraseña para vincular Telegram.', 'warn'); return; }
    profileState.telegramTokenLoading = true;
    profileState.telegramToken = '';
    profileState.telegramError = '';
    render();
    try {
        const response = await http.post('/api/auth/telegram-token', { password: profileState.linkPassword });
        profileState.telegramTokenLoading = false;
        if (!response.ok) {
            const body = await response.json();
            profileState.telegramError = body.error || 'Error al generar código';
            render();
            return;
        }
        const body = await response.json();
        profileState.telegramToken = body.token;
        profileState.linkPassword = '';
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
    try {
        communityState.data = await http.get('/api/community');
    } catch {
        showToast('No se pudo cargar Comunidad. Reintenta.', 'error');
    }
    communityState.isLoading = false;
    render();
}

const NEIGHBORS_FRESH_MS = 5 * 60000;

async function refreshNeighbors() {
    if (communityState.neighborsStatus === 'loading') return;
    if (communityState.neighbors && Date.now() - communityState.neighborsAt < NEIGHBORS_FRESH_MS) return;
    const session = sessionId;
    communityState.neighborsStatus = 'loading';
    render();
    try {
        const neighbors = await http.get('/api/community?view=history');
        if (session !== sessionId) return;
        Object.assign(communityState, { neighbors, neighborsAt: Date.now(), neighborsStatus: 'ok' });
    } catch {
        communityState.neighborsStatus = 'error';
    }
    render();
}

function setHistoryView(view) {
    appState.historyView = view;
    if (view === 'neighbors') refreshNeighbors();
    render();
}

function setHistoryFilter(filter) { appState.historyFilter = filter; appState.historyPage = 1; render(); }

function showNeighborHistory() { appState.historyView = 'neighbors'; setCurrentTab('history'); window.scrollTo(0, 0); }

// Lleva las horas de un vecino al formulario: falta el ánimo y se pueden corregir antes de guardar.
function copyNeighborOutage(startIso, endIso) {
    const start = new Date(startIso);
    Object.assign(appState, {
        manualDate: caracasDateStr(start), manualStartTime: caracasTimeStr(start),
        manualEndDate: caracasDateStr(new Date(endIso)), manualEndTime: caracasTimeStr(new Date(endIso)),
        manualNotes: '', selectedMood: null, showManualForm: true,
    });
    setCurrentTab('log');
    document.getElementById('manual-card')?.scrollIntoView();
}

function setCurrentTab(tab) {
    appState.currentTab      = tab;
    appState.confirmDeleteId = null;
    appState.historyPage     = 1;
    appState.moodMissing     = false;
    useCurrentStartTime();
    if (tab === 'history' && appState.historyView === 'neighbors') refreshNeighbors();
    if (tab === 'community' && !communityState.data && !communityState.isLoading) refreshCommunity();
    render();
}

function setForecastDay(day) {
    let storage = null;
    try { storage = window.localStorage; } catch { storage = null; }
    if (saveForecastDayChoice(appState, day, storage)) render();
}

// Escribir una fecha u hora a mano deja de seguir al reloj.
function stopFollowingClock(key) {
    if (/^start(Date|Time)$/.test(key)) appState.startIsNow = false;
    if (/^end(Date|Time)$/.test(key))   appState.endIsNow = false;
}

// La fecha de regreso acompaña a la de salida, salvo que se haya puesto otra posterior.
const RETURN_DATE_OF = { manualDate: 'manualEndDate', editDate: 'editEndDate' };

function updateAppState(key, value) {
    const returnDate = RETURN_DATE_OF[key];
    if (returnDate && (appState[returnDate] === appState[key] || appState[returnDate] < value)) appState[returnDate] = value;
    appState[key] = value;
    stopFollowingClock(key);
    render();
}
function updateAuthState(key, value) { authState[key] = value; authState.errorMessage = ''; render(); }

function setTimeHour(stateKey, hour) {
    const parts = (appState[stateKey] || '00:00').split(':');
    appState[stateKey] = `${hour}:${parts[1] || '00'}`;
    stopFollowingClock(stateKey);
    render();
}

function setTimeMinute(stateKey, minute) {
    const parts = (appState[stateKey] || '00:00').split(':');
    appState[stateKey] = `${parts[0] || '00'}:${minute}`;
    stopFollowingClock(stateKey);
    render();
}

function requestDeleteConfirmation(id) { appState.confirmDeleteId = id; render(); }
function cancelDeleteRequest() { appState.confirmDeleteId = null; render(); }
function syncEndTimeToNow() { appState.endIsNow = true; syncClockFields(); render(); }

function startEditOutage(outage) {
    const s = new Date(outage.start);
    const e = outage.end ? new Date(outage.end) : null;
    appState.editOutageId  = outage.id;
    appState.editDate      = caracasDateStr(s);
    appState.editStartTime = caracasTimeStr(s);
    appState.editEndDate   = caracasDateStr(e || s);
    appState.editEndTime   = e ? caracasTimeStr(e) : '00:00';
    appState.editMood      = outage.mood || null;
    appState.editNotes     = outage.notes || '';
    appState.confirmDeleteId = null;
    render();
}

function cancelEdit() { appState.editOutageId = null; render(); }

async function saveEditOutage() {
    const { editOutageId, editDate, editStartTime, editEndDate, editEndTime, editMood, editNotes } = appState;
    const parsed = parsePastOutage(editDate, editStartTime, editEndTime, editEndDate);
    if (!parsed) return;
    const updated = {
        id: editOutageId,
        start: parsed.start.toISOString(),
        end: parsed.end.toISOString(),
        duration_minutes: parsed.durationMinutes,
        type: 'corte',
        mood: editMood,
        notes: editNotes.trim() || null,
    };
    await saveChange({
        apply: () => { appState.outages = withOutage(updated); appState.editOutageId = null; },
        send: () => http.post('/api/outages', updated),
        success: 'Cambios guardados',
        failure: 'Error al guardar. Reintenta.',
    });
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
    if (authState.isSubmitting) return;
    authState.isSubmitting = true;
    render();
    const response = await http.post('/api/auth/reset-password', {
        token: authState.resetToken,
        password: authState.resetPassword,
    });
    const body = await response.json();
    authState.isSubmitting = false;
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
    if (appState._saving) { e.preventDefault(); e.returnValue = ''; } // solo si queda algo por guardar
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
    if (appState.moodMissing) { appState.moodMissing = false; render(); }
    appState.selectedMood = appState.selectedMood === value ? null : value;
    document.querySelectorAll('.mood-btn').forEach(btn => {
        var val = parseInt(btn.dataset.moodValue, 10);
        if (isNaN(val)) return;
        var isSelected = appState.selectedMood === val;
        var mood = MOOD_OPTIONS.find(function(m) { return m.value === val; });
        if (!mood) return;
        btn.classList.toggle('selected', isSelected);
        btn.setAttribute('aria-pressed', isSelected);
        btn.style.borderColor = isSelected ? mood.color : 'var(--border)';
        var label = btn.querySelector('div:last-child');
        if (label) label.style.color = isSelected ? mood.color : 'var(--text2)';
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
        if (label) label.style.color = isSelected ? mood.color : 'var(--text2)';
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
