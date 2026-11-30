import {
  WEEKDAYS, formatClock, formatDuration, parseHM, localParts,
} from '/shared/rules.js';
import {
  api, avatar, dialog, esc, ic, toast, state, rerender, currentToken, isCurrent, MINUTE_CHOICES, minutesLabel,
} from '../app.js';
import { COLORS, statusLine, timeLeft, weekChart } from './common.js';
import { deviceList, pairDialog } from './devices.js';
import { amountPickerHtml, bindAmountPicker, rememberRecentAmounts } from './amount-picker.js';
import { unlockCodeDialog } from './unlock-codes.js';
import { pickTime, timeLabel } from './time-wheel.js';
import {
  DAY_ORDER, bindCalendar, calendarHtml, toHM,
} from './calendar.js';

const TABS = [
  ['screen', 'Screen time'],
  ['apps', 'Apps and games'],
  ['devices', 'Devices'],
  ['settings', 'Settings'],
];

export async function renderChild(main, id, tab) {
  const token = currentToken();
  const child = await api(`/children/${id}`);
  if (!isCurrent(token)) return;

  const left = timeLeft(child);
  main.innerHTML = `
    <div class="child-head">
      ${avatar(child, 'lg')}
      <div class="grow"><h1>${esc(child.name)}</h1>
        <p class="muted">${statusLine(child)}${child.devices.length && child.enabled ? ' · limits on' : ''}</p></div>
      <div class="left-today"><span class="muted">${child.status.limitMin == null || !child.enabled ? 'Used today' : 'Left today'}</span><b>${left.big}</b></div>
      <div class="head-actions">
        <button class="btn primary" id="add-time">Add time</button>
        <button class="btn" id="unlock-code">Unlock code</button>
        <button class="btn" id="pause">${child.enabled ? 'Pause limits' : 'Turn limits back on'}</button>
      </div>
    </div>
    <nav class="tabs">${TABS.map(([k, label]) => `<a href="#/child/${id}/${k}" class="${tab === k ? 'on' : ''}">${label}</a>`).join('')}</nav>
    <section id="tab"></section>`;

  main.querySelector('#add-time').addEventListener('click', () => addTimeDialog(child));
  main.querySelector('#unlock-code').addEventListener('click', () => unlockCodeDialog(child).catch((err) => toast(err.message, { error: true })));
  main.querySelector('#pause').addEventListener('click', async (e) => {
    e.target.disabled = true;
    try {
      await api(`/children/${id}`, { method: 'PATCH', body: { enabled: !child.enabled } });
      toast(child.enabled ? `Limits are paused. ${child.name} can use their devices freely.` : 'Limits are back on');
      state.family = null;
      rerender();
    } catch (err) {
      e.target.disabled = false;
      toast(err.message, { error: true });
    }
  });

  const section = main.querySelector('#tab');
  if (tab === 'apps') return renderApps(section, child, token);
  if (tab === 'devices') return renderChildDevices(section, child);
  if (tab === 'settings') return renderChildSettings(section, child);
  return renderScreenTime(section, child);
}


function rangesText(day) {
  if (day.limit === 0) return 'No screen time';
  if (!day.ranges.length) return 'Never';
  if (day.ranges.length === 1 && day.ranges[0][0] === '00:00' && day.ranges[0][1] === '24:00') return 'Any time';
  return day.ranges.map(([a, b]) => `${formatClock(parseHM(a))} and ${formatClock(parseHM(b))}`).join(', ');
}

function scheduleGroups(schedule, todayWeekday) {
  const groups = [];
  for (const d of DAY_ORDER) {
    const key = JSON.stringify(schedule[d]);
    const last = groups[groups.length - 1];
    if (last && last.key === key && d !== todayWeekday && !last.days.includes(todayWeekday)) last.days.push(d);
    else groups.push({ key, days: [d], day: schedule[d] });
  }
  return groups.map((g) => {
    const first = WEEKDAYS[g.days[0]];
    const label = g.days.length === 7 ? 'Every day'
      : g.days.length === 1 ? first
        : `${first} – ${WEEKDAYS[g.days[g.days.length - 1]]}`;
    return { ...g, label, today: g.days.includes(todayWeekday) };
  });
}

