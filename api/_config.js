// Se leen al usarse, no al cargar el módulo.
const config = {
  get DATABASE_URL()   { return process.env.DATABASE_URL; },
  get JWT_SECRET()     { return process.env.JWT_SECRET; },
  get ADMIN_SECRET()   { return process.env.ADMIN_SECRET; },
  get VERCEL_ENV()     { return process.env.VERCEL_ENV; },
  get BOT_URL()        { return process.env.BOT_URL; },
  get WEBHOOK_SECRET() { return process.env.WEBHOOK_SECRET; },
};

module.exports = config;
