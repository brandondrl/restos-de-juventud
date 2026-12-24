var authState = {
    isLoading:       true,
    isSubmitting:    false,
    currentUser:     null,
    sessionExpiry:   null,
    sessionExpiring: false,
    sessionExpired:  false,
    activeTab:       'login',
    errorMessage:    '',
    loginForm:       { username: '', password: '' },
    registerForm:    { username: '', password: '', city: '', zone: '' },
    resetMode:       false,
    resetToken:      '',
    resetUsername:   '',
    resetPassword:   '',
    resetSuccess:    false,
    resetError:      '',
};

var appState = {
    outages:       [],
    activeOutage:  null,
    currentTab:    'dashboard',
    isLoading:     false,
    startDate:     getTodayDate(),
    startTime:     getCurrentTime(),
    startIsNow:    true, // la hora sigue al reloj hasta que se escribe otra a mano
    endDate:       getTodayDate(),
    endTime:       getCurrentTime(),
    endIsNow:      true,
    endNotes:         '',
    openedHere:       null, // { id, at }: corte abierto en este teléfono y cuándo se tocó el botón
    showStartTime:    false, // los campos de fecha y hora se abren solo si fue a otra hora
    moodMissing:      false,
    historyView:      'mine', // 'mine' | 'neighbors'
    historyFilter:    'all',  // 'all' | 'corte' | 'fluctuacion'
    showManualForm:   false,
    manualDate:       getTodayDate(),
    manualStartTime:  '00:00',
    manualEndDate:    getTodayDate(),
    manualEndTime:    '00:00',
    manualNotes:      '',
    confirmDeleteId:  null,
    editOutageId:     null,
    editDate:         '',
    editStartTime:    '00:00',
    editEndDate:      '',
    editEndTime:      '00:00',
    editMood:         null,
    editNotes:        '',
    historyPage:      1,
    selectedMood:     null,
    chartSelection:   {},
    forecastDay:       'today',
    forecastDayManual: null,
    forecastDayStored: (function () {
        try { return readStoredForecastDay(window.localStorage); } catch { return null; }
    })(),
    syncStatus:       'ok', // 'ok' | 'syncing' | 'offline'
    syncedAt:         null,
    _saving:          false,
    _cacheVersion:    0,
};

var profileState = {
    isOpen:               false,
    profileData:          null,
    isLoading:            false,
    editCity:             '',
    editZone:             '',
    isPublic:             true,
    currentPassword:      '',
    linkPassword:         '',
    newPassword:          '',
    passwordError:        '',
    passwordUpdated:      false,
    telegramClosed:       false,
    changesSaved:         false,
    confirmDelete:        false,
    telegramToken:        null,
    telegramTokenExpiry:  null,
    telegramTokenLoading: false,
    telegramError:        '',
    isSaving:             false,
};

var communityState = {
    isLoading: false,
    data:      null,
    neighbors: null, // { city, days, outages }
    neighborsAt: 0,
    neighborsStatus: 'ok', // 'ok' | 'loading' | 'error'
};

var lastNotifiedDay = null;

// Lo último que mandó el servidor, guardado en este teléfono para abrir al instante.
// Se borra al cerrar sesión. Si el navegador no deja guardar, la app funciona igual, solo que espera a la red.
const SNAPSHOT_KEY = 'rdj_snapshot_v1';

function readSnapshot(now = Date.now()) {
    try {
        const saved = JSON.parse(window.localStorage.getItem(SNAPSHOT_KEY));
        const isUsable = saved && saved.user && saved.user.id && Array.isArray(saved.outages)
            && !(saved.sessionExpiry && new Date(saved.sessionExpiry) <= now);
        return isUsable ? saved : null;
    } catch { return null; }
}

function saveSnapshot() {
    if (!authState.currentUser || appState.isLoading) return;
    try {
        window.localStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
            user: authState.currentUser, sessionExpiry: authState.sessionExpiry,
            outages: appState.outages, activeOutage: appState.activeOutage, syncedAt: appState.syncedAt,
        }));
    } catch { clearSnapshot(); }
}

function clearSnapshot() {
    try { window.localStorage.removeItem(SNAPSHOT_KEY); } catch { /* sin almacenamiento no hay nada que borrar */ }
}
