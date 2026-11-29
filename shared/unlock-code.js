import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const CODE_MINUTES = [15, 30, 45, 60, 90, 120, 180, 240];
export const CODES_PER_DAY = 50;
export const CODE_DIGITS = 8;

export function newUnlockSecret() {
  return randomBytes(32).toString('hex');
}

export function unlockCode(secret, date, seq, minutes) {
  const mac = createHmac('sha256', Buffer.from(secret, 'hex')).update(`sundial-unlock:${date}:${seq}:${minutes}`).digest();
  return String(mac.readUIntBE(0, 6) % 10 ** CODE_DIGITS).padStart(CODE_DIGITS, '0');
}

export function normalizeCode(text) {
  const digits = String(text ?? '').replace(/\D/g, '');
  return digits.length === CODE_DIGITS ? digits : null;
}

export function formatCode(code) {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

export function findUnlockCode(secret, date, typed) {
  const code = normalizeCode(typed);
  if (!secret || !code) return null;
  const wanted = Buffer.from(code);
  let found = null;
  for (let seq = 0; seq < CODES_PER_DAY; seq++) {
    for (const minutes of CODE_MINUTES) {
      if (timingSafeEqual(Buffer.from(unlockCode(secret, date, seq, minutes)), wanted) && !found) found = { seq, minutes };
    }
  }
  return found;
}
