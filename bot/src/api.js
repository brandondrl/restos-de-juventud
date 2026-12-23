// Cliente HTTP de la API de la app.
const API = 'https://restos-de-juventud.vercel.app';

function request(path, { method = 'GET', token, body, headers = {} } = {}) {
  return fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Cookie: `auth=${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

// GET que devuelve el JSON, o null si la API responde con error.
async function getJson(path, options) {
  const r = await request(path, options);
  return r.ok ? r.json() : null;
}

function internalHeaders(env) {
  return { 'x-internal-secret': env.ADMIN_SECRET };
}

module.exports = { API, request, getJson, internalHeaders };
