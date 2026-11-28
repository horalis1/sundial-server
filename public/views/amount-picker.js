import { esc, minutesLabel, state } from '../app.js';

const DEFAULT_AMOUNTS = [15, 30, 60];
const PRESET_COUNT = 3;
export const MAX_GIVE_MINUTES = 720;

export function rememberRecentAmounts(recentMinutes) {
  if (state.me && Array.isArray(recentMinutes)) state.me.recentMinutes = recentMinutes;
}

function presetAmounts(requested) {
  const recent = state.me?.recentMinutes || [];
  const presets = [...new Set([...recent, ...DEFAULT_AMOUNTS])].slice(0, PRESET_COUNT);
  if (requested && !presets.includes(requested)) presets.unshift(requested);
  return { presets, recent };
}

export function amountPickerHtml({ requested = null, selected = null } = {}) {
  const { presets, recent } = presetAmounts(requested);
  const initial = selected ?? requested ?? presets[0];
  const chip = (m) => {
    const notes = [m === requested ? 'asked for' : '', recent.includes(m) ? 'recent' : ''].filter(Boolean);
    return `<button type="button" class="chip ${m === initial ? 'on' : ''}" data-m="${m}" title="${esc(notes.join(', '))}">${minutesLabel(m)}${m === requested ? '<span class="chip-note">asked</span>' : ''}</button>`;
  };
  return `<div class="amount-picker" data-initial="${initial}">
    <div class="chips">${presets.map(chip).join('')}<button type="button" class="chip" data-m="custom">Custom</button></div>
    <div class="custom-amount hidden">
      <label><input type="number" class="custom-hours" min="0" max="12" value="0" inputmode="numeric"> hr</label>
      <label><input type="number" class="custom-minutes" min="0" max="59" step="5" value="30" inputmode="numeric"> min</label>
    </div>
  </div>`;
}

export function bindAmountPicker(root) {
  const picker = root.querySelector('.amount-picker');
  let choice = Number(picker.dataset.initial);
  const custom = picker.querySelector('.custom-amount');
  picker.querySelector('.chips').addEventListener('click', (e) => {
    const button = e.target.closest('.chip');
    if (!button) return;
    picker.querySelectorAll('.chip').forEach((b) => b.classList.toggle('on', b === button));
    choice = button.dataset.m === 'custom' ? 'custom' : Number(button.dataset.m);
    custom.classList.toggle('hidden', choice !== 'custom');
    if (choice === 'custom') custom.querySelector('.custom-hours').focus();
  });
  return () => {
    if (choice !== 'custom') return choice;
    const hours = Number(custom.querySelector('.custom-hours').value) || 0;
    const minutes = Number(custom.querySelector('.custom-minutes').value) || 0;
    const total = Math.round(hours * 60 + minutes);
    if (total < 1) throw new Error('Enter how much time to give.');
    if (total > MAX_GIVE_MINUTES) throw new Error('You can give up to 12 hours at a time.');
    return total;
  };
}
