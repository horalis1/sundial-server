import { formatDuration } from '/shared/rules.js';
import {
  api, avatar, dialog, esc, loadFamily, minutesLabel, state, rerender, currentToken, isCurrent, timeAgo, toast,
} from '../app.js';
import { statusLine, timeLeft, weekChart } from './common.js';
import { amountPickerHtml, bindAmountPicker, rememberRecentAmounts } from './amount-picker.js';

const REFRESH_MS = 30000;

function askedFor(r) {
  return r.kind === 'app' ? `${minutesLabel(r.minutes)} more on ${esc(r.appName || r.appKey)}` : `${minutesLabel(r.minutes)} more of screen time`;
}

function heroRequest(r, child) {
  const used = child ? Math.round(child.usage.total / 60) : null;
  const limit = child?.status.limitMin;
  return `<section class="hero" data-request="${r.id}">
    <div class="grow">
      <div class="eyebrow">${esc(r.childName)} is asking for more time · ${esc(timeAgo(r.createdAt))}</div>
      <h2>${askedFor(r)}</h2>
      ${r.message ? `<div class="quote">“${esc(r.message)}”</div>` : ''}
      <div class="actions">
        <button class="btn solid" data-act="approve">Approve ${minutesLabel(r.minutes)}</button>
        <button class="btn" data-act="other">Other amount</button>
        <button class="btn" data-act="deny">Decline</button>
      </div>
    </div>
    ${used != null ? `<div class="side"><span>${esc(r.childName)} has used</span><b>${formatDuration(used)}</b>
      <span>${limit != null ? `of ${formatDuration(limit)} today` : 'today'}</span></div>` : ''}
  </section>`;
}

function moreRequest(r) {
  return `<div class="more-requests" data-request="${r.id}">
    <span>${esc(r.childName)} wants <b>${askedFor(r)}</b></span>
    <button class="link-btn" data-act="approve">Approve</button>
    <button class="link-btn" data-act="other">Other amount</button>
    <button class="link-btn quiet" data-act="deny">Decline</button>
  </div>`;
}

function childColumn(child) {
  const left = timeLeft(child);
  const top = child.topApps.length
    ? `Most used today: <b>${child.topApps.map((a) => `${esc(a.name)} ${formatDuration(a.usedSec / 60)}`).join(', ')}</b>`
    : 'Nothing used yet today';
  return `<article class="kid" data-child="${child.id}" tabindex="0">
    <div class="kid-head">${avatar(child)}
      <div><div class="name">${esc(child.name)}</div><div class="muted small">${statusLine(child)}</div></div></div>
    <div class="big-number">${left.big}</div>
    <div class="left-of">${left.small}</div>
    ${left.fraction != null ? `<div class="progress"><i style="width:${Math.round(left.fraction * 100)}%"></i></div>` : ''}
    <div class="chart-title">Last 7 days</div>
    ${weekChart(child.history)}
    <div class="most-used">${top}</div>
  </article>`;
}

function welcome() {
  return `<div class="page-head"><div class="grow"><h1>Welcome to Sundial</h1>
      <p class="muted" style="margin-top:6px">Add a child, then pair their Windows or Linux computer with a code. Their limits start working right away.</p></div></div>
    <button class="btn primary lg" id="add-child">Add a child</button>`;
}

async function answer(request, action, minutes) {
  const res = await api(`/requests/${request.id}/${action}`, { method: 'POST', body: action === 'approve' ? { minutes } : {} });
  rememberRecentAmounts(res.recentMinutes);
  toast(action === 'approve' ? `${request.childName} got ${minutesLabel(minutes)} more` : `Declined ${request.childName}'s request`);
  rerender();
}

function otherAmountDialog(request) {
  let chosenMinutes;
  dialog(`<div class="d-body">
      <h2>Give ${esc(request.childName)} more time</h2>
      <p class="muted">${esc(request.childName)} asked for ${askedFor(request)}.</p>
      ${amountPickerHtml({ requested: request.minutes })}
      <div class="error"></div>
    </div>
    <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Give time</button></div>`, {
    onOpen(d) { chosenMinutes = bindAmountPicker(d); },
    async onSubmit() { await answer(request, 'approve', chosenMinutes()); },
  });
}

export async function renderFamily(main) {
  const token = currentToken();
  const [children, { requests }] = await Promise.all([loadFamily(), api('/requests')]);
  if (!isCurrent(token)) return;
  const pending = requests.filter((r) => r.status === 'pending');
  const childById = new Map(children.map((c) => [c.id, c]));
  const today = new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

  if (!children.length) {
    main.innerHTML = welcome();
    main.querySelector('#add-child').addEventListener('click', addChildDialog);
    return;
  }

  main.innerHTML = `
    ${pending.length ? heroRequest(pending[0], childById.get(pending[0].childId)) : ''}
    ${pending.slice(1).map(moreRequest).join('')}
    <div class="section-title" ${pending.length ? '' : 'style="margin-top:0"'}><h2>Today</h2><span class="muted">${today}</span></div>
    <div class="today-grid">${children.map(childColumn).join('')}</div>
    <p style="margin-top:32px"><button class="link-btn" id="add-child">+ Add a child</button></p>`;

  main.querySelectorAll('[data-request]').forEach((el) => {
    const request = pending.find((r) => r.id === el.dataset.request);
    el.querySelectorAll('[data-act]').forEach((button) => button.addEventListener('click', async () => {
      if (button.dataset.act === 'other') return otherAmountDialog(request);
      el.querySelectorAll('button').forEach((b) => { b.disabled = true; });
      try {
        await answer(request, button.dataset.act, request.minutes);
      } catch (err) {
        toast(err.message, { error: true });
        el.querySelectorAll('button').forEach((b) => { b.disabled = false; });
      }
    }));
  });
  main.querySelectorAll('.kid').forEach((el) => {
    const open = () => { location.hash = `#/child/${el.dataset.child}`; };
    el.addEventListener('click', open);
    el.addEventListener('keydown', (e) => e.key === 'Enter' && open());
  });
  main.querySelector('#add-child').addEventListener('click', addChildDialog);

  setTimeout(function refresh() {
    if (!isCurrent(token)) return;
    if (document.hidden || document.querySelector('dialog[open]')) return setTimeout(refresh, REFRESH_MS);
    renderFamily(main).catch(() => {});
  }, REFRESH_MS);
}

export function addChildDialog() {
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  dialog(`<div class="d-body">
      <h2>Add a child</h2>
      <p class="muted">Each child gets their own schedule, shared across all of their devices.</p>
      <label class="field">Name<input type="text" name="name" maxlength="40" required autofocus></label>
      <p class="muted small">New children start with 2 hours a day between 7:00 AM and 9:00 PM. You can change this next.</p>
      <div class="error"></div>
    </div>
    <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Add</button></div>`, {
    async onSubmit(form) {
      const name = String(form.get('name') || '').trim();
      if (!name) throw new Error('Enter a name.');
      const child = await api('/children', { method: 'POST', body: { name, timezone } });
      state.family = null;
      location.hash = `#/child/${child.id}`;
      rerender();
    },
  });
}
