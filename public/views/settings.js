import { api, applyAppearance, esc, toast, state } from '../app.js';
import { renderNotifications } from './notifications.js';

const SECTIONS = [
  ['appearance', 'Appearance'],
  ['notifications', 'Notifications'],
  ['pin', 'Parent PIN'],
  ['account', 'Account'],
];

const ACCENTS = [
  ['#2457C5', 'Dusk blue'],
  ['#0B7A75', 'Teal'],
  ['#D9480F', 'Sunset'],
  ['#C4314B', 'Crimson'],
  ['#2E7D32', 'Forest'],
  ['#4A4A4A', 'Graphite'],
];

const THEMES = [
  ['light', 'Light'],
  ['dark', 'Dark'],
  ['system', 'Match my device'],
];

function contrastWithWhite(hex) {
  const channel = (i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  return 1.05 / (luminance + 0.05);
}

function miniPage(theme) {
  return `<div class="mini ${theme}"><i class="m-bar"></i><i class="m-hero"></i><i></i><i class="m-short"></i></div>`;
}

function appearanceSection(me) {
  const custom = !ACCENTS.some(([hex]) => hex === me.accent);
  const readable = contrastWithWhite(me.accent) >= 4.5;
  return `<div class="setting">
      <h3>Theme</h3>
      <p class="muted">Applies to this website on all your devices.</p>
      <div class="theme-tiles">${THEMES.map(([value, label]) => `<label class="theme-tile ${me.theme === value ? 'on' : ''}">
          <span class="preview">${value === 'system' ? `<span class="half">${miniPage('light')}</span><span class="half">${miniPage('dark')}</span>` : miniPage(value)}</span>
          <span class="label"><input type="radio" name="theme" value="${value}" ${me.theme === value ? 'checked' : ''}>${label}</span>
        </label>`).join('')}</div>
    </div>
    <div class="setting">
      <h3>Accent color</h3>
      <p class="muted">Used for buttons, highlights and charts on this website.</p>
      <div class="swatches">${ACCENTS.map(([hex, label]) => `<button type="button" class="swatch ${me.accent === hex ? 'on' : ''}" data-accent="${hex}">
          <span class="circle" style="background:${hex}"></span>${label}</button>`).join('')}
        <label class="swatch ${custom ? 'on' : ''}"><span class="circle custom" style="${custom ? `background:${me.accent}` : ''}"><input type="color" id="picker" value="${me.accent}"></span>Custom</label>
      </div>
      <form id="hex-form" class="hstack" style="margin-top:22px">
        <label class="muted" for="hex">Or enter a color code</label>
        <input type="text" id="hex" name="hex" value="${esc(me.accent)}" maxlength="7" spellcheck="false" style="width:120px">
        <button class="btn" type="submit">Use</button>
      </form>
      <p class="small ${readable ? 'muted' : 'warn-text'}" style="margin-top:10px">${readable ? 'White text is easy to read on this color.' : 'White text is hard to read on this color. Try a darker one.'}</p>
    </div>
    <p class="muted small" style="margin-top:24px">Your kids choose their own lock screen color and theme in Sundial on their PC. Changes here save automatically.</p>`;
}

function pinSection(me) {
  return `<div class="setting">
      <h3>Parent PIN ${me.hasPin ? '<span class="pill ok" style="margin-left:6px">Set</span>' : '<span class="pill warn" style="margin-left:6px">Not set</span>'}</h3>
      <p class="muted">Type this PIN on a locked PC to unlock it for a while, or to close Sundial. It works even when the PC is offline.</p>
      <form id="pin-form" class="hstack">
        <input type="password" name="pin" inputmode="numeric" pattern="[0-9]*" placeholder="${me.hasPin ? 'New PIN' : '4 to 10 digits'}" maxlength="10" autocomplete="new-password" style="width:180px">
        <button class="btn primary" type="submit">${me.hasPin ? 'Change PIN' : 'Set PIN'}</button>
      </form>
      <p class="muted small" style="margin-top:10px">Use at least 6 digits that your kids don't know.</p>
    </div>`;
}

function accountSection(me) {
  return `<div class="setting">
      <h3>Password</h3>
      <p class="muted">Signed in as <b>${esc(me.email)}</b></p>
      <form id="pw-form" class="hstack">
        <input type="password" name="current" placeholder="Current password" autocomplete="current-password">
        <input type="password" name="next" placeholder="New password" autocomplete="new-password">
        <button class="btn" type="submit">Change password</button>
      </form>
    </div>
    <div class="setting">
      <h3>Sign out</h3>
      <p class="muted">Sign out of Sundial on this browser.</p>
      <button class="btn" id="logout">Sign out</button>
    </div>`;
}

async function saveAppearance(main, me, changes) {
  const next = { theme: me.theme, accent: me.accent, ...changes };
  applyAppearance(next);
  try {
    const saved = await api('/settings/appearance', { method: 'PUT', body: next });
    Object.assign(me, saved);
    state.me = me;
    renderSettings(main, 'appearance');
  } catch (err) {
    applyAppearance(me);
    toast(err.message, { error: true });
  }
}

export async function renderSettings(main, section = 'appearance') {
  const me = await api('/me');
  state.me = me;
  if (!SECTIONS.some(([key]) => key === section)) section = 'appearance';
  const body = section === 'pin' ? pinSection(me)
    : section === 'account' ? accountSection(me)
      : section === 'notifications' ? '<div id="notifications"><div class="spinner"></div></div>'
        : appearanceSection(me);
  main.innerHTML = `
    <div class="page-head"><div class="grow"><h1>Settings</h1></div></div>
    <div class="settings-layout">
      <nav class="settings-nav">${SECTIONS.map(([key, label]) => `<a href="#/settings/${key}" class="${key === section ? 'on' : ''}">${label}</a>`).join('')}</nav>
      <div>${body}</div>
    </div>`;

  const notificationsEl = main.querySelector('#notifications');
  if (notificationsEl) renderNotifications(notificationsEl).catch((err) => { notificationsEl.innerHTML = `<p class="error">${esc(err.message)}</p>`; });
  main.querySelectorAll('input[name="theme"]').forEach((input) => input.addEventListener('change', () => saveAppearance(main, me, { theme: input.value })));
  main.querySelectorAll('[data-accent]').forEach((button) => button.addEventListener('click', () => saveAppearance(main, me, { accent: button.dataset.accent })));
  main.querySelector('#picker')?.addEventListener('change', (e) => saveAppearance(main, me, { accent: e.target.value.toUpperCase() }));
  main.querySelector('#hex-form')?.addEventListener('submit', (e) => {
    e.preventDefault();
    let hex = e.target.hex.value.trim().toUpperCase();
    if (!hex.startsWith('#')) hex = `#${hex}`;
    if (!/^#[0-9A-F]{6}$/.test(hex)) return toast('Color codes look like #2457C5.', { error: true });
    saveAppearance(main, me, { accent: hex });
  });

  main.querySelector('#pin-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/settings/pin', { method: 'PUT', body: { pin: e.target.pin.value } });
      toast('Parent PIN saved. Your kids’ PCs get it on their next sync.');
      renderSettings(main, 'pin');
    } catch (err) {
      toast(err.message, { error: true });
    }
  });
  main.querySelector('#pw-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/me/password', { method: 'POST', body: { current: e.target.current.value, next: e.target.next.value } });
      toast('Password changed');
      e.target.reset();
    } catch (err) {
      toast(err.message, { error: true });
    }
  });
  main.querySelector('#logout')?.addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST', body: {} });
    state.me = null;
    state.family = null;
    location.hash = '#/login';
  });
}
