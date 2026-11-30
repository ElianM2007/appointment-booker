/**
 * owner.js: the owner workspace. Built around one question: "What's my next appointment?"
 *
 * Three views, picked by render() from state:
 *   no owner record yet        -> setup panel (create passcode)
 *   owner record, locked       -> unlock panel (no customer data on screen)
 *   owner record, unlocked     -> workspace: next appointment, totals, agenda
 *
 * The unlocked private key lives only in memory (state.privateKey) and is
 * non-extractable. Decrypted details live only in state.details (a Map).
 * lock() empties both and removes every customer name from the page.
 */
'use strict';

import { el, clear, byId, applyBusinessName } from './dom.js';
import { loadConfig, formatPrice, formatDuration } from './config.js';
import { formatDate, formatTime, toISODate } from './slots.js';
import { getBookings, getOwner, saveOwner, cancelBooking, setServed, resetAll, onExternalChange } from './store.js';
import { chartMonths, monthlyTotals, revenueSummary, drawChart, fillTable } from './revenue.js';
import { createOwnerKeys, unlockPrivateKey, unseal } from './crypto.js';

const MIN_PASSCODE = 8;
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 30000;
const REFRESH_MS = 60000; // re-draw once a minute so "in 25 min" stays true
const FILTER_TITLES = { upcoming: 'Upcoming appointments', today: 'Today’s appointments', past: 'Past appointments', all: 'All appointments' };

const ui = {
  status: byId('owner-status'),
  todayLabel: byId('today-label'),
  lockButton: byId('lock-button'),
  setupPanel: byId('setup-panel'),
  setupForm: byId('setup-form'),
  setupError: byId('setup-error'),
  unlockPanel: byId('unlock-panel'),
  unlockForm: byId('unlock-form'),
  unlockError: byId('unlock-error'),
  unlockButton: byId('unlock-button'),
  dashboard: byId('dashboard'),
  nextTitle: byId('next-title'),
  nextBody: byId('next-body'),
  stats: byId('stats'),
  agendaTitle: byId('agenda-title'),
  filter: byId('filter'),
  days: byId('agenda-days'),
  empty: byId('agenda-empty'),
  emptyTitle: byId('empty-title'),
  emptyText: byId('empty-text'),
  emptyAction: byId('empty-action'),
  revenueStats: byId('revenue-stats'),
  revenueChart: byId('revenue-chart'),
  revenueRows: byId('revenue-rows'),
  unmarked: byId('unmarked'),
  unmarkedText: byId('unmarked-text'),
  dialog: byId('confirm-dialog'),
  dialogTitle: byId('dialog-title'),
  dialogText: byId('dialog-text'),
  dialogConfirm: byId('dialog-confirm'),
};

const state = {
  config: null,
  owner: getOwner(),
  privateKey: null,      // only set while unlocked
  filter: 'upcoming',    // 'upcoming' | 'today' | 'past' | 'all'
  failedAttempts: 0,
  pendingAction: null,   // what the confirm dialog will do: { type: 'cancel', id } or { type: 'reset' }
  details: new Map(),    // booking id -> decrypted contact details (memory only)
};

/* ---------- helpers ---------- */

function announce(message) {
  ui.status.textContent = message;
}

function showError(node, message) {
  node.textContent = message ?? '';
  node.hidden = !message;
}

const serviceById = (id) => state.config.services.find((service) => service.id === id);
const todayISO = () => toISODate(new Date());
const nowMinutes = () => { const now = new Date(); return now.getHours() * 60 + now.getMinutes(); };
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function filterBookings(bookings, filter = state.filter) {
  const today = todayISO();
  switch (filter) {
    case 'today': return bookings.filter((booking) => booking.date === today);
    case 'past': return bookings.filter((booking) => booking.date < today).reverse(); // newest first
    case 'all': return bookings;
    default: return bookings.filter((booking) => booking.date >= today);
  }
}

/** The first booking that hasn't started yet (bookings are already sorted by date and time). */
function findNextBooking(bookings) {
  const today = todayISO();
  const now = nowMinutes();
  return bookings.find((booking) => booking.date > today || (booking.date === today && booking.start >= now)) ?? null;
}

