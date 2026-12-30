import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/server.js';
import { createDatabase } from '../src/db/repo.js';

const PASS = 'correct horse battery';

describe('passphrase lock (src/lib/gate.js)', () => {
  let db;
  let app;
  const unlock = (target, passphrase) =>
    request(target).post('/unlock').type('form').send({ passphrase });

  beforeAll(async () => {
    db = await createDatabase(':memory:');
    app = await createApp(db, { passphrase: PASS });
  });

  it('sends every page to the unlock screen until the passphrase is given', async () => {
    for (const path of ['/', '/trips', '/receipts', '/inventory', '/history']) {
      const res = await request(app).get(path);
      expect(res.status, path).toBe(302);
      expect(res.headers.location, path).toBe('/unlock');
    }
    const page = await request(app).get('/unlock');
    expect(page.status).toBe(200);
    expect(page.text).toContain('type="password"');
  });

  it('refuses writes while locked, and changes nothing', async () => {
    const before = (await db.listTrips()).length;
    const res = await request(app).post('/trips').type('form').send({ name: 'Intruder' });
    expect(res.status).toBe(401);
    expect((await db.listTrips()).length).toBe(before);
  });

  it('tells htmx to go to the unlock screen instead of swapping a fragment', async () => {
    const res = await request(app).get('/trips').set('HX-Request', 'true');
    expect(res.status).toBe(401);
    expect(res.headers['hx-redirect']).toBe('/unlock');
  });

  it('rejects a wrong or malformed passphrase without setting a cookie', async () => {
    for (const bad of ['nope', '', ['a', 'b']]) {
      const res = await unlock(app, bad);
      expect(res.status).toBe(401);
      expect(res.headers['set-cookie']).toBeUndefined();
    }
  });

  it('remembers the phone after the right passphrase', async () => {
    const ok = await unlock(app, PASS);
    expect(ok.status).toBe(302);
    expect(ok.headers.location).toBe('/');
    const [cookie] = ok.headers['set-cookie'];
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).not.toContain(PASS);
    const home = await request(app).get('/').set('Cookie', cookie.split(';')[0]);
    expect(home.status).toBe(200);
  });

  it('marks the cookie Secure behind an https proxy', async () => {
    const res = await request(app)
      .post('/unlock')
      .set('X-Forwarded-Proto', 'https')
      .type('form')
      .send({ passphrase: PASS });
    expect(res.headers['set-cookie'][0]).toMatch(/Secure/i);
  });

  it('ignores a made-up cookie, and forgets phones when the passphrase changes', async () => {
    const forged = await request(app).get('/').set('Cookie', 'ghrub_key=deadbeef');
    expect(forged.status).toBe(302);
    const cookie = (await unlock(app, PASS)).headers['set-cookie'][0].split(';')[0];
    const changed = await createApp(db, { passphrase: 'a new one' });
    expect((await request(changed).get('/').set('Cookie', cookie)).status).toBe(302);
  });

  it('keeps the health check and app shell open', async () => {
    for (const path of ['/healthz', '/sw.js', '/manifest.webmanifest', '/static/css/app.css']) {
      expect((await request(app).get(path)).status, path).toBe(200);
    }
  });

  it('stops guessing after 20 wrong tries, but keeps remembered phones working', async () => {
    const fresh = await createApp(db, { passphrase: PASS });
    const cookie = (await unlock(fresh, PASS)).headers['set-cookie'][0].split(';')[0];
    for (let i = 0; i < 20; i++) await unlock(fresh, `guess ${i}`);
    expect((await unlock(fresh, PASS)).status).toBe(429);
    expect((await request(fresh).get('/').set('Cookie', cookie)).status).toBe(200);
  });

  it('stays closed in production when no passphrase is set', async () => {
    const unset = await createApp(db, { passphrase: '', production: true });
    const res = await request(unset).get('/trips');
    expect(res.status).toBe(503);
    expect(res.text).toContain('GHRUB_PASSPHRASE');
    expect((await request(unset).get('/healthz')).status).toBe(200);
  });

  it('is off for local development when no passphrase is set', async () => {
    const local = await createApp(db, { passphrase: '', production: false });
    expect((await request(local).get('/')).status).toBe(200);
  });
});
