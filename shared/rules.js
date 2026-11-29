export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export const TOTAL_KEY = '__total__';

export const WARNINGS_MIN = [15, 5, 1];

export const SYSTEM_APPS = new Set([
  'explorer.exe', 'lockapp.exe', 'searchhost.exe', 'searchapp.exe', 'shellexperiencehost.exe',
  'startmenuexperiencehost.exe', 'applicationframehost.exe', 'textinputhost.exe', 'systemsettings.exe',
  'logonui.exe', 'dwm.exe', 'csrss.exe', 'winlogon.exe', 'sihost.exe', 'ctfmon.exe', 'taskmgr.exe',
  'consent.exe', 'sundial.exe', 'electron.exe', 'shellhost.exe', 'widgets.exe', 'credentialuibroker.exe',
  'wpcmon.exe', 'openwith.exe', 'pickerhost.exe', 'rundll32.exe',
  'sundial', 'electron', 'xorg', 'xwayland', 'gnome-shell', 'nautilus', 'plasmashell', 'kwin_x11', 'kwin_wayland',
  'ksmserver', 'krunner', 'dolphin', 'xfdesktop', 'xfce4-panel', 'xfwm4', 'thunar', 'cinnamon', 'nemo', 'nemo-desktop',
  'muffin', 'mate-panel', 'marco', 'caja', 'lxqt-panel', 'pcmanfm-qt', 'pcmanfm', 'openbox', 'i3', 'i3bar', 'polybar',
  'light-locker', 'xfce4-screensaver', 'gnome-screensaver', 'cinnamon-screensaver', 'mate-screensaver', 'xscreensaver',
  'lightdm', 'gdm', 'sddm', 'gnome-control-center', 'systemsettings', 'xfce4-settings-manager',
]);

export function isSystemApp(key) {
  return SYSTEM_APPS.has(String(key).toLowerCase());
}

export function appKeyFromPath(p) {
  const s = String(p || '');
  return s.slice(Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')) + 1).toLowerCase();
}

export function parseHM(s) {
  const [h, m] = String(s).split(':').map(Number);
  return h * 60 + (m || 0);
}

export function toHM(min) {
  const m = Math.max(0, Math.min(1440, Math.round(min)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function formatClock(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  if (Math.round(min) === 1440) return '12:00 AM';
  const h = Math.floor(m / 60);
  const mm = String(m % 60).padStart(2, '0');
  const ampm = h < 12 ? 'AM' : 'PM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${mm} ${ampm}`;
}

export function formatDuration(minutes) {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h && m) return `${h} hr ${m} min`;
  if (h) return `${h} hr`;
  return `${m} min`;
}

export function localParts(now = new Date(), timeZone) {
  if (!timeZone) {
    const y = now.getFullYear();
    const mo = String(now.getMonth() + 1).padStart(2, '0');
    const d = String(now.getDate()).padStart(2, '0');
    return {
      date: `${y}-${mo}-${d}`,
      weekday: now.getDay(),
      minutes: now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60 + now.getMilliseconds() / 60000,
    };
  }
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  });
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAYS_SHORT.indexOf(parts.weekday),
    minutes: Number(parts.hour) * 60 + Number(parts.minute) + Number(parts.second) / 60 + now.getMilliseconds() / 60000,
  };
}

export function defaultSchedule() {
  return WEEKDAYS.map(() => ({ limit: 120, ranges: [['07:00', '21:00']] }));
}

export function unlimitedSchedule() {
  return WEEKDAYS.map(() => ({ limit: null, ranges: [['00:00', '24:00']] }));
}

function normalizeDay(day) {
  return {
    limit: day && day.limit != null ? Number(day.limit) : null,
    ranges: Array.isArray(day?.ranges) ? day.ranges.filter((r) => parseHM(r[1]) > parseHM(r[0])) : [],
  };
}

function sum(list) {
  return list.reduce((a, b) => a + (Number(b) || 0), 0);
}

function mergeIntervals(list) {
  const sorted = list.filter((w) => w[1] > w[0]).sort((a, b) => a[0] - b[0]);
  const out = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && w[0] <= last[1] + 1000) last[1] = Math.max(last[1], w[1]);
    else out.push([w[0], w[1]]);
  }
  return out;
}

