import { generateRequestDetails, generateVAPIDKeys } from 'web-push';
import { kvGet, kvSetIfMissing, many, query } from './db.js';

const SUBJECT = process.env.PUSH_SUBJECT || 'https://github.com/horalis1/sundial-server';
const TTL_SEC = 60 * 60;
const SEND_TIMEOUT_MS = 10000;

let keysPromise = null;

export function vapidKeys() {
  keysPromise ??= (async () => {
    const saved = await kvGet('vapid_keys');
    return JSON.parse(saved || await kvSetIfMissing('vapid_keys', JSON.stringify(generateVAPIDKeys())));
  })().catch((err) => {
    keysPromise = null;
    throw err;
  });
  return keysPromise;
}

async function send(subscription, body, vapidDetails) {
  const details = generateRequestDetails(subscription, body, { vapidDetails, TTL: TTL_SEC, urgency: 'high' });
  const res = await fetch(details.endpoint, {
    method: details.method,
    headers: details.headers,
    body: details.body,
    redirect: 'error',
    signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
  });
  return res.status;
}

export async function notifyParent(parentId, payload) {
  const subscriptions = await many('select endpoint, p256dh, auth from push_subscriptions where parent_id = $1', [parentId]);
  if (!subscriptions.length) return 0;
  const { publicKey, privateKey } = await vapidKeys();
  const body = JSON.stringify(payload);
  const results = await Promise.all(subscriptions.map(async (s) => {
    try {
      const status = await send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, { subject: SUBJECT, publicKey, privateKey });
      if (status === 404 || status === 410) {
        await query('delete from push_subscriptions where endpoint = $1', [s.endpoint]);
        return false;
      }
      if (status >= 400) console.error(`Push to ${new URL(s.endpoint).host} failed with ${status}`);
      return status < 400;
    } catch (err) {
      console.error(`Push to ${new URL(s.endpoint).host} failed: ${err.message}`);
      return false;
    }
  }));
  return results.filter(Boolean).length;
}
