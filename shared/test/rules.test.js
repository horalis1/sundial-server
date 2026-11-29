import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeStatus, defaultSchedule, unlimitedSchedule, localParts, formatClock, formatDuration,
  appKeyFromPath, nextAccessText,
} from '../rules.js';
import { hashPin, verifyPin } from '../pin.js';

const TZ = 'UTC';
const at = (hm, date = '2026-11-27') => new Date(`${date}T${hm}:00Z`);
const usage = (minutes, apps = {}, date = '2026-11-27') => ({
  date, total: minutes * 60, apps: Object.fromEntries(Object.entries(apps).map(([k, v]) => [k, v * 60])),
});
const rules = (over = {}) => ({ enabled: true, schedule: defaultSchedule(), apps: {}, extensions: [], ...over });

test('localParts in a time zone', () => {
  const p = localParts(at('13:30'), TZ);
  assert.equal(p.date, '2026-11-27');
  assert.equal(p.weekday, 5);
  assert.equal(p.minutes, 13 * 60 + 30);
  const ny = localParts(at('03:00'), 'America/New_York');
  assert.equal(ny.date, '2026-11-26');
});

test('within hours and under the limit -> unlocked with remaining time', () => {
  const s = computeStatus({ rules: rules(), usage: usage(30), now: at('12:00'), timeZone: TZ });
  assert.equal(s.locked, false);
  assert.equal(s.remainingSec, 90 * 60);
  assert.equal(s.limitMin, 120);
});

test('remaining time is capped by the end of the allowed window', () => {
  const s = computeStatus({ rules: rules(), usage: usage(0), now: at('20:30'), timeZone: TZ });
  assert.equal(s.locked, false);
  assert.equal(s.remainingSec, 30 * 60);
});

test('daily limit used up -> locked until tomorrow', () => {
  const s = computeStatus({ rules: rules(), usage: usage(120), now: at('15:00'), timeZone: TZ });
  assert.equal(s.locked, true);
  assert.equal(s.reason, 'limit');
  assert.equal(s.nextAllowedAt, at('07:00', '2026-11-28').getTime());
  assert.match(nextAccessText(s, at('15:00'), TZ), /tomorrow at 7:00 AM/);
});

test('before allowed hours -> locked until the window opens today', () => {
  const s = computeStatus({ rules: rules(), usage: usage(0), now: at('06:00'), timeZone: TZ });
  assert.equal(s.locked, true);
  assert.equal(s.reason, 'schedule');
  assert.equal(s.nextAllowedAt, at('07:00').getTime());
});

test('usage from a previous day is ignored (midnight rollover)', () => {
  const s = computeStatus({ rules: rules(), usage: usage(500, {}, '2026-11-26'), now: at('08:00'), timeZone: TZ });
  assert.equal(s.locked, false);
  assert.equal(s.usedSec, 0);
});

test('approved extra time adds to the limit and opens a window', () => {
  const granted = at('21:10').getTime();
  const r = rules({ extensions: [{ kind: 'screen', minutes: 30, grantedAt: granted, date: '2026-11-27' }] });
  const s = computeStatus({ rules: r, usage: usage(120), now: at('21:15'), timeZone: TZ });
  assert.equal(s.locked, false);
  assert.equal(s.limitMin, 150);
  assert.equal(s.remainingSec, 25 * 60);
});

test('limit 0 means no access that day', () => {
  const sched = defaultSchedule();
  sched[5] = { limit: 0, ranges: [['07:00', '21:00']] };
  const s = computeStatus({ rules: rules({ schedule: sched }), usage: usage(0), now: at('12:00'), timeZone: TZ });
  assert.equal(s.locked, true);
  assert.equal(s.reason, 'noaccess');
});

test('no limit + all day stays unlocked across midnight', () => {
  const s = computeStatus({ rules: rules({ schedule: unlimitedSchedule() }), usage: usage(900), now: at('23:59'), timeZone: TZ });
  assert.equal(s.locked, false);
  assert.equal(s.remainingSec, null);
});

test('disabled rules never lock', () => {
  const s = computeStatus({ rules: rules({ enabled: false }), usage: usage(500), now: at('03:00'), timeZone: TZ });
  assert.equal(s.locked, false);
});

test('parent PIN override pauses all limits', () => {
  const r = rules({ apps: { 'game.exe': { mode: 'blocked' } } });
  const now = at('03:00');
  const s = computeStatus({ rules: r, usage: usage(500), now, timeZone: TZ, overrideUntil: now.getTime() + 60000 });
  assert.equal(s.locked, false);
  assert.equal(s.apps['game.exe'].blocked, false);
});

test('app limits and blocked apps', () => {
  const r = rules({
    apps: {
      'minecraft.exe': { name: 'Minecraft', mode: 'limit', limit: 60 },
      'roblox.exe': { name: 'Roblox', mode: 'blocked' },
      'notepad.exe': { name: 'Notepad', mode: 'always' },
    },
  });
  const s1 = computeStatus({ rules: r, usage: usage(70, { 'minecraft.exe': 45 }), now: at('12:00'), timeZone: TZ });
  assert.equal(s1.apps['minecraft.exe'].blocked, false);
  assert.equal(s1.apps['minecraft.exe'].remainingSec, 15 * 60);
  assert.equal(s1.apps['roblox.exe'].blocked, true);
  assert.equal(s1.apps['notepad.exe'].blocked, false);
  const s2 = computeStatus({ rules: r, usage: usage(70, { 'minecraft.exe': 60 }), now: at('12:00'), timeZone: TZ });
  assert.equal(s2.apps['minecraft.exe'].blocked, true);
  assert.equal(s2.apps['minecraft.exe'].reason, 'limit');
});

