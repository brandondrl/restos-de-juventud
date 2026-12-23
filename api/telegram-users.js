const { getSql } = require('./_db');
const { isInternalRequest } = require('./_security');
const { forbidden } = require('./_http');

module.exports = async (req, res) => {
  if (!isInternalRequest(req)) return forbidden(res);
  const sql = getSql();
  const rows = await sql`
    SELECT id, telegram_chat_id, push_subscription
    FROM users
    WHERE telegram_chat_id IS NOT NULL
  `;
  res.json(rows);
};
