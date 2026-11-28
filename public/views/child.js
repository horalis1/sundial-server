import {
  WEEKDAYS, formatClock, formatDuration, parseHM, localParts,
} from '/shared/rules.js';
import {
  api, avatar, dialog, esc, ic, toast, state, rerender, currentToken, isCurrent, MINUTE_CHOICES, minutesLabel,
} from '../app.js';
import { childRing, todayLine, statusPill, COLORS } from './common.js';
import { deviceList, pairDialog } from './devices.js';

const TABS = [
  ['screen', 'Screen time', 'clock'],
  ['apps', 'Apps & games', 'game'],
  ['devices', 'Devices', 'device'],
  ['settings', 'Settings', 'settings'],
];

export async function renderChild(main, id, tab) {
  const token = currentToken();
  const child = await api(`/children/${id}`);
  if (!isCurrent(token)) return;

  main.innerHTML = `
    <div class="crumbs"><a href="#/">Family</a>${ic('chevron-right', 'sm')}<span>${esc(child.name)}</span></div>
    <div class="page-head">
      ${avatar(child, 'lg')}
      <div class="grow"><div class="hstack"><h1>${esc(child.name)}</h1>${statusPill(child)}</div>
        <p class="muted" style="margin-top:4px">${esc(todayLine(child))}</p></div>
      ${childRing(child, 76)}
      <div class="stack" style="gap:8px">
        <button class="btn primary" id="add-time">${ic('plus', 'sm')} Add time</button>
        <label class="toggle" title="Turn all of ${esc(child.name)}'s limits on or off"><input type="checkbox" id="enabled" ${child.enabled ? 'checked' : ''}><span class="track"></span><span>Limits on</span></label>
      </div>
    </div>
    <nav class="tabs">${TABS.map(([k, label, icon]) => `<a href="#/child/${id}/${k}" class="${tab === k ? 'on' : ''}">${ic(icon, 'sm')}${label}</a>`).join('')}</nav>
    <section id="tab"></section>`;

  main.querySelector('#add-time').addEventListener('click', () => addTimeDialog(child));
  main.querySelector('#enabled').addEventListener('change', async (e) => {
    try {
      await api(`/children/${id}`, { method: 'PATCH', body: { enabled: e.target.checked } });
      toast(e.target.checked ? 'Limits are on' : `Limits are off. ${child.name} can use their devices freely.`);
      rerender();
    } catch (err) {
      toast(err.message, { error: true });
    }
  });

  const section = main.querySelector('#tab');
  if (tab === 'apps') return renderApps(section, child, token);
  if (tab === 'devices') return renderChildDevices(section, child);
  if (tab === 'settings') return renderChildSettings(section, child);
  return renderSchedule(section, child);
}

function addTimeDialog(child, appKey = null, appName = null) {
  let minutes = 30;
  dialog(`<div class="d-body">
      <h2>${appKey ? `More time for ${esc(appName)}` : 'Add screen time'}</h2>
      <p class="muted">${appKey ? `Give ${esc(child.name)} extra time on ${esc(appName)} today.` : `Give ${esc(child.name)} extra screen time today. It starts right away, even outside the usual hours.`}</p>
      <div class="seg" id="amt">${[15, 30, 60, 120].map((m) => `<button type="button" data-m="${m}" class="${m === minutes ? 'on' : ''}">${minutesLabel(m)}</button>`).join('')}</div>
      <div class="error"></div>
    </div>
    <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Add time</button></div>`, {
    onOpen(d) {
      d.querySelector('#amt').addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        minutes = Number(b.dataset.m);
        d.querySelectorAll('#amt button').forEach((x) => x.classList.toggle('on', x === b));
      });
    },
    async onSubmit() {
      await api(`/children/${child.id}/extra`, { method: 'POST', body: { minutes, kind: appKey ? 'app' : 'screen', appKey } });
      toast(`Added ${minutesLabel(minutes)} for ${child.name}`);
      rerender();
    },
  });
}