test('app extensions unlock blocked or limited apps', () => {
  const r = rules({
    apps: { 'roblox.exe': { mode: 'blocked' }, 'minecraft.exe': { mode: 'limit', limit: 60 } },
    extensions: [
      { kind: 'app', appKey: 'roblox.exe', minutes: 30, date: '2026-11-27' },
      { kind: 'app', appKey: 'minecraft.exe', minutes: 15, date: '2026-11-27' },
    ],
  });
  const s = computeStatus({ rules: r, usage: usage(70, { 'roblox.exe': 10, 'minecraft.exe': 60 }), now: at('12:00'), timeZone: TZ });
  assert.equal(s.apps['roblox.exe'].blocked, false);
  assert.equal(s.apps['roblox.exe'].remainingSec, 20 * 60);
  assert.equal(s.apps['minecraft.exe'].remainingSec, 15 * 60);
});

test('formatting helpers', () => {
  assert.equal(formatClock(0), '12:00 AM');
  assert.equal(formatClock(13 * 60 + 5), '1:05 PM');
  assert.equal(formatClock(1440), '12:00 AM');
  assert.equal(formatDuration(95), '1 hr 35 min');
  assert.equal(formatDuration(60), '1 hr');
  assert.equal(formatDuration(0), '0 min');
  assert.equal(appKeyFromPath('C:\\Games\\Minecraft.EXE'), 'minecraft.exe');
});

test('PIN hashing round-trips', () => {
  const h = hashPin('482913');
  assert.equal(verifyPin('482913', h), true);
  assert.equal(verifyPin('000000', h), false);
  assert.equal(verifyPin('1', null), false);
});

test('app hours: allowed only inside today’s ranges, with time left until the window ends', () => {
  const hours = [[], [['16:00', '18:00']], [['16:00', '18:00']], [], [], [], [['10:00', '12:00'], ['15:00', '17:00']]];
  const rules = { enabled: true, schedule: [], apps: { 'minecraft.exe': { name: 'Minecraft', mode: 'none', hours } } };
  const usage = (date) => ({ date, total: 0, apps: {} });
  const at = (iso) => new Date(iso);

  let s = computeStatus({ rules, usage: usage('2026-11-30'), now: at('2026-11-30T17:30:00Z'), timeZone: 'UTC' });
  assert.equal(s.apps['minecraft.exe'].blocked, false);
  assert.equal(s.apps['minecraft.exe'].remainingSec, 30 * 60);

  s = computeStatus({ rules, usage: usage('2026-11-30'), now: at('2026-11-30T15:00:00Z'), timeZone: 'UTC' });
  assert.equal(s.apps['minecraft.exe'].blocked, true);
  assert.equal(s.apps['minecraft.exe'].reason, 'hours');
  assert.equal(s.apps['minecraft.exe'].nextAllowedAt, at('2026-11-30T16:00:00Z').getTime());

  s = computeStatus({ rules, usage: usage('2026-11-30'), now: at('2026-11-30T18:00:00Z'), timeZone: 'UTC' });
  assert.equal(s.apps['minecraft.exe'].blocked, true);
  assert.equal(s.apps['minecraft.exe'].nextAllowedAt, null);

  s = computeStatus({ rules, usage: usage('2026-12-05'), now: at('2026-12-05T13:00:00Z'), timeZone: 'UTC' });
  assert.equal(s.apps['minecraft.exe'].blocked, true);
  assert.equal(s.apps['minecraft.exe'].nextAllowedAt, at('2026-12-05T15:00:00Z').getTime());

  s = computeStatus({ rules, usage: usage('2026-11-29'), now: at('2026-11-29T12:00:00Z'), timeZone: 'UTC' });
  assert.equal(s.apps['minecraft.exe'].blocked, true);
});

test('app hours combine with a daily app limit, and extra app time overrides them', () => {
  const hours = Array.from({ length: 7 }, () => [['16:00', '18:00']]);
  const rules = {
    enabled: true,
    schedule: [],
    apps: { 'roblox.exe': { name: 'Roblox', mode: 'limit', limit: 60, hours } },
    extensions: [],
  };
  const now = new Date('2026-11-30T17:45:00Z');
  let s = computeStatus({ rules, usage: { date: '2026-11-30', total: 0, apps: { 'roblox.exe': 600 } }, now, timeZone: 'UTC' });
  assert.equal(s.apps['roblox.exe'].remainingSec, 15 * 60);

  const early = new Date('2026-11-30T09:00:00Z');
  s = computeStatus({ rules, usage: { date: '2026-11-30', total: 0, apps: {} }, now: early, timeZone: 'UTC' });
  assert.equal(s.apps['roblox.exe'].reason, 'hours');

  rules.extensions = [{ kind: 'app', appKey: 'roblox.exe', minutes: 30, date: '2026-11-30' }];
  s = computeStatus({ rules, usage: { date: '2026-11-30', total: 0, apps: {} }, now: early, timeZone: 'UTC' });
  assert.equal(s.apps['roblox.exe'].blocked, false);

  s = computeStatus({ rules, usage: { date: '2026-11-30', total: 0, apps: {} }, now: early, timeZone: 'UTC', overrideUntil: early.getTime() + 60000 });
  assert.equal(s.apps['roblox.exe'].blocked, false);
});
