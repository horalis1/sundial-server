import { requireParent } from '../auth.js';
import { many, one, query } from '../db.js';
import { notifyParent, vapidKeys } from '../push.js';

const MAX_ENDPOINT_LENGTH = 1024;
const MAX_KEY_LENGTH = 256;
const PUSH_SERVICE_HOSTS = ['googleapis.com', 'mozilla.com', 'push.apple.com', 'notify.windows.com'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

function allowedEndpoint(url) {
  if (url.protocol === 'http:') return process.env.SUNDIAL_ALLOW_LOCAL_PUSH === '1' && LOCAL_HOSTS.has(url.hostname);
  return url.protocol === 'https:' && PUSH_SERVICE_HOSTS.some((host) => url.hostname === host || url.hostname.endsWith(`.${host}`));
}

const wrap = (fn) => (req, res, next) => fn(req, res, next).catch(next);

function readSubscription(body) {
  const sub = body?.subscription;
  const endpoint = String(sub?.endpoint || '');
  const p256dh = String(sub?.keys?.p256dh || '');
  const auth = String(sub?.keys?.auth || '');
  let url = null;
  try {
    url = new URL(endpoint);
  } catch {}
  if (!url || !allowedEndpoint(url) || endpoint.length > MAX_ENDPOINT_LENGTH) return null;
  if (!p256dh || !auth || p256dh.length > MAX_KEY_LENGTH || auth.length > MAX_KEY_LENGTH) return null;
  return { endpoint, p256dh, auth };
}

export function pushRoutes(router) {
  router.use('/push', requireParent);

  router.get('/push', wrap(async (req, res) => {
    const { publicKey } = await vapidKeys();
    const rows = await many('select endpoint, label, created_at from push_subscriptions where parent_id = $1 order by created_at', [req.parentId]);
    res.json({ publicKey, devices: rows.map((r) => ({ endpoint: r.endpoint, label: r.label, createdAt: new Date(r.created_at).getTime() })) });
  }));

  router.post('/push/subscribe', wrap(async (req, res) => {
    const sub = readSubscription(req.body);
    if (!sub) return res.status(400).json({ error: "That browser didn't give a valid push subscription." });
    const label = String(req.body?.label || '').slice(0, 60) || null;
    await query(
      `insert into push_subscriptions (endpoint, parent_id, p256dh, auth, label) values ($1, $2, $3, $4, $5)
       on conflict (endpoint) do update set parent_id = excluded.parent_id, p256dh = excluded.p256dh, auth = excluded.auth, label = excluded.label`,
      [sub.endpoint, req.parentId, sub.p256dh, sub.auth, label],
    );
    res.json({ ok: true });
  }));

  router.post('/push/unsubscribe', wrap(async (req, res) => {
    await query('delete from push_subscriptions where endpoint = $1 and parent_id = $2', [String(req.body?.endpoint || ''), req.parentId]);
    res.json({ ok: true });
  }));

  router.post('/push/test', wrap(async (req, res) => {
    const sent = await notifyParent(req.parentId, {
      type: 'test',
      title: 'Notifications are on',
      body: "You'll get a notification like this when your kids ask for more time.",
    });
    if (!sent) return res.status(400).json({ error: 'No devices could be reached. Turn notifications on for this device first.' });
    res.json({ sent });
  }));
}

export async function notifyRequest(childId, request) {
  const child = await one('select parent_id, name from children where id = $1', [childId]);
  if (!child) return;
  const amount = request.minutes >= 60 && request.minutes % 60 === 0 ? `${request.minutes / 60} hr` : `${request.minutes} min`;
  const what = request.kind === 'app' ? `on ${request.appName || request.appKey}` : 'of screen time';
  await notifyParent(child.parent_id, {
    type: 'request',
    requestId: request.id,
    childName: child.name,
    minutes: request.minutes,
    amount,
    title: `${child.name} wants ${amount} more ${what}`,
    body: request.message ? `“${request.message}”` : 'Approve or decline from here, or open Sundial to give a different amount.',
  });
}

export async function notifyCodeUsed(childId, minutes, deviceName) {
  const child = await one('select parent_id, name from children where id = $1', [childId]);
  if (!child) return;
  await notifyParent(child.parent_id, {
    type: 'code',
    title: `${child.name} used an unlock code`,
    body: `${minutes} min${deviceName ? ` on ${deviceName}` : ''}.`,
  });
}
