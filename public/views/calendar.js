import { WEEKDAYS, parseHM } from '/shared/rules.js';
import { dialog, toast } from '../app.js';
import { pickTime, timeLabel } from './time-wheel.js';

export const DAY_ORDER = [1, 2, 3, 4, 5, 6, 0];
const HOUR_PX = 28;
const DAY_MIN = 1440;
const SNAP_MIN = 15;
const TAP_BLOCK_MIN = 60;
const DRAG_THRESHOLD_PX = 4;
export const MAX_BLOCKS = 8;
const HOUR_LABEL_EVERY = 2;

const pad = (n) => String(n).padStart(2, '0');
export const toHM = (min) => (min >= DAY_MIN ? '24:00' : `${pad(Math.floor(min / 60))}:${pad(min % 60)}`);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const snap = (min) => clamp(Math.round(min / SNAP_MIN) * SNAP_MIN, 0, DAY_MIN);

function shortTime(min) {
  if (min === 0 || min === DAY_MIN) return '12 AM';
  const h = Math.floor(min / 60) % 24;
  const m = min % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${pad(m)}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

export function mergeRanges(ranges) {
  const sorted = ranges.map(([a, b]) => [Math.min(a, b), Math.max(a, b)]).filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]);
  const out = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([...r]);
  }
  return out.map(([a, b]) => [toHM(a), toHM(b)]);
}

const minutesOf = (ranges) => ranges.map(([a, b]) => [parseHM(a), parseHM(b)]);
const blockStyle = (a, b) => `top:${(a / DAY_MIN) * 24 * HOUR_PX}px;height:${((b - a) / DAY_MIN) * 24 * HOUR_PX}px`;

export function calendarHtml({ days, header, todayWeekday = null, disabledDays = new Set(), note = '' }) {
  const hours = Array.from({ length: 24 / HOUR_LABEL_EVERY - 1 }, (_, i) => (i + 1) * HOUR_LABEL_EVERY);
  return `<div class="cal" style="--hour:${HOUR_PX}px">
    <div class="cal-head"><div class="cal-gutter"></div>
      ${DAY_ORDER.map((d) => `<div class="cal-day ${d === todayWeekday ? 'today' : ''}"><b>${WEEKDAYS[d].slice(0, 3)}</b>${header ? header(d) : ''}</div>`).join('')}
    </div>
    <div class="cal-grid">
      <div class="cal-gutter">${hours.map((h) => `<span style="top:${h * HOUR_PX}px">${shortTime(h * 60)}</span>`).join('')}</div>
      ${DAY_ORDER.map((d) => `<div class="cal-col ${disabledDays.has(d) ? 'off' : ''}" data-d="${d}">
        ${minutesOf(days[d]).map(([a, b], i) => `<div class="cal-block" data-i="${i}" style="${blockStyle(a, b)}" title="${timeLabel(toHM(a))} – ${timeLabel(toHM(b))}">
          <span class="cal-handle top"></span><span class="cal-label">${shortTime(a)} – ${shortTime(b)}</span><span class="cal-handle bottom"></span></div>`).join('')}
      </div>`).join('')}
    </div>
    ${note ? `<p class="muted small cal-note">${note}</p>` : ''}
  </div>`;
}

function blockDialog([start, end], { onSave, onDelete }) {
  let from = toHM(start);
  let to = toHM(end);
  dialog(`<div class="d-body">
      <h2>Allowed time</h2>
      <div class="hstack" style="gap:10px">
        <button type="button" class="btn" data-k="from">${timeLabel(from)}</button><span class="muted">to</span>
        <button type="button" class="btn" data-k="to">${timeLabel(to)}</button>
      </div>
      <div class="error"></div>
    </div>
    <div class="d-foot"><button type="button" class="btn danger" id="delete-block">Delete</button><span style="flex:1"></span>
      <button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Save</button></div>`, {
    onOpen(d) {
      d.querySelectorAll('[data-k]').forEach((button) => button.addEventListener('click', async () => {
        const isEnd = button.dataset.k === 'to';
        const value = await pickTime(isEnd ? to : from, { title: isEnd ? 'Allowed until' : 'Allowed from', isEnd });
        if (value == null) return;
        if (isEnd) to = value;
        else from = value;
        button.textContent = timeLabel(value);
      }));
      d.querySelector('#delete-block').addEventListener('click', () => {
        d.close();
        onDelete();
      });
    },
    async onSubmit() {
      if (parseHM(to) <= parseHM(from)) throw new Error('The end time must be after the start time.');
      onSave([parseHM(from), parseHM(to)]);
    },
  });
}

