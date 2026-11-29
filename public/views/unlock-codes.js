import { api, dialog, esc, minutesLabel } from '../app.js';

const DEFAULT_MINUTES = 30;

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });

function codeRow(c) {
  const status = c.usedAt
    ? `<span class="pill">Used at ${esc(clock(c.usedAt))}${c.usedDevice ? ` on ${esc(c.usedDevice)}` : ''}</span>`
    : '<span class="pill ok">Not used yet</span>';
  return `<div class="code-row ${c.usedAt ? 'used' : ''}"><span class="code-small">${esc(c.code)}</span><span class="muted">${minutesLabel(c.minutes)}</span>${status}</div>`;
}

export async function unlockCodeDialog(child) {
  const today = await api(`/children/${child.id}/codes`);
  let minutes = today.choices.includes(DEFAULT_MINUTES) ? DEFAULT_MINUTES : today.choices[0];
  let codes = today.codes;

  const listHtml = () => (codes.length
    ? `<h3 style="margin-top:6px">Today’s codes</h3><div class="code-list">${[...codes].reverse().map(codeRow).join('')}</div>`
    : '');

  dialog(`<div class="d-body">
      <h2>Unlock code for ${esc(child.name)}</h2>
      <p class="muted">Read the code to ${esc(child.name)} over the phone or in a message. It unlocks any of their PCs for the time you pick,
        works <b>once</b>, and stops working at midnight. It works even if their PC is offline.</p>
      <div class="chips" id="code-minutes">${today.choices.map((m) => `<button type="button" class="chip ${m === minutes ? 'on' : ''}" data-m="${m}">${minutesLabel(m)}</button>`).join('')}</div>
      <div id="code-result"></div>
      <div class="error"></div>
      <div id="code-list">${listHtml()}</div>
    </div>
    <div class="d-foot"><button class="btn" data-close>Done</button><button class="btn primary" type="submit">Make a code</button></div>`, {
    onOpen(d) {
      d.querySelector('#code-minutes').addEventListener('click', (e) => {
        const chip = e.target.closest('[data-m]');
        if (!chip) return;
        minutes = Number(chip.dataset.m);
        d.querySelectorAll('#code-minutes .chip').forEach((c) => c.classList.toggle('on', c === chip));
      });
    },
    async onSubmit(form, d) {
      d.querySelector('.error').textContent = '';
      const { code } = await api(`/children/${child.id}/codes`, { method: 'POST', body: { minutes } });
      codes = [...codes, code];
      d.querySelector('#code-result').innerHTML = `<div class="code-box">
          <div class="code-big">${esc(code.code)}</div>
          <div class="muted">${minutesLabel(code.minutes)} · works once · until midnight</div>
        </div>`;
      d.querySelector('#code-list').innerHTML = listHtml();
      return true;
    },
  });
}
