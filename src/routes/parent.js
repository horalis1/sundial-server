import { randomInt, randomUUID } from 'node:crypto';
import { computeStatus, defaultSchedule, localParts, isSystemApp, parseHM } from '@sundial/shared';
import { hashPin, isValidPin } from '@sundial/shared/pin.js';
import { familyReport } from '../report.js';
import {
  CODE_MINUTES, CODES_PER_DAY, formatCode, newUnlockSecret, unlockCode,
} from '@sundial/shared/unlock-code.js';
import { requireParent } from '../auth.js';
import { many, one, query } from '../db.js';
import {
  getBundle, getUsage, getPresence, invalidateChild, invalidateDevices, forgetDevice, requestDto, parseJson,
} from '../cache.js';

const ONLINE_MS = 3 * 60000;
const COLORS = ['#0F6CBD', '#C239B3', '#038387', '#CA5010', '#8764B8', '#498205', '#D13438', '#4F6BED'];

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function codeDto(child, date, row) {
  return {
    seq: row.seq,
    minutes: row.minutes,
    code: formatCode(unlockCode(child.unlock_secret, date, row.seq, row.minutes)),
    createdAt: new Date(row.created_at).getTime(),
    usedAt: row.used_at ? new Date(row.used_at).getTime() : null,
    usedDevice: row.used_device || null,
  };
}

async function ownChild(req, id = req.params.id) {
  const child = await one('select * from children where id = $1 and parent_id = $2', [id, req.parentId]);
  if (!child) throw new HttpError(404, 'Child not found.');
  return child;
}

function deviceDto(d) {
  const p = getPresence(d.id);
  const lastSeen = p?.lastSeen || (d.last_seen ? new Date(d.last_seen).getTime() : null);
  const flags = p?.flags || d.flags || {};
  return {
    id: d.id,
    childId: d.child_id,
    name: d.name,
    lastSeen,
    online: lastSeen != null && Date.now() - lastSeen < ONLINE_MS,
    version: p?.version || d.agent_version,
    locked: p?.status?.locked ?? null,
    flags: typeof flags === 'string' ? JSON.parse(flags) : flags,
  };
}

const HISTORY_DAYS = 7;
const TOP_APPS_SHOWN = 3;

function shiftDate(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

async function usageHistory(child, schedule, today) {
  const history = [];
  for (let offset = HISTORY_DAYS - 1; offset >= 0; offset--) {
    const date = shiftDate(today, -offset);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    const usage = await getUsage(child.id, date);
    history.push({ date, weekday, usedSec: usage.total, limitMin: schedule[weekday]?.limit ?? null });
  }
  return history;
}

async function topAppsToday(child, usage) {
  const keys = Object.entries(usage.apps)
    .filter(([key]) => !isSystemApp(key))
    .sort((a, b) => b[1] - a[1])
    .slice(0, TOP_APPS_SHOWN);
  if (!keys.length) return [];
  const names = new Map((await many('select app_key, display_name from seen_apps where child_id = $1', [child.id])).map((r) => [r.app_key, r.display_name]));
  return keys.map(([key, usedSec]) => ({ key, name: names.get(key) || key.replace(/\.exe$/, ''), usedSec }));
}

async function childSummary(child) {
  const bundle = await getBundle(child.id);
  const now = new Date();
  const today = localParts(now, child.timezone).date;
  const usage = await getUsage(child.id, today);
  const status = computeStatus({ rules: bundle.rules, usage, now, timeZone: child.timezone });
  const devices = (await many('select * from devices where child_id = $1 order by created_at', [child.id])).map(deviceDto);
  return {
    history: await usageHistory(child, bundle.rules.schedule, today),
    topApps: await topAppsToday(child, usage),
    id: child.id,
    name: child.name,
    color: child.color,
    timezone: child.timezone,
    enabled: child.enabled,
    today,
    usage,
    status,
    devices,
    pending: bundle.requests.filter((r) => r.status === 'pending').length,
  };
}

const MAX_RANGES_PER_DAY = 8;
const APP_KEY_RE = /^[^\\/\s][^\\/]{0,127}$/;

function appKeyFrom(req) {
  const key = String(req.params.key || '').toLowerCase().slice(0, 128);
  if (!APP_KEY_RE.test(key)) throw new HttpError(400, 'Apps are identified by their program name, like minecraft.exe.');
  return key;
}

function cleanRanges(ranges) {
  if (!Array.isArray(ranges)) throw new HttpError(400, 'Invalid time ranges.');
  if (ranges.length > MAX_RANGES_PER_DAY) throw new HttpError(400, `Use at most ${MAX_RANGES_PER_DAY} time ranges per day.`);
  const hm = /^([01]\d|2[0-3]):[0-5]\d$|^24:00$/;
  const out = ranges.map((r) => {
    if (!Array.isArray(r) || !hm.test(r[0]) || !hm.test(r[1])) throw new HttpError(400, 'Times must look like 07:30.');
    if (parseHM(r[1]) <= parseHM(r[0])) throw new HttpError(400, 'Each time range must end after it starts.');
    return [r[0], r[1]];
  });
  return out.sort((a, b) => parseHM(a[0]) - parseHM(b[0]));
}

function cleanMinutes(v, { allowNull = false, max = 1440 } = {}) {
  if (v === null || v === undefined || v === '') {
    if (allowNull) return null;
    throw new HttpError(400, 'Enter a number of minutes.');
  }
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 0 || n > max) throw new HttpError(400, `Minutes must be between 0 and ${max}.`);
  return n;
}