function renderScreenTime(section, child) {
  const today = localParts(new Date(), child.timezone);
  const total = child.history.reduce((n, d) => n + d.usedSec, 0);
  const rows = scheduleGroups(child.schedule, today.weekday).map((g) => `<tr class="${g.today && g.days.length === 1 ? 'today' : ''}">
      <td>${g.label}${g.today && g.days.length === 1 ? ' (today)' : ''}</td>
      <td>${g.day.limit == null ? 'No limit' : g.day.limit === 0 ? 'None' : formatDuration(g.day.limit)}</td>
      <td>${rangesText(g.day)}</td></tr>`).join('');
  section.innerHTML = `
    <div class="section-title" style="margin-top:0"><h2>This week</h2></div>
    <p class="muted" style="margin:-8px 0 24px">${formatDuration(total / 60)} in total · ${formatDuration(total / 60 / child.history.length)} a day on average</p>
    ${weekChart(child.history, { showLimits: true })}
    <div class="section-title"><h2>Schedule</h2><button class="btn" id="edit">Edit schedule</button></div>
    <table class="sched-table"><thead><tr><th>Day</th><th>Allowance</th><th>Allowed between</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="muted small" style="margin-top:16px">Time is shared across all of ${esc(child.name)}'s devices. They get reminders when 15, 5 and 1 minutes are left, and can ask you for more when time runs out.</p>`;
  section.querySelector('#edit').addEventListener('click', () => renderSchedule(section, child));
}

function addTimeDialog(child, appKey = null, appName = null) {
  let chosenMinutes;
  dialog(`<div class="d-body">
      <h2>${appKey ? `More time for ${esc(appName)}` : 'Add screen time'}</h2>
      <p class="muted">${appKey ? `Give ${esc(child.name)} extra time on ${esc(appName)} today.` : `Give ${esc(child.name)} extra screen time today. It starts right away, even outside the usual hours.`}</p>
      ${amountPickerHtml()}
      <p class="muted small">Your last 3 different amounts appear here, or choose Custom for any amount up to 12 hours.</p>
      <div class="error"></div>
    </div>
    <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Add time</button></div>`, {
    onOpen(d) {
      chosenMinutes = bindAmountPicker(d);
    },
    async onSubmit() {
      const minutes = chosenMinutes();
      const res = await api(`/children/${child.id}/extra`, { method: 'POST', body: { minutes, kind: appKey ? 'app' : 'screen', appKey } });
      rememberRecentAmounts(res.recentMinutes);
      toast(`Added ${minutesLabel(minutes)} for ${child.name}`);
      rerender();
    },
  });
}

