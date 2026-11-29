import { randomUUID } from 'node:crypto';
import { localParts } from '@sundial/shared';
import { notifyCodeUsed, notifyRequest } from './push.js';
import { checkWeeklyReports } from '../report.js';
import { hashToken, newDeviceToken } from '../auth.js';
import { one, query } from '../db.js';
import {
  addUsage, deviceByTokenHash, getBundle, getPresence, getUsage, invalidateChild, touchDevice,
} from '../cache.js';

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

async function requireDevice(req, res, next) {
  const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
  const device = m ? await deviceByTokenHash(hashToken(m[1])) : null;
  if (!device) return res.status(401).json({ error: 'This device is not paired.', removed: true });
  req.device = device;
  next();
}

function sameOffset(tzA, tzB, now = new Date()) {
  try {
    return Math.abs(localParts(now, tzA).minutes - localParts(now, tzB).minutes) < 1
      && localParts(now, tzA).date === localParts(now, tzB).date;
  } catch {
    return true;
  }
}

export function deviceRoutes(router) {
  router.post('/device/pair', wrap(async (req, res) => {
    const code = String(req.body?.code || '').replace(/\D/g, '');
    const row = await one('select child_id from pairing_codes where code = $1 and expires_at > now()', [code]);
    if (!row) return res.status(400).json({ error: "That code didn't work. Ask a parent for a new one." });
    await query('delete from pairing_codes where code = $1', [code]);
    const token = newDeviceToken();
    const id = randomUUID();
    const name = String(req.body?.name || 'Windows PC').slice(0, 60);
    await query('insert into devices (id, child_id, name, token_hash, agent_version, last_seen) values ($1, $2, $3, $4, $5, now())', [
      id, row.child_id, name, hashToken(token), String(req.body?.version || '').slice(0, 20),
    ]);
    const child = await one('select id, name, color, timezone from children where id = $1', [row.child_id]);
    res.json({ token, device: { id, name }, child });
  }));

  router.post('/device/sync', requireDevice, wrap(async (req, res) => {
    const d = req.device;
    const b = req.body || {};
    const bundle = await getBundle(d.child_id);
    if (!bundle) return res.status(401).json({ error: 'This device is not paired.', removed: true });

    const date = DATE_RE.test(b.date) ? b.date : localParts(new Date(), bundle.child.timezone).date;
    if (b.usageDelta) await addUsage(d.child_id, date, b.usageDelta);

    checkWeeklyReports();
    const usedNow = [];
    const reportedCodes = [];
    for (const use of Array.isArray(b.codeUses) ? b.codeUses.slice(0, 20) : []) {
      if (!DATE_RE.test(use?.date) || !Number.isInteger(use?.seq)) continue;
      const at = Number.isFinite(use.at) ? new Date(use.at) : new Date();
      const row = await one(
        'update unlock_codes set used_at = $1, used_device = $2 where child_id = $3 and date = $4 and seq = $5 and used_at is null returning minutes',
        [at, d.id, d.child_id, use.date, use.seq],
      );
      if (row) usedNow.push(row.minutes);
      reportedCodes.push(`${use.date}:${use.seq}`);
    }
    if (usedNow.length) {
      invalidateChild(d.child_id);
      for (const minutes of usedNow) notifyCodeUsed(d.child_id, minutes, d.name).catch(() => {});
    }

    if (Array.isArray(b.newApps)) {
      let added = false;
      for (const a of b.newApps.slice(0, 50)) {
        const key = String(a?.key || '').toLowerCase().slice(0, 128);
        if (!key || bundle.seenApps.has(key)) continue;
        const icon = typeof a.icon === 'string' && a.icon.length < 200000 ? a.icon : null;
        await query(
          `insert into seen_apps (child_id, app_key, display_name, icon_png) values ($1, $2, $3, $4)
           on conflict (child_id, app_key) do update set display_name = coalesce(excluded.display_name, seen_apps.display_name),
             icon_png = coalesce(excluded.icon_png, seen_apps.icon_png)`,
          [d.child_id, key, a.name ? String(a.name).slice(0, 80) : null, icon],
        );
        bundle.seenApps.add(key);
        added = true;
      }
      if (added) invalidateChild(d.child_id);
    }

    const serverNow = Date.now();
    const flags = {};
    if (Number.isFinite(b.now) && Math.abs(b.now - serverNow) > 5 * 60000) flags.clockSkewMin = Math.round((b.now - serverNow) / 60000);
    if (b.flags?.clockJump) flags.clockChangedAt = serverNow;
    if (b.platform === 'linux' || b.platform === 'win32') flags.platform = b.platform;
    if (b.platform === 'linux' && b.session === 'wayland') flags.wayland = true;
    if (typeof b.tz === 'string' && !sameOffset(b.tz, bundle.child.timezone)) flags.timeZone = b.tz.slice(0, 64);
    const prevFlags = getPresence(d.id)?.flags || {};
    if (prevFlags.clockChangedAt && serverNow - prevFlags.clockChangedAt < 86400000 && !flags.clockChangedAt) flags.clockChangedAt = prevFlags.clockChangedAt;
    touchDevice(d.id, {
      version: String(b.version || '').slice(0, 20),
      status: b.status && typeof b.status === 'object' ? { locked: !!b.status.locked, reason: b.status.reason || null } : null,
      flags,
    });

    res.json({
      serverNow,
      child: { id: bundle.child.id, name: bundle.child.name, color: bundle.child.color, timezone: bundle.child.timezone },
      device: { id: d.id, name: d.name },
      rules: bundle.rules,
      usage: await getUsage(d.child_id, date),
      requests: bundle.requests.filter((r) => r.deviceId === d.id).slice(0, 20),
      pinHash: bundle.pinHash,
      seenApps: [...bundle.seenApps],
      unlockSecret: bundle.unlockSecret,
      usedCodes: [...new Set([...bundle.usedCodes, ...reportedCodes])],
    });
  }));

  router.post('/device/requests', requireDevice, wrap(async (req, res) => {
    const d = req.device;
    const b = req.body || {};
    const kind = b.kind === 'app' ? 'app' : 'screen';
    const appKey = kind === 'app' ? String(b.appKey || '').toLowerCase().slice(0, 128) : null;
    if (kind === 'app' && !appKey) return res.status(400).json({ error: 'Which app?' });
    const minutes = Math.round(Number(b.minutes));
    if (![15, 30, 60, 120].includes(minutes)) return res.status(400).json({ error: 'Choose 15 min, 30 min, 1 hr or 2 hr.' });
    const message = String(b.message || '').slice(0, 200) || null;
    const date = DATE_RE.test(b.date) ? b.date : new Date().toISOString().slice(0, 10);

    const recent = await one("select count(*)::int as n from time_requests where device_id = $1 and created_at > now() - interval '1 day'", [d.id]);
    if (recent.n >= 30) return res.status(429).json({ error: "You've sent a lot of requests today. Talk to a parent." });

    const existing = await one(
      "select id from time_requests where device_id = $1 and status = 'pending' and kind = $2 and coalesce(app_key, '') = coalesce($3, '')",
      [d.id, kind, appKey],
    );
    let id;
    if (existing) {
      id = existing.id;
      await query('update time_requests set minutes = $1, message = $2, date = $3, created_at = now() where id = $4', [minutes, message, date, id]);
    } else {
      id = randomUUID();
      await query(
        'insert into time_requests (id, child_id, device_id, kind, app_key, app_name, minutes, message, date) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)',
        [id, d.child_id, d.id, kind, appKey, b.appName ? String(b.appName).slice(0, 80) : null, minutes, message, date],
      );
    }
    invalidateChild(d.child_id);
    const bundle = await getBundle(d.child_id);
    const request = bundle.requests.find((r) => r.id === id) || null;
    if (request) notifyRequest(d.child_id, request).catch(() => {});
    res.json({ request });
  }));

  router.get('/device/ping', (req, res) => res.json({ ok: true, serverNow: Date.now() }));
}
