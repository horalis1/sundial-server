import { api, avatar, dialog, esc, ic, toast, loadFamily, rerender, timeAgo, currentToken, isCurrent } from '../app.js';
import { deviceFlags } from './common.js';

export function deviceList(devices, { emptyText = 'No devices yet.' } = {}) {
  if (!devices.length) return `<div class="empty">${ic('device', 'xl')}<p>${esc(emptyText)}</p></div>`;
  return devices.map((d) => `<div class="row">
      <div class="app-icon">${ic('device')}</div>
      <div class="grow">
        <div class="hstack"><span class="title">${esc(d.name)}</span>
          ${d.online ? '<span class="pill ok"><span class="dot on"></span> Online</span>' : `<span class="pill">${ic('wifi-off', 'sm')} Offline · ${esc(timeAgo(d.lastSeen))}</span>`}
          ${d.online && d.locked ? `<span class="pill bad">${ic('lock', 'sm')} Locked</span>` : ''}
          ${deviceFlags(d)}</div>
        <div class="sub">Windows PC${d.version ? ` · Sundial ${esc(d.version)}` : ''}${d.online ? '' : ' · Limits still apply while offline'}</div>
      </div>
      <button class="btn subtle icon" data-dev-action="rename" data-id="${d.id}" data-name="${esc(d.name)}" title="Rename">${ic('edit', 'sm')}</button>
      <button class="btn subtle icon" data-dev-action="remove" data-id="${d.id}" data-name="${esc(d.name)}" title="Remove">${ic('trash', 'sm')}</button>
    </div>`).join('');
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-dev-action]');
  if (!b) return;
  const { id, name } = b.dataset;
  if (b.dataset.devAction === 'rename') {
    dialog(`<div class="d-body"><h2>Rename device</h2>
        <label class="field">Name<input type="text" name="name" value="${esc(name)}" maxlength="60" autofocus></label><div class="error"></div></div>
      <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div>`, {
      async onSubmit(form) {
        await api(`/devices/${id}`, { method: 'PATCH', body: { name: form.get('name') } });
        toast('Device renamed');
        rerender();
      },
    });
  } else {
    dialog(`<div class="d-body"><h2>Remove ${esc(name)}?</h2>
        <p class="muted">Sundial on this PC will stop enforcing limits and ask to be paired again.</p><div class="error"></div></div>
      <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit" style="background:var(--danger)">Remove</button></div>`, {
      async onSubmit() {
        await api(`/devices/${id}`, { method: 'DELETE' });
        toast(`${name} was removed`);
        rerender();
      },
    });
  }
});

export async function pairDialog(child) {
  const { code, expiresAt } = await api(`/children/${child.id}/pair`, { method: 'POST', body: {} });
  const startCount = (await api(`/children/${child.id}`)).devices.length;
  let timer;
  const d = dialog(`<div class="d-body">
      <h2>Add a device for ${esc(child.name)}</h2>
      <ol class="steps">
        <li>On ${esc(child.name)}'s Windows PC, run the <b>Sundial setup</b> as an administrator.</li>
        <li>When Sundial opens, enter this server address: <code>${esc(location.origin)}</code></li>
        <li>Enter this pairing code:</li>
      </ol>
      <div class="code">${code.slice(0, 3)} ${code.slice(3)}</div>
      <p class="muted small" id="pair-status" style="text-align:center">Waiting for the PC… code expires in 15 minutes.</p>
      <p class="muted small">Tip: give ${esc(child.name)} a standard (not administrator) Windows account, so they can't uninstall Sundial.</p>
    </div>
    <div class="d-foot"><button class="btn primary" data-close>Done</button></div>`);
  d.addEventListener('close', () => {
    clearInterval(timer);
    rerender();
  });
  timer = setInterval(async () => {
    const statusEl = d.querySelector('#pair-status');
    if (!d.open) return clearInterval(timer);
    if (Date.now() > expiresAt) {
      statusEl.textContent = 'This code expired. Close this and try again.';
      return clearInterval(timer);
    }
    try {
      const c = await api(`/children/${child.id}`);
      if (c.devices.length > startCount) {
        clearInterval(timer);
        const dev = c.devices[c.devices.length - 1];
        statusEl.innerHTML = `<b style="color:var(--success)">${esc(dev.name)} is paired. Limits are now on.</b>`;
      }
    } catch {}
  }, 4000);
}

export async function renderDevices(main) {
  const token = currentToken();
  const family = await loadFamily();
  if (!isCurrent(token)) return;
  main.innerHTML = `
    <div class="page-head"><div class="grow"><h1>Devices</h1>
      <p class="muted" style="margin-top:4px">Windows PCs with Sundial. Each one is paired to a child.</p></div></div>
    ${family.length ? family.map((c) => `<div class="card">
      <div class="card-head">${avatar(c, 'sm')}<h3 class="grow">${esc(c.name)}</h3>
        <button class="btn" data-pair="${c.id}">${ic('plus', 'sm')} Add a device</button></div>
      ${deviceList(c.devices, { emptyText: `No devices for ${c.name} yet.` })}
    </div>`).join('') : `<div class="card"><div class="empty">${ic('family', 'xl')}<p>Add a child first, then pair their PC.</p>
      <a class="btn primary" href="#/">Go to Family</a></div></div>`}`;
  main.querySelectorAll('[data-pair]').forEach((b) => b.addEventListener('click', () => {
    pairDialog(family.find((c) => c.id === b.dataset.pair)).catch((err) => toast(err.message, { error: true }));
  }));
}
