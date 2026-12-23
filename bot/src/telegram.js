// Envío de mensajes a Telegram.
const { escapeMarkdown } = require('./messages.js');

async function callTelegram(env, method, body) {
  return fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// Devuelve true si Telegram aceptó el mensaje. `buttons`: filas de inline_keyboard (opcional).
async function send(env, chatId, text, buttons) {
  const r = await callTelegram(env, 'sendMessage', {
    chat_id: chatId,
    text,
    parse_mode: 'Markdown',
    ...(buttons ? { reply_markup: { inline_keyboard: buttons } } : {}),
  });
  if (!r.ok) console.error(JSON.stringify({ level: 'error', message: 'telegram.send_failed', status: r.status }));
  return r.ok;
}

function answerCallback(env, callbackId) {
  return callTelegram(env, 'answerCallbackQuery', { callback_query_id: callbackId });
}

module.exports = { send, answerCallback, escapeMarkdown };