export function bindCalendar(root, { days, onChange, disabledDays = new Set() }) {
  const commit = (d, ranges) => {
    const merged = mergeRanges(ranges);
    if (merged.length > MAX_BLOCKS) return toast(`Use at most ${MAX_BLOCKS} blocks a day.`, { error: true });
    onChange(d, merged);
  };

  root.querySelectorAll('.cal-col').forEach((col) => {
    const d = Number(col.dataset.d);
    if (disabledDays.has(d)) return;

    col.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      const rect = col.getBoundingClientRect();
      const minuteAt = (y) => snap(((y - rect.top) / rect.height) * DAY_MIN);
      const ranges = minutesOf(days[d]);
      const blockEl = e.target.closest('.cal-block');
      const handle = e.target.closest('.cal-handle');
      const startY = e.clientY;
      const startMin = minuteAt(e.clientY);
      const i = blockEl ? Number(blockEl.dataset.i) : -1;
      const orig = i >= 0 ? [...ranges[i]] : null;
      const mode = !blockEl ? 'create' : handle ? (handle.classList.contains('top') ? 'top' : 'bottom') : 'move';
      if (!blockEl && e.pointerType === 'touch') {
        col.addEventListener('pointerup', (up) => {
          if (Math.abs(up.clientY - startY) > DRAG_THRESHOLD_PX) return;
          const at = Math.floor(minuteAt(up.clientY) / 60) * 60;
          commit(d, [...ranges, [at, Math.min(DAY_MIN, at + TAP_BLOCK_MIN)]]);
        }, { once: true });
        return;
      }
      e.preventDefault();
      col.setPointerCapture(e.pointerId);
      let current = orig ? [...orig] : [startMin, startMin];
      let moved = false;
      let ghost = blockEl;
      if (!ghost) {
        ghost = document.createElement('div');
        ghost.className = 'cal-block ghost';
        ghost.innerHTML = '<span class="cal-label"></span>';
        col.append(ghost);
      }
      const paint = () => {
        const [a, b] = [Math.min(...current), Math.max(...current)];
        ghost.style.cssText = blockStyle(a, Math.max(b, a + 1));
        ghost.querySelector('.cal-label').textContent = `${shortTime(a)} – ${shortTime(b)}`;
      };

      const onMove = (ev) => {
        if (!moved && Math.abs(ev.clientY - startY) < DRAG_THRESHOLD_PX) return;
        moved = true;
        const at = minuteAt(ev.clientY);
        if (mode === 'create') current = [startMin, at];
        else if (mode === 'top') current = [Math.min(at, orig[1] - SNAP_MIN), orig[1]];
        else if (mode === 'bottom') current = [orig[0], Math.max(at, orig[0] + SNAP_MIN)];
        else {
          const length = orig[1] - orig[0];
          const top = clamp(orig[0] + (at - startMin), 0, DAY_MIN - length);
          current = [top, top + length];
        }
        paint();
      };
      const onUp = () => {
        col.removeEventListener('pointermove', onMove);
        col.removeEventListener('pointerup', onUp);
        col.removeEventListener('pointercancel', onUp);
        if (!moved) {
          if (mode === 'create') {
            ghost.remove();
            const at = Math.floor(startMin / 60) * 60;
            return commit(d, [...ranges, [Math.min(at, DAY_MIN - TAP_BLOCK_MIN), Math.min(DAY_MIN, at + TAP_BLOCK_MIN)]]);
          }
          return blockDialog(orig, {
            onSave: (range) => commit(d, ranges.map((r, j) => (j === i ? range : r))),
            onDelete: () => commit(d, ranges.filter((_, j) => j !== i)),
          });
        }
        const range = [Math.min(...current), Math.max(...current)];
        if (range[1] - range[0] < SNAP_MIN) {
          if (mode === 'create') ghost.remove();
          return onChange(d, days[d]);
        }
        if (mode === 'create') return commit(d, [...ranges, range]);
        commit(d, ranges.map((r, j) => (j === i ? range : r)));
      };
      col.addEventListener('pointermove', onMove);
      col.addEventListener('pointerup', onUp);
      col.addEventListener('pointercancel', onUp);
    });
  });
}
