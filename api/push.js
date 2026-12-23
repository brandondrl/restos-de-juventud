const webpush = require('web-push');
const { getSql } = require('./_db');
const { requireAuth } = require('./_auth');
const { badRequest, methodNotAllowed, log } = require('./_http');
const { isInternalRequest } = require('./_security');
const { validatePushSubscription } = require('./_validation');

function initVapid() {
  const pub  = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  const subj = process.env.VAPID_SUBJECT || 'mailto:admin@restos-de-juventud.vercel.app';
  if (!pub || !priv) return false;
  webpush.setVapidDetails(subj, pub, priv);
  return true;
}

module.exports = async (req, res) => {
  const sql = getSql();

  if (req.method === 'POST' && isInternalRequest(req)) {
    if (!initVapid()) return res.status(500).json({ error: 'VAPID no configurado' });
    const { subscription, title, body } = req.body || {};
    const error = validatePushSubscription(subscription); // también las guardadas antes de esta regla
    if (error) return badRequest(res, error);
    try {
      await webpush.sendNotification(subscription, JSON.stringify({ title, body }));
      return res.json({ ok: true });
    } catch (err) {
      if (err.statusCode === 410 || err.statusCode === 404) {
        await sql`UPDATE users SET push_subscription = NULL WHERE push_subscription = ${JSON.stringify(subscription)}`;
      }
      log('warn', 'push.send_failed', { status: err.statusCode, error: err.message });
      return res.status(err.statusCode || 500).json({ error: 'No se pudo enviar la notificación' });
    }
  }

  if (req.method === 'POST') {
    const user = await requireAuth(req, res);
    if (!user) return;
    const { subscription } = req.body || {};
    const error = validatePushSubscription(subscription);
    if (error) return badRequest(res, error);
    await sql`UPDATE users SET push_subscription = ${JSON.stringify(subscription)} WHERE id = ${user.id}`;
    return res.json({ ok: true });
  }

  if (req.method === 'DELETE') {
    const user = await requireAuth(req, res);
    if (!user) return;
    await sql`UPDATE users SET push_subscription = NULL WHERE id = ${user.id}`;
    return res.json({ ok: true });
  }

  methodNotAllowed(res);
};
