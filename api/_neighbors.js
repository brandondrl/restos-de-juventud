// Cortes terminados de los vecinos, con sus horas exactas y sin decir de quién son (igual que Comunidad).
const MINUTE = 60000;
const HISTORY_DAYS = 7;
const CIRCUIT_DAYS = 45;          // historia que se compara para saber quién comparte circuito
const MIN_MINUTES = 5;            // los microcortes no ayudan a recordar un corte olvidado
const SAME_START_MINUTES = 30;
const MIN_SHARED_OUTAGES = 4;
const SAME_CIRCUIT_SHARE = 0.8;

const near = (a, b, minutes) => Math.abs(a - b) <= minutes * MINUTE;

// La hora y el minuto exactos, como se ven en pantalla. Los segundos delatarían a quien aparece en "Sin luz ahora".
const toMinute = time => new Date(Math.floor(+new Date(time) / MINUTE) * MINUTE).toISOString();

function toInterval(row) {
  return { userId: row.user_id, zone: row.zone || '', start: +new Date(row.start_time), end: +new Date(row.end_time) };
}

// ¿Se les va la luz a la vez? Solo mira el tiempo en que ambos registraban.
function sharesCircuit(mine, theirs) {
  if (!mine.length || !theirs.length) return false;
  const from = Math.max(mine[0].start, theirs[0].start) - SAME_START_MINUTES * MINUTE;
  const to = Math.min(mine[mine.length - 1].start, theirs[theirs.length - 1].start) + SAME_START_MINUTES * MINUTE;
  const within = list => list.filter(o => o.start >= from && o.start <= to);
  const a = within(mine);
  const b = within(theirs);
  const possible = Math.min(a.length, b.length);
  if (possible < MIN_SHARED_OUTAGES) return false;
  const together = a.filter(o => b.some(other => near(o.start, other.start, SAME_START_MINUTES))).length;
  return together / possible >= SAME_CIRCUIT_SHARE;
}

function buildNeighborHistory(rows, userId, since) {
  const intervals = rows.map(toInterval)
    .filter(o => o.end - o.start >= MIN_MINUTES * MINUTE)
    .sort((a, b) => a.start - b.start);
  const mine = intervals.filter(o => o.userId === userId);
  const others = intervals.filter(o => o.userId !== userId);
  const sameCircuit = new Set([...new Set(others.map(o => o.userId))]
    .filter(id => sharesCircuit(mine, others.filter(o => o.userId === id))));
  return others.filter(o => o.end >= +since)
    .map(o => ({
      start: toMinute(o.start),
      end: toMinute(o.end),
      zone: o.zone,
      same_circuit: sameCircuit.has(o.userId),
    }))
    .sort((a, b) => b.start.localeCompare(a.start));
}

module.exports = { HISTORY_DAYS, CIRCUIT_DAYS, buildNeighborHistory, toMinute };
