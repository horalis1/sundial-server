import { formatDuration } from '/shared/rules.js';
import { api, avatar, currentToken, esc, isCurrent } from '../app.js';
import { weekChart } from './common.js';

const MONTH_DAY = { month: 'short', day: 'numeric', timeZone: 'UTC' };

function dayDate(date) {
  return new Date(`${date}T12:00:00Z`);
}

function rangeText(start, end) {
  const s = dayDate(start);
  const e = dayDate(end);
  const left = s.toLocaleDateString([], MONTH_DAY);
  const right = s.getUTCMonth() === e.getUTCMonth() ? String(e.getUTCDate()) : e.toLocaleDateString([], MONTH_DAY);
  return `${left} – ${right}`;
}

function changeLine(c, current) {
  if (!c.previousSec) return '';
  const pct = Math.round(((c.totalSec - c.previousSec) / c.previousSec) * 100);
  const than = current ? 'than the same days last week' : 'than the week before';
  if (pct === 0) return `<div class="change">The same as ${current ? 'the same days last week' : 'the week before'}</div>`;
  return `<div class="change ${pct > 0 ? 'up' : 'down'}">${Math.abs(pct)}% ${pct > 0 ? 'more' : 'less'} ${than}</div>`;
}

const stat = (label, value) => `<div class="stat"><span class="muted">${label}</span><b>${value}</b></div>`;

function plural(n, word) {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

function kidReport(c, report) {
  const today = report.isCurrent ? [...c.days].reverse().find((d) => !d.future)?.date : null;
  const highest = Math.max(1, ...c.topApps.map((a) => a.usedSec));
  const requests = c.requests.asked
    ? `${plural(c.requests.asked, 'time')} · ${c.requests.approved} approved · ${c.requests.declined} declined`
    : 'Never';
  return `<section class="report-kid">
    <div class="kid-head">${avatar(c)}<div class="name">${esc(c.name)}</div></div>
    <div class="big-number">${formatDuration(c.totalSec / 60)}</div>
    <div class="muted">${report.isCurrent ? 'so far this week' : 'that week'} · ${formatDuration(c.averageSec / 60)} a day on average</div>
    ${changeLine(c, report.isCurrent)}
    <div class="report-chart">${weekChart(c.days, { showLimits: true, today })}</div>
    <div class="report-stats">
      ${stat('Hit the daily limit', c.limitedDays ? `${c.limitDays} of ${plural(c.limitedDays, 'day')}` : 'No daily limit')}
      ${stat('Asked for more time', requests)}
      ${stat('Extra time given', c.extraMin ? formatDuration(c.extraMin) : 'None')}
      ${stat('Unlock codes used', c.codes.used ? `${c.codes.used} · ${formatDuration(c.codes.minutes)}` : 'None')}
    </div>
    <h3 class="report-sub">Most used</h3>
    ${c.topApps.length ? c.topApps.map((a) => `<div class="top-app">
        <span class="app-name">${esc(a.name)}</span>
        <span class="app-bar"><i style="width:${Math.max(2, Math.round((a.usedSec / highest) * 100))}%"></i></span>
        <span class="muted">${formatDuration(a.usedSec / 60)}</span></div>`).join('')
      : '<p class="muted">No apps used yet.</p>'}
  </section>`;
}

export async function renderReport(main, week = '') {
  const token = currentToken();
  const report = await api(`/report${week ? `?week=${encodeURIComponent(week)}` : ''}`);
  if (!isCurrent(token)) return;
  main.innerHTML = `
    <div class="page-head">
      <div class="grow"><h1>Weekly report</h1>
        <p class="muted" style="margin-top:4px">${rangeText(report.weekStart, report.weekEnd)}${report.isCurrent ? ' · this week so far' : ''}</p></div>
      <div class="hstack">
        <a class="btn" href="#/report/${report.previousWeek}">‹ Previous week</a>
        ${report.nextWeek ? `<a class="btn" href="#/report/${report.nextWeek}">Next week ›</a>` : ''}
      </div>
    </div>
    ${report.children.length ? report.children.map((c) => kidReport(c, report)).join('') : '<p class="muted">Add a child to see their weekly report.</p>'}`;
}
