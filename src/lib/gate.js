import crypto from 'node:crypto';
import express from 'express';

/**
 * One passphrase in front of the whole app (GHRUB_PASSPHRASE).
 *
 * ghrub has one user, so there are no accounts: the right passphrase leaves a
 * cookie that keeps the phone unlocked for a year. The cookie is an HMAC keyed
 * by the passphrase, so nothing is stored on the server, the passphrase never
 * reaches the browser, and changing it locks every phone again.
 *
 * With no passphrase set the lock is off for local development, but in
 * production the app stays closed: a forgotten setting must not publish the
 * grocery history.
 */
const COOKIE = 'ghrub_key';
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_WRONG = 20;

const hmac = (key, text) => crypto.createHmac('sha256', key).update(text).digest('hex');

/** Constant-time comparison of two strings of any length. */
function same(a, b) {
  const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(digest(a), digest(b));
}

function readCookie(req) {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === COOKIE) return value.join('=');
  }
  return '';
}

export function passphraseGate({ passphrase = '', production = false } = {}) {
  const router = express.Router();

  if (!passphrase) {
    if (production) {
      router.use((_req, res) =>
        res.status(503).render('unlock', { title: 'ghrub is locked', mode: 'unset', error: null })
      );
    }
    return router;
  }

  const key = hmac(passphrase, 'ghrub-unlocked-v1');
  // Counted across everyone, not per address: there is one user, and addresses
  // behind Render's proxy can't be trusted. Unlocked phones are not affected.
  let wrong = 0;
  let windowEnds = 0;

  const screen = (res, status, error = null) =>
    res.status(status).render('unlock', { title: 'Unlock ghrub', mode: 'ask', error });

  router.get('/unlock', (_req, res) => screen(res, 200));

  router.post('/unlock', (req, res) => {
    if (Date.now() > windowEnds) {
      wrong = 0;
      windowEnds = Date.now() + WINDOW_MS;
    }
    if (wrong >= MAX_WRONG) {
      return screen(res, 429, 'Too many wrong tries. Wait 15 minutes, then try again.');
    }
    const given = req.body?.passphrase;
    if (typeof given !== 'string' || !same(given, passphrase)) {
      wrong += 1;
      return screen(res, 401, 'That passphrase is not right.');
    }
    res.cookie(COOKIE, key, {
      httpOnly: true,
      sameSite: 'lax',
      secure: req.secure,
      maxAge: YEAR_MS,
    });
    return res.redirect('/');
  });

  router.use((req, res, next) => {
    if (same(readCookie(req), key)) return next();
    // htmx would swap the unlock page into the middle of a list, so it is told
    // to leave the page instead.
    if (req.get('HX-Request')) return res.status(401).set('HX-Redirect', '/unlock').end();
    if (req.method !== 'GET') return screen(res, 401);
    return res.redirect('/unlock');
  });

  return router;
}
