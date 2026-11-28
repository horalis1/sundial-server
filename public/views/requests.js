import { api, esc, ic, toast, timeAgo, currentToken, isCurrent, minutesLabel, rerender } from '../app.js';
import { amountPickerHtml, bindAmountPicker, rememberRecentAmounts } from './amount-picker.js';

function what(r) {
  if (r.kind === 'app') return `${minutesLabel(r.minutes)} more on <b>${esc(r.appName || r.appKey)}</b>`;
  return `${minutesLabel(r.minutes)} more screen time`;
}

export async function renderRequests(main) {
  const token = currentToken();
  const { requests } = await api('/requests');
  if (!isCurrent(token)) return;
  const pending = requests.filter((r) => r.status === 'pending');
  const done = requests.filter((r) => r.status !== 'pending');

  const pendingRow = (r) => `<div class="req" data-id="${r.id}">
      <span class="avatar" style="--c:${esc(r.childColor)}">${esc(r.childName.charAt(0).toUpperCase())}</span>
      <div class="body">
        <div><b>${esc(r.childName)}</b> wants ${what(r)}</div>
        <div class="muted small">${esc(timeAgo(r.createdAt))}${r.deviceName ? ` · on ${esc(r.deviceName)}` : ''}</div>
        ${r.message ? `<div class="msg">“${esc(r.message)}”</div>` : ''}
        <div class="req-amount">${amountPickerHtml({ requested: r.minutes })}</div>
      </div>
      <div class="actions">
        <button class="btn primary approve">${ic('check', 'sm')} Approve</button>
        <button class="btn deny">${ic('close', 'sm')} Decline</button>
      </div>
    </div>`;

  const doneRow = (r) => `<div class="row">
      <span class="avatar sm" style="--c:${esc(r.childColor)}">${esc(r.childName.charAt(0).toUpperCase())}</span>
      <div class="grow"><div>${esc(r.childName)} asked for ${what(r)}</div>
        <div class="sub">${esc(timeAgo(r.createdAt))}</div></div>
      ${r.status === 'approved'
        ? `<span class="pill ok">${ic('check', 'sm')} Gave ${minutesLabel(r.grantedMin)}</span>`
        : `<span class="pill">${ic('close', 'sm')} Declined</span>`}
    </div>`;

  main.innerHTML = `
    <div class="page-head"><div class="grow"><h1>Requests</h1>
      <p class="muted" style="margin-top:4px">When your kids run out of time, they can ask you for more from their PC.</p></div>
      <button class="btn" id="refresh">${ic('refresh', 'sm')} Refresh</button></div>
    <div class="card">${pending.length ? pending.map(pendingRow).join('') : `<div class="empty">${ic('hand', 'xl')}<p>No requests right now.</p></div>`}</div>
    ${done.length ? `<h3 style="margin:28px 0 12px">Earlier this week</h3><div class="card">${done.map(doneRow).join('')}</div>` : ''}`;

  main.querySelector('#refresh').addEventListener('click', () => rerender());
  let parentIsChoosing = false;
  main.querySelectorAll('.req').forEach((el) => {
    const r = pending.find((x) => x.id === el.dataset.id);
    const chosenMinutes = bindAmountPicker(el);
    el.addEventListener('click', () => { parentIsChoosing = true; });
    const act = async (action) => {
      el.querySelectorAll('button').forEach((b) => (b.disabled = true));
      try {
        const minutes = action === 'approve' ? chosenMinutes() : null;
        const res = await api(`/requests/${r.id}/${action}`, { method: 'POST', body: action === 'approve' ? { minutes } : {} });
        rememberRecentAmounts(res.recentMinutes);
        toast(action === 'approve' ? `${r.childName} got ${minutesLabel(minutes)} more` : `Declined ${r.childName}'s request`);
        rerender();
      } catch (err) {
        toast(err.message, { error: true });
        el.querySelectorAll('button').forEach((b) => (b.disabled = false));
      }
    };
    el.querySelector('.approve').addEventListener('click', () => act('approve'));
    el.querySelector('.deny').addEventListener('click', () => act('deny'));
  });

  setTimeout(function tick() {
    if (!isCurrent(token)) return;
    if (document.hidden || parentIsChoosing) return setTimeout(tick, 15000);
    renderRequests(main).catch(() => {});
  }, 15000);
}
