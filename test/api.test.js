import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import http from 'node:http';
import { findUnlockCode } from '@sundial/shared/unlock-code.js';

process.env.PGLITE_DIR = 'memory://';
process.env.SUNDIAL_ALLOW_LOCAL_PUSH = '1';
delete process.env.DATABASE_URL;
const { createApp } = await import('../src/index.js');
const { flush } = await import('../src/cache.js');
const { many } = await import('../src/db.js');
const { mondayOf, sendDueReports, shiftDate } = await import('../src/report.js');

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

async function pairNewDevice(childId, name) {
  const { data } = await call(`/children/${childId}/pair`, { method: 'POST', body: {} });
  const paired = await call('/device/pair', { method: 'POST', body: { code: data.code, name, version: '0.2.2' } });
  return paired.data.token;
}

test('one-time unlock codes: made on the website, checked on the PC, used once', async () => {
  const childId = (await call('/family')).data.children[0].id;
  let r = await call(`/children/${childId}/codes`, { method: 'POST', body: { minutes: 25 } });
  assert.equal(r.status, 400);

  r = await call(`/children/${childId}/codes`, { method: 'POST', body: { minutes: 30 } });
  assert.equal(r.status, 200);
  const { date, code } = r.data;
  assert.match(code.code, /^\d{4} \d{4}$/);
  assert.equal(code.usedAt, null);

  const token = await pairNewDevice(childId, 'Code-PC');
  let sync = await call('/device/sync', { method: 'POST', token, body: { date } });
  assert.match(sync.data.unlockSecret, /^[0-9a-f]{64}$/);
  assert.deepEqual(findUnlockCode(sync.data.unlockSecret, date, code.code), { seq: code.seq, minutes: 30 });
  assert.ok(!sync.data.usedCodes.includes(`${date}:${code.seq}`));

  const second = await call(`/children/${childId}/codes`, { method: 'POST', body: { minutes: 60 } });
  assert.equal(second.data.code.seq, code.seq + 1);
  assert.notEqual(second.data.code.code, code.code);

  sync = await call('/device/sync', { method: 'POST', token, body: { date, codeUses: [{ date, seq: code.seq, at: Date.now() }] } });
  assert.ok(sync.data.usedCodes.includes(`${date}:${code.seq}`));
  assert.ok(!sync.data.usedCodes.includes(`${date}:${second.data.code.seq}`));

  const list = await call(`/children/${childId}/codes`);
  const used = list.data.codes.find((c) => c.seq === code.seq);
  assert.ok(used.usedAt);
  assert.equal(used.usedDevice, 'Code-PC');
  assert.equal(list.data.codes.find((c) => c.seq === second.data.code.seq).usedAt, null);
});

