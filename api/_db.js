const postgres = require('postgres');
const fs = require('fs');
const path = require('path');
const config = require('./_config');

const REUSE_SECONDS = 30;

let client = null;
let lastUsedAt = 0;

// Una conexión por instancia, reutilizada entre peticiones seguidas (abrir otra cuesta un saludo TCP + TLS).
// Vercel congela la instancia entre peticiones y la base puede cerrar la conexión mientras tanto:
// tras REUSE_SECONDS sin uso se abre una nueva en vez de arriesgarse a usar una muerta.
function getSql() {
  if (!config.DATABASE_URL) {
    console.error('[Config] DATABASE_URL no configurado');
    throw new Error('Error de configuración del servidor. Contacta con el administrador.');
  }
  const now = Date.now();
  if (client && now - lastUsedAt > REUSE_SECONDS * 1000) {
    client.end({ timeout: 5 }).catch(() => {});
    client = null;
  }
  lastUsedAt = now;
  if (!client) {
    client = postgres(config.DATABASE_URL, {
      max: 1,
      idle_timeout: REUSE_SECONDS,
      max_lifetime: 60,
      ssl: 'require',
      keep_alive: 60,
      prepare: false, // el pooler de Supabase en modo transacción (6543) no admite sentencias preparadas
    });
  }
  return client;
}

let initialization = null;

async function applyPendingMigrations(sql) {
  await sql`CREATE TABLE IF NOT EXISTS _migrations (
    name TEXT PRIMARY KEY,
    applied_at TEXT DEFAULT (NOW()::text)
  )`;

  const dir = path.join(__dirname, '..', 'migrations');
  if (!fs.existsSync(dir)) return;

  const applied = new Set((await sql`SELECT name FROM _migrations`).map(row => row.name));
  const pending = fs.readdirSync(dir)
    .filter(f => /^\d+.*\.sql$/.test(f) && !applied.has(f))
    .sort();

  for (const file of pending) {
    const statements = fs.readFileSync(path.join(dir, file), 'utf8').split(';').filter(s => s.trim());
    for (const stmt of statements) {
      await sql.unsafe(stmt);
    }
    await sql`INSERT INTO _migrations (name) VALUES (${file}) ON CONFLICT (name) DO NOTHING`;
    console.log(JSON.stringify({
      level: 'info',
      message: `Migration auto-applied at runtime: ${file}`,
      timestamp: new Date().toISOString(),
    }));
  }
}

// Una vez por instancia; si falla, la siguiente petición lo reintenta.
function initDb(sql) {
  if (!initialization) {
    initialization = applyPendingMigrations(sql).catch(error => {
      initialization = null;
      throw error;
    });
  }
  return initialization;
}

module.exports = { getSql, initDb };
