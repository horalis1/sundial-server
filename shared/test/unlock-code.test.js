import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CODE_DIGITS, CODE_MINUTES, CODES_PER_DAY, findUnlockCode, formatCode, newUnlockSecret, normalizeCode, unlockCode,
} from '../unlock-code.js';

const secret = newUnlockSecret();

test('codes have 8 digits and are stable for the same inputs', () => {
  const code = unlockCode(secret, '2026-11-29', 0, 30);
  assert.match(code, /^\d{8}$/);
  assert.equal(code.length, CODE_DIGITS);
  assert.equal(unlockCode(secret, '2026-11-29', 0, 30), code);
});

test('a code is found again with its sequence number and minutes', () => {
  for (const [seq, minutes] of [[0, 15], [7, 60], [CODES_PER_DAY - 1, 240]]) {
    const code = unlockCode(secret, '2026-11-29', seq, minutes);
    assert.deepEqual(findUnlockCode(secret, '2026-11-29', formatCode(code)), { seq, minutes });
  }
});

test('codes only work on their own day and with their own secret', () => {
  const code = unlockCode(secret, '2026-11-29', 3, 30);
  assert.equal(findUnlockCode(secret, '2026-11-30', code), null);
  assert.equal(findUnlockCode(newUnlockSecret(), '2026-11-29', code), null);
});

test('different days, sequence numbers and amounts give different codes', () => {
  const seen = new Set();
  for (const date of ['2026-11-29', '2026-11-30']) {
    for (let seq = 0; seq < CODES_PER_DAY; seq++) {
      for (const minutes of CODE_MINUTES) seen.add(unlockCode(secret, date, seq, minutes));
    }
  }
  assert.equal(seen.size, 2 * CODES_PER_DAY * CODE_MINUTES.length);
});

test('typed codes may contain spaces or dashes, and must be complete', () => {
  assert.equal(normalizeCode('1234 5678'), '12345678');
  assert.equal(normalizeCode('1234-5678'), '12345678');
  assert.equal(normalizeCode('1234567'), null);
  assert.equal(findUnlockCode(secret, '2026-11-29', 'abc'), null);
  assert.equal(findUnlockCode(null, '2026-11-29', '12345678'), null);
});