function limitSelect(value) {
  const opts = [['', 'No limit'], ['0', 'No time']];
  const values = new Set(MINUTE_CHOICES);
  if (value != null && value !== 0) values.add(value);
  [...values].sort((a, b) => a - b).forEach((m) => opts.push([String(m), minutesLabel(m)]));
  const cur = value == null ? '' : String(value);
  return `<select class="limit">${opts.map(([v, l]) => `<option value="${v}" ${v === cur ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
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

function renderSchedule(section, child) {
  const original = JSON.stringify(child.schedule);
  let sched = JSON.parse(original);
  const allSame = sched.every((d) => JSON.stringify(d) === JSON.stringify(sched[0]));
  let same = allSame;
  const today = localParts(new Date(), child.timezone);

  const dayRow = (d, label, isToday) => {
    const day = sched[d];
    const noTime = day.limit === 0;
    const chips = day.ranges.map(([s, e], i) => `<span class="range-chip" data-i="${i}">
        <input type="time" class="from" value="${s}" step="900" aria-label="From">
        <span class="muted">to</span>
        <input type="time" class="to" value="${e === '24:00' ? '23:59' : e}" step="900" aria-label="To">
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

  const draw = () => {
    const rows = same
      ? dayRow(today.weekday, 'Every day', false)
      : [1, 2, 3, 4, 5, 6, 0].map((d) => dayRow(d, WEEKDAYS[d], d === today.weekday)).join('');
    const dirty = JSON.stringify(sched) !== original;
    section.innerHTML = `
      <div class="card">
        <div class="card-head"><div class="grow"><h3>Screen time schedule</h3>
          <p class="muted small">Choose how much time ${esc(child.name)} gets each day and when they can use their devices. Time is shared across all their devices.</p></div>
          <label class="toggle"><input type="checkbox" id="same" ${same ? 'checked' : ''}><span class="track"></span><span>Same every day</span></label>
        </div>
        ${rows}
      </div>
      <div class="card card-pad" style="display:flex;gap:16px;align-items:flex-start">
        ${ic('info', 'lg')}
        <div><h3>How it works on ${esc(child.name)}'s PC</h3>
        <p class="muted" style="margin-top:4px">They get reminders when 15, 5 and 1 minutes are left. When time runs out, the screen locks and they can ask you for more time. You'll see the request here and can approve it from anywhere.</p></div>
      </div>
      ${dirty ? `<div class="savebar"><span>You have unsaved changes</span><button class="btn" id="discard">Discard</button><button class="btn primary" id="save">Save</button></div>` : ''}`;
    bind();
  };

  const apply = (d, fn) => {
    if (same) sched = sched.map(() => fn(JSON.parse(JSON.stringify(sched[d]))));
    else sched[d] = fn(sched[d]);
    draw();
  };

  const bind = () => {
    section.querySelector('#same').addEventListener('change', (e) => {
      same = e.target.checked;
      if (same) sched = sched.map(() => JSON.parse(JSON.stringify(sched[today.weekday])));
      draw();
    });
    section.querySelectorAll('.sched-row').forEach((row) => {
      const d = Number(row.dataset.d);
      row.querySelector('.limit').addEventListener('change', (e) => apply(d, (day) => ({ ...day, limit: e.target.value === '' ? null : Number(e.target.value) })));
      row.querySelector('.add-range').addEventListener('click', () => apply(d, (day) => {
        const last = day.ranges[day.ranges.length - 1];
        const start = last ? Math.min(parseHM(last[1]) + 60, 1380) : 7 * 60;
        const fmt = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
        return { ...day, ranges: [...day.ranges, [fmt(start), fmt(Math.min(start + 120, 1439))]] };
      }));
      row.querySelectorAll('.range-chip').forEach((chip) => {
        const i = Number(chip.dataset.i);
        chip.querySelector('.del').addEventListener('click', () => apply(d, (day) => ({ ...day, ranges: day.ranges.filter((_, j) => j !== i) })));
        const update = () => apply(d, (day) => {
          const from = chip.querySelector('.from').value || '00:00';
          let to = chip.querySelector('.to').value || '23:59';
          if (to === '23:59') to = '24:00';
          const ranges = day.ranges.map((r, j) => (j === i ? [from, to] : r));
          return { ...day, ranges };
        });
        chip.querySelector('.from').addEventListener('change', update);
        chip.querySelector('.to').addEventListener('change', update);
      });
    });
    section.querySelector('#discard')?.addEventListener('click', () => {
      sched = JSON.parse(original);
      same = allSame;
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
        await api(`/children/${child.id}/schedule`, { method: 'PUT', body: { days: sched } });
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
      <button class="btn primary" id="pair">${ic('plus', 'sm')} Add a device</button></div>
    ${deviceList(child.devices, { emptyText: `Pair ${child.name}'s Windows PC to start using screen time limits.` })}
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