export function computeStatus({ rules, usage, now = new Date(), timeZone, overrideUntil = 0 }) {
  const p = localParts(now, timeZone);
  const nowMs = now.getTime();
  const schedule = (rules?.schedule?.length === 7 ? rules.schedule : unlimitedSchedule()).map(normalizeDay);
  const day = schedule[p.weekday];
  const todaysUsage = usage && usage.date === p.date ? usage : { total: 0, apps: {} };
  const usedSec = Number(todaysUsage.total) || 0;
  const extensions = (rules?.extensions || []).filter((e) => e.date === p.date);
  const screenExt = extensions.filter((e) => e.kind === 'screen');
  const extraMin = sum(screenExt.map((e) => e.minutes));
  const enabled = rules?.enabled !== false;
  const overridden = overrideUntil > nowMs;

  const dayStartMs = nowMs - p.minutes * 60000;
  const windows = [];
  for (const offset of [0, 1]) {
    const d = schedule[(p.weekday + offset) % 7];
    if (d.limit === 0) continue;
    for (const [s, e] of d.ranges) {
      windows.push([dayStartMs + (offset * 1440 + parseHM(s)) * 60000, dayStartMs + (offset * 1440 + parseHM(e)) * 60000]);
    }
  }
  for (const e of screenExt) {
    if (e.grantedAt) windows.push([e.grantedAt, e.grantedAt + e.minutes * 60000]);
  }
  const merged = mergeIntervals(windows);
  const current = merged.find((w) => w[0] <= nowMs && nowMs < w[1]);
  const inAllowedHours = Boolean(current);

  const limitMin = day.limit == null ? null : day.limit + extraMin;
  const limitLeftSec = limitMin == null ? Infinity : limitMin * 60 - usedSec;
  const windowLeftSec = current ? (current[1] - nowMs) / 1000 : 0;

  let reason = null;
  if (!inAllowedHours) reason = day.limit === 0 && extraMin === 0 ? 'noaccess' : 'schedule';
  else if (limitLeftSec <= 0) reason = 'limit';
  const locked = enabled && !overridden && reason !== null;

  let remainingSec = Math.max(0, Math.min(limitLeftSec, inAllowedHours ? windowLeftSec : 0));
  if (limitLeftSec === Infinity && windowLeftSec >= 86340) remainingSec = null;

  let nextAllowedAt = null;
  if (reason === 'schedule') {
    const upcoming = merged.find((w) => w[0] > nowMs);
    if (upcoming && upcoming[0] < dayStartMs + 1440 * 60000) nextAllowedAt = upcoming[0];
  }
  if (reason && nextAllowedAt == null) {
    for (let offset = 1; offset <= 7 && nextAllowedAt == null; offset++) {
      const d = schedule[(p.weekday + offset) % 7];
      if (d.limit === 0 || !d.ranges.length) continue;
      const first = Math.min(...d.ranges.map((r) => parseHM(r[0])));
      nextAllowedAt = dayStartMs + (offset * 1440 + first) * 60000;
    }
  }

  const apps = {};
  for (const [key, rule] of Object.entries(rules?.apps || {})) {
    const appExt = sum(extensions.filter((e) => e.kind === 'app' && e.appKey === key).map((e) => e.minutes));
    const used = Number(todaysUsage.apps?.[key]) || 0;
    const s = { name: rule.name || key, mode: rule.mode, usedSec: used, remainingSec: null, blocked: false, reason: null };
    if (rule.mode === 'blocked') {
      if (appExt > 0) {
        s.remainingSec = Math.max(0, appExt * 60 - used);
        s.blocked = s.remainingSec <= 0;
      } else s.blocked = true;
      if (s.blocked) s.reason = 'blocked';
    } else if (rule.mode === 'limit' && rule.limit != null) {
      s.remainingSec = Math.max(0, (Number(rule.limit) + appExt) * 60 - used);
      if (s.remainingSec <= 0) {
        s.blocked = true;
        s.reason = 'limit';
      }
    }
    const hours = Array.isArray(rule.hours) && rule.hours.length === 7 ? rule.hours[p.weekday] || [] : null;
    if (hours && rule.mode !== 'blocked' && !s.blocked && appExt === 0) {
      const window = hours.map(([a, b]) => [parseHM(a), parseHM(b)]).find(([a, b]) => a <= p.minutes && p.minutes < b);
      s.hours = hours;
      if (!window) {
        s.blocked = true;
        s.reason = 'hours';
        s.remainingSec = 0;
        const later = hours.map(([a]) => parseHM(a)).filter((a) => a > p.minutes).sort((a, b) => a - b)[0];
        s.nextAllowedAt = later == null ? null : dayStartMs + later * 60000;
      } else {
        const windowLeft = (window[1] - p.minutes) * 60;
        s.remainingSec = s.remainingSec == null ? windowLeft : Math.min(s.remainingSec, windowLeft);
      }
    }
    if (!enabled || overridden) s.blocked = false;
    apps[key] = s;
  }

  return {
    date: p.date,
    weekday: p.weekday,
    enabled,
    overridden,
    overrideUntil: overridden ? overrideUntil : null,
    locked,
    reason,
    usedSec,
    limitMin,
    extraMin,
    remainingSec,
    inAllowedHours,
    windowEndsAt: current ? current[1] : null,
    nextAllowedAt,
    todayRanges: day.ranges,
    apps,
  };
}

export function lockReasonText(status) {
  switch (status.reason) {
    case 'limit': return "You've used all your screen time for today.";
    case 'schedule': return "It's outside the hours you're allowed to use this device.";
    case 'noaccess': return 'This device isn\u2019t available to you today.';
    default: return '';
  }
}

export function nextAccessText(status, now = new Date(), timeZone) {
  if (!status.nextAllowedAt) return 'Ask a parent for more time.';
  const at = new Date(status.nextAllowedAt);
  const a = localParts(at, timeZone);
  const n = localParts(now, timeZone);
  const clock = formatClock(Math.round(a.minutes));
  if (a.date === n.date) return `You can use it again at ${clock}.`;
  const tomorrow = localParts(new Date(now.getTime() + 86400000), timeZone);
  if (a.date === tomorrow.date) return `You can use it again tomorrow at ${clock}.`;
  return `You can use it again ${WEEKDAYS[a.weekday]} at ${clock}.`;
}
