// Cortes de los vecinos, sin identificar a nadie: agrupados por corte, sin usuario y con la hora redondeada.
const MINUTE = 60000;
const HISTORY_DAYS = 7;
const CIRCUIT_DAYS = 45;          // historia que se compara para saber quién comparte circuito
const MIN_MINUTES = 5;            // los microcortes no ayudan a recordar un corte olvidado
const SAME_START_MINUTES = 30;
const SAME_END_MINUTES = 45;
const ROUND_MINUTES = 5;
const MIN_SHARED_OUTAGES = 4;
const SAME_CIRCUIT_SHARE = 0.8;

const near = (a, b, minutes) => Math.abs(a - b) <= minutes * MINUTE;
const roundTime = time => new Date(Math.round(time / (ROUND_MINUTES * MINUTE)) * ROUND_MINUTES * MINUTE).toISOString();
const median = values => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];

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

function groupByOutage(intervals) {
  const groups = [];
  intervals.forEach(interval => {
    const group = groups.find(g => near(g[0].start, interval.start, SAME_START_MINUTES) && near(g[0].end, interval.end, SAME_END_MINUTES));
    if (group) group.push(interval); else groups.push([interval]);
  });
  return groups;
}

function buildNeighborHistory(rows, userId, since) {
  const intervals = rows.map(toInterval)
    .filter(o => o.end - o.start >= MIN_MINUTES * MINUTE)
    .sort((a, b) => a.start - b.start);
  const mine = intervals.filter(o => o.userId === userId);
  const others = intervals.filter(o => o.userId !== userId);
  const sameCircuit = new Set([...new Set(others.map(o => o.userId))]
    .filter(id => sharesCircuit(mine, others.filter(o => o.userId === id))));
  return groupByOutage(others.filter(o => o.end >= +since))
    .map(group => ({
      start: roundTime(median(group.map(o => o.start))),
      end: roundTime(median(group.map(o => o.end))),
      zones: [...new Set(group.map(o => o.zone).filter(Boolean))].sort(),
      neighbors: new Set(group.map(o => o.userId)).size,
      same_circuit: group.some(o => sameCircuit.has(o.userId)),
    }))
    .sort((a, b) => b.start.localeCompare(a.start));
}

module.exports = { HISTORY_DAYS, CIRCUIT_DAYS, buildNeighborHistory };
