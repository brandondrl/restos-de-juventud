// Reglas del estado compartido entre la web y el bot. Viven aquí, en el servidor, porque es lo único que ambos ven:
// lo que cada uno muestra puede tener segundos de retraso. Devuelven el motivo del rechazo, o null si se puede guardar.
const OVERLAP_TOLERANCE_MS = 5 * 60000; // relojes de teléfono desajustados y cortes seguidos

const CONFLICTS = {
  alreadyOpen: 'Ya tenías un corte abierto',
  alreadyClosed: 'Ese corte ya estaba cerrado',
  outageOpen: 'Hay un corte abierto: primero registra que volvió la luz',
  overlapsOpen: 'Ese horario se cruza con el corte que tienes abierto',
  overlapsSaved: 'Ya tienes un corte registrado en ese horario',
};

async function findOpenOutage(sql, userId) {
  const rows = await sql`SELECT outage_id, start_time FROM active_outage_v2 WHERE user_id = ${userId}`;
  return rows?.[0] || null;
}

async function overlapsSavedOutage(sql, userId, id, start, end) {
  const from = new Date(Date.parse(start) + OVERLAP_TOLERANCE_MS).toISOString();
  const to = new Date(+new Date(end) - OVERLAP_TOLERANCE_MS).toISOString();
  const rows = await sql`
    SELECT id FROM outages
    WHERE user_id = ${userId} AND id <> ${id} AND COALESCE(type, 'corte') = 'corte'
      AND start_time < ${to} AND end_time > ${from}
    LIMIT 1
  `;
  return Boolean(rows?.length);
}

// Abrir un corte: solo si no hay otro abierto ni uno ya guardado que terminara después.
async function findOpeningConflict(sql, userId, { id, start }, now = new Date()) {
  const open = await findOpenOutage(sql, userId);
  if (open) return open.outage_id === id ? null : CONFLICTS.alreadyOpen;
  return await overlapsSavedOutage(sql, userId, id, start, now) ? CONFLICTS.overlapsSaved : null;
}

// Guardar un corte completo o una fluctuación (nuevos o editados).
async function findSavingConflict(sql, userId, { id, start, end, type }, existing) {
  const keepsTimes = existing && +new Date(existing.start_time) === Date.parse(start) && +new Date(existing.end_time) === Date.parse(end);
  if (keepsTimes) return null; // cambiar solo el ánimo o la nota
  const open = await findOpenOutage(sql, userId);
  if (type === 'fluctuacion') return open && !existing ? CONFLICTS.outageOpen : null;
  if (end == null || (open && open.outage_id === id)) return null; // está terminando el corte abierto
  if (open && Date.parse(end) > +new Date(open.start_time) + OVERLAP_TOLERANCE_MS) return CONFLICTS.overlapsOpen;
  return await overlapsSavedOutage(sql, userId, id, start, end) ? CONFLICTS.overlapsSaved : null;
}

module.exports = { CONFLICTS, findOpenOutage, findOpeningConflict, findSavingConflict };
