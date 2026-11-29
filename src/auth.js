import { createHmac, randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { one, query, kvGet, kvSet } from './db.js';
import { parseJson } from './cache.js';

const COOKIE = 'sd_session';
const SESSION_DAYS = 30;
let secret = null;

export async function initAuth() {
  if (process.env.SESSION_SECRET) {
    secret = process.env.SESSION_SECRET;
    return;
  }
  secret = await kvGet('session_secret');
  if (!secret) {
    secret = randomBytes(32).toString('hex');
    await kvSet('session_secret', secret);
  }
}

const b64url = (buf) => Buffer.from(buf).toString('base64url');

function sign(payload) {
  const body = b64url(JSON.stringify(payload));
  const mac = createHmac('sha256', secret).update(body).digest('base64url');
  return `${body}.${mac}`;
}

function verify(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [body, mac] = token.split('.');
  const expected = createHmac('sha256', secret).update(body).digest('base64url');
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString());
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function parseCookies(header = '') {
  const out = {};
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function setSession(req, res, parentId) {
  const exp = Date.now() + SESSION_DAYS * 86400000;
  const secure = req.secure || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `${COOKIE}=${sign({ pid: parentId, exp })}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${secure ? '; Secure' : ''}`);
}

function clearSession(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function requireParent(req, res, next) {
  const session = verify(parseCookies(req.headers.cookie)[COOKIE]);
  if (!session) return res.status(401).json({ error: 'Please sign in.' });
  req.parentId = session.pid;
  next();
}

const attempts = new Map();
function rateLimited(key) {
  const now = Date.now();
  const list = (attempts.get(key) || []).filter((t) => now - t < 15 * 60000);
  list.push(now);
  attempts.set(key, list);
  return list.length > 10;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function authRoutes(router) {
  router.post('/auth/signup', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (rateLimited(`signup:${req.ip}`)) return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
    if (password.length < 8) return res.status(400).json({ error: 'Use a password with at least 8 characters.' });
    if (process.env.ALLOW_SIGNUP === 'false') return res.status(403).json({ error: 'Sign-ups are closed on this server.' });
    const existing = await one('select id from parents where email = $1', [email]);
    if (existing) return res.status(409).json({ error: 'An account with that email already exists.' });
    const id = randomUUID();
    await query('insert into parents (id, email, password_hash) values ($1, $2, $3)', [id, email, await bcrypt.hash(password, 11)]);
    setSession(req, res, id);
    res.json({ id, email });
  });

  router.post('/auth/login', async (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    if (rateLimited(`login:${req.ip}:${email}`)) return res.status(429).json({ error: 'Too many attempts. Try again in a few minutes.' });
    const parent = await one('select id, email, password_hash from parents where email = $1', [email]);
    if (!parent || !(await bcrypt.compare(password, parent.password_hash))) {
      return res.status(401).json({ error: "That email and password don't match." });
    }
    setSession(req, res, parent.id);
    res.json({ id: parent.id, email: parent.email });
  });

  router.post('/auth/logout', (req, res) => {
    clearSession(res);
    res.json({ ok: true });
  });

  router.get('/me', requireParent, async (req, res) => {
    const p = await one('select id, email, pin_hash is not null as has_pin, recent_minutes, theme, accent, weekly_report from parents where id = $1', [req.parentId]);
    if (!p) return res.status(401).json({ error: 'Please sign in.' });
    res.json({ id: p.id, email: p.email, hasPin: p.has_pin, recentMinutes: parseJson(p.recent_minutes, []), theme: p.theme, accent: p.accent, weeklyReport: p.weekly_report });
  });

  router.post('/me/password', requireParent, async (req, res) => {
    const { current, next } = req.body || {};
    const p = await one('select password_hash from parents where id = $1', [req.parentId]);
    if (!p || !(await bcrypt.compare(String(current || ''), p.password_hash))) return res.status(400).json({ error: 'Your current password is incorrect.' });
    if (String(next || '').length < 8) return res.status(400).json({ error: 'Use a password with at least 8 characters.' });
    await query('update parents set password_hash = $1 where id = $2', [await bcrypt.hash(String(next), 11), req.parentId]);
    res.json({ ok: true });
  });
}

export function newDeviceToken() {
  return randomBytes(32).toString('base64url');
}

export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}
