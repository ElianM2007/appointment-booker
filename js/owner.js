/**
 * owner.js: the owner dashboard.
 *
 * Three views, picked by render() from state:
 *   no owner record yet        -> setup panel (create passcode)
 *   owner record, locked       -> unlock panel
 *   owner record, unlocked     -> dashboard (decrypted bookings)
 *
 * The unlocked private key lives only in memory (state.privateKey) and is
 * marked non-extractable, so it can't be copied out or saved by mistake.
 */
'use strict';

import { el, clear, byId, applyBusinessName } from './dom.js';
import { loadConfig, formatPrice } from './config.js';
import { formatDate, formatTime, toISODate } from './slots.js';
import { getBookings, getOwner, saveOwner, cancelBooking, resetAll, onExternalChange } from './store.js';
import { createOwnerKeys, unlockPrivateKey, unseal } from './crypto.js';

const MIN_PASSCODE = 8;
const MAX_ATTEMPTS = 5;
const LOCKOUT_MS = 30000;
const FILTER_LABELS = { upcoming: 'Upcoming bookings', today: 'Today’s bookings', past: 'Past bookings', all: 'All bookings' };

const ui = {
  status: byId('owner-status'),
  setupPanel: byId('setup-panel'),
  setupForm: byId('setup-form'),
  setupError: byId('setup-error'),
  unlockPanel: byId('unlock-panel'),
  unlockForm: byId('unlock-form'),
  unlockError: byId('unlock-error'),
  unlockButton: byId('unlock-button'),
  dashboard: byId('dashboard'),
  filter: byId('filter'),
  stats: byId('stats'),
  caption: byId('table-caption'),
  table: byId('booking-table'),
  rows: byId('booking-rows'),
  empty: byId('empty-message'),
  dialog: byId('confirm-dialog'),
  dialogTitle: byId('dialog-title'),
  dialogText: byId('dialog-text'),
  dialogConfirm: byId('dialog-confirm'),
};

const state = {
  config: null,
  owner: getOwner(),
  privateKey: null,
  filter: 'upcoming',
  failedAttempts: 0,
  pendingAction: null, // what the confirm dialog will do: { type: 'cancel', id } or { type: 'reset' }
  details: new Map(), // booking id -> decrypted contact details (memory only)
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

function filterBookings(bookings) {
  const today = toISODate(new Date());
  switch (state.filter) {
    case 'today': return bookings.filter((booking) => booking.date === today);
    case 'past': return bookings.filter((booking) => booking.date < today).reverse();
    case 'all': return bookings;
    default: return bookings.filter((booking) => booking.date >= today);
  }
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

/* ---------- rendering ---------- */

function render() {
  const view = !state.owner ? 'setup' : state.privateKey ? 'dashboard' : 'unlock';
  ui.setupPanel.hidden = view !== 'setup';
  ui.unlockPanel.hidden = view !== 'unlock';
  ui.dashboard.hidden = view !== 'dashboard';
  if (view === 'dashboard') renderDashboard();
}

function renderStats(all) {
  const today = toISODate(new Date());
  const upcoming = all.filter((booking) => booking.date >= today);
  const revenue = upcoming.reduce((sum, booking) => sum + (serviceById(booking.serviceId)?.priceCents ?? 0), 0);
  const items = [
    ['Today', String(all.filter((booking) => booking.date === today).length)],
    ['Upcoming', String(upcoming.length)],
    ['Upcoming revenue', formatPrice(revenue, state.config.business.currency)],
  ];
  clear(ui.stats);
  for (const [label, value] of items) {
    ui.stats.append(el('li', { class: 'stat' },
      el('span', { class: 'stat__value', text: value }),
      el('span', { class: 'stat__label', text: label }),
    ));
  }
}

function bookingRow(booking) {
  const service = serviceById(booking.serviceId);
  const details = state.details.get(booking.id);
  const customer = details ? details.name : 'Unreadable';
  const contact = details
    ? el('td', { 'data-label': 'Contact' },
        el('span', {},
          el('span', { class: 'contact', text: details.email }),
          details.phone ? el('span', { class: 'contact', text: details.phone }) : '',
        ),
      )
    : el('td', { 'data-label': 'Contact', text: 'Encrypted with a different passcode' });

  return el('tr', {},
    el('td', { 'data-label': 'When' },
      el('span', {},
        el('time', { datetime: booking.date, text: formatDate(booking.date, { weekday: 'short', month: 'short', day: 'numeric' }) }),
        el('span', { class: 'time', text: `${formatTime(booking.start)} – ${formatTime(booking.end)}` }),
      ),
    ),
    el('td', { 'data-label': 'Service', text: service ? service.name : 'Removed service' }),
    el('td', { 'data-label': 'Customer', text: customer }),
    contact,
    el('td', { 'data-label': 'Note', text: details?.note || '—' }),
    el('td', { 'data-label': 'Actions' },
      el('button', {
        class: 'button button--small',
        type: 'button',
        dataset: { action: 'cancel', id: booking.id },
        'aria-label': `Cancel ${customer}’s booking on ${formatDate(booking.date)} at ${formatTime(booking.start)}`,
        text: 'Cancel',
      }),
    ),
  );
}

async function renderDashboard() {
  const all = getBookings();
  const visible = filterBookings(all);
  await decryptAll(visible);

  renderStats(all);
  ui.caption.textContent = FILTER_LABELS[state.filter];
  clear(ui.rows);
  for (const booking of visible) ui.rows.append(bookingRow(booking));
  ui.table.hidden = visible.length === 0;
  ui.empty.hidden = visible.length !== 0;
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
  byId('dashboard-title').focus();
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
    byId('dashboard-title').focus();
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

function lock() {
  state.privateKey = null;
  state.details.clear();
  clear(ui.rows);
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
  } else if (action === 'reset') {
    askToConfirm({ type: 'reset' }, 'Erase all data?', 'This deletes every booking and your passcode on this device. It can’t be undone.', 'Erase everything');
  } else if (action === 'cancel') {
    const booking = getBookings().find((item) => item.id === id);
    if (!booking) return;
    const name = state.details.get(id)?.name ?? 'this customer';
    const service = serviceById(booking.serviceId)?.name ?? 'appointment';
    askToConfirm({ type: 'cancel', id }, 'Cancel this booking?', `${service} for ${name} on ${formatDate(booking.date)} at ${formatTime(booking.start)}. The customer’s details will be deleted.`, 'Cancel booking');
  }
}

async function init() {
  try {
    state.config = await loadConfig();
  } catch {
    announce('Sorry, the dashboard couldn’t load its settings. Please refresh.');
    return;
  }
  applyBusinessName(state.config.business.name);
  document.title = `Owner dashboard | ${state.config.business.name}`;

  ui.setupForm.addEventListener('submit', onSetup);
  ui.unlockForm.addEventListener('submit', onUnlock);
  ui.filter.addEventListener('change', () => {
    state.filter = ui.filter.value in FILTER_LABELS ? ui.filter.value : 'upcoming';
    renderDashboard();
  });
  document.querySelector('main').addEventListener('click', onClick);
  ui.dialog.addEventListener('close', onDialogClose);

  // A booking made in another tab shows up here without a refresh.
  onExternalChange(() => {
    state.owner = getOwner();
    if (!state.owner) state.privateKey = null;
    render();
  });

  render();
}

init();
