import { formatDuration, formatClock, localParts } from '/shared/rules.js';
import { esc, ic, ring, timeAgo } from '../app.js';

export const COLORS = ['#0F6CBD', '#C239B3', '#038387', '#CA5010', '#8764B8', '#498205', '#D13438', '#4F6BED'];

function clockIn(ms, tz) {
  return formatClock(Math.round(localParts(new Date(ms), tz).minutes));
}

export function usedMin(child) {
  return Math.round((child.usage?.total || 0) / 60);
}

export function childRing(child, size = 88) {
  const s = child.status;
  const used = usedMin(child);
  if (s.limitMin == null) return ring(used, null, { size, label: formatDuration(used), sub: 'used today' });
  const left = Math.max(0, s.limitMin - used);
  return ring(used, s.limitMin, { size, label: formatDuration(left), sub: 'left' });
}

export function todayLine(child) {
  const s = child.status;
  const tz = child.timezone;
  if (!s.enabled) return 'Limits are turned off';
  if (s.reason === 'noaccess') return 'No screen time today';
  if (s.reason === 'limit') return "Today's screen time is used up";
  if (s.reason === 'schedule') {
    return s.nextAllowedAt ? `Outside allowed hours · back at ${clockIn(s.nextAllowedAt, tz)}` : 'Outside allowed hours';
  }
  const parts = [];
  if (s.limitMin != null) parts.push(`${formatDuration(usedMin(child))} of ${formatDuration(s.limitMin)} used`);
  else parts.push(`${formatDuration(usedMin(child))} used · no daily limit`);
  if (s.windowEndsAt && s.remainingSec != null && localParts(new Date(s.windowEndsAt), tz).date === child.today) {
    parts.push(`allowed until ${clockIn(s.windowEndsAt, tz)}`);
  }
  return parts.join(' · ');
}

export function statusPill(child) {
  const s = child.status;
  const online = child.devices.some((d) => d.online);
  if (!child.devices.length) return '<span class="pill">No devices yet</span>';
  if (!s.enabled) return '<span class="pill warn">Limits off</span>';
  if (s.locked) return `<span class="pill bad">${ic('lock', 'sm')} Locked</span>`;
  if (online) return `<span class="pill ok"><span class="dot on"></span> Active now</span>`;
  return '<span class="pill">Offline</span>';
}

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const CHART_HEIGHT = 120;

export function hoursMinutes(sec) {
  const total = Math.round(sec / 60);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

export function weekChart(history, { showLimits = false, today = history[history.length - 1]?.date } = {}) {
  const highest = Math.max(60, ...history.map((d) => d.usedSec / 60), ...(showLimits ? history.map((d) => d.limitMin || 0) : []));
  const px = (minutes) => Math.round((minutes / highest) * CHART_HEIGHT);
  const days = history.map((d) => `<div class="day ${d.date === today ? 'today' : ''} ${d.future ? 'future' : ''}">
      ${showLimits && d.limitMin != null ? `<span class="limit" style="bottom:${px(d.limitMin)}px" title="Daily limit ${formatDuration(d.limitMin)}"></span>` : ''}
      <span class="val">${d.future ? '' : hoursMinutes(d.usedSec)}</span>
      <span class="col" style="height:${px(d.usedSec / 60)}px"></span>
    </div>`).join('');
  const labels = history.map((d) => `<span class="${d.date === today ? 'today' : ''}">${d.date === today ? 'Today' : WEEKDAY_SHORT[d.weekday]}</span>`).join('');
  return `<div class="week">${days}</div><div class="week-labels">${labels}</div>
    ${showLimits && history.some((d) => d.limitMin != null) ? '<div class="legend"><i></i> Daily limit</div>' : ''}`;
}

export function statusLine(child) {
  const online = child.devices.filter((d) => d.online);
  const locked = online.filter((d) => d.locked);
  if (!child.devices.length) return 'No devices paired yet';
  if (!child.status.enabled) return 'Limits are paused';
  if (locked.length) return `Locked on ${locked.map((d) => esc(d.name)).join(' and ')}`;
  if (online.length) return `Using ${online.map((d) => esc(d.name)).join(' and ')} now`;
  const lastSeen = Math.max(...child.devices.map((d) => d.lastSeen || 0));
  return lastSeen ? `Offline · last seen ${timeAgo(lastSeen)}` : 'Offline';
}

export function timeLeft(child) {
  const s = child.status;
  const used = usedMin(child);
  if (!s.enabled) return { big: 'Paused', small: `${formatDuration(used)} used today`, fraction: null };
  if (s.limitMin == null) return { big: formatDuration(used), small: 'used today · no daily limit', fraction: null };
  const left = s.locked ? 0 : Math.max(0, Math.round((s.remainingSec ?? 0) / 60));
  let small = `left of ${formatDuration(s.limitMin)}`;
  if (s.reason === 'limit') small += ' · limit reached';
  else if (s.reason === 'schedule') small = todayLine(child).toLowerCase();
  else if (s.reason === 'noaccess') small = 'no screen time today';
  return { big: formatDuration(left), small, fraction: Math.min(1, used / Math.max(1, s.limitMin)) };
}

export function platformName(d) {
  return d.flags?.platform === 'linux' ? 'Linux' : 'Windows';
}

export function deviceFlags(d) {
  const out = [];
  if (d.flags?.wayland) out.push(`<span class="pill warn" title="App time limits need an X11 session. At the sign-in screen, choose the session ending in 'on Xorg' or 'X11'. Screen time limits and blocked apps still work.">${ic('warning', 'sm')} App limits need X11</span>`);
  if (d.flags?.clockSkewMin) out.push(`<span class="pill warn" title="The PC's clock is ${Math.abs(d.flags.clockSkewMin)} minutes ${d.flags.clockSkewMin > 0 ? 'ahead' : 'behind'}">${ic('clock', 'sm')} Clock is off</span>`);
  if (d.flags?.clockChangedAt) out.push(`<span class="pill warn" title="Someone changed the PC's clock">${ic('warning', 'sm')} Clock changed</span>`);
  if (d.flags?.timeZone) out.push(`<span class="pill warn" title="The PC is set to ${esc(d.flags.timeZone)}">${ic('warning', 'sm')} Different time zone</span>`);
  return out.join('');
}
