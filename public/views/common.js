import { formatDuration, formatClock, localParts } from '/shared/rules.js';
import { esc, ic, ring } from '../app.js';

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

export function deviceFlags(d) {
  const out = [];
  if (d.flags?.clockSkewMin) out.push(`<span class="pill warn" title="The PC's clock is ${Math.abs(d.flags.clockSkewMin)} minutes ${d.flags.clockSkewMin > 0 ? 'ahead' : 'behind'}">${ic('clock', 'sm')} Clock is off</span>`);
  if (d.flags?.clockChangedAt) out.push(`<span class="pill warn" title="Someone changed the PC's clock">${ic('warning', 'sm')} Clock changed</span>`);
  if (d.flags?.timeZone) out.push(`<span class="pill warn" title="The PC is set to ${esc(d.flags.timeZone)}">${ic('warning', 'sm')} Different time zone</span>`);
  return out.join('');
}
