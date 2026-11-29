import { formatDuration, isSystemApp, localParts } from '@sundial/shared';
import { getBundle, getUsage } from './cache.js';
import { kvGet, kvSet, many, one } from './db.js';
import { notifyParent } from './push.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TOP_APPS = 5;
const SUNDAY = 0;
const MONDAY = 1;
const SEND_FROM_MINUTES = 19 * 60;
const LATE_SEND_UNTIL_MINUTES = 12 * 60;
const CHECK_EVERY_MS = 10 * 60000;
const LIMIT_SLACK_SEC = 60;

let lastCheck = 0;

export function shiftDate(date, days) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function weekdayOf(date) {
  return new Date(`${date}T12:00:00Z`).getUTCDay();
}

export function mondayOf(date) {
  return shiftDate(date, -((weekdayOf(date) + 6) % 7));
}

const weekDates = (weekStart) => Array.from({ length: 7 }, (_, i) => shiftDate(weekStart, i));
const sum = (values) => values.reduce((a, b) => a + b, 0);

async function appNames(childId) {
  const rows = await many('select app_key, display_name from seen_apps where child_id = $1', [childId]);
  return new Map(rows.map((r) => [r.app_key, r.display_name]));
}

export async function childWeek(child, weekStart) {
  const { rules } = await getBundle(child.id);
  const today = localParts(new Date(), child.timezone).date;
  const dates = weekDates(weekStart);
  const weekEnd = dates[6];
  const [usages, previous, extensions, requests, codes, names] = await Promise.all([
    Promise.all(dates.map((date) => getUsage(child.id, date))),
    Promise.all(dates.map((date) => getUsage(child.id, shiftDate(date, -7)))),
    many("select date, minutes from extensions where child_id = $1 and kind = 'screen' and date between $2 and $3", [child.id, weekStart, weekEnd]),
    many('select status from time_requests where child_id = $1 and date between $2 and $3', [child.id, weekStart, weekEnd]),
    one('select count(*)::int as used, coalesce(sum(minutes), 0)::int as minutes from unlock_codes where child_id = $1 and date between $2 and $3 and used_at is not null', [child.id, weekStart, weekEnd]),
    appNames(child.id),
  ]);

  const extraByDate = new Map();
  for (const e of extensions) extraByDate.set(e.date, (extraByDate.get(e.date) || 0) + e.minutes);

  const days = dates.map((date, i) => {
    const weekday = weekdayOf(date);
    const limitMin = rules.schedule[weekday]?.limit ?? null;
    const future = date > today;
    const usedSec = future ? 0 : usages[i].total;
    const allowedSec = limitMin == null ? null : (limitMin + (extraByDate.get(date) || 0)) * 60;
    return { date, weekday, usedSec, limitMin, future, hitLimit: allowedSec != null && !future && usedSec >= allowedSec - LIMIT_SLACK_SEC };
  });
  const elapsed = days.filter((d) => !d.future).length;

  const apps = new Map();
  for (const usage of usages) {
    for (const [key, sec] of Object.entries(usage.apps)) {
      if (!isSystemApp(key)) apps.set(key, (apps.get(key) || 0) + sec);
    }
  }
  const topApps = [...apps.entries()].sort((a, b) => b[1] - a[1]).slice(0, TOP_APPS)
    .map(([key, usedSec]) => ({ key, name: names.get(key) || key.replace(/\.exe$/, ''), usedSec }));

  const totalSec = sum(days.map((d) => d.usedSec));
  return {
    id: child.id,
    name: child.name,
    color: child.color,
    days,
    elapsedDays: elapsed,
    totalSec,
    averageSec: elapsed ? totalSec / elapsed : 0,
    previousSec: sum(previous.slice(0, elapsed).map((u) => u.total)),
    previousWeekSec: sum(previous.map((u) => u.total)),
    limitDays: days.filter((d) => d.hitLimit).length,
    limitedDays: days.filter((d) => !d.future && d.limitMin != null).length,
    topApps,
    requests: {
      asked: requests.length,
      approved: requests.filter((r) => r.status === 'approved').length,
      declined: requests.filter((r) => r.status === 'denied').length,
    },
    extraMin: sum(extensions.map((e) => e.minutes)),
    codes: { used: codes.used, minutes: codes.minutes },
  };
}

export async function familyReport(parentId, requestedWeek) {
  const children = await many('select * from children where parent_id = $1 order by created_at', [parentId]);
  const today = localParts(new Date(), children[0]?.timezone || 'UTC').date;
  const current = mondayOf(today);
  let weekStart = DATE_RE.test(requestedWeek || '') ? mondayOf(requestedWeek) : current;
  if (weekStart > current) weekStart = current;
  return {
    weekStart,
    weekEnd: shiftDate(weekStart, 6),
    previousWeek: shiftDate(weekStart, -7),
    nextWeek: weekStart < current ? shiftDate(weekStart, 7) : null,
    isCurrent: weekStart === current,
    children: await Promise.all(children.map((child) => childWeek(child, weekStart))),
  };
}

function changeText(now, before) {
  if (!before) return '';
  const pct = Math.round(((now - before) / before) * 100);
  if (pct === 0) return ' (same as last week)';
  return pct > 0 ? ` (${pct}% more)` : ` (${-pct}% less)`;
}

function dueWeek(timeZone, now) {
  const local = localParts(now, timeZone);
  if (local.weekday === SUNDAY && local.minutes >= SEND_FROM_MINUTES) return mondayOf(local.date);
  if (local.weekday === MONDAY && local.minutes < LATE_SEND_UNTIL_MINUTES) return mondayOf(shiftDate(local.date, -1));
  return null;
}

export async function sendDueReports(now = new Date()) {
  const parents = await many(`select p.id,
      (select c.timezone from children c where c.parent_id = p.id order by c.created_at limit 1) as timezone
    from parents p
    where p.weekly_report
      and exists (select 1 from children c where c.parent_id = p.id)
      and exists (select 1 from push_subscriptions s where s.parent_id = p.id)`);
  let sent = 0;
  for (const parent of parents) {
    const week = dueWeek(parent.timezone, now);
    if (!week) continue;
    const key = `weekly-report:${parent.id}`;
    if (await kvGet(key) === week) continue;
    await kvSet(key, week);
    const report = await familyReport(parent.id, week);
    const body = report.children
      .map((c) => `${c.name} ${formatDuration(c.totalSec / 60)}${changeText(c.totalSec, c.previousWeekSec)}`)
      .join(' · ');
    await notifyParent(parent.id, { type: 'report', week, title: 'Your weekly Sundial report', body });
    sent++;
  }
  return sent;
}

export function checkWeeklyReports({ force = false } = {}) {
  if (!force && Date.now() - lastCheck < CHECK_EVERY_MS) return;
  lastCheck = Date.now();
  sendDueReports().catch((err) => console.error('Weekly reports failed:', err.message));
}

export function startReportTimer() {
  const timer = setInterval(() => checkWeeklyReports({ force: true }), CHECK_EVERY_MS);
  timer.unref();
}