test('push: subscriptions are checked, requests notify the parent, gone endpoints are removed', async () => {
  const received = [];
  const pushService = http.createServer((req, res) => {
    let size = 0;
    req.on('data', (chunk) => { size += chunk.length; });
    req.on('end', () => {
      received.push({ path: req.url, headers: req.headers, size });
      res.writeHead(req.url.includes('gone') ? 410 : 201).end();
    });
  });
  await new Promise((resolve) => { pushService.listen(0, '127.0.0.1', resolve); });
  const port = pushService.address().port;
  const keys = () => ({ p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') });

  try {
    let r = await call('/push');
    assert.equal(r.status, 200);
    assert.ok(r.data.publicKey.length > 40);
    assert.deepEqual(r.data.devices, []);

    r = await call('/push/subscribe', { method: 'POST', body: { subscription: { endpoint: 'https://evil.example.com/x', keys: keys() } } });
    assert.equal(r.status, 400);
    r = await call('/push/subscribe', { method: 'POST', body: { subscription: { endpoint: 'http://10.0.0.5/x', keys: keys() } } });
    assert.equal(r.status, 400);

    for (const name of ['phone', 'gone']) {
      r = await call('/push/subscribe', { method: 'POST', body: { label: name, subscription: { endpoint: `http://127.0.0.1:${port}/${name}`, keys: keys() } } });
      assert.equal(r.status, 200);
    }
    assert.equal((await call('/push')).data.devices.length, 2);

    const childId = (await call('/family')).data.children[0].id;
    const token = await pairNewDevice(childId, 'Push-PC');
    r = await call('/device/requests', { method: 'POST', token, body: { kind: 'screen', minutes: 30, message: 'Homework' } });
    assert.equal(r.status, 200);

    for (let i = 0; i < 50 && received.length < 2; i++) await new Promise((resolve) => { setTimeout(resolve, 100); });
    const phone = received.find((p) => p.path === '/phone');
    assert.ok(phone, 'the phone got no push');
    assert.match(phone.headers.authorization, /^vapid t=/);
    assert.equal(phone.headers['content-encoding'], 'aes128gcm');
    assert.equal(phone.headers.urgency, 'high');
    assert.ok(phone.size > 0);

    for (let i = 0; i < 50 && (await call('/push')).data.devices.length > 1; i++) await new Promise((resolve) => { setTimeout(resolve, 100); });
    assert.deepEqual((await call('/push')).data.devices.map((d) => d.label), ['phone']);

    r = await call('/push/test', { method: 'POST', body: {} });
    assert.equal(r.data.sent, 1);

    r = await call('/push/unsubscribe', { method: 'POST', body: { endpoint: `http://127.0.0.1:${port}/phone` } });
    assert.equal(r.status, 200);
    r = await call('/push/test', { method: 'POST', body: {} });
    assert.equal(r.status, 400);
  } finally {
    pushService.close();
  }
});

test('weeks start on Monday', () => {
  assert.equal(mondayOf('2026-11-29'), '2026-11-23');
  assert.equal(mondayOf('2026-11-23'), '2026-11-23');
  assert.equal(mondayOf('2026-11-24'), '2026-11-23');
  assert.equal(shiftDate('2026-12-31', 1), '2027-01-01');
});

test('the weekly report adds up each child’s week', async () => {
  let r = await call('/report');
  assert.equal(r.status, 200);
  assert.equal(r.data.isCurrent, true);
  assert.equal(r.data.nextWeek, null);
  assert.equal(r.data.weekEnd, shiftDate(r.data.weekStart, 6));
  const ava = r.data.children.find((c) => c.name === 'Ava');
  assert.equal(ava.days.length, 7);
  assert.equal(ava.days[0].weekday, 1);
  assert.equal(ava.totalSec, ava.days.reduce((n, d) => n + d.usedSec, 0));
  assert.ok(ava.totalSec > 0);
  assert.ok(ava.requests.asked >= 1);
  assert.ok(ava.codes.used >= 1);
  assert.ok(Array.isArray(ava.topApps));

  r = await call(`/report?week=${r.data.previousWeek}`);
  assert.equal(r.data.isCurrent, false);
  assert.ok(r.data.nextWeek);
  assert.equal(r.data.children[0].totalSec, 0);

  r = await call('/report?week=2999-01-01');
  assert.equal(r.data.isCurrent, true);
});

test('the weekly report notification goes out once, on Sunday evening', async () => {
  const received = [];
  const pushService = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => { received.push(req.url); res.writeHead(201).end(); });
  });
  await new Promise((resolve) => { pushService.listen(0, '127.0.0.1', resolve); });
  try {
    const keys = { p256dh: createECDH('prime256v1').generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') };
    await call('/push/subscribe', { method: 'POST', body: { label: 'report', subscription: { endpoint: `http://127.0.0.1:${pushService.address().port}/report`, keys } } });

    assert.equal(await sendDueReports(new Date('2026-11-25T19:30:00Z')), 0);
    assert.equal(await sendDueReports(new Date('2026-11-29T18:30:00Z')), 0);
    assert.equal(await sendDueReports(new Date('2026-11-29T19:30:00Z')), 1);
    assert.equal(await sendDueReports(new Date('2026-11-29T20:30:00Z')), 0);
    assert.deepEqual(received, ['/report']);

    let r = await call('/settings/report', { method: 'PUT', body: { weekly: false } });
    assert.equal(r.status, 200);
    assert.equal((await call('/me')).data.weeklyReport, false);
    assert.equal(await sendDueReports(new Date('2026-12-06T19:30:00Z')), 0);
    r = await call('/settings/report', { method: 'PUT', body: { weekly: true } });
    assert.equal(await sendDueReports(new Date('2026-12-07T09:00:00Z')), 1);
  } finally {
    pushService.close();
  }
});

test('app hours: saved per app, sent to PCs, kept when the limit is removed, cleared with null', async () => {
  const childId = (await call('/family')).data.children[0].id;
  const hours = Array.from({ length: 7 }, (_, d) => (d === 0 ? [] : [['16:00', '18:00']]));

  let r = await call(`/children/${childId}/apps/minecraft-launcher/hours`, { method: 'PUT', body: { hours } });
  assert.equal(r.status, 200);
  r = await call(`/children/${childId}/apps/minecraft-launcher/hours`, { method: 'PUT', body: { hours: hours.slice(1) } });
  assert.equal(r.status, 400);
  r = await call(`/children/${childId}/apps/minecraft-launcher/hours`, { method: 'PUT', body: { hours: [[['18:00', '16:00']], [], [], [], [], [], []] } });
  assert.equal(r.status, 400);
  r = await call(`/children/${childId}/apps/a%2Fb/hours`, { method: 'PUT', body: { hours } });
  assert.equal(r.status, 400);

  let apps = (await call(`/children/${childId}/apps`)).data.apps;
  let app = apps.find((a) => a.key === 'minecraft-launcher');
  assert.deepEqual(app.rule.hours, hours);
  assert.equal(app.rule.mode, 'none');

  const token = await pairNewDevice(childId, 'Hours-PC');
  const sync = await call('/device/sync', { method: 'POST', token, body: {} });
  assert.deepEqual(sync.data.rules.apps['minecraft-launcher'].hours, hours);

  r = await call(`/children/${childId}/apps/minecraft-launcher`, { method: 'PUT', body: { mode: 'limit', limit: 60 } });
  assert.equal(r.status, 200);
  r = await call(`/children/${childId}/apps/minecraft-launcher`, { method: 'PUT', body: { mode: 'none' } });
  app = (await call(`/children/${childId}/apps`)).data.apps.find((a) => a.key === 'minecraft-launcher');
  assert.deepEqual(app.rule.hours, hours);

  r = await call(`/children/${childId}/apps/minecraft-launcher/hours`, { method: 'PUT', body: { hours: null } });
  assert.equal(r.status, 200);
  apps = (await call(`/children/${childId}/apps`)).data.apps;
  assert.equal(apps.find((a) => a.key === 'minecraft-launcher')?.rule ?? null, null);
});