function limitSelect(value, cls = '') {
  const opts = [['', 'No limit'], ['0', 'No time']];
  const values = new Set(MINUTE_CHOICES);
  if (value != null && value !== 0) values.add(value);
  [...values].sort((a, b) => a - b).forEach((m) => opts.push([String(m), minutesLabel(m)]));
  const cur = value == null ? '' : String(value);
  return `<select class="limit ${cls}">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
}

function timeline(ranges, nowMin = null) {
  const segs = ranges.map(([s, e]) => {
    const a = (parseHM(s) / 1440) * 100;
    const b = (parseHM(e) / 1440) * 100;
    return `<span class="seg-on" style="left:${a}%;width:${b - a}%"></span>`;
  }).join('');
  const now = nowMin != null ? `<span class="now" style="left:${(nowMin / 1440) * 100}%"></span>` : '';
  return `<div class="timeline">${segs}${now}</div>
    <div class="ticks"><span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>12 AM</span></div>`;
}

const VIEW_KEY = 'sundial-schedule-view';
const clone = (v) => JSON.parse(JSON.stringify(v));

async function renderSchedule(section, child) {
  section.innerHTML = '<div class="spinner"></div>';
  const { apps } = await api(`/children/${child.id}/apps`);
  const original = JSON.stringify(child.schedule);
  let sched = JSON.parse(original);
  const allSame = sched.every((d) => JSON.stringify(d) === JSON.stringify(sched[0]));
  let same = allSame;
  let view = localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'calendar';
  let layer = 'screen';
  const today = localParts(new Date(), child.timezone);
  const appList = [...apps].sort((a, b) => a.name.localeCompare(b.name));
  const appOriginal = new Map(appList.map((a) => [a.key, JSON.stringify(a.rule?.hours ?? null)]));
  const appHours = new Map(appList.map((a) => [a.key, a.rule?.hours ? clone(a.rule.hours) : null]));
  const changedApps = () => appList.filter((a) => JSON.stringify(appHours.get(a.key)) !== appOriginal.get(a.key));
  const isDirty = () => JSON.stringify(sched) !== original || changedApps().length > 0;

  const dayRow = (d, label, isToday) => {
    const day = sched[d];
    const noTime = day.limit === 0;
    const chips = day.ranges.map(([s, e], i) => `<span class="range-chip" data-i="${i}">
        <button type="button" class="time-btn from" data-value="${s}" aria-label="From ${timeLabel(s)}">${timeLabel(s)}</button>
        <span class="muted">to</span>
        <button type="button" class="time-btn to" data-value="${e}" aria-label="Until ${timeLabel(e)}">${timeLabel(e)}</button>
        <button type="button" class="btn icon del" title="Remove">${ic('close', 'sm')}</button></span>`).join('');
    return `<div class="sched-row" data-d="${d}">
      <div class="day">${label}${isToday ? ' <span class="pill info" style="margin-left:4px">Today</span>' : ''}</div>
      <div>${limitSelect(day.limit)}<div class="muted small" style="margin-top:6px">${day.limit == null ? 'Any amount of time' : noTime ? 'Devices stay locked' : 'Daily allowance'}</div></div>
      <div style="${noTime ? 'opacity:.4;pointer-events:none' : ''}">
        ${timeline(day.ranges, isToday ? today.minutes : null)}
        <div class="ranges">${chips || '<span class="muted">No allowed hours</span>'}
          <button type="button" class="btn subtle add-range">${ic('plus', 'sm')} Add hours</button></div>
      </div>
    </div>`;
  };

  const layerApp = () => appList.find((a) => a.key === layer);

  const calendarBody = () => {
    if (layer === 'screen') {
      const offDays = new Set(DAY_ORDER.filter((d) => sched[d].limit === 0));
      return calendarHtml({
        days: sched.map((d) => d.ranges),
        todayWeekday: today.weekday,
        disabledDays: offDays,
        header: (d) => limitSelect(sched[d].limit, 'compact'),
        note: `Blue blocks are when ${esc(child.name)} can use their devices; everything else is off limits. Drag on a day to add a block, drag a block to move it, drag its top or bottom edge to change it, or click it to type exact times.${same ? ' Changes apply to every day while "Same every day" is on.' : ''}`,
      });
    }
    const app = layerApp();
    const hours = appHours.get(layer);
    if (!hours) {
      return `<div class="cal-empty"><p><b>${esc(app.name)}</b> can be used any time ${esc(child.name)} has screen time.</p>
        <button class="btn primary" id="app-hours-on" type="button">Only allow it at certain times</button></div>`;
    }
    return `<p class="cal-app-head"><span>Blue blocks are when <b>${esc(app.name)}</b> is allowed. Outside them it closes, even if screen time is left.</span>
        <button class="link-btn quiet" id="app-hours-off" type="button">Allow it any time</button></p>
      ${calendarHtml({ days: hours, todayWeekday: today.weekday, note: same ? 'Changes apply to every day while "Same every day" is on.' : '' })}`;
  };

  const draw = () => {
    const rows = same
      ? dayRow(today.weekday, 'Every day', false)
      : DAY_ORDER.map((d) => dayRow(d, WEEKDAYS[d], d === today.weekday)).join('');
    const appOptions = appList.map((a) => `<option value="${esc(a.key)}" ${layer === a.key ? 'selected' : ''}>${esc(a.name)}${appHours.get(a.key) ? ' (set hours)' : ''}</option>`).join('');
    section.innerHTML = `
      <p style="margin-bottom:16px"><button class="link-btn" id="back">← Back to screen time</button></p>
      <div class="card">
        <div class="card-head sched-head"><div class="grow"><h3>Edit schedule</h3>
          <p class="muted small">Choose how much time ${esc(child.name)} gets each day, and when they and their apps can be used. Time is shared across all their devices.</p></div>
          <div class="seg view-seg"><button type="button" data-view="calendar" class="${view === 'calendar' ? 'on' : ''}">Calendar</button><button type="button" data-view="list" class="${view === 'list' ? 'on' : ''}">List</button></div>
          <label class="toggle"><input type="checkbox" id="same" ${same ? 'checked' : ''}><span class="track"></span><span>Same every day</span></label>
        </div>
        ${view === 'calendar' ? `<div class="cal-toolbar"><label class="field-inline">Editing <select id="layer"><option value="screen">Screen time</option>${appList.length ? `<optgroup label="Apps and games">${appOptions}</optgroup>` : ''}</select></label></div>${calendarBody()}` : rows}
      </div>
      ${isDirty() ? `<div class="savebar"><span>You have unsaved changes</span><button class="btn" id="discard">Discard</button><button class="btn primary" id="save">Save</button></div>` : ''}`;
    bind();
  };

  const apply = (d, fn) => {
    if (same) sched = sched.map(() => fn(clone(sched[d])));
    else sched[d] = fn(sched[d]);
    draw();
  };

  const applyApp = (d, ranges) => {
    const hours = appHours.get(layer);
    appHours.set(layer, same ? hours.map(() => clone(ranges)) : hours.map((r, i) => (i === d ? ranges : r)));
    draw();
  };

  const bind = () => {
    section.querySelector('#back').addEventListener('click', () => {
      if (isDirty() && !confirm('Discard your changes to the schedule?')) return;
      renderScreenTime(section, child);
    });
    section.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => {
      view = b.dataset.view;
      localStorage.setItem(VIEW_KEY, view);
      if (view === 'list') layer = 'screen';
      draw();
    }));
    section.querySelector('#same').addEventListener('change', (e) => {
      same = e.target.checked;
      if (same) {
        sched = sched.map(() => clone(sched[today.weekday]));
        for (const [key, hours] of appHours) if (hours) appHours.set(key, hours.map(() => clone(hours[today.weekday])));
      }
      draw();
    });
    section.querySelector('#layer')?.addEventListener('change', (e) => {
      layer = e.target.value;
      draw();
    });
    section.querySelector('#app-hours-on')?.addEventListener('click', () => {
      appHours.set(layer, sched.map((d) => (d.limit === 0 ? [] : clone(d.ranges))));
      draw();
    });
    section.querySelector('#app-hours-off')?.addEventListener('click', () => {
      appHours.set(layer, null);
      draw();
    });
    const cal = section.querySelector('.cal');
    if (cal && layer === 'screen') {
      bindCalendar(cal, {
        days: sched.map((d) => d.ranges),
        disabledDays: new Set(DAY_ORDER.filter((d) => sched[d].limit === 0)),
        onChange: (d, ranges) => apply(d, (day) => ({ ...day, ranges })),
      });
      cal.querySelectorAll('.cal-day .limit').forEach((select, idx) => select.addEventListener('change', (e) => {
        apply(DAY_ORDER[idx], (day) => ({ ...day, limit: e.target.value === '' ? null : Number(e.target.value) }));
      }));
    } else if (cal) {
      bindCalendar(cal, { days: appHours.get(layer), onChange: applyApp });
    }
    section.querySelectorAll('.sched-row').forEach((row) => {
      const d = Number(row.dataset.d);
      row.querySelector('.limit').addEventListener('change', (e) => apply(d, (day) => ({ ...day, limit: e.target.value === '' ? null : Number(e.target.value) })));
      row.querySelector('.add-range').addEventListener('click', () => apply(d, (day) => {
        const last = day.ranges[day.ranges.length - 1];
        const start = last ? Math.min(parseHM(last[1]) + 60, 1380) : 7 * 60;
        return { ...day, ranges: [...day.ranges, [toHM(start), toHM(Math.min(start + 120, 1439))]] };
      }));
      row.querySelectorAll('.range-chip').forEach((chip) => {
        const i = Number(chip.dataset.i);
        chip.querySelector('.del').addEventListener('click', () => apply(d, (day) => ({ ...day, ranges: day.ranges.filter((_, j) => j !== i) })));
        const update = () => apply(d, (day) => {
          const from = chip.querySelector('.from').dataset.value;
          const to = chip.querySelector('.to').dataset.value;
          return { ...day, ranges: day.ranges.map((r, j) => (j === i ? [from, to] : r)) };
        });
        for (const [cls, title, isEnd] of [['.from', 'Allowed from', false], ['.to', 'Allowed until', true]]) {
          const button = chip.querySelector(cls);
          button.addEventListener('click', async () => {
            const value = await pickTime(button.dataset.value, { title, isEnd });
            if (value == null || value === button.dataset.value) return;
            button.dataset.value = value;
            update();
          });
        }
      });
    });
    section.querySelector('#discard')?.addEventListener('click', () => {
      sched = JSON.parse(original);
      same = allSame;
      for (const a of appList) appHours.set(a.key, JSON.parse(appOriginal.get(a.key)));
      draw();
    });
    section.querySelector('#save')?.addEventListener('click', async (e) => {
      for (const day of sched) {
        for (const [s, en] of day.ranges) {
          if (parseHM(en) <= parseHM(s)) return toast(`${formatClock(parseHM(s))} to ${formatClock(parseHM(en))} isn't a valid range.`, { error: true });
        }
      }
      e.target.disabled = true;
      try {
        if (JSON.stringify(sched) !== original) await api(`/children/${child.id}/schedule`, { method: 'PUT', body: { days: sched } });
        for (const a of changedApps()) {
          await api(`/children/${child.id}/apps/${encodeURIComponent(a.key)}/hours`, { method: 'PUT', body: { hours: appHours.get(a.key), name: a.name } });
        }
        toast('Schedule saved. It reaches their PC within a minute.');
        rerender();
      } catch (err) {
        e.target.disabled = false;
        toast(err.message, { error: true });
      }
    });
  };

  draw();
}

