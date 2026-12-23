// Envía un cambio. Nunca lanza: sin conexión responde { ok: false, status: 0 }, igual que un error del servidor.
// keepalive: el envío termina aunque se cierre la app justo después de tocar el botón.
function sendJson(method, url, body) {
    const options = { credentials: 'same-origin', method, keepalive: true };
    if (body !== undefined) {
        options.headers = { 'Content-Type': 'application/json' };
        options.body = JSON.stringify(body);
    }
    return fetch(url, options).catch(() => ({
        ok: false, status: 0, json: async () => ({ error: 'Sin conexión. Reintenta.' }),
    }));
}

const http = {
    get:    url         => fetch(url, { credentials: 'same-origin' }).then(r => { if (!r.ok) throw r; return r.json(); }),
    post:   (url, body) => sendJson('POST', url, body),
    put:    (url, body) => sendJson('PUT', url, body),
    delete: url         => sendJson('DELETE', url),
};
