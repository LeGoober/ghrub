import express from 'express';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { createDatabase } from './db/repo.js';
import { passphraseGate } from './lib/gate.js';
import { tripsRouter } from './routes/trips.js';
import { historyRouter } from './routes/history.js';
import { storesRouter } from './routes/stores.js';
import { kitchenRouter } from './routes/kitchen.js';
import { receiptsRouter } from './routes/receipts.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/**
 * Build the Express app. Exported so tests can mount it without binding a port.
 * DB access goes exclusively through the repository (docs/05 hard rule).
 *
 * Async since the Neon migration — connecting is now I/O, so the default
 * throwaway database has to be awaited rather than constructed inline.
 *
 * @param {object} [db] repository; defaults to a throwaway in-memory DB for tests.
 * @param {{passphrase?: string, production?: boolean}} [lock] see lib/gate.js.
 */
export async function createApp(db, lock = {}) {
  const database = db ?? (await createDatabase(':memory:'));
  const app = express();
  app.set('trust proxy', 1); // Render ends https in front of us; the cookie needs to know

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());
  app.use('/static', express.static(path.join(__dirname, '..', 'public')));

  // The receipt reader's engine, served by ghrub itself so scanning needs no
  // CDN or third party: Tesseract (WASM OCR), its English model, and jsQR.
  // Versions are pinned in package-lock, so the files are safe to cache hard.
  const modules = path.join(__dirname, '..', 'node_modules');
  const vendor = (dir) => express.static(path.join(modules, dir), { maxAge: '30d' });
  app.use('/static/vendor/tesseract', vendor('tesseract.js/dist'));
  app.use('/static/vendor/tesseract-core', vendor('tesseract.js-core'));
  app.use('/static/vendor/tesseract-lang', vendor('@tesseract.js-data/eng/4.0.0_best_int'));
  app.use('/static/vendor/jsqr', vendor('jsqr/dist'));
  app.use('/static/vendor/htmx', vendor('htmx.org/dist'));
  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, 'views'));

  // The bottom tab bar highlights the section you are in, and a partial has no
  // access to the request — so the path is published to every render.
  app.use((req, res, next) => {
    res.locals.currentPath = req.path;
    next();
  });

  // Render health check — must not depend on the DB.
  app.get('/healthz', (_req, res) => res.status(200).json({ ok: true, app: 'ghrub' }));

  // PWA (M5). Both are served from the root on purpose: a service worker can
  // only control the paths below its own URL, so one mounted at /static/sw.js
  // could never intercept the pages it exists for.
  const publicDir = path.join(__dirname, '..', 'public');
  app.get('/sw.js', (_req, res) => res.sendFile(path.join(publicDir, 'sw.js')));
  app.get('/manifest.webmanifest', (_req, res) =>
    res.sendFile(path.join(publicDir, 'manifest.webmanifest'))
  );

  // Everything below holds personal data, so it sits behind the passphrase.
  app.use(passphraseGate(lock));

  app.use('/', historyRouter(database));
  app.use('/', storesRouter(database));
  app.use('/', kitchenRouter(database));
  app.use('/', receiptsRouter(database));
  app.use('/', tripsRouter(database));

  // Anything unmatched is a real 404 rather than Express's default HTML stub.
  app.use((_req, res) => {
    res.status(404).render('error-page', {
      title: 'Not found',
      status: 404,
      message: 'That page does not exist. It may have been a trip you have since deleted.',
    });
  });

  // Last line of defence: a rendering or DB failure shows a human page, never
  // a stack trace (docs/06 — "don't throw HTML 500s at the user").
  app.use((err, _req, res, _next) => {
    console.error('unhandled error:', err);
    res.status(500).render('error-page', {
      title: 'Something broke',
      status: 500,
      message: 'ghrub hit an unexpected error. Your list is safe — try that again.',
    });
  });

  return app;
}

// Start only when run directly (not when imported by a test).
const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  // Connects to DATABASE_URL (Neon in production) and migrates on boot if needed.
  const db = await createDatabase();
  const app = await createApp(db, {
    passphrase: process.env.GHRUB_PASSPHRASE,
    production: process.env.NODE_ENV === 'production',
  });
  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`ghrub listening on http://localhost:${port}`);
  });
}
