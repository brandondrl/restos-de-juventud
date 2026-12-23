// Llamadas de la API al Worker del bot.
const config = require('./_config');

function isBotConfigured() {
  return !!(config.BOT_URL && config.WEBHOOK_SECRET);
}

function callBot(path, body) {
  return fetch(`${config.BOT_URL}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-internal-secret': config.WEBHOOK_SECRET },
    body: JSON.stringify(body),
  });
}

module.exports = { isBotConfigured, callBot };
