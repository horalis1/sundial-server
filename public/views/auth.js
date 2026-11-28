import { api, state } from '../app.js';

export function renderAuth(root, mode) {
  const signup = mode === 'signup';
  root.innerHTML = `<div class="auth">
    <div class="auth-box">
      <img class="logo" src="/logo/sundial-128.png" alt="">
      <h1>${signup ? 'Create your family account' : 'Sign in to Sundial'}</h1>
      <p class="muted" style="margin-top:8px">${signup
        ? 'Set screen time limits and app limits for your kids, and answer their requests for more time from anywhere.'
        : 'Manage screen time for your family.'}</p>
      <form id="auth-form" novalidate>
        <label class="field">Email<input type="email" name="email" autocomplete="email" required></label>
        <label class="field">Password<input type="password" name="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required minlength="8"></label>
        <div class="error" id="auth-error"></div>
        <button class="btn primary lg" type="submit">${signup ? 'Create account' : 'Sign in'}</button>
      </form>
      <p class="muted" style="margin-top:20px;text-align:center">${signup
        ? 'Already have an account? <a href="#/login">Sign in</a>'
        : 'New to Sundial? <a href="#/signup">Create an account</a>'}</p>
    </div>
  </div>`;
  const form = root.querySelector('#auth-form');
  form.email.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = form.querySelector('button');
    btn.disabled = true;
    try {
      state.me = await api(signup ? '/auth/signup' : '/auth/login', {
        method: 'POST', body: { email: form.email.value, password: form.password.value },
      });
      state.family = null;
      location.hash = '#/';
    } catch (err) {
      root.querySelector('#auth-error').textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
}
