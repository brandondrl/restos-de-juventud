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
    showManualForm:   false,
    manualDate:       getTodayDate(),
    manualStartTime:  '00:00',
    manualEndTime:    '00:00',
    manualNotes:      '',
    confirmDeleteId:  null,
    editOutageId:     null,
    editDate:         '',
    editStartTime:    '00:00',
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
    newPassword:          '',
    passwordError:        '',
    passwordUpdated:      false,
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
};

var lastNotifiedHour = -1;
