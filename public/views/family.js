import { api, avatar, dialog, esc, ic, loadFamily, state, rerender, currentToken, isCurrent } from '../app.js';
import { childRing, todayLine, statusPill, COLORS } from './common.js';

export async function renderFamily(main) {
  const token = currentToken();
  const children = await loadFamily();
  if (!isCurrent(token)) return;

  const cards = children.map((c) => {
    const online = c.devices.filter((d) => d.online).length;
    return `<div class="card kid-card" data-id="${c.id}" tabindex="0">
      <div class="top">${avatar(c)}<div style="flex:1"><h3>${esc(c.name)}</h3><div class="muted small">${esc(todayLine(c))}</div></div>${statusPill(c)}</div>
      <div class="stats">
        ${childRing(c)}
        <div class="facts">
          <div>${ic('device', 'sm')} ${c.devices.length ? `${online} of ${c.devices.length} device${c.devices.length === 1 ? '' : 's'} online` : 'No devices paired'}</div>
          <div>${ic('apps', 'sm')} ${Object.keys(c.status.apps).length} app rule${Object.keys(c.status.apps).length === 1 ? '' : 's'}</div>
          <div>${ic('hand', 'sm')} ${c.pending ? `<b style="color:var(--accent)">${c.pending} waiting for you</b>` : 'No requests'}</div>
        </div>
      </div>
    </div>`;
  }).join('');

  main.innerHTML = `
    <div class="page-head"><div class="grow"><h1>Your family</h1>
      <p class="muted" style="margin-top:4px">See how much screen time everyone has left today.</p></div></div>
    ${children.length ? '' : `<div class="card card-pad" style="margin-bottom:16px;display:flex;gap:16px;align-items:center">
      <img src="/logo/sundial-128.png" width="48" height="48" alt="">
      <div><h3>Welcome to Sundial</h3><p class="muted">Add a child, then pair their Windows PC with a code. Their screen time limits start working right away.</p></div></div>`}
    <div class="grid">${cards}<button class="add-card" id="add-child">${ic('plus', 'lg')}<span>Add a child</span></button></div>`;

  main.querySelectorAll('.kid-card').forEach((el) => {
    const go = () => { location.hash = `#/child/${el.dataset.id}`; };
    el.addEventListener('click', go);
    el.addEventListener('keydown', (e) => e.key === 'Enter' && go());
  });
  main.querySelector('#add-child').addEventListener('click', addChildDialog);

  setTimeout(function tick() {
    if (!isCurrent(token)) return;
    if (document.hidden) return setTimeout(tick, 30000);
    renderFamily(main).catch(() => {});
  }, 30000);
}

export function addChildDialog() {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const swatches = COLORS.map((c, i) => `<label style="cursor:pointer"><input type="radio" name="color" value="${c}" ${i === (state.family?.length || 0) % COLORS.length ? 'checked' : ''} style="display:none">
    <span class="avatar sm swatch" style="--c:${c};outline-offset:2px"></span></label>`).join('');
  dialog(`<div class="d-body">
      <h2>Add a child</h2>
      <p class="muted">Each child gets their own screen time schedule. You can share it across all of their devices.</p>
      <label class="field">Name<input type="text" name="name" maxlength="40" required autofocus></label>
      <div class="field"><b>Colour</b><div class="hstack" id="swatches">${swatches}</div></div>
      <p class="muted small">New children start with 2 hours a day between 7:00 AM and 9:00 PM. You can change this next.</p>
      <div class="error"></div>
    </div>
    <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Add</button></div>`, {
    onOpen(d) {
      const paint = () => d.querySelectorAll('#swatches label').forEach((l) => {
        l.querySelector('.swatch').style.outline = l.querySelector('input').checked ? '2px solid var(--text)' : 'none';
      });
      d.querySelector('#swatches').addEventListener('change', paint);
      paint();
    },
    async onSubmit(form) {
      const name = String(form.get('name') || '').trim();
      if (!name) throw new Error('Enter a name.');
      const child = await api('/children', { method: 'POST', body: { name, color: form.get('color'), timezone: tz } });
      state.family = null;
      location.hash = `#/child/${child.id}`;
      rerender();
    },
  });
}