async function renderApps(section, child, token) {
  section.innerHTML = '<div class="spinner"></div>';
  const { apps } = await api(`/children/${child.id}/apps`);
  if (!isCurrent(token)) return;

  const modeSelect = (a) => {
    const mode = a.rule?.mode || 'none';
    const opts = [['none', 'No limit'], ['limit', 'Time limit'], ['blocked', 'Blocked'], ['always', 'Always allowed']];
    return `<select class="mode">${opts.map(([v, l]) => `<option value="${v}" ${v === mode ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  };
  const limitSel = (a) => {
    const cur = a.rule?.limit ?? 60;
    const values = new Set([...MINUTE_CHOICES.filter((m) => m <= 480), cur]);
    return `<select class="alimit">${[...values].sort((x, y) => x - y).map((m) => `<option value="${m}" ${m === cur ? 'selected' : ''}>${minutesLabel(m)} a day</option>`).join('')}</select>`;
  };

  const row = (a) => {
    const used = Math.round(a.usedSec / 60);
    const st = a.status;
    let pill = '';
    if (a.rule?.mode === 'blocked') pill = st && !st.blocked ? '<span class="pill info">Allowed today</span>' : `<span class="pill bad">${ic('block', 'sm')} Blocked</span>`;
    else if (a.rule?.mode === 'limit') pill = st?.blocked ? '<span class="pill bad">Out of time</span>' : `<span class="pill">${formatDuration((st?.remainingSec || 0) / 60)} left</span>`;
    else if (a.rule?.mode === 'always') pill = `<span class="pill ok">${ic('infinity', 'sm')} Always allowed</span>`;
    if (a.rule?.hours) pill += st?.reason === 'hours' ? '<span class="pill warn">Not allowed right now</span>' : '<span class="pill">Set hours</span>';
    const pct = a.rule?.mode === 'limit' && a.rule.limit ? Math.min(100, (used / a.rule.limit) * 100) : 0;
    return `<div class="row" data-key="${esc(a.key)}" data-name="${esc(a.name)}">
      <div class="app-icon">${a.hasIcon ? `<img src="/api/children/${child.id}/apps/${encodeURIComponent(a.key)}/icon" alt="">` : ic('apps')}</div>
      <div class="grow"><div class="hstack"><span class="title">${esc(a.name)}</span>${pill}</div>
        <div class="sub">${esc(a.key)} · ${formatDuration(used)} today</div>
        ${a.rule?.mode === 'limit' ? `<div class="bar"><i class="${pct >= 100 ? 'full' : ''}" style="width:${pct}%"></i></div>` : ''}</div>
      ${a.rule?.mode === 'limit' || a.rule?.mode === 'blocked' ? `<button class="btn subtle more" title="Give more time today">${ic('plus', 'sm')} Time</button>` : ''}
      ${a.rule?.mode === 'limit' ? limitSel(a) : ''}
      ${modeSelect(a)}
    </div>`;
  };

  section.innerHTML = `
    <div class="card">
      <div class="card-head"><div class="grow"><h3>Apps &amp; games</h3>
        <p class="muted small">Set daily limits for specific apps and games, or block them. Apps appear here after ${esc(child.name)} uses them.</p></div></div>
      ${apps.length ? apps.map(row).join('') : `<div class="empty">${ic('game', 'xl')}<p>No apps yet. Once ${esc(child.name)} uses apps on a paired PC, they'll show up here.</p></div>`}
    </div>
    <div class="card card-pad">
      <h3>Add an app by name</h3>
      <p class="muted small" style="margin:4px 0 12px">Block or limit an app before it's ever used. Enter its program name, like <b>robloxplayerbeta.exe</b>.</p>
      <form class="hstack" id="add-app"><input type="text" name="key" placeholder="game.exe" style="width:240px">
        <select name="mode"><option value="blocked">Block it</option><option value="limit">Limit to 1 hr a day</option></select>
        <button class="btn primary" type="submit">Add</button></form>
    </div>`;

  const save = async (key, body, msg) => {
    try {
      await api(`/children/${child.id}/apps/${encodeURIComponent(key)}`, { method: 'PUT', body });
      toast(msg);
      renderApps(section, child, currentToken());
    } catch (err) {
      toast(err.message, { error: true });
    }
  };

  section.querySelectorAll('.row[data-key]').forEach((el) => {
    const { key, name } = el.dataset;
    el.querySelector('.mode').addEventListener('change', (e) => {
      const mode = e.target.value;
      const msgs = { none: `${name} has no limit now`, limit: `${name} is limited to 1 hr a day`, blocked: `${name} is blocked`, always: `${name} is always allowed` };
      save(key, { mode, limit: 60, name }, msgs[mode]);
    });
    el.querySelector('.alimit')?.addEventListener('change', (e) => save(key, { mode: 'limit', limit: Number(e.target.value), name }, `${name}: ${minutesLabel(Number(e.target.value))} a day`));
    el.querySelector('.more')?.addEventListener('click', () => addTimeDialog(child, key, name));
  });
  section.querySelector('#add-app').addEventListener('submit', (e) => {
    e.preventDefault();
    let key = e.target.key.value.trim().toLowerCase();
    if (!key) return;
    if (!key.endsWith('.exe')) key += '.exe';
    const mode = e.target.mode.value;
    save(key, { mode, limit: 60, name: key.replace(/\.exe$/, '') }, mode === 'blocked' ? `${key} is blocked` : `${key} is limited to 1 hr a day`);
  });
}

function renderChildDevices(section, child) {
  section.innerHTML = `<div class="card">
    <div class="card-head"><div class="grow"><h3>${esc(child.name)}'s devices</h3>
      <p class="muted small">Screen time limits apply to every device listed here.</p></div>
      <button class="btn primary" id="pair">Add a device</button></div>
    ${deviceList(child.devices, { emptyText: `Pair ${child.name}'s Windows or Linux computer to start using screen time limits.` })}
  </div>`;
  section.querySelector('#pair').addEventListener('click', () => pairDialog(child).catch((err) => toast(err.message, { error: true })));
}

function renderChildSettings(section, child) {
  let zones = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    zones = [child.timezone];
  }
  if (!zones.includes(child.timezone)) zones.unshift(child.timezone);
  section.innerHTML = `<div class="card card-pad">
      <form id="child-form" class="stack" style="max-width:420px">
        <label class="field">Name<input type="text" name="name" value="${esc(child.name)}" maxlength="40"></label>
        <div class="field"><b>Colour</b><div class="hstack">${COLORS.map((c) => `<label style="cursor:pointer"><input type="radio" name="color" value="${c}" ${c.toLowerCase() === child.color.toLowerCase() ? 'checked' : ''}>
          <span class="avatar sm" style="--c:${c}"></span></label>`).join('')}</div></div>
        <label class="field">Time zone<select name="timezone">${zones.map((z) => `<option ${z === child.timezone ? 'selected' : ''}>${esc(z)}</option>`).join('')}</select>
          <span class="muted small" style="font-weight:400">Schedules follow this time zone on all of ${esc(child.name)}'s devices, even if someone changes the PC's time zone.</span></label>
        <div><button class="btn primary" type="submit">Save</button></div>
      </form>
    </div>
    <div class="card card-pad">
      <h3>Remove ${esc(child.name)}</h3>
      <p class="muted" style="margin:4px 0 12px">This deletes their schedule, app limits and history, and unpairs their devices.</p>
      <button class="btn danger" id="delete">${ic('trash', 'sm')} Remove ${esc(child.name)}</button>
    </div>`;
  section.querySelector('#child-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    try {
      await api(`/children/${child.id}`, { method: 'PATCH', body: { name: f.get('name'), color: f.get('color'), timezone: f.get('timezone') } });
      state.family = null;
      toast('Saved');
      rerender();
    } catch (err) {
      toast(err.message, { error: true });
    }
  });
  section.querySelector('#delete').addEventListener('click', () => dialog(`<div class="d-body">
      <h2>Remove ${esc(child.name)}?</h2>
      <p class="muted">Their devices will stop enforcing limits. This can't be undone.</p><div class="error"></div></div>
    <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit" style="background:var(--danger)">Remove</button></div>`, {
    async onSubmit() {
      await api(`/children/${child.id}`, { method: 'DELETE' });
      state.family = null;
      toast(`${child.name} was removed`);
      location.hash = '#/';
    },
  }));
}