/** "in 45 min", "in 2 hr 10 min", or "Monday, November 30". */
function whenText(booking) {
  if (booking.date !== todayISO()) return formatDate(booking.date);
  const minutes = booking.start - nowMinutes();
  return minutes <= 0 ? 'Starting now' : `Today, in ${formatDuration(minutes)}`;
}

/** Decrypt contact details for any booking we haven't decrypted yet. */
async function decryptAll(bookings) {
  await Promise.all(bookings.map(async (booking) => {
    if (state.details.has(booking.id)) return;
    try {
      state.details.set(booking.id, await unseal(booking.sealed, state.privateKey));
    } catch {
      state.details.set(booking.id, null); // made with a different key, or tampered with
    }
  }));
}

/** Price of a booking in cents, read from services.json (0 if the service was removed). */
const priceOf = (booking) => serviceById(booking.serviceId)?.priceCents ?? 0;
const money = (cents) => formatPrice(cents, state.config.business.currency);
/** Whole dollars for the chart labels ("$455" instead of "$455.00"). */
const moneyShort = (cents) => new Intl.NumberFormat(undefined, { style: 'currency', currency: state.config.business.currency, maximumFractionDigits: 0 }).format(cents / 100);

/** A service can be marked as served once its day has come (today or earlier). */
const canMarkServed = (booking) => booking.date <= todayISO();

/** Finished appointments the owner hasn't marked yet (their money isn't counted as earned). */
function unmarkedPast(bookings) {
  const today = todayISO();
  const now = nowMinutes();
  return bookings.filter((booking) => !booking.servedAt && (booking.date < today || (booking.date === today && booking.end <= now)));
}

const customerName = (booking) => state.details.get(booking.id)?.name ?? 'Unreadable details';

/* ---------- rendering ---------- */

