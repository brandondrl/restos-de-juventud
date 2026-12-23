const { getSql } = require('./_db');
const { requireAuth } = require('./_auth');
const { getTodayStartISO, getDaysAgoUTC } = require('./_timezone');
const { HISTORY_DAYS, CIRCUIT_DAYS, buildNeighborHistory, toMinute } = require('./_neighbors');

// Cortes recientes de los perfiles públicos de mi ciudad, para recordar uno que olvidé anotar.
async function neighborHistory(sql, userId) {
  const [me] = await sql`SELECT city FROM users WHERE id = ${userId}`;
  if (!me?.city) return { city: '', days: HISTORY_DAYS, outages: [] };
  const rows = await sql`
    SELECT o.user_id, u.zone, o.start_time, o.end_time
    FROM outages o
    JOIN users u ON u.id = o.user_id
    WHERE o.type = 'corte'
      AND o.end_time IS NOT NULL
      AND o.start_time >= ${getDaysAgoUTC(CIRCUIT_DAYS).toISOString()}
      AND (o.user_id = ${userId} OR (u.is_public = true AND u.city = ${me.city}))
  `;
  return { city: me.city, days: HISTORY_DAYS, outages: buildNeighborHistory(rows, userId, getDaysAgoUTC(HISTORY_DAYS)) };
}

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).end();
  const user = await requireAuth(req, res);
  if (!user) return;
  const sql = getSql();

  if (req.query?.view === 'history') return res.json(await neighborHistory(sql, user.id));

  const todayISO = getTodayStartISO();

  const active = await sql`
    SELECT u.username, u.city, u.zone, a.start_time
    FROM active_outage_v2 a
    JOIN users u ON u.id = a.user_id
    WHERE u.is_public = true
    ORDER BY a.start_time ASC
  `;

  const todayOutages = await sql`
    SELECT
      u.city,
      COALESCE(NULLIF(u.zone,''), 'Sin zona') AS zone,
      o.start_time,
      o.end_time
    FROM outages o
    JOIN users u ON u.id = o.user_id
    WHERE u.is_public = true
      AND o.type = 'corte'
      AND o.start_time >= ${todayISO}
      AND o.end_time IS NOT NULL
    ORDER BY u.city, u.zone, o.start_time ASC
  `;

  const cityUsers = await sql`
    SELECT city, COUNT(*)::int AS total FROM users
    WHERE is_public = true AND city != ''
    GROUP BY city ORDER BY total DESC
  `;

  const totals = await sql`
    SELECT COUNT(DISTINCT u.id)::int AS total_users, COUNT(DISTINCT a.user_id)::int AS active_now
    FROM users u
    LEFT JOIN active_outage_v2 a ON a.user_id = u.id
    WHERE u.is_public = true
  `;

  res.json({
    active: active.map(row => ({ ...row, start_time: toMinute(row.start_time) })),
    todayOutages: todayOutages.map(({ city, zone, start_time, end_time }) => ({ city, zone, start_time: toMinute(start_time), end_time: toMinute(end_time) })),
    cityUsers,
    totals: totals[0],
  });
};