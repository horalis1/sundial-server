import { pbkdf2Sync, randomBytes, timingSafeEqual } from 'node:crypto';

const ITERATIONS = 200000;

export function hashPin(pin) {
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(String(pin), salt, ITERATIONS, 32, 'sha256');
  return `pbkdf2$${ITERATIONS}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPin(pin, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const [scheme, iter, saltB64, hashB64] = stored.split('$');
  if (scheme !== 'pbkdf2') return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = pbkdf2Sync(String(pin), Buffer.from(saltB64, 'base64'), Number(iter), expected.length, 'sha256');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function isValidPin(pin) {
  return /^\d{4,10}$/.test(String(pin));
}