const RECENT_AMOUNTS_KEPT = 3;

async function rememberAmount(parentId, minutes) {
  const row = await one('select recent_minutes from parents where id = $1', [parentId]);
  const recent = [minutes, ...parseJson(row?.recent_minutes, []).filter((m) => m !== minutes)].slice(0, RECENT_AMOUNTS_KEPT);
  await query('update parents set recent_minutes = $1 where id = $2', [JSON.stringify(recent), parentId]);
  return recent;
}

export function parentRoutes(router) {
  router.use(['/family', '/children', '/requests', '/devices', '/settings', '/report'], requireParent);

  router.get('/report', wrap(async (req, res) => {
    res.json(await familyReport(req.parentId, String(req.query.week || '')));
  }));

  router.put('/settings/report', wrap(async (req, res) => {
    if (typeof req.body?.weekly !== 'boolean') throw new HttpError(400, 'Expected weekly: true or false.');
    await query('update parents set weekly_report = $1 where id = $2', [req.body.weekly, req.parentId]);
    res.json({ weekly: req.body.weekly });
  }));

  router.get('/family', wrap(async (req, res) => {
    const children = await many('select * from children where parent_id = $1 order by created_at', [req.parentId]);
    res.json({ children: await Promise.all(children.map(childSummary)) });
  }));

  router.post('/children', wrap(async (req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 40);
    if (!name) throw new HttpError(400, 'Enter a name.');
    const timezone = validTimeZone(req.body?.timezone) ? req.body.timezone : 'UTC';
    const count = await one('select count(*)::int as n from children where parent_id = $1', [req.parentId]);
    const color = /^#[0-9a-f]{6}$/i.test(req.body?.color || '') ? req.body.color : COLORS[count.n % COLORS.length];
    const id = randomUUID();
    await query('insert into children (id, parent_id, name, color, timezone) values ($1, $2, $3, $4, $5)', [id, req.parentId, name, color, timezone]);
    const sched = defaultSchedule();
    for (let d = 0; d < 7; d++) {
      await query('insert into schedules (child_id, weekday, daily_limit_min, ranges) values ($1, $2, $3, $4)', [id, d, sched[d].limit, JSON.stringify(sched[d].ranges)]);
    }
    res.json(await childSummary(await ownChild(req, id)));
  }));

  router.get('/children/:id', wrap(async (req, res) => {
    const child = await ownChild(req);
    const bundle = await getBundle(child.id);
    res.json({ ...(await childSummary(child)), schedule: bundle.rules.schedule, apps: bundle.rules.apps });
  }));

  router.patch('/children/:id', wrap(async (req, res) => {
    const child = await ownChild(req);
    const name = req.body?.name != null ? String(req.body.name).trim().slice(0, 40) : child.name;
    const color = /^#[0-9a-f]{6}$/i.test(req.body?.color || '') ? req.body.color : child.color;
    const timezone = req.body?.timezone && validTimeZone(req.body.timezone) ? req.body.timezone : child.timezone;
    const enabled = typeof req.body?.enabled === 'boolean' ? req.body.enabled : child.enabled;
    if (!name) throw new HttpError(400, 'Enter a name.');
    await query('update children set name = $1, color = $2, timezone = $3, enabled = $4 where id = $5', [name, color, timezone, enabled, child.id]);
    invalidateChild(child.id);
    res.json(await childSummary(await ownChild(req)));
  }));

  router.delete('/children/:id', wrap(async (req, res) => {
    const child = await ownChild(req);
    await query('delete from children where id = $1', [child.id]);
    invalidateChild(child.id);
    invalidateDevices();
    res.json({ ok: true });
  }));

  router.put('/children/:id/schedule', wrap(async (req, res) => {
    const child = await ownChild(req);
    const days = req.body?.days;
    if (!Array.isArray(days) || days.length !== 7) throw new HttpError(400, 'Send a schedule for all 7 days.');
    const clean = days.map((d) => ({ limit: cleanMinutes(d?.limit, { allowNull: true }), ranges: cleanRanges(d?.ranges || []) }));
    for (let d = 0; d < 7; d++) {
      await query(
        `insert into schedules (child_id, weekday, daily_limit_min, ranges) values ($1, $2, $3, $4)
         on conflict (child_id, weekday) do update set daily_limit_min = excluded.daily_limit_min, ranges = excluded.ranges`,
        [child.id, d, clean[d].limit, JSON.stringify(clean[d].ranges)],
      );
    }
    invalidateChild(child.id);
    res.json({ schedule: clean });
  }));

  router.get('/children/:id/apps', wrap(async (req, res) => {
    const child = await ownChild(req);
    const bundle = await getBundle(child.id);
    const today = localParts(new Date(), child.timezone).date;
    const usage = await getUsage(child.id, today);
    const status = computeStatus({ rules: bundle.rules, usage, timeZone: child.timezone });
    const seen = await many('select app_key, display_name, icon_png is not null as has_icon from seen_apps where child_id = $1', [child.id]);
    const byKey = new Map();
    for (const s of seen) {
      if (isSystemApp(s.app_key)) continue;
      byKey.set(s.app_key, { key: s.app_key, name: s.display_name || s.app_key, hasIcon: s.has_icon });
    }
    for (const [key, rule] of Object.entries(bundle.rules.apps)) {
      if (!byKey.has(key)) byKey.set(key, { key, name: rule.name || key, hasIcon: false });
    }
    const apps = [...byKey.values()].map((a) => ({
      ...a,
      rule: bundle.rules.apps[a.key] || null,
      usedSec: usage.apps[a.key] || 0,
      status: status.apps[a.key] || null,
    }));
    apps.sort((a, b) => b.usedSec - a.usedSec || a.name.localeCompare(b.name));
    res.json({ apps, today });
  }));

  router.get('/children/:id/apps/:key/icon', wrap(async (req, res) => {
    const child = await ownChild(req);
    const row = await one('select icon_png from seen_apps where child_id = $1 and app_key = $2', [child.id, req.params.key]);
    if (!row?.icon_png) return res.status(404).end();
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.end(Buffer.from(row.icon_png, 'base64'));
  }));

  router.put('/children/:id/apps/:key', wrap(async (req, res) => {
    const child = await ownChild(req);
    const key = appKeyFrom(req);
    const mode = req.body?.mode;
    if (mode === 'none') {
      await query("update app_rules set mode = 'none', daily_limit_min = null where child_id = $1 and app_key = $2 and hours is not null", [child.id, key]);
      await query('delete from app_rules where child_id = $1 and app_key = $2 and hours is null', [child.id, key]);
    } else {
      if (!['limit', 'blocked', 'always'].includes(mode)) throw new HttpError(400, 'Unknown app setting.');
      const limit = mode === 'limit' ? cleanMinutes(req.body?.limit) : null;
      const seen = await one('select display_name from seen_apps where child_id = $1 and app_key = $2', [child.id, key]);
      const name = String(req.body?.name || seen?.display_name || key).slice(0, 80);
      await query(
        `insert into app_rules (child_id, app_key, display_name, mode, daily_limit_min) values ($1, $2, $3, $4, $5)
         on conflict (child_id, app_key) do update set display_name = excluded.display_name, mode = excluded.mode, daily_limit_min = excluded.daily_limit_min`,
        [child.id, key, name, mode, limit],
      );
    }
    invalidateChild(child.id);
    res.json({ ok: true });
  }));

  router.post('/children/:id/extra', wrap(async (req, res) => {
    const child = await ownChild(req);
    const minutes = cleanMinutes(req.body?.minutes, { max: 720 });
    if (minutes <= 0) throw new HttpError(400, 'Choose how much time to add.');
    const kind = req.body?.kind === 'app' ? 'app' : 'screen';
    const appKey = kind === 'app' ? String(req.body?.appKey || '').toLowerCase() : null;
    const date = localParts(new Date(), child.timezone).date;
    await query('insert into extensions (id, child_id, date, kind, app_key, minutes) values ($1, $2, $3, $4, $5, $6)', [randomUUID(), child.id, date, kind, appKey, minutes]);
    invalidateChild(child.id);
    const recentMinutes = await rememberAmount(req.parentId, minutes);
    res.json({ ...(await childSummary(child)), recentMinutes });
  }));

  router.get('/children/:id/codes', wrap(async (req, res) => {
    const child = await ownChild(req);
    const date = localParts(new Date(), child.timezone).date;
    const rows = await many(`select c.seq, c.minutes, c.created_at, c.used_at, d.name as used_device from unlock_codes c
       left join devices d on d.id = c.used_device where c.child_id = $1 and c.date = $2 order by c.seq`, [child.id, date]);
    res.json({ date, choices: CODE_MINUTES, codes: rows.map((r) => codeDto(child, date, r)) });
  }));

  router.post('/children/:id/codes', wrap(async (req, res) => {
    const child = await ownChild(req);
    const minutes = Number(req.body?.minutes);
    if (!CODE_MINUTES.includes(minutes)) throw new HttpError(400, 'Choose one of the listed amounts.');
    let secret = child.unlock_secret;
    if (!secret) {
      await query('update children set unlock_secret = $1 where id = $2 and unlock_secret is null', [newUnlockSecret(), child.id]);
      secret = (await one('select unlock_secret from children where id = $1', [child.id])).unlock_secret;
      invalidateChild(child.id);
    }
    const date = localParts(new Date(), child.timezone).date;
    for (let attempt = 0; attempt < 3; attempt++) {
      const { next } = await one('select coalesce(max(seq) + 1, 0)::int as next from unlock_codes where child_id = $1 and date = $2', [child.id, date]);
      if (next >= CODES_PER_DAY) throw new HttpError(429, `You've made ${CODES_PER_DAY} codes for ${child.name} today. Try again tomorrow.`);
      const row = await one(
        'insert into unlock_codes (child_id, date, seq, minutes) values ($1, $2, $3, $4) on conflict do nothing returning seq, minutes, created_at, used_at, used_device',
        [child.id, date, next, minutes],
      );
      if (row) return res.json({ date, code: codeDto({ ...child, unlock_secret: secret }, date, row) });
    }
    throw new HttpError(409, 'Please try again.');
  }));

  router.put('/children/:id/apps/:key/hours', wrap(async (req, res) => {
    const child = await ownChild(req);
    const key = appKeyFrom(req);
    const raw = req.body?.hours;
    let hours = null;
    if (raw !== null) {
      if (!Array.isArray(raw) || raw.length !== 7) throw new HttpError(400, 'Send allowed hours for all 7 days, or null for any time.');
      hours = raw.map((ranges) => cleanRanges(ranges || []));
    }
    if (hours) {
      const seen = await one('select display_name from seen_apps where child_id = $1 and app_key = $2', [child.id, key]);
      const name = String(req.body?.name || seen?.display_name || key).slice(0, 80);
      await query(
        `insert into app_rules (child_id, app_key, display_name, mode, hours) values ($1, $2, $3, 'none', $4)
         on conflict (child_id, app_key) do update set hours = excluded.hours`,
        [child.id, key, name, JSON.stringify(hours)],
      );
    } else {
      await query('update app_rules set hours = null where child_id = $1 and app_key = $2', [child.id, key]);
      await query("delete from app_rules where child_id = $1 and app_key = $2 and mode = 'none'", [child.id, key]);
    }
    invalidateChild(child.id);
    res.json({ hours });
  }));

  router.get('/requests', wrap(async (req, res) => {
    const rows = await many(
      `select r.*, c.name as child_name, c.color as child_color, d.name as device_name
         from time_requests r join children c on c.id = r.child_id left join devices d on d.id = r.device_id
        where c.parent_id = $1 and (r.status = 'pending' or r.created_at > now() - interval '7 days')
        order by r.created_at desc limit 100`,
      [req.parentId],
    );
    res.json({
      requests: rows.map((r) => ({ ...requestDto(r), childName: r.child_name, childColor: r.child_color, deviceName: r.device_name })),
    });
  }));

  async function ownRequest(req) {
    const r = await one(
      'select r.* from time_requests r join children c on c.id = r.child_id where r.id = $1 and c.parent_id = $2',
      [req.params.id, req.parentId],
    );
    if (!r) throw new HttpError(404, 'Request not found.');
    return r;
  }

  router.post('/requests/:id/approve', wrap(async (req, res) => {
    const r = await ownRequest(req);
    if (r.status !== 'pending') throw new HttpError(409, 'This request was already answered.');
    const minutes = cleanMinutes(req.body?.minutes ?? r.minutes, { max: 720 });
    if (minutes <= 0) throw new HttpError(400, 'Choose how much time to give.');
    await query('insert into extensions (id, child_id, date, kind, app_key, minutes) values ($1, $2, $3, $4, $5, $6)', [randomUUID(), r.child_id, r.date, r.kind, r.app_key, minutes]);
    await query("update time_requests set status = 'approved', granted_min = $1, resolved_at = now() where id = $2", [minutes, r.id]);
    invalidateChild(r.child_id);
    const recentMinutes = await rememberAmount(req.parentId, minutes);
    res.json({ ok: true, recentMinutes });
  }));

  router.post('/requests/:id/deny', wrap(async (req, res) => {
    const r = await ownRequest(req);
    if (r.status !== 'pending') throw new HttpError(409, 'This request was already answered.');
    await query("update time_requests set status = 'denied', resolved_at = now() where id = $1", [r.id]);
    invalidateChild(r.child_id);
    res.json({ ok: true });
  }));

  router.post('/children/:id/pair', wrap(async (req, res) => {
    const child = await ownChild(req);
    await query('delete from pairing_codes where expires_at < now()');
    let code;
    for (let i = 0; i < 10; i++) {
      code = String(randomInt(0, 1000000)).padStart(6, '0');
      if (!(await one('select code from pairing_codes where code = $1', [code]))) break;
    }
    const expiresAt = new Date(Date.now() + 15 * 60000);
    await query('insert into pairing_codes (code, child_id, expires_at) values ($1, $2, $3)', [code, child.id, expiresAt]);
    res.json({ code, expiresAt: expiresAt.getTime() });
  }));

  router.get('/devices', wrap(async (req, res) => {
    const rows = await many(
      'select d.* from devices d join children c on c.id = d.child_id where c.parent_id = $1 order by d.created_at',
      [req.parentId],
    );
    res.json({ devices: rows.map(deviceDto) });
  }));

  async function ownDevice(req) {
    const d = await one('select d.* from devices d join children c on c.id = d.child_id where d.id = $1 and c.parent_id = $2', [req.params.id, req.parentId]);
    if (!d) throw new HttpError(404, 'Device not found.');
    return d;
  }

  router.patch('/devices/:id', wrap(async (req, res) => {
    const d = await ownDevice(req);
    const name = String(req.body?.name || '').trim().slice(0, 60);
    if (!name) throw new HttpError(400, 'Enter a device name.');
    await query('update devices set name = $1 where id = $2', [name, d.id]);
    invalidateDevices();
    res.json({ ok: true });
  }));

  router.delete('/devices/:id', wrap(async (req, res) => {
    const d = await ownDevice(req);
    await query('delete from devices where id = $1', [d.id]);
    invalidateDevices();
    forgetDevice(d.id);
    res.json({ ok: true });
  }));

  router.put('/settings/pin', wrap(async (req, res) => {
    const pin = String(req.body?.pin || '');
    if (!isValidPin(pin)) throw new HttpError(400, 'Your PIN must be 4 to 10 digits.');
    await query('update parents set pin_hash = $1 where id = $2', [hashPin(pin), req.parentId]);
    const kids = await many('select id from children where parent_id = $1', [req.parentId]);
    kids.forEach((k) => invalidateChild(k.id));
    res.json({ ok: true });
  }));

  router.put('/settings/appearance', wrap(async (req, res) => {
    const theme = req.body?.theme;
    const accent = String(req.body?.accent || '').toUpperCase();
    if (!['light', 'dark', 'system'].includes(theme)) throw new HttpError(400, 'Choose light, dark or match my device.');
    if (!/^#[0-9A-F]{6}$/.test(accent)) throw new HttpError(400, 'Colors must look like #2457C5.');
    await query('update parents set theme = $1, accent = $2 where id = $3', [theme, accent, req.parentId]);
    res.json({ theme, accent });
  }));
}

export { HttpError };
