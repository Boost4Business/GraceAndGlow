import { createApp } from './app.js';

const port = Number(process.env.PORT || 3000);
const app = createApp({
  dataDir: process.env.DATA_DIR || './data',
  wachtwoord: process.env.ADMIN_PASSWORD,
  cookieSecure: process.env.COOKIE_SECURE === 'true',
  backupDir: process.env.BACKUP_DIR || undefined,
});
if (process.env.TRUST_PROXY === 'true') app.set('trust proxy', 1);

const server = app.listen(port, () => console.log(`App draait op http://localhost:${port}`));
const stop = () => server.close(() => { app.locals.db.close(); process.exit(0); });
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
