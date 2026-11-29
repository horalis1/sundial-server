import { api, esc, timeAgo, toast } from '../app.js';

const READY_TIMEOUT_MS = 10000;

const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const isAppleMobile = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function keyBytes(base64url) {
  const base64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
}

function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? 'Android' : isAppleMobile() ? 'iPhone or iPad' : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'Mac' : /Linux|CrOS/.test(ua) ? 'Linux' : 'this device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return `${browser} on ${os}`;
}

async function readyRegistration() {
  await navigator.serviceWorker.register('/sw.js');
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => { setTimeout(() => reject(new Error('The notification helper did not start.')), READY_TIMEOUT_MS); }),
  ]);
}

async function existingSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return reg ? reg.pushManager.getSubscription().catch(() => null) : null;
}

async function turnOn(publicKey, staleSubscription) {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') throw new Error('Notifications were not allowed. You can allow them in your browser’s site settings.');
  const reg = await readyRegistration();
  if (staleSubscription) await staleSubscription.unsubscribe().catch(() => {});
  let subscription;
  try {
    subscription = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) });
  } catch {
    throw new Error('This browser couldn’t connect to its notification service. Try again, or use Chrome, Edge, Firefox or Safari.');
  }
  await api('/push/subscribe', { method: 'POST', body: { subscription: subscription.toJSON(), label: deviceLabel() } });
}

function statusBlock(info, here) {
  if (!pushSupported() && isAppleMobile() && !isInstalled()) {
    return `<p class="muted">On iPhone and iPad, add Sundial to your Home Screen first: tap <b>Share</b>, then <b>Add to Home Screen</b>.
      Open Sundial from the new icon and come back to this page.</p>`;
  }
  if (!pushSupported()) return '<p class="muted">This browser can’t receive notifications from websites. Try Chrome, Edge, Firefox or Safari.</p>';
  if (Notification.permission === 'denied') {
    return '<p class="muted">Notifications are blocked for this site. Allow them in your browser’s site settings, then reload this page.</p>';
  }
  if (here) {
    return `<p><span class="pill ok">On for this device</span></p>
      <div class="hstack" style="margin-top:14px"><button class="btn" id="push-test">Send a test</button><button class="btn" id="push-off">Turn off on this device</button></div>`;
  }
  return '<button class="btn primary" id="push-on">Turn on for this device</button>';
}

export async function renderNotifications(el) {
  const [info, subscription, me] = await Promise.all([api('/push'), existingSubscription(), api('/me')]);
  const here = subscription && info.devices.some((d) => d.endpoint === subscription.endpoint) ? subscription : null;
  const rerender = () => renderNotifications(el).catch((err) => toast(err.message, { error: true }));

  el.innerHTML = `
    <div class="setting">
      <h3>Phone notifications</h3>
      <p class="muted">Get a notification when your kids ask for more time, with <b>Approve</b> and <b>Decline</b> right on it.
        You’ll also hear when an unlock code is used.</p>
      ${statusBlock(info, here)}
    </div>
    <div class="setting">
      <h3>Devices that get notifications</h3>
      ${info.devices.length ? info.devices.map((d) => `<div class="hstack" style="justify-content:space-between;padding:8px 0">
          <span>${esc(d.label || 'Unknown device')}${here && d.endpoint === here.endpoint ? ' <span class="muted">(this one)</span>' : ''}
            <span class="muted small"> · added ${esc(timeAgo(d.createdAt))}</span></span>
          <button class="link-btn quiet" data-remove="${esc(d.endpoint)}">Remove</button></div>`).join('')
        : '<p class="muted">None yet.</p>'}
    </div>
    <div class="setting">
      <h3>Weekly report</h3>
      <p class="muted">On Sunday evening, get a summary of each child’s week on the devices above. You can always see it under <a href="#/report">Reports</a>.</p>
      <label class="toggle"><input type="checkbox" id="weekly" ${me.weeklyReport ? 'checked' : ''}><span class="track"></span><span>Send me the weekly report</span></label>
    </div>`;

  el.querySelector('#weekly').addEventListener('change', async (e) => {
    try {
      await api('/settings/report', { method: 'PUT', body: { weekly: e.target.checked } });
      toast(e.target.checked ? 'You’ll get the weekly report on Sunday evenings' : 'Weekly report notifications are off');
    } catch (err) {
      e.target.checked = !e.target.checked;
      toast(err.message, { error: true });
    }
  });

  el.querySelector('#push-on')?.addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await turnOn(info.publicKey, subscription);
      toast('Notifications are on for this device');
    } catch (err) {
      toast(err.message || 'This browser could not turn on notifications.', { error: true });
    }
    rerender();
  });
  el.querySelector('#push-off')?.addEventListener('click', async () => {
    await api('/push/unsubscribe', { method: 'POST', body: { endpoint: here.endpoint } });
    await here.unsubscribe().catch(() => {});
    toast('Notifications are off for this device');
    rerender();
  });
  el.querySelector('#push-test')?.addEventListener('click', async () => {
    try {
      const { sent } = await api('/push/test', { method: 'POST', body: {} });
      toast(`Sent a test to ${sent} device${sent === 1 ? '' : 's'}`);
    } catch (err) {
      toast(err.message, { error: true });
    }
  });
  el.querySelectorAll('[data-remove]').forEach((button) => button.addEventListener('click', async () => {
    const endpoint = button.dataset.remove;
    await api('/push/unsubscribe', { method: 'POST', body: { endpoint } });
    if (here && here.endpoint === endpoint) await here.unsubscribe().catch(() => {});
    rerender();
  }));
}
