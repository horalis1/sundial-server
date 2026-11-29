import { renderAuth } from './views/auth.js';
import { renderFamily } from './views/family.js';
import { renderChild } from './views/child.js';
import { renderRequests } from './views/requests.js';
import { renderDevices } from './views/devices.js';
import { renderSettings } from './views/settings.js';
import { renderReport } from './views/report.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const ic = (name, cls = '') => `<span class="ic ${cls}" style="--icon:url(/icons/${name}.svg)" aria-hidden="true"></span>`;

export const initial = (name) => esc((name || '?').trim().charAt(0).toUpperCase());

export const avatar = (child, cls = '') => `<span class="avatar ${cls}" style="--c:${esc(child.color)}">${initial(child.name)}</span>`;

export async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`/api${path}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
    body: body !== undefined ? JSON.stringify(body) : undefined,
    credentials: 'same-origin',
  });
  let data = null;
  try {
    data = await res.json();
  } catch {}
  if (res.status === 401 && !path.startsWith('/auth')) {
    state.me = null;
    location.hash = '#/login';
    throw new Error('Please sign in.');
  }
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

export function toast(message, { error = false } = {}) {
  const el = document.createElement('div');
  el.className = `toast${error ? ' err' : ''}`;
  el.innerHTML = `${ic(error ? 'warning' : 'check')}<span>${esc(message)}</span>`;
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), 3500);
}

export function timeAgo(ms) {
  if (!ms) return 'never';
  const s = Math.round((Date.now() - ms) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} hr ago`;
  const d = Math.round(h / 24);
  return `${d} day${d === 1 ? '' : 's'} ago`;
}

export function ring(usedMin, limitMin, { size = 88, stroke = 8, label, sub } = {}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const frac = limitMin ? Math.min(1, usedMin / Math.max(1, limitMin)) : 0;
  const color = !limitMin ? 'var(--accent)' : frac >= 1 ? 'var(--danger)' : frac >= 0.85 ? '#f2a007' : 'var(--accent)';
  return `<div class="ring" style="width:${size}px;height:${size}px">
    <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--track)" stroke-width="${stroke}"/>
      <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
        stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - frac)}" ${frac === 0 ? 'opacity="0"' : ''}/>
    </svg>
    <div class="label"><div><b>${esc(label ?? '')}</b><span>${esc(sub ?? '')}</span></div></div>
  </div>`;
}

export function dialog(html, { onSubmit, onOpen } = {}) {
  const d = document.createElement('dialog');
  d.innerHTML = `<form method="dialog">${html}</form>`;
  document.body.append(d);
  d.addEventListener('close', () => d.remove());
  d.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); d.close(); }));
  const form = d.querySelector('form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onSubmit) return d.close();
    const btn = form.querySelector('button[type=submit]');
    if (btn) btn.disabled = true;
    try {
      const keep = await onSubmit(new FormData(form), d);
      if (keep !== true) d.close();
    } catch (err) {
      const errEl = d.querySelector('.error');
      if (errEl) errEl.textContent = err.message;
      else toast(err.message, { error: true });
    } finally {
      if (btn) btn.disabled = false;
    }
  });
  d.showModal();
  onOpen?.(d);
  return d;
}

export const MINUTE_CHOICES = [15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480, 600, 720];

export function minutesLabel(m) {
  if (m == null) return 'No limit';
  if (m === 0) return 'No time';
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return [h ? `${h} hr` : '', mm ? `${mm} min` : ''].filter(Boolean).join(' ');
}

export const state = { me: null, family: null, pending: 0 };

export async function loadFamily() {
  state.family = (await api('/family')).children;
  return state.family;
}

async function refreshPending() {
  if (!state.me) return;
  try {
    const { requests } = await api('/requests');
    const n = requests.filter((r) => r.status === 'pending').length;
    if (n !== state.pending) {
      state.pending = n;
      const b = document.querySelector('#nav-badge');
      if (b) {
        b.textContent = n;
        b.classList.toggle('hidden', !n);
      }
      if (n > 0) document.title = `(${n}) Sundial · Family`;
      else document.title = 'Sundial · Family';
    }
  } catch {}
}
setInterval(refreshPending, 15000);

