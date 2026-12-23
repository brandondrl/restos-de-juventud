// Enrutador de /api/auth?action=…: una sola función serverless (límite de 12 en Vercel Hobby).
const { getSql, initDb } = require('./_db');
const { notFound, methodNotAllowed } = require('./_http');

const ACTIONS = {
  ...require('./_handlers/session'),
  ...require('./_handlers/telegram'),
  ...require('./_handlers/password'),
};

module.exports = async (req, res) => {
  const { action } = req.query;
  if (typeof action !== 'string' || !Object.hasOwn(ACTIONS, action)) return notFound(res, 'Acción no encontrada');
  const { method, run } = ACTIONS[action];
  if (method && req.method !== method) return methodNotAllowed(res);
  const sql = getSql();
  await initDb(sql);
  return run(req, res, sql);
};
