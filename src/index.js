import express from 'express';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { initDb, closeDb } from './db.js';
import { initAuth, authRoutes } from './auth.js';
import { flush, startFlushTimer } from './cache.js';
import { parentRoutes } from './routes/parent.js';
import { deviceRoutes } from './routes/device.js';
import { pushRoutes } from './routes/push.js';
import { startReportTimer } from './report.js';

const here = dirname(fileURLToPath(import.meta.url));
const sharedDir = dirname(createRequire(import.meta.url).resolve('@sundial/shared'));
const publicDir = join(here, '..', 'public');
const PORT = Number(process.env.PORT || 3000);

function requireJsonPosts(req, res, next) {
  if (req.method === 'POST' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Expected JSON.' });
  }
  next();
}

export async function createApp() {
  const dbKind = await initDb();
  await initAuth();

  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '2mb' }));
  app.use('/api', requireJsonPosts);

  const api = express.Router();
  authRoutes(api);
  deviceRoutes(api);
  parentRoutes(api);
  pushRoutes(api);
  api.use((req, res) => res.status(404).json({ error: 'Not found.' }));
  app.use('/api', api);

  app.get('/healthz', (req, res) => res.json({ ok: true, db: dbKind }));

  app.use('/icons', express.static(join(sharedDir, 'icons'), { maxAge: '7d' }));
  app.use('/logo', express.static(join(sharedDir, 'logo'), { maxAge: '7d' }));
  app.use('/shared', express.static(sharedDir, { maxAge: '1h', index: false }));
  app.use(express.static(publicDir, { maxAge: '1h' }));
  app.get(/^\/(?!api|icons|logo|shared).*/, (req, res) => res.sendFile(join(publicDir, 'index.html')));

  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong on the server.' : err.message });
  });

  return { app, dbKind };
}

const startedDirectly = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (startedDirectly) {
  const { app, dbKind } = await createApp();
  startFlushTimer();
  startReportTimer();
  const server = app.listen(PORT, () => console.log(`Sundial server listening on port ${PORT} (database: ${dbKind})`));
  const shutdown = async () => {
    server.close();
    try {
      await flush();
      await closeDb();
    } finally {
      process.exit(0);
    }
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
