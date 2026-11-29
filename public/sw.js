const ICON = '/logo/sundial-192.png';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { title: 'Sundial', body: event.data ? event.data.text() : '' };
  }
  const isRequest = data.type === 'request';
  event.waitUntil(self.registration.showNotification(data.title || 'Sundial', {
    body: data.body || '',
    icon: ICON,
    tag: isRequest ? `request-${data.requestId}` : `sundial-${data.type || 'note'}`,
    renotify: true,
    requireInteraction: isRequest,
    data,
    actions: isRequest ? [
      { action: 'approve', title: `Approve ${data.amount}` },
      { action: 'deny', title: 'Decline' },
    ] : [],
  }));
});

async function openSite(path) {
  const url = new URL(path, self.location.origin).href;
  const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  const existing = windows.find((w) => new URL(w.url).origin === self.location.origin);
  if (existing) {
    await existing.focus();
    return existing.navigate(url).catch(() => null);
  }
  return self.clients.openWindow(url);
}

async function answer(data, action) {
  const res = await fetch(`/api/requests/${encodeURIComponent(data.requestId)}/${action}`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(action === 'approve' ? { minutes: data.minutes } : {}),
  }).catch(() => null);
  if (res && res.status === 401) return openSite('/#/requests');
  let title;
  if (res && res.ok) title = action === 'approve' ? `${data.childName} got ${data.amount} more` : `Declined ${data.childName}'s request`;
  else title = (res && (await res.json().catch(() => null))?.error) || "Couldn't reach Sundial. Open it to answer.";
  return self.registration.showNotification(title, { icon: ICON, tag: `request-${data.requestId}`, silent: true, data: { type: 'done' } });
}

self.addEventListener('notificationclick', (event) => {
  const { notification } = event;
  const data = notification.data || {};
  notification.close();
  if (data.type === 'request' && (event.action === 'approve' || event.action === 'deny')) {
    event.waitUntil(answer(data, event.action));
    return;
  }
  const path = data.type === 'request' ? '/#/requests' : data.type === 'report' ? `/#/report/${data.week || ''}` : '/#/';
  event.waitUntil(openSite(path));
});
