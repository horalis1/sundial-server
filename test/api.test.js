import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.PGLITE_DIR = 'memory://';
delete process.env.DATABASE_URL;
const { createApp } = await import('../src/index.js');
const { flush } = await import('../src/cache.js');
const { many } = await import('../src/db.js');

let server;
let base;
let cookie = '';

async function call(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}/api${path}`, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const set = res.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

before(async () => {
  const { app } = await createApp();
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

test('full family flow: sign up, pair a PC, sync, request time, approve', async () => {
  let r = await call('/family');
  assert.equal(r.status, 401);

  r = await call('/auth/signup', { method: 'POST', body: { email: 'parent@example.com', password: 'correct horse' } });
  assert.equal(r.status, 200);

  r = await call('/children', { method: 'POST', body: { name: 'Ava', timezone: 'UTC' } });
  assert.equal(r.status, 200);
  const childId = r.data.id;
  assert.equal(r.data.status.limitMin != null || r.data.status.limitMin === null, true);

  r = await call(`/children/${childId}/schedule`, {
    method: 'PUT',
    body: { days: Array.from({ length: 7 }, () => ({ limit: 60, ranges: [['00:00', '24:00']] })) },
  });
  assert.equal(r.status, 200);

  r = await call('/settings/pin', { method: 'PUT', body: { pin: '123456' } });
  assert.equal(r.status, 200);

  r = await call(`/children/${childId}/pair`, { method: 'POST', body: {} });
  const { code } = r.data;
  assert.match(code, /^\d{6}$/);

  r = await call('/device/pair', { method: 'POST', body: { code, name: 'Ava-PC', version: '0.1.0' } });
  assert.equal(r.status, 200);
  const token = r.data.token;
  assert.equal(r.data.child.name, 'Ava');

  r = await call('/device/pair', { method: 'POST', body: { code } });
  assert.equal(r.status, 400, 'pairing codes are single use');

  const date = new Date().toISOString().slice(0, 10);
  r = await call('/device/sync', {
    method: 'POST', token,
    body: { date, now: Date.now(), tz: 'UTC', version: '0.1.0', usageDelta: { total: 3600, apps: { 'minecraft.exe': 1800 } }, newApps: [{ key: 'minecraft.exe', name: 'Minecraft' }] },
  });
  assert.equal(r.status, 200);
  assert.equal(r.data.usage.total, 3600);
  assert.equal(r.data.rules.schedule[0].limit, 60);
  assert.ok(r.data.pinHash.startsWith('pbkdf2$'));

  r = await call(`/children/${childId}/apps/minecraft.exe`, { method: 'PUT', body: { mode: 'limit', limit: 30 } });
  assert.equal(r.status, 200);

  r = await call(`/children/${childId}/apps`);
  assert.equal(r.data.apps[0].key, 'minecraft.exe');
  assert.equal(r.data.apps[0].status.blocked, true);

  r = await call('/device/requests', { method: 'POST', token, body: { kind: 'screen', minutes: 30, message: 'homework', date } });
  assert.equal(r.status, 200);
  const reqId = r.data.request.id;

  r = await call('/family');
  assert.equal(r.data.children[0].pending, 1);
  assert.equal(r.data.children[0].status.locked, true);

  r = await call(`/requests/${reqId}/approve`, { method: 'POST', body: { minutes: 15 } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.recentMinutes, [15]);

  r = await call('/device/sync', { method: 'POST', token, body: { date, now: Date.now(), usageDelta: { total: 0 } } });
  assert.equal(r.data.requests[0].status, 'approved');
  assert.equal(r.data.rules.extensions[0].minutes, 15);

  r = await call('/family');
  assert.equal(r.data.children[0].status.locked, false);
  assert.equal(r.data.children[0].devices[0].online, true);

  assert.equal((await many('select * from usage')).length, 0);
  await flush();
  const rows = await many('select app_key, seconds from usage order by app_key');
  assert.deepEqual(rows.map((x) => [x.app_key, x.seconds]), [['__total__', 3600], ['minecraft.exe', 1800]]);

  const dev = (await call('/devices')).data.devices[0];
  await call(`/devices/${dev.id}`, { method: 'DELETE' });
  r = await call('/device/sync', { method: 'POST', token, body: { date } });
  assert.equal(r.status, 401);
  assert.equal(r.data.removed, true);
});

test('non-JSON writes are rejected (CSRF guard)', async () => {
  const res = await fetch(`${base}/api/auth/logout`, { method: 'POST', body: 'x', headers: { 'Content-Type': 'text/plain' } });
  assert.equal(res.status, 415);
});

test('the last 3 different amounts given are remembered, newest first', async () => {
  const fam = await call('/family');
  const childId = fam.data.children[0].id;
  const give = async (minutes) => (await call(`/children/${childId}/extra`, { method: 'POST', body: { minutes } })).data.recentMinutes;
  assert.deepEqual(await give(45), [45, 15]);
  assert.deepEqual(await give(90), [90, 45, 15]);
  assert.deepEqual(await give(15), [15, 90, 45]);
  assert.deepEqual(await give(7), [7, 15, 90]);
  const me = await call('/me');
  assert.deepEqual(me.data.recentMinutes, [7, 15, 90]);
  const tooMuch = await call(`/children/${childId}/extra`, { method: 'POST', body: { minutes: 721 } });
  assert.equal(tooMuch.status, 400);
});

test('appearance settings are saved per parent', async () => {
  let me = await call('/me');
  assert.equal(me.data.theme, 'system');
  assert.equal(me.data.accent, '#2457C5');
  let r = await call('/settings/appearance', { method: 'PUT', body: { theme: 'dark', accent: '#d9480f' } });
  assert.equal(r.status, 200);
  me = await call('/me');
  assert.equal(me.data.theme, 'dark');
  assert.equal(me.data.accent, '#D9480F');
  r = await call('/settings/appearance', { method: 'PUT', body: { theme: 'neon', accent: '#123456' } });
  assert.equal(r.status, 400);
  r = await call('/settings/appearance', { method: 'PUT', body: { theme: 'light', accent: 'red' } });
  assert.equal(r.status, 400);
});

test('family summaries include 7 days of history and top apps', async () => {
  const fam = await call('/family');
  const child = fam.data.children[0];
  assert.equal(child.history.length, 7);
  assert.equal(child.history[6].date, child.today);
  assert.equal(child.history[6].usedSec, child.usage.total);
  assert.ok(child.history.every((d) => d.weekday >= 0 && d.weekday <= 6));
  assert.equal(child.topApps[0].key, 'minecraft.exe');
  assert.equal(child.topApps[0].name, 'Minecraft');
});
