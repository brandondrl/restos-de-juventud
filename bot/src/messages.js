// Textos fijos del bot. Los del pronóstico salen de public/engine/text.js (los mismos de la web).

const { MOOD_OPTIONS } = require('../../public/engine/moods.js');

// El número que se responde es el puesto en la lista, no el valor que se guarda.
const moodLabel = ({ emoji, label }) => `${emoji} ${label}`;
const MOOD_PROMPT = `¿Cómo te quedaste con este corte?

${MOOD_OPTIONS.map((mood, i) => `${i + 1}️⃣ ${moodLabel(mood)}`).join('\n')}

_Responde con un número del 1 al ${MOOD_OPTIONS.length}. Sin esto no se cierra el registro._`;

const MOOD_MAP = Object.fromEntries(MOOD_OPTIONS.map((mood, i) => [String(i + 1), mood.value]));
const MOOD_LABELS = Object.fromEntries(MOOD_OPTIONS.map(mood => [mood.value, moodLabel(mood)]));

const REMINDERS = [
  {
    minutes: 120,
    messages: [
      (d) => `⚡ Llevas *${d}* sin luz. Busca cotufas, va pa' rato.`,
      (d) => `⚡ *${d}* sin luz. Momento perfecto para cargar el teléfono... ah no, espera.`,
      (d) => `⚡ Vas *${d}* a oscuras. ¿Ya chequeaste si el freezer sobrevive?`,
      (d) => `⚡ *${d}* sin luz. Nivel de paciencia: ""todavía aceptable""(que jode).`,
    ],
  },
  {
    minutes: 240,
    messages: [
      (d) => `🕯️ *${d}* sin luz. Ya esto es una odisea. Acomodaste el pasaporte?`,
      (d) => `🕯️ *${d}* en la penumbra. Las velas ya tienen nombre propio.`,
      (d) => `🕯️ Llevas *${d}*. El calor ya pidió la visa pa' irse.`,
      (d) => `🕯️ *${d}* sin luz y contando. ¿El plan era dormir temprano o qué?`,
    ],
  },
  {
    minutes: 300,
    messages: [
      (d) => `😤 *${d}* sin luz... ¿y el operador? Respira, ya debe faltar poco (aja xD).`,
      (d) => `😤 *${d}* y ni una señal del operador. La esperanza es lo último que se pierde.`,
      (d) => `😤 *${d}* sin luz. Ya hasta el hielo de la nevera levantó bandera blanca.`,
      (d) => `😤 *${d}* sin luz. El silencio del operador ya es un arte.`,
    ],
  },
  {
    minutes: 360,
    messages: [
      (d) => `💀 *${d}* SIN LUZ. Vergación nada que vuelve. Racionamiento o aguebamiento? ni modo...`,
      (d) => `💀 *${d}* A OSCURAS. Esto ya no es corte, es estilo de vida.`,
      (d) => `💀 *${d}* sin luz. Hasta las velas ya están cansadas.`,
      (d) => `💀 *${d}* SIN LUZ. Ya puedes ponerle nombre a los mosquitos.`,
    ],
  },
];

const STRINGS = {
  welcome: `⚡ *Restos de Juventud Bot*\n\n¿Sin luz otra vez? Este bot te ayuda a registrar cortes sin abrir la app.\n\n*Para vincularte:*\n1. Entra a la app web\n2. Abre tu perfil\n3. Toca *Vincular Telegram*\n4. Usa el botón o manda el código aquí con /start CÓDIGO\n\n_Si no tienes cuenta, regístrate primero en la app._`,
  linked: (u) => `✅ Cuenta *@${u}* vinculada.\n\nYa puedes usar los comandos. Manda /ayuda para verlos.`,
  invalidToken: `❌ Código inválido o expirado.\n\nGenera uno nuevo desde tu perfil en la app.`,
  notLinked: `🔗 Tu cuenta no está vinculada.\n\nEntra a la app, abre tu perfil y toca *Vincular Telegram* para obtener un código de acceso.`,
  outageStarted: (t, back, summary) => `⚡ Corte registrado a *${t}*${back}\n\n${summary}\nUsa /volvio cuando regrese la luz.`,
  outageAlreadyActive: (t) => `⚠️ Ya tienes un corte activo desde *${t}*\n\nUsa /volvio cuando regrese la luz.`,
  askMood: MOOD_PROMPT,
  outageEnded: (d, mood, summary) => `💡 Luz de vuelta. Duración: *${d}*\nEstado: ${MOOD_LABELS[mood]}\n\n${summary}`,
  moodInvalid: `Responde solo con un número del 1 al 5.`,
  moodStale: `ℹ️ Ese corte ya estaba cerrado, no hice cambios.`,
  noActiveOutage: `ℹ️ No hay corte activo registrado.\n\nUsa /corte si se fue la luz.`,
  statusOff: `💡 Con luz`,
  fluctuationSaved: (t) => `🔌 Fluctuación registrada a *${t}*`,
  fluctuationDuringOutage: `⚠️ No puedes registrar una fluctuación con un corte activo.`,
  error: `❌ Error. Intenta de nuevo.`,
  duplicate: `⏳ Ya registré esa acción. Espera un momento.`,
  disconnected: (summary) => `🔌 Cuenta desvinculada.\n\n${summary}\n\nHasta la próxima apagón 👋`,
  groupOnly: `Por seguridad, eso solo por privado 👉`,
  noData: `ℹ️ Anota unos cortes más y te decimos a qué hora se iría.`,
  unknown: `Comando no reconocido.\n\nUsa /ayuda para ver los comandos disponibles.`,
  unauthorized: `🔑 Sesión expirada. Usa /renovar para renovarla o /desconectar y vuelve a vincular desde la app.`,
  renewOk: `✅ Sesión renovada. Tus tokens estarán vigentes por un año más.`,
  renewFail: `❌ No se pudo renovar la sesión. Usa /desconectar y vuelve a vincular desde la app.`,
  help: `⚡ *Comandos disponibles*\n\n/corte — Se fue la luz\n/volvio — Volvió la luz\n/fluctuacion — Bajón o pico rápido\n/estado — Ver estado actual\n/hoy — Resumen del día\n/semana — Resumen de esta semana\n/mes — Resumen de este mes\n/probabilidad — A qué hora se iría hoy\n/manana — A qué hora se iría mañana\n/resetpass — Cambiar contraseña\n/ayuda — Esta lista\n/desconectar — Desvincular cuenta`,
};

// Markdown de Telegram: un "_" suelto (p. ej. en un usuario) hace que rechace el mensaje completo.
function escapeMarkdown(value) {
  return String(value).replace(/([_*`[])/g, '\\$1');
}

module.exports = { MOOD_MAP, MOOD_LABELS, REMINDERS, STRINGS, escapeMarkdown };
