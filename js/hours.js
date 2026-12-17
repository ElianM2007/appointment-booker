/**
 * hours.js: opening hours, read from the shop settings (the same data the booking rules use).
 * Shared by the Home page and the Booking page, so both always show the same hours.
 */
'use strict';

import { el, clear } from './dom.js';
import { formatTime, hoursFor, shopNow, toMinutes } from './slots.js';

const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_LABELS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

/** "Open today · 9:00 AM – 5:00 PM" or "Closed today". */
export function todayText(business, now = shopNow()) {
  const today = hoursFor(business, now); // [open, close] in minutes, or null when closed
  return today ? `Open today · ${formatTime(today[0])} – ${formatTime(today[1])}` : 'Closed today';
}

/** Fill every list matching `selector` with the week, consecutive equal days grouped ("Mon–Wed"). */
export function renderWeek(business, selector = '[data-hours]') {
  const groups = [];
  for (const day of DAY_ORDER) {
    const range = business.hours[day];
    const value = range ? `${formatTime(toMinutes(range[0]))} – ${formatTime(toMinutes(range[1]))}` : 'Closed';
    const last = groups[groups.length - 1];
    if (last && last.value === value) last.to = day;
    else groups.push({ from: day, to: day, value });
  }
  for (const list of document.querySelectorAll(selector)) {
    clear(list);
    for (const group of groups) {
      const days = group.from === group.to ? DAY_LABELS[group.from] : `${DAY_LABELS[group.from]}–${DAY_LABELS[group.to]}`;
      list.append(el('dt', { text: days }), el('dd', { class: 'numeric', text: group.value }));
    }
  }
}
