// Cliente HTTP de la API de la app.
const API = 'https://restos-de-juventud.vercel.app';

// Nunca lanza: sin red responde como un error del servidor (503). Si lanzara, el bot se quedaría callado.
function request(path, { method = 'GET', token, body, headers = {} } = {}) {
  return fetch(`${API}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Cookie: `auth=${token}` } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  }).catch(error => {
    console.error(JSON.stringify({ level: 'error', message: 'api.unreachable', path, error: error.message }));
    return new Response('{}', { status: 503 });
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
