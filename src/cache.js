import { many, one, query } from './db.js';
import { TOTAL_KEY } from '@sundial/shared';

const DB_WRITE_INTERVAL_MS = Number(process.env.DB_WRITE_INTERVAL_MS || 10 * 60000);

const usageByChildAndDay = new Map();

async function usageEntry(childId, date) {
  const k = `${childId}|${date}`;
  let e = usageByChildAndDay.get(k);
  if (!e) {
    const rows = await many('select app_key, seconds from usage where child_id = $1 and date = $2', [childId, date]);
    e = usageByChildAndDay.get(k);
    if (!e) {
      e = { apps: new Map(rows.map((r) => [r.app_key, Number(r.seconds)])), dirty: new Set(), touched: Date.now() };
      usageByChildAndDay.set(k, e);
    }
  }
  e.touched = Date.now();
  return e;
}

export async function getUsage(childId, date) {
  const e = await usageEntry(childId, date);
  const apps = {};
  for (const [key, sec] of e.apps) if (key !== TOTAL_KEY) apps[key] = sec;
  return { date, total: e.apps.get(TOTAL_KEY) || 0, apps };
}

export async function addUsage(childId, date, delta) {
  const e = await usageEntry(childId, date);
  const add = (key, sec) => {
    const s = Math.round(Number(sec));
    if (!Number.isFinite(s) || s <= 0) return;
    e.apps.set(key, (e.apps.get(key) || 0) + Math.min(s, 3600));
    e.dirty.add(key);
  };
  add(TOTAL_KEY, delta?.total);
  for (const [key, sec] of Object.entries(delta?.apps || {})) {
    if (typeof key === 'string' && key.length <= 128) add(key.toLowerCase(), sec);
  }
}

const presence = new Map();

export function touchDevice(deviceId, info) {
  const prev = presence.get(deviceId) || {};
  presence.set(deviceId, { ...prev, ...info, lastSeen: Date.now(), dirty: true });
}

export function getPresence(deviceId) {
  return presence.get(deviceId) || null;
}

export function forgetDevice(deviceId) {
  presence.delete(deviceId);
}

const bundles = new Map();

export function invalidateChild(childId) {
  bundles.delete(childId);
}

async function loadBundle(childId) {
  const child = await one('select id, parent_id, name, color, timezone, enabled, unlock_secret from children where id = $1', [childId]);
  if (!child) return null;
  const [sched, apps, exts, reqs, seen, parent, codes] = await Promise.all([
    many('select weekday, daily_limit_min, ranges from schedules where child_id = $1 order by weekday', [childId]),
    many('select app_key, display_name, mode, daily_limit_min, hours from app_rules where child_id = $1', [childId]),
    many("select kind, app_key, minutes, date, granted_at from extensions where child_id = $1 and granted_at > now() - interval '3 days'", [childId]),
    many("select * from time_requests where child_id = $1 and created_at > now() - interval '2 days' order by created_at desc", [childId]),
    many('select app_key from seen_apps where child_id = $1', [childId]),
    one('select pin_hash from parents where id = $1', [child.parent_id]),
    many("select date, seq from unlock_codes where child_id = $1 and used_at is not null and created_at > now() - interval '2 days'", [childId]),
  ]);
  const schedule = [];
  for (let d = 0; d < 7; d++) {
    const row = sched.find((s) => Number(s.weekday) === d);
    schedule.push(row ? { limit: row.daily_limit_min, ranges: parseJson(row.ranges, []) } : { limit: null, ranges: [['00:00', '24:00']] });
  }
  return {
    child,
    pinHash: parent?.pin_hash || null,
    rules: {
      enabled: child.enabled,
      schedule,
      apps: Object.fromEntries(apps.map((a) => [a.app_key, { name: a.display_name || a.app_key, mode: a.mode, limit: a.daily_limit_min, hours: parseJson(a.hours, null) }])),
      extensions: exts.map((e) => ({ kind: e.kind, appKey: e.app_key, minutes: e.minutes, date: e.date, grantedAt: new Date(e.granted_at).getTime() })),
    },
    requests: reqs.map(requestDto),
    seenApps: new Set(seen.map((s) => s.app_key)),
    unlockSecret: child.unlock_secret || null,
    usedCodes: codes.map((c) => `${c.date}:${c.seq}`),
  };
}

export function getBundle(childId) {
  let p = bundles.get(childId);
  if (!p) {
    p = loadBundle(childId).catch((err) => {
      bundles.delete(childId);
      throw err;
    });
    bundles.set(childId, p);
  }
  return p;
}

export function parseJson(v, fallback) {
  if (v == null) return fallback;
  if (typeof v === 'object') return v;
  try {
    return JSON.parse(v);
  } catch {
    return fallback;
  }
}

export function requestDto(r) {
  return {
    id: r.id,
    childId: r.child_id,
    deviceId: r.device_id,
    kind: r.kind,
    appKey: r.app_key,
    appName: r.app_name,
    minutes: r.minutes,
    message: r.message,
    date: r.date,
    status: r.status,
    grantedMin: r.granted_min,
    createdAt: new Date(r.created_at).getTime(),
    resolvedAt: r.resolved_at ? new Date(r.resolved_at).getTime() : null,
  };
}

const devicesByToken = new Map();

export async function deviceByTokenHash(tokenHash) {
  if (devicesByToken.has(tokenHash)) return devicesByToken.get(tokenHash);
  const row = await one('select id, child_id, name from devices where token_hash = $1', [tokenHash]);
  devicesByToken.set(tokenHash, row);
  return row;
}

export function invalidateDevices() {
  devicesByToken.clear();
}

let flushing = null;

export async function flush() {
  if (flushing) return flushing;
  flushing = (async () => {
    for (const [k, e] of usageByChildAndDay) {
      if (e.dirty.size) {
        const [childId, date] = k.split('|');
        const keys = [...e.dirty];
        e.dirty.clear();
        try {
          for (const key of keys) {
            await query(
              `insert into usage (child_id, date, app_key, seconds) values ($1, $2, $3, $4)
               on conflict (child_id, date, app_key) do update set seconds = greatest(usage.seconds, excluded.seconds)`,
              [childId, date, key, e.apps.get(key) || 0],
            );
          }
        } catch (err) {
          for (const key of keys) e.dirty.add(key);
          if (!/foreign key/i.test(String(err.message))) throw err;
          usageByChildAndDay.delete(k);
        }
      }
      if (Date.now() - e.touched > 36 * 3600000 && !e.dirty.size) usageByChildAndDay.delete(k);
    }
    for (const [id, p] of presence) {
      if (!p.dirty) continue;
      p.dirty = false;
      await query('update devices set last_seen = $1, agent_version = $2, flags = $3 where id = $4', [
        new Date(p.lastSeen), p.version || null, JSON.stringify(p.flags || {}), id,
      ]);
    }
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

export function startFlushTimer() {
  const t = setInterval(() => flush().catch((err) => console.error('flush failed:', err.message)), DB_WRITE_INTERVAL_MS);
  t.unref();
}