function render() {
  const view = !state.owner ? 'setup' : state.privateKey ? 'dashboard' : 'unlock';
  ui.setupPanel.hidden = view !== 'setup';
  ui.unlockPanel.hidden = view !== 'unlock';
  ui.dashboard.hidden = view !== 'dashboard';
  ui.lockButton.hidden = view !== 'dashboard';
  ui.todayLabel.textContent = formatDate(todayISO(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
  if (view === 'dashboard') renderDashboard();
}

function renderNext(next) {
  clear(ui.nextBody);
  if (!next) {
    ui.nextBody.append(
      el('p', { class: 'next__time', text: 'Nothing coming up' }),
      el('p', { class: 'next__detail', text: 'New bookings from the website will appear here.' }),
    );
    return;
  }
  const service = serviceById(next.serviceId);
  ui.nextBody.append(
    el('p', { class: 'next__time numeric' }, el('time', { datetime: `${next.date}T${minutesToHHMM(next.start)}`, text: formatTime(next.start) })),
    el('p', { class: 'next__when', text: whenText(next) }),
    el('p', { class: 'next__customer', text: customerName(next) }),
    el('p', { class: 'next__detail', text: service ? `${service.name} · ${formatDuration(service.durationMinutes)}` : 'Removed service' }),
  );
}

const minutesToHHMM = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

function renderStats(all) {
  const today = todayISO();
  const upcoming = all.filter((booking) => booking.date >= today);
  const revenue = upcoming.reduce((sum, booking) => sum + (serviceById(booking.serviceId)?.priceCents ?? 0), 0);
  const items = [
    ['Today', String(all.filter((booking) => booking.date === today).length)],
    ['Upcoming', String(upcoming.length)],
    ['Upcoming revenue', formatPrice(revenue, state.config.business.currency)],
  ];
  clear(ui.stats);
  for (const [label, value] of items) {
    // Value is first in the DOM order so it reads "3 Today"; CSS shows the label on top.
    ui.stats.append(el('li', { class: 'stat' },
      el('span', { class: 'stat__value numeric', text: value }),
      el('span', { class: 'stat__label', text: label }),
    ));
  }
}

/** One appointment entry. Every piece of customer text goes in through textContent (el's `text`). */
function appointmentItem(booking) {
  const service = serviceById(booking.serviceId);
  const details = state.details.get(booking.id);
  const name = customerName(booking);
  const when = `${formatDate(booking.date)} at ${formatTime(booking.start)}`;

  return el('li', { class: booking.servedAt ? 'appt appt--served' : 'appt' },
    el('p', { class: 'appt__time numeric' },
      el('time', { datetime: `${booking.date}T${minutesToHHMM(booking.start)}`, text: formatTime(booking.start) }),
      el('span', { class: 'appt__end', text: `to ${formatTime(booking.end)}` }),
    ),
    el('h4', { class: 'appt__service' },
      service ? service.name : 'Removed service',
      service ? el('span', { class: 'appt__duration', text: ` · ${formatDuration(service.durationMinutes)}` }) : '',
    ),
    el('p', { class: 'appt__customer', text: name }),
    details
      ? el('p', { class: 'appt__contact' },
          el('span', { text: details.email }),
          details.phone ? el('span', { text: details.phone }) : '',
        )
      : el('p', { class: 'appt__contact', text: 'Encrypted with a different passcode' }),
    details?.note ? el('p', { class: 'appt__note', text: `Note: ${details.note}` }) : '',
    el('p', { class: 'appt__actions' }, ...appointmentActions(booking, name, service, when)),
  );
}

/**
 * The buttons for one appointment:
 *   served           -> "✓ Served" badge + Undo
 *   today or earlier -> Mark as served + Cancel
 *   future           -> Cancel
 */
function appointmentActions(booking, name, service, when) {
  const what = `${name}’s ${service ? service.name.toLowerCase() : 'appointment'} on ${when}`;
  if (booking.servedAt) {
    return [
      el('span', { class: 'badge badge--served', text: '✓ Served' }),
      el('button', {
        class: 'button button--small button--ghost', type: 'button',
        dataset: { action: 'toggle-served', id: booking.id },
        'aria-label': `Undo: mark ${what} as not served`, text: 'Undo',
      }),
    ];
  }
  const cancel = el('button', {
    class: 'button button--small', type: 'button',
    dataset: { action: 'cancel', id: booking.id },
    'aria-label': `Cancel ${what}`, text: 'Cancel',
  });
  if (!canMarkServed(booking)) return [cancel];
  return [
    el('button', {
      class: 'button button--small button--primary', type: 'button',
      dataset: { action: 'toggle-served', id: booking.id },
      'aria-label': `Mark ${what} as served`, text: 'Mark as served',
    }),
    cancel,
  ];
}

/** Group bookings by date (they arrive already in order) and draw one section per day. */
function renderAgenda(visible) {
  clear(ui.days);
  const today = todayISO();
  const groups = new Map();
  for (const booking of visible) {
    if (!groups.has(booking.date)) groups.set(booking.date, []);
    groups.get(booking.date).push(booking);
  }
  for (const [date, bookings] of groups) {
    const headingId = `day-${date}`;
    ui.days.append(
      el('section', { class: 'agenda-day', 'aria-labelledby': headingId },
        el('h3', { class: 'agenda-day__title', id: headingId },
          formatDate(date),
          date === today ? el('span', { class: 'agenda-day__tag', text: 'Today' }) : '',
          el('span', { class: 'agenda-day__count', text: plural(bookings.length, 'appointment') }),
        ),
        el('ol', { class: 'agenda-day__list' }, ...bookings.map(appointmentItem)),
      ),
    );
  }
}

/**
 * Two different empty states:
 *  - nothing booked at all            -> point the owner to the booking site
 *  - the current filter has no match  -> offer the most useful other filter
 */
function renderEmpty(all, visible) {
  ui.empty.hidden = visible.length > 0;
  ui.days.hidden = visible.length === 0;
  clear(ui.emptyAction);
  if (visible.length > 0) return;

  if (all.length === 0) {
    ui.emptyTitle.textContent = 'No appointments yet';
    ui.emptyText.textContent = 'When customers book on the website, their appointments show up here, grouped by day.';
    ui.emptyAction.append(el('a', { class: 'button', href: 'index.html', text: 'Open the booking site' }));
    return;
  }

  const upcomingCount = filterBookings(all, 'upcoming').length;
  if (state.filter === 'today') {
    ui.emptyTitle.textContent = 'Nothing booked for today';
    ui.emptyText.textContent = upcomingCount > 0
      ? `You have ${plural(upcomingCount, 'upcoming appointment')} on later days.`
      : 'There are no upcoming appointments either.';
    if (upcomingCount > 0) ui.emptyAction.append(filterButton('upcoming', 'View upcoming appointments'));
  } else if (state.filter === 'upcoming') {
    ui.emptyTitle.textContent = 'No upcoming appointments';
    ui.emptyText.textContent = 'Past appointments are still available.';
    ui.emptyAction.append(filterButton('past', 'View past appointments'));
  } else {
    ui.emptyTitle.textContent = 'No past appointments';
    ui.emptyText.textContent = 'Appointments move here once their day has passed.';
    ui.emptyAction.append(filterButton('upcoming', 'View upcoming appointments'));
  }
}

/** Left panel: headline numbers, the monthly chart, the table, and a nudge about unmarked visits. */
function renderRevenue(all) {
  const summary = revenueSummary(all, priceOf);
  clear(ui.revenueStats);
  for (const [label, value] of [
    ['Earned this month', money(summary.earnedThisMonth)],
    ['Earned all time', money(summary.earnedAll)],
    ['Served appointments', String(summary.servedCount)],
    ['Average per visit', money(summary.averageCents)],
  ]) {
    ui.revenueStats.append(el('dt', { text: label }), el('dd', { class: 'numeric', text: value }));
  }

  const totals = monthlyTotals(all, priceOf, chartMonths());
  drawChart(ui.revenueChart, totals, moneyShort);
  fillTable(ui.revenueRows, totals, money);

  const unmarked = unmarkedPast(all).length;
  ui.unmarked.hidden = unmarked === 0;
  ui.unmarkedText.textContent = `${plural(unmarked, 'finished appointment')} ${unmarked === 1 ? 'isn’t' : 'aren’t'} marked as served yet, so ${unmarked === 1 ? 'it isn’t' : 'they aren’t'} counted as earned.`;
}

/** Mark or unmark, redraw, then put focus back on the same appointment's button. */
async function toggleServed(id) {
  const booking = getBookings().find((item) => item.id === id);
  if (!booking) return;
  const served = !booking.servedAt;
  setServed(id, served);
  const service = serviceById(booking.serviceId)?.name ?? 'Appointment';
  announce(`${service} at ${formatTime(booking.start)} ${served ? 'marked as served' : 'marked as not served'}.`);
  await renderDashboard();
  const again = [...ui.days.querySelectorAll('[data-action="toggle-served"]')].find((button) => button.dataset.id === id);
  (again ?? ui.filter).focus();
}

const filterButton = (filter, label) => el('button', { class: 'button button--primary', type: 'button', dataset: { action: 'set-filter', filter }, text: label });

async function renderDashboard() {
  const all = getBookings();
  const visible = filterBookings(all);
  await decryptAll(all);
  if (!state.privateKey) return; // locked while we were decrypting: draw nothing

  ui.filter.value = state.filter;
  ui.agendaTitle.textContent = FILTER_TITLES[state.filter];
  renderNext(findNextBooking(all));
  renderStats(all);
  renderRevenue(all);
  renderAgenda(visible);
  renderEmpty(all, visible);
}

function setFilter(filter) {
  state.filter = filter in FILTER_TITLES ? filter : 'upcoming';
  renderDashboard();
}

/* ---------- setup / unlock / lock ---------- */

async function onSetup(event) {
  event.preventDefault();
  const data = new FormData(ui.setupForm);
  const passcode = String(data.get('passcode') ?? '');
  const confirm = String(data.get('confirm') ?? '');

  if (passcode.length < MIN_PASSCODE) return showError(ui.setupError, `Use at least ${MIN_PASSCODE} characters.`);
  if (passcode !== confirm) return showError(ui.setupError, 'The two passcodes don’t match.');
  showError(ui.setupError, null);

  announce('Creating your keys…');
  const owner = await createOwnerKeys(passcode);
  saveOwner(owner);
  state.owner = owner;
  state.privateKey = await unlockPrivateKey(passcode, owner);
  ui.setupForm.reset();
  announce('Passcode created. You can now take bookings.');
  render();
  ui.nextTitle.focus();
}

async function onUnlock(event) {
  event.preventDefault();
  const passcode = String(new FormData(ui.unlockForm).get('passcode') ?? '');
  if (!passcode) return showError(ui.unlockError, 'Enter your passcode.');

  ui.unlockButton.disabled = true;
  announce('Checking passcode…');
  try {
    state.privateKey = await unlockPrivateKey(passcode, state.owner);
    state.failedAttempts = 0;
    showError(ui.unlockError, null);
    ui.unlockForm.reset();
    announce('Unlocked.');
    render();
    ui.nextTitle.focus();
  } catch {
    state.failedAttempts += 1;
    announce('');
    if (state.failedAttempts >= MAX_ATTEMPTS) {
      showError(ui.unlockError, 'Too many tries. Please wait 30 seconds.');
      setTimeout(() => {
        state.failedAttempts = 0;
        ui.unlockButton.disabled = false;
        showError(ui.unlockError, null);
      }, LOCKOUT_MS);
      return;
    }
    showError(ui.unlockError, 'That passcode didn’t work. Please try again.');
  }
  if (state.failedAttempts < MAX_ATTEMPTS) ui.unlockButton.disabled = false;
}

/** Forget the key and every decrypted detail, and wipe them from the page. */
function lock() {
  state.privateKey = null;
  state.details.clear();
  clear(ui.days);
  clear(ui.nextBody);
  clear(ui.emptyAction);
  ui.dialogText.textContent = ''; // the cancel dialog can hold a customer name
  if (ui.dialog.open) ui.dialog.close();
  announce('Locked. Customer details have been cleared from this page.');
  render();
  byId('unlock-passcode').focus();
}

/* ---------- confirm dialog ---------- */

function askToConfirm(action, title, text, confirmLabel) {
  state.pendingAction = action;
  ui.dialogTitle.textContent = title;
  ui.dialogText.textContent = text;
  ui.dialogConfirm.textContent = confirmLabel;
  ui.dialog.returnValue = '';
  ui.dialog.showModal();
}

function onDialogClose() {
  const action = state.pendingAction;
  state.pendingAction = null;
  ui.dialogText.textContent = ''; // don't leave a customer name sitting in the hidden dialog
  if (ui.dialog.returnValue !== 'confirm' || !action) return;

  if (action.type === 'cancel') {
    cancelBooking(action.id);
    state.details.delete(action.id);
    announce('Booking cancelled.');
    renderDashboard();
    ui.filter.focus();
  } else if (action.type === 'reset') {
    resetAll();
    state.owner = null;
    state.privateKey = null;
    state.details.clear();
    announce('All booking data on this device was erased.');
    render();
    byId('setup-passcode').focus();
  }
}

/* ---------- events (delegated) ---------- */

function onClick(event) {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const { action, id } = button.dataset;

  if (action === 'lock') {
    lock();
  } else if (action === 'toggle-served') {
    toggleServed(id);
  } else if (action === 'set-filter') {
    setFilter(button.dataset.filter);
    ui.filter.focus();
  } else if (action === 'reset') {
    askToConfirm({ type: 'reset' }, 'Erase all data?', 'This deletes every booking and your passcode on this device. It can’t be undone.', 'Erase everything');
  } else if (action === 'cancel') {
    const booking = getBookings().find((item) => item.id === id);
    if (!booking) return;
    const name = state.details.get(id)?.name ?? 'this customer';
    const service = serviceById(booking.serviceId)?.name ?? 'Appointment';
    askToConfirm({ type: 'cancel', id }, 'Cancel this booking?', `${service} for ${name} on ${formatDate(booking.date)} at ${formatTime(booking.start)}. The customer’s details will be deleted.`, 'Cancel booking');
  }
}

async function init() {
  try {
    state.config = await loadConfig();
  } catch {
    announce('Sorry, the workspace couldn’t load its settings. Please refresh.');
    return;
  }
  applyBusinessName(state.config.business.name);

  ui.setupForm.addEventListener('submit', onSetup);
  ui.unlockForm.addEventListener('submit', onUnlock);
  ui.filter.addEventListener('change', () => setFilter(ui.filter.value));
  document.body.addEventListener('click', onClick); // the Lock button lives in the page header, outside the dashboard
  ui.dialog.addEventListener('close', onDialogClose);

  // A booking made in another tab shows up here without a refresh.
  onExternalChange(() => {
    state.owner = getOwner();
    if (!state.owner) {
      state.privateKey = null;
      state.details.clear();
    }
    render();
  });
  setInterval(() => { if (state.privateKey) renderDashboard(); }, REFRESH_MS);

  render();
}

init();