const APPEARANCE_KEY = 'sundial-appearance';
const darkScheme = window.matchMedia('(prefers-color-scheme: dark)');

export function applyAppearance({ theme = 'system', accent = '#2457C5' } = {}) {
  const dark = theme === 'dark' || (theme === 'system' && darkScheme.matches);
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  document.documentElement.style.setProperty('--accent', accent);
  localStorage.setItem(APPEARANCE_KEY, JSON.stringify({ theme, accent }));
}

function savedAppearance() {
  try {
    return JSON.parse(localStorage.getItem(APPEARANCE_KEY)) || {};
  } catch {
    return {};
  }
}

applyAppearance(savedAppearance());
darkScheme.addEventListener('change', () => applyAppearance(savedAppearance()));

function shell(active) {
  const link = (href, key, label, extra = '') => `<a href="${href}" class="${active === key ? 'active' : ''}">${label}${extra}</a>`;
  const kids = (state.family || []).map((c) => link(`#/child/${c.id}`, `child:${c.id}`, esc(c.name))).join('');
  const badge = `<span id="nav-badge" class="badge ${state.pending ? '' : 'hidden'}">${state.pending}</span>`;
  return `<header class="topbar">
      <div class="topbar-inner">
        <a class="brand" href="#/"><img src="/logo/sundial-64.png" alt=""><span>Sundial</span></a>
        <nav class="topnav">
          ${link('#/', 'family', 'Home')}
          ${kids}
          ${link('#/requests', 'requests', 'Requests', badge)}
          ${link('#/report', 'report', 'Reports')}
          ${link('#/devices', 'devices', 'Devices')}
          ${link('#/settings', 'settings', 'Settings')}
        </nav>
        <span class="account">${esc(state.me?.email || '')}</span>
        <button class="menu-btn" type="button" aria-label="Menu">${ic('menu')}</button>
      </div>
    </header>
    <main class="page" id="main"><div class="spinner"></div></main>`;
}

function bindShell() {
  const topbar = root.querySelector('.topbar');
  if (!topbar) return;
  topbar.querySelector('.menu-btn').addEventListener('click', () => topbar.classList.toggle('open'));
  topbar.querySelectorAll('.topnav a').forEach((a) => a.addEventListener('click', () => topbar.classList.remove('open')));
}

const root = document.getElementById('root');
let renderToken = 0;

async function route() {
  const token = ++renderToken;
  const hash = location.hash.replace(/^#/, '') || '/';
  const parts = hash.split('/').filter(Boolean);

  if (parts[0] === 'login' || parts[0] === 'signup') {
    state.me = null;
    return renderAuth(root, parts[0]);
  }

  if (!state.me) {
    try {
      state.me = await api('/me');
      applyAppearance(state.me);
    } catch {
      return;
    }
  }
  if (!state.family) await loadFamily().catch(() => (state.family = []));
  if (token !== renderToken) return;

  let active = 'family';
  let view = renderFamily;
  let args = [];
  if (parts[0] === 'child' && parts[1]) {
    active = `child:${parts[1]}`;
    view = renderChild;
    args = [parts[1], parts[2] || 'screen'];
  } else if (parts[0] === 'requests') {
    active = 'requests';
    view = renderRequests;
  } else if (parts[0] === 'report') {
    active = 'report';
    view = renderReport;
    args = [parts[1] || ''];
  } else if (parts[0] === 'devices') {
    active = 'devices';
    view = renderDevices;
  } else if (parts[0] === 'settings') {
    active = 'settings';
    view = renderSettings;
    args = [parts[1] || 'appearance'];
  }
  root.innerHTML = shell(active);
  bindShell();
  const main = document.getElementById('main');
  try {
    await view(main, ...args);
  } catch (err) {
    if (token === renderToken) main.innerHTML = `<div class="empty">${ic('warning', 'xl')}<p>${esc(err.message)}</p></div>`;
  }
  refreshPending();
}

export function rerender() {
  route();
}

export function isCurrent(token) {
  return token === renderToken;
}

export function currentToken() {
  return renderToken;
}

window.addEventListener('hashchange', route);
route();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
