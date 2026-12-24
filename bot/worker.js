// Entrada del Worker: solo enruta. La lógica está en bot/src/ y los cálculos en public/engine/.
import commands from './src/commands.js';
import cron from './src/cron.js';
import session from './src/session.js';
import telegram from './src/telegram.js';

const forbidden = () => new Response('forbidden', { status: 403 });

// Falla cerrado: sin WEBHOOK_SECRET configurado no se acepta nada.
function hasSecret(req, env, header) {
  return !!env.WEBHOOK_SECRET && req.headers.get(header) === env.WEBHOOK_SECRET;
}

async function invalidate(env, { chat_id: chatId }) {
  await session.clearSession(env, chatId);
  return new Response('ok');
}

// Tras recuperar la contraseña: sesión nueva para el chat vinculado, solo si seguía conectado.
async function renewSession(env, { chat_id: chatId, token }) {
  await session.replaceSession(env, chatId, token);
  return new Response('ok');
}

async function sendResetLink(env, { chat_id: chatId, resetUrl, username }) {
  const sent = await telegram.send(env, chatId,
    `🔑 *Cambio de contraseña*\n\nEl administrador ha iniciado un cambio de contraseña para @${telegram.escapeMarkdown(username)}.\n\nAbre este enlace (válido 15 min):\n${telegram.escapeMarkdown(resetUrl)}\n\n_No lo compartas con nadie._`
  );
  return new Response(sent ? 'ok' : 'telegram error', { status: sent ? 200 : 502 });
}

const INTERNAL_ROUTES = { '/invalidate': invalidate, '/session': renewSession, '/send-reset-link': sendResetLink };

export default {
  async fetch(req, env) {
    if (req.method !== 'POST') return new Response('ok');
    const route = INTERNAL_ROUTES[new URL(req.url).pathname];
    if (!hasSecret(req, env, route ? 'x-internal-secret' : 'X-Telegram-Bot-Api-Secret-Token')) return forbidden();
    const body = await req.json();
    if (route) return route(env, body);
    await commands.handleUpdate(env, body);
    return new Response('ok');
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(cron.handleCron(env, new Date(event.scheduledTime)));
  },
};
