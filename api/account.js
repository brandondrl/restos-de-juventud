const { getSql } = require('./_db');
const { requireAuth, clearCookie } = require('./_auth');
const { methodNotAllowed, log } = require('./_http');
const { isBotConfigured, callBot } = require('./_bot');

module.exports = async (req, res) => {
  if (req.method !== 'DELETE') return methodNotAllowed(res);
  const user = await requireAuth(req, res);
  if (!user) return;
  const sql = getSql();

  const [row] = await sql`SELECT telegram_chat_id FROM users WHERE id = ${user.id}`;

  await sql`DELETE FROM active_outage_v2 WHERE user_id = ${user.id}`;
  await sql`DELETE FROM outages WHERE user_id = ${user.id}`;
  await sql`DELETE FROM users WHERE id = ${user.id}`;

  if (row?.telegram_chat_id && isBotConfigured()) {
    try {
      await callBot('/invalidate', { chat_id: row.telegram_chat_id });
    } catch (err) {
      log('warn', 'account.invalidate_bot_failed', { userId: user.id, error: err.message });
    }
  }

  clearCookie(res);
  res.json({ ok: true });
};
