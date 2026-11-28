import { api, esc, ic, toast, state } from '../app.js';

export async function renderSettings(main) {
  const me = await api('/me');
  state.me = me;
  main.innerHTML = `
    <div class="page-head"><div class="grow"><h1>Settings</h1></div></div>
    <div class="card card-pad">
      <div class="hstack" style="gap:16px;align-items:flex-start">
        ${ic('key', 'lg')}
        <div style="flex:1">
          <h3>Parent PIN</h3>
          <p class="muted" style="margin:4px 0 12px">Type this PIN on a locked PC to unlock it for a while, or to close Sundial. It works even when the PC is offline.
            ${me.hasPin ? '<span class="pill ok" style="margin-left:4px">Set</span>' : '<span class="pill warn" style="margin-left:4px">Not set</span>'}</p>
          <form id="pin-form" class="hstack">
            <input type="password" name="pin" inputmode="numeric" pattern="[0-9]*" placeholder="${me.hasPin ? 'New PIN' : '4 to 10 digits'}" maxlength="10" autocomplete="new-password" style="width:180px">
            <button class="btn primary" type="submit">${me.hasPin ? 'Change PIN' : 'Set PIN'}</button>
          </form>
          <p class="muted small" style="margin-top:8px">Use at least 6 digits that your kids don't know.</p>
        </div>
      </div>
    </div>
    <div class="card card-pad">
      <div class="hstack" style="gap:16px;align-items:flex-start">
        ${ic('lock', 'lg')}
        <div style="flex:1">
          <h3>Password</h3>
          <p class="muted" style="margin:4px 0 12px">Signed in as <b>${esc(me.email)}</b></p>
          <form id="pw-form" class="hstack">
            <input type="password" name="current" placeholder="Current password" autocomplete="current-password">
            <input type="password" name="next" placeholder="New password" autocomplete="new-password">
            <button class="btn" type="submit">Change password</button>
          </form>
        </div>
      </div>
    </div>
    <div class="card card-pad">
      <div class="hstack" style="gap:16px">
        ${ic('signout', 'lg')}
        <div style="flex:1"><h3>Sign out</h3><p class="muted">Sign out of Sundial on this browser.</p></div>
        <button class="btn" id="logout">Sign out</button>
      </div>
    </div>`;

  main.querySelector('#pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/settings/pin', { method: 'PUT', body: { pin: e.target.pin.value } });
      toast('Parent PIN saved. Your kids’ PCs get it on their next sync.');
      renderSettings(main);
    } catch (err) {
      toast(err.message, { error: true });
    }
  });
  main.querySelector('#pw-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/me/password', { method: 'POST', body: { current: e.target.current.value, next: e.target.next.value } });
      toast('Password changed');
      e.target.reset();
    } catch (err) {
      toast(err.message, { error: true });
    }
  });
  main.querySelector('#logout').addEventListener('click', async () => {
    await api('/auth/logout', { method: 'POST', body: {} });
    state.me = null;
    state.family = null;
    location.hash = '#/login';
  });
}
