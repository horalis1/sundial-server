import { formatClock, parseHM } from '/shared/rules.js';
import { dialog } from '../app.js';

const ITEM_PX = 40;
const MINUTE_STEP = 5;
const WHEEL_STEP_DELTA = 40;
const SETTLE_MS = 120;

const HOURS = [12, ...Array.from({ length: 11 }, (_, i) => i + 1)];
const MINUTES = Array.from({ length: 60 / MINUTE_STEP }, (_, i) => i * MINUTE_STEP);
const PERIODS = ['AM', 'PM'];

export function timeLabel(hm) {
  return formatClock(parseHM(hm));
}

function split(hm) {
  const total = hm === '24:00' ? 0 : parseHM(hm);
  const h24 = Math.floor(total / 60);
  const minute = Math.round((total % 60) / MINUTE_STEP) * MINUTE_STEP;
  return {
    hour: h24 % 12 === 0 ? 12 : h24 % 12,
    minute: Math.min(minute, 60 - MINUTE_STEP),
    period: h24 < 12 ? 'AM' : 'PM',
  };
}

function join({ hour, minute, period }, isEnd) {
  const h24 = (hour % 12) + (period === 'PM' ? 12 : 0);
  if (isEnd && h24 === 0 && minute === 0) return '24:00';
  return `${String(h24).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

function wheelHtml(name, values, format) {
  return `<div class="wheel" data-wheel="${name}" tabindex="0" role="listbox" aria-label="${name}">
    <div class="wheel-pad"></div>
    ${values.map((v, i) => `<div class="wheel-item" data-i="${i}" role="option">${format(v)}</div>`).join('')}
    <div class="wheel-pad"></div>
  </div>`;
}

function bindWheel(el, values, initial, onChange) {
  let index = Math.max(0, values.indexOf(initial));
  let settle = null;
  let pending = 0;
  let moving = false;
  const items = [...el.querySelectorAll('.wheel-item')];
  const mark = () => items.forEach((item, i) => item.classList.toggle('on', i === index));
  const goTo = (i, smooth = true) => {
    index = Math.max(0, Math.min(values.length - 1, i));
    moving = smooth;
    el.scrollTo({ top: index * ITEM_PX, behavior: smooth ? 'smooth' : 'auto' });
    mark();
    onChange(values[index]);
  };

  el.addEventListener('scroll', () => {
    clearTimeout(settle);
    settle = setTimeout(() => {
      if (moving) {
        moving = false;
        if (Math.abs(el.scrollTop - index * ITEM_PX) > 1) el.scrollTo({ top: index * ITEM_PX });
        return;
      }
      const i = Math.round(el.scrollTop / ITEM_PX);
      if (i !== index || Math.abs(el.scrollTop - i * ITEM_PX) > 1) goTo(i);
    }, SETTLE_MS);
  });
  el.addEventListener('wheel', (e) => {
    e.preventDefault();
    pending += e.deltaY;
    if (Math.abs(pending) < WHEEL_STEP_DELTA && e.deltaMode === 0) return;
    goTo(index + Math.sign(pending));
    pending = 0;
  }, { passive: false });
  el.addEventListener('click', (e) => {
    const item = e.target.closest('.wheel-item');
    if (item) goTo(Number(item.dataset.i));
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      goTo(index + (e.key === 'ArrowDown' ? 1 : -1));
    }
  });
  requestAnimationFrame(() => goTo(index, false));
}

export function pickTime(value, { title, isEnd = false } = {}) {
  const picked = split(value);
  return new Promise((resolve) => {
    let result = null;
    const d = dialog(`<div class="d-body">
        <h2>${title}</h2>
        <div class="wheels">
          ${wheelHtml('Hour', HOURS, String)}
          ${wheelHtml('Minutes', MINUTES, (m) => String(m).padStart(2, '0'))}
          ${wheelHtml('AM or PM', PERIODS, String)}
        </div>
        <p class="muted small wheel-note" id="wheel-note"></p>
      </div>
      <div class="d-foot"><button class="btn" data-close>Cancel</button><button class="btn primary" type="submit">Done</button></div>`, {
      onOpen(el) {
        el.classList.add('time-dialog');
        const note = el.querySelector('#wheel-note');
        const refresh = () => {
          note.textContent = isEnd && join(picked, true) === '24:00' ? 'Midnight, at the end of the day' : '';
        };
        bindWheel(el.querySelector('[data-wheel="Hour"]'), HOURS, picked.hour, (v) => { picked.hour = v; refresh(); });
        bindWheel(el.querySelector('[data-wheel="Minutes"]'), MINUTES, picked.minute, (v) => { picked.minute = v; refresh(); });
        bindWheel(el.querySelector('[data-wheel="AM or PM"]'), PERIODS, picked.period, (v) => { picked.period = v; refresh(); });
      },
      async onSubmit() {
        result = join(picked, isEnd);
      },
    });
    d.addEventListener('close', () => resolve(result));
  });
}
