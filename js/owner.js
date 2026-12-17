/**
 * owner.js: the staff dashboard.
 *
 * It answers three questions for a barber at a glance:
 *   Who am I seeing next?  ->  the "Next up" label on one row
 *   At what time?          ->  the aligned time column
 *   What can I do?         ->  one clear action per row ("Mark as served", "Undo", "Cancel appointment")
 *
 * Screens, picked by render() from state:
 *   signed out            -> sign-in panel (no client data on screen, no staff navigation)
 *   signed in             -> one of two staff views, chosen by the URL hash:
 *                              #appointments (default)  or  #revenue
 *
 * Shared data rule: both views are drawn from the one list in state.bookings. A change is saved
 * in the database first and only then put in that list, so the screen never shows something that
 * wasn't saved. refresh() picks up new bookings every minute while the tab is visible.
 *
 * Security: hiding panels here is only convenience. The real lock is in the database, which
 * returns no appointments unless the request carries a staff session (Row Level Security).
 * The session and the client details live only in memory; endSession() clears both and removes
 * every client name from the page.
 */
'use strict';

import { el, clear, byId, applyBusinessName } from './dom.js';
import { loadConfig, formatPrice, formatDuration } from './config.js';
import { formatDate, formatTime, toISODate, addDays, isActiveBooking, shopNow } from './slots.js';
import { signIn, signOut, isSignedIn } from './api.js';
import { getBookings, cancelBooking, setServed } from './store.js';
import { chartMonths, monthlyTotals, revenueSummary, drawChart, fillTable } from './revenue.js';

const REFRESH_MS = 60000; // once a minute: load new bookings, and "Next up" moves on as appointments end

/** What to tell the owner when signing in fails, by error code. */
const SIGN_IN_ERRORS = {
  invalid_credentials: 'That email or password didn’t work. Please try again.',
  email_not_confirmed: 'This account’s email isn’t confirmed yet. Confirm it in Supabase first.',
  not_staff: 'This account doesn’t have staff access. Run supabase/add-owner.sql for it first.',
  over_request_rate_limit: 'Too many tries. Please wait a few minutes.',
  not_configured: 'This site isn’t connected to its database yet. See the setup guide in README.md.',
  other: 'We couldn’t sign you in. Check your connection and try again.',
};

/** What each filter means. The help text is shown under the filters so nobody has to guess. */
const FILTERS = {
  today: 'Everything booked for today, including clients already served.',
  upcoming: 'Clients still to see: not served yet and not finished.',
  past: 'Earlier days, newest first.',
  all: 'Every booking, except cancelled ones.',
};
const VIEWS = ['appointments', 'revenue'];
/** The page heading names the filter that is showing, so the heading never disagrees with the list. */
const FILTER_TITLES = {
  today: 'Today’s appointments',
  upcoming: 'Upcoming appointments',
  past: 'Past appointments',
  all: 'All appointments',
};

const ui = {
  status: byId('owner-status'),
  nav: byId('staff-nav'),
  signOutButton: byId('sign-out-button'),
  syncError: byId('sync-error'),
  loginPanel: byId('login-panel'),
  loginForm: byId('login-form'),
  loginError: byId('login-error'),
  loginButton: byId('login-button'),
  appointmentsView: byId('view-appointments'),
  appointmentsTitle: byId('appointments-title'),
  todayLabel: byId('today-label'),
  filterHelp: byId('filter-help'),
  undoBar: byId('undo-bar'),
  undoText: byId('undo-text'),
  undoButton: byId('undo-button'),
  countToday: byId('count-today'),
  countUpcoming: byId('count-upcoming'),
  days: byId('agenda-days'),
  empty: byId('agenda-empty'),
  emptyText: byId('empty-text'),
  emptyAction: byId('empty-action'),
  revenueView: byId('view-revenue'),
  revenueTitle: byId('revenue-title'),
  revenueStats: byId('revenue-stats'),
  revenueChart: byId('revenue-chart'),
  revenueRows: byId('revenue-rows'),
  unmarked: byId('unmarked'),
  unmarkedText: byId('unmarked-text'),
  dialog: byId('confirm-dialog'),
  dialogTitle: byId('dialog-title'),
  dialogText: byId('dialog-text'),
  dialogKeep: byId('dialog-keep'),
  dialogConfirm: byId('dialog-confirm'),
};

const state = {
  config: null,
  signedIn: false,           // true once the session is checked and the bookings are loaded
  bookings: [],              // every booking with its client details (memory only)
  changes: 0,                // counts saved changes, so an older refresh can't overwrite them
  busy: false,               // true while a change is being saved
  view: viewFromHash(),      // 'appointments' | 'revenue'
  filter: 'upcoming',        // 'today' | 'upcoming' | 'past' | 'all'
  pendingAction: null,       // what the confirm dialog will do: { type: 'cancel', id }
  changedId: null,           // booking whose status just changed: its row plays the feedback animation once
};

/* ---------- small helpers ---------- */

function viewFromHash() {
  const view = location.hash.slice(1);
  return VIEWS.includes(view) ? view : 'appointments';
}

function announce(message) {
  ui.status.textContent = message;
}

function showError(node, message) {
  node.textContent = message ?? '';
  node.hidden = !message;
}

const serviceById = (id) => state.config.services.find((service) => service.id === id);
const todayISO = () => toISODate(shopNow());
const nowMinutes = () => { const now = shopNow(); return now.getHours() * 60 + now.getMinutes(); };
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;
const minutesToHHMM = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Price of a booking in cents: what the service cost when it was booked. */
const priceOf = (booking) => booking.priceCents;
const money = (cents) => formatPrice(cents, state.config.business.currency);
/** Whole dollars for the chart labels ("$455" instead of "$455.00"). */
const moneyShort = (cents) => new Intl.NumberFormat(undefined, { style: 'currency', currency: state.config.business.currency, maximumFractionDigits: 0 }).format(cents / 100);

/** Existing eligibility rule: a service can be marked as served once its day has come. */
const canMarkServed = (booking) => booking.date <= todayISO();

const customerName = (booking) => booking.details.name;

/**
 * The bookings a filter shows (state.bookings is already sorted by date, then time).
 *  - today:    the whole day, served or not, so the barber sees the full shift with statuses.
 *  - upcoming: only ACTIVE bookings (isActiveBooking in slots.js: not served, not over yet).
 *              Before this redesign "upcoming" meant date >= today, which wrongly kept
 *              served appointments in the list.
 *  - past:     earlier days, newest first (most recent is most useful when looking back).
 *  - all:      everything.
 */
function filterBookings(bookings, filter = state.filter) {
  const today = todayISO();
  switch (filter) {
    case 'today': return bookings.filter((booking) => booking.date === today);
    case 'past': return bookings.filter((booking) => booking.date < today).reverse();
    case 'all': return bookings;
    default: return bookings.filter((booking) => isActiveBooking(booking));
  }
}

/**
 * "Next up" = the earliest ACTIVE booking. Because the list is sorted by date and time, that is
 * simply the first active one. It returns one id (or null), so the label can only ever be on
 * ONE row, and a served or cancelled booking can never keep it (served = not active,
 * cancelled = not in the list). If that booking isn't in the current filter, no row shows the label.
 */
function findNextUpId(bookings) {
  return bookings.find((booking) => isActiveBooking(booking))?.id ?? null;
}

/** Finished appointments not marked yet (their money isn't counted as earned). */
function unmarkedPast(bookings) {
  const today = todayISO();
  const now = nowMinutes();
  return bookings.filter((booking) => !booking.servedAt && (booking.date < today || (booking.date === today && booking.end <= now)));
}

/* ---------- top-level render ---------- */

/** Pick the screen from state: sign-in, or one of the two staff views. */
function render() {
  const screen = state.signedIn ? state.view : 'login';
  ui.loginPanel.hidden = screen !== 'login';
  ui.appointmentsView.hidden = screen !== 'appointments';
  ui.revenueView.hidden = screen !== 'revenue';
  ui.nav.hidden = !state.signedIn;
  ui.signOutButton.hidden = !state.signedIn;
  for (const link of ui.nav.querySelectorAll('[data-view]')) {
    if (link.dataset.view === state.view) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (state.signedIn) renderView();
}

/** Draw the open staff view from the bookings in state. */
function renderView() {
  if (state.view === 'revenue') renderRevenue(state.bookings);
  else renderAppointments(state.bookings);
}

/* ---------- Appointments view ---------- */

function renderAppointments(all) {
  const visible = filterBookings(all);
  ui.appointmentsTitle.textContent = FILTER_TITLES[state.filter];
  ui.todayLabel.textContent = `Today is ${formatDate(todayISO(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}`;
  const checked = document.getElementById(`filter-${state.filter}`);
  if (checked) checked.checked = true;
  ui.filterHelp.textContent = FILTERS[state.filter];
  ui.countToday.textContent = String(filterBookings(all, 'today').length);
  ui.countUpcoming.textContent = String(filterBookings(all, 'upcoming').length);
  renderSchedule(visible, findNextUpId(all));
  renderEmpty(all, visible);
}

/** Group bookings by date (they arrive in order) and draw one compact section per day. */
function renderSchedule(visible, nextUpId) {
  clear(ui.days);
  const today = todayISO();
  const tomorrow = toISODate(addDays(shopNow(), 1));
  const groups = new Map();
  for (const booking of visible) {
    if (!groups.has(booking.date)) groups.set(booking.date, []);
    groups.get(booking.date).push(booking);
  }
  for (const [date, bookings] of groups) {
    const headingId = `day-${date}`;
    ui.days.append(
      el('section', { class: 'day', 'aria-labelledby': headingId },
        // Each group is headed by its real date (with a "Today" / "Tomorrow" hint where it applies).
        el('h2', { class: 'day__title', id: headingId },
          // Calendar-style tile: the big day number with the short weekday and month. It repeats
          // the date that follows in text, so it is hidden from screen readers.
          el('span', { class: 'day__cal', 'aria-hidden': 'true' },
            el('span', { class: 'day__num', text: formatDate(date, { day: 'numeric' }) }),
            el('span', { class: 'day__mon', text: `${formatDate(date, { weekday: 'short' })} ${formatDate(date, { month: 'short' })}` }),
          ),
          el('time', { class: 'day__date', datetime: date, text: formatDate(date, { weekday: 'long', month: 'long', day: 'numeric' }) }),
          date === today ? el('span', { class: 'tag tag--outline', text: 'Today' }) : '',
          date === tomorrow ? el('span', { class: 'tag tag--outline', text: 'Tomorrow' }) : '',
          el('span', { class: 'day__count', text: plural(bookings.length, 'appointment') }),
        ),
        el('ol', { class: 'day__list' }, ...bookings.map((booking) => appointmentRow(booking, booking.id === nextUpId))),
      ),
    );
  }
}

/**
 * One appointment row in the appointment book:
 *   time column (start, end, "Next up" marker) | client, service, contact | status and actions
 * On phones the same order stacks: time -> client -> service -> contact -> actions (which wrap).
 * Every piece of client text goes in through textContent (the `text` option of el()).
 */
function appointmentRow(booking, isNextUp) {
  const service = serviceById(booking.serviceId);
  const { details } = booking;
  const name = customerName(booking);
  // appt--changed plays a one-time status animation on the row the owner just marked or undid.
  const classes = ['appt', isNextUp ? 'appt--next' : '', booking.servedAt ? 'appt--served' : '', booking.id === state.changedId ? 'appt--changed' : ''].filter(Boolean).join(' ');

  return el('li', { class: classes },
    el('p', { class: 'appt__time numeric' },
      el('time', { class: 'appt__clock', datetime: `${booking.date}T${minutesToHHMM(booking.start)}`, text: formatTime(booking.start) }),
      el('span', { class: 'appt__end', text: `to ${formatTime(booking.end)}` }),
      isNextUp ? el('span', { class: 'tag appt__marker', text: 'Next up' }) : '',
    ),
    el('h3', { class: 'appt__name', text: name }),
    el('p', { class: 'appt__service', text: service ? `${service.name} · ${formatDuration(service.durationMinutes)}` : 'Removed service' }),
    el('p', { class: 'appt__contact' },
      el('span', { text: details.email }),
      details.phone ? el('span', { text: details.phone }) : '',
    ),
    details.note ? el('p', { class: 'appt__note', text: `Note: ${details.note}` }) : '',
    el('p', { class: 'appt__actions' }, ...appointmentActions(booking, name, service)),
  );
}

/**
 * Status and actions for one row, following the existing rules:
 *   served                  -> status "✓ Served"   + secondary action "Undo"
 *   not served, day reached -> "Mark as served"    + quiet "Cancel appointment"
 *   not served, future day  -> quiet "Cancel appointment" only (can't serve before the day)
 * Statuses are plain text with a check mark (not buttons); actions are real <button>s with
 * specific verbs. aria-labels add the client and time so each button is unique for screen readers.
 */
function appointmentActions(booking, name, service) {
  const what = `${name}’s ${service ? service.name.toLowerCase() : 'appointment'} on ${formatDate(booking.date)} at ${formatTime(booking.start)}`;
  if (booking.servedAt) {
    return [
      el('span', { class: 'label label--served', text: '✓ Served' }),
      el('button', {
        class: 'button button--text button--small', type: 'button',
        dataset: { action: 'toggle-served', id: booking.id },
        'aria-label': `Undo: mark ${what} as not served`, text: 'Undo',
      }),
    ];
  }
  const actions = [];
  if (!isActiveBooking(booking)) actions.push(el('span', { class: 'label label--pending', text: 'Not marked' }));
  if (canMarkServed(booking)) {
    actions.push(el('button', {
      class: 'button button--secondary button--small', type: 'button',
      dataset: { action: 'toggle-served', id: booking.id },
      'aria-label': `Mark ${what} as served`, text: 'Mark as served',
    }));
  }
  actions.push(el('button', {
    class: 'button button--text-danger button--small', type: 'button',
    dataset: { action: 'cancel', id: booking.id },
    'aria-label': `Cancel ${what}`, text: 'Cancel appointment',
  }));
  return actions;
}

const filterButton = (filter, label) => el('button', { class: 'button button--text button--small', type: 'button', dataset: { action: 'set-filter', filter }, text: label });

/**
 * Empty result: ONE compact line where the rows would be, specific to the selected filter.
 * The header (date, filters, "Book appointment") stays in place, so there is no second
 * booking button here. Only "All" with zero bookings says the shop has none yet; an empty
 * Today or Past view must not imply the business never had a booking.
 */
function renderEmpty(all, visible) {
  ui.empty.hidden = visible.length > 0;
  ui.days.hidden = visible.length === 0;
  clear(ui.emptyAction);
  if (visible.length > 0) return;

  const upcomingCount = filterBookings(all, 'upcoming').length;
  const messages = {
    today: 'No appointments for today.',
    upcoming: 'No upcoming appointments.',
    past: 'No past appointments.',
    all: 'No appointments yet.',
  };
  ui.emptyText.textContent = messages[state.filter];
  // A useful shortcut, but never another booking button.
  if (state.filter !== 'upcoming' && upcomingCount > 0) {
    ui.emptyAction.append(filterButton('upcoming', `Show upcoming (${upcomingCount})`));
  }
}

/* ---------- Revenue view ---------- */

/**
 * Totals, chart, table and the "not marked" nudge, all from the bookings passed in.
 * Earned (served) and Expected (still active) are kept apart everywhere.
 */
function renderRevenue(all) {
  const summary = revenueSummary(all, priceOf);
  clear(ui.revenueStats);
  for (const [label, value, kind] of [
    ['Earned this month', money(summary.earnedThisMonth), 'earned'],
    ['Earned all time', money(summary.earnedAll), 'earned'],
    ['Upcoming revenue (expected)', money(summary.upcomingCents), 'expected'],
    ['Served appointments', String(summary.servedCount), ''],
    ['Average per visit', money(summary.averageCents), ''],
  ]) {
    // One list item per figure; the label comes first so it is read before the number.
    ui.revenueStats.append(el('li', { class: `kpi${kind ? ` kpi--${kind}` : ''}` },
      el('p', { class: 'kpi__label', text: label }),
      el('p', { class: 'kpi__value numeric', text: value }),
    ));
  }

  const totals = monthlyTotals(all, priceOf, chartMonths());
  drawChart(ui.revenueChart, totals, moneyShort);
  fillTable(ui.revenueRows, totals, money);

  const unmarked = unmarkedPast(all).length;
  ui.unmarked.hidden = unmarked === 0;
  ui.unmarkedText.textContent = `${plural(unmarked, 'finished appointment')} ${unmarked === 1 ? 'isn’t' : 'aren’t'} marked as served yet, so ${unmarked === 1 ? 'it isn’t' : 'they aren’t'} counted as earned.`;
}

/* ---------- actions ---------- */

/** Mark or unmark, redraw, then keep keyboard focus somewhere sensible. */
async function toggleServed(id) {
  const booking = state.bookings.find((item) => item.id === id);
  if (!booking) return;
  const served = !booking.servedAt;
  const saved = await saveChange(async () => {
    const servedAt = await setServed(id, served);
    state.bookings = state.bookings.map((item) => (item.id === id ? { ...item, servedAt } : item));
  });
  if (!saved) return;
  const service = serviceById(booking.serviceId)?.name ?? 'Appointment';
  const message = `${service} for ${customerName(booking)} at ${formatTime(booking.start)} ${served ? 'marked as served' : 'marked as not served'}.`;
  announce(message);
  state.changedId = id; // that one row animates once in the next render
  renderView();
  state.changedId = null;
  hideUndo();
  const again = [...ui.days.querySelectorAll('[data-action="toggle-served"]')].find((button) => button.dataset.id === id);
  if (again) {
    // Same row still visible (e.g. Today): focus its new button (Undo / Mark as served).
    again.focus();
  } else if (served) {
    // The served row left the current filter (e.g. Upcoming). Keep Undo reachable in a bar
    // under the filters, and move focus there so keyboard users can undo at once.
    showUndo(id, `${message} It moved out of this list.`);
  } else {
    document.getElementById(`filter-${state.filter}`)?.focus();
  }
}

function showUndo(id, text) {
  ui.undoText.textContent = text;
  ui.undoButton.dataset.id = id;
  ui.undoButton.setAttribute('aria-label', `Undo: ${text}`);
  ui.undoBar.hidden = false;
  ui.undoButton.focus();
}

/** The bar holds a client name, so it is cleared on sign-out, filter change and the next action. */
function hideUndo() {
  ui.undoBar.hidden = true;
  ui.undoText.textContent = '';
  ui.undoButton.removeAttribute('aria-label');
  delete ui.undoButton.dataset.id;
}

function setFilter(filter) {
  state.filter = filter in FILTERS ? filter : 'upcoming';
  hideUndo();
  renderView();
}

/** Switch staff view (called on hash change, so the browser Back button works too). */
function showView(view, { focus = true } = {}) {
  state.view = VIEWS.includes(view) ? view : 'appointments';
  render();
  if (focus && state.signedIn) (state.view === 'revenue' ? ui.revenueTitle : ui.appointmentsTitle).focus();
}

/* ---------- loading and saving ---------- */

/**
 * Load bookings from the database. The first load gets everything (Revenue needs the history);
 * later ones only today onwards, which keeps the data used by an all-day open tab small.
 */
async function loadBookings({ full = false } = {}) {
  const today = todayISO();
  const changesBefore = state.changes;
  const rows = await getBookings(full ? null : today);
  if (state.changes !== changesBefore) return; // something was saved meanwhile: these rows are old
  state.bookings = full ? rows : [...state.bookings.filter((booking) => booking.date < today), ...rows];
}

/** Every minute, and when the owner comes back to this tab. */
async function refresh() {
  if (!state.signedIn || state.busy || document.hidden) return;
  try {
    await loadBookings();
    if (!state.signedIn) return; // signed out while loading: draw nothing
    showError(ui.syncError, null);
    renderView();
  } catch (error) {
    onRequestFailed(error, 'Can’t reach the server, so this list may be out of date. Trying again every minute.');
  }
}

/** Run one change. Returns true only if the database saved it. */
async function saveChange(change) {
  if (state.busy) return false; // ignore a double click
  state.busy = true;
  try {
    await change();
    state.changes += 1;
    showError(ui.syncError, null);
    return state.signedIn;
  } catch (error) {
    onRequestFailed(error, error.code === 'not_found'
      ? 'That appointment was changed somewhere else. The list will update in a moment.'
      : 'That change wasn’t confirmed. Check your connection and the list, then try again.');
    return false;
  } finally {
    state.busy = false;
  }
}

function onRequestFailed(error, message) {
  if (!state.signedIn) return; // a late answer after signing out
  if (!isSignedIn() || error.status === 401) endSession('Your session ended. Please sign in again.', { visible: true });
  else showError(ui.syncError, message);
}

/* ---------- sign in / sign out ---------- */

async function onSignIn(event) {
  event.preventDefault();
  if (ui.loginButton.disabled) return;
  const data = new FormData(ui.loginForm);
  const email = String(data.get('email') ?? '').trim();
  const password = String(data.get('password') ?? '');
  if (!email || !password) {
    showError(ui.loginError, 'Enter your email and password.');
    return;
  }

  ui.loginButton.disabled = true;
  showError(ui.loginError, null);
  announce('Signing in…');
  try {
    await signIn(email, password);
    await loadBookings({ full: true });
    state.signedIn = true;
    ui.loginForm.reset();
    announce('Signed in.');
    showView(state.view);
  } catch (error) {
    signOut(); // in case the sign-in worked but loading the bookings didn't
    announce('');
    showError(ui.loginError, SIGN_IN_ERRORS[error.code] ?? SIGN_IN_ERRORS.other);
  } finally {
    ui.loginButton.disabled = false;
  }
}

/** Forget the session and every client detail, and wipe client text from the page. */
function endSession(message, { visible = false } = {}) {
  signOut();
  state.signedIn = false;
  state.bookings = [];
  state.changes += 1; // a refresh still on its way must not bring the bookings back
  clear(ui.days);
  clear(ui.emptyAction);
  hideUndo();
  ui.dialogText.textContent = ''; // the cancel dialog can hold a client name
  if (ui.dialog.open) ui.dialog.close();
  showError(ui.syncError, null);
  announce(message);
  showError(ui.loginError, visible ? message : null);
  render();
  byId('login-email').focus();
}

/* ---------- confirm dialog ---------- */

function askToConfirm(action, { title, text, confirmLabel, keepLabel }) {
  state.pendingAction = action;
  ui.dialogTitle.textContent = title;
  ui.dialogText.textContent = text;
  ui.dialogConfirm.textContent = confirmLabel;
  ui.dialogKeep.textContent = keepLabel;
  ui.dialog.returnValue = '';
  ui.dialog.showModal(); // "Keep" has autofocus, so Enter never cancels by accident
}

async function onDialogClose() {
  const action = state.pendingAction;
  state.pendingAction = null;
  ui.dialogText.textContent = ''; // don't leave a client name sitting in the hidden dialog
  if (ui.dialog.returnValue !== 'confirm' || !action) return;

  if (action.type === 'cancel') {
    const saved = await saveChange(async () => {
      await cancelBooking(action.id);
      // Out of the list, so it can't keep "Next up" or count as expected money.
      state.bookings = state.bookings.filter((booking) => booking.id !== action.id);
    });
    if (!saved) return;
    announce('Appointment cancelled.');
    renderView();
    document.getElementById(`filter-${state.filter}`)?.focus();
  }
}

/* ---------- events (delegated) ---------- */

/** One click listener for the whole page; elements say what they do with data-action. */
function onClick(event) {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const { action, id } = trigger.dataset;

  if (action === 'sign-out') {
    endSession('Signed out. Client details have been cleared from this page.');
  } else if (action === 'toggle-served') {
    toggleServed(id);
  } else if (action === 'set-filter') {
    setFilter(trigger.dataset.filter);
    document.getElementById(`filter-${state.filter}`)?.focus();
  } else if (action === 'review-past') {
    // A link to #appointments: set the filter first, then the hash change opens the view.
    state.filter = 'past';
  } else if (action === 'cancel') {
    const booking = state.bookings.find((item) => item.id === id);
    if (!booking) return;
    const name = customerName(booking);
    const service = serviceById(booking.serviceId)?.name ?? 'Appointment';
    askToConfirm({ type: 'cancel', id }, {
      title: 'Cancel this appointment?',
      text: `${service} for ${name} on ${formatDate(booking.date)} at ${formatTime(booking.start)}. The time opens up for other clients. The client isn’t notified automatically, so let them know.`,
      confirmLabel: 'Cancel appointment', keepLabel: 'Keep appointment',
    });
  }
}

/** The filter radios (one listener on the view; the browser handles arrow keys). */
function onChange(event) {
  if (event.target.name === 'filter') setFilter(event.target.value);
}

async function init() {
  try {
    state.config = await loadConfig({ includeInactive: true });
  } catch (error) {
    showError(ui.syncError, error.code === 'not_configured' ? SIGN_IN_ERRORS.not_configured : 'Sorry, the dashboard couldn’t load its settings. Please refresh.');
    return;
  }
  applyBusinessName(state.config.business.name);

  ui.loginForm.addEventListener('submit', onSignIn);
  ui.appointmentsView.addEventListener('change', onChange);
  document.body.addEventListener('click', onClick); // Sign out and the nav live in the header, outside main
  ui.dialog.addEventListener('close', onDialogClose);
  window.addEventListener('hashchange', () => showView(viewFromHash()));

  // Bookings made by customers show up here without a page refresh.
  setInterval(refresh, REFRESH_MS);
  document.addEventListener('visibilitychange', refresh);

  // The chart is drawn at its on-screen width (see drawChart), so redraw it when the
  // window size changes. requestAnimationFrame keeps this to at most one redraw per frame.
  let resizeQueued = false;
  window.addEventListener('resize', () => {
    if (resizeQueued || state.view !== 'revenue' || !state.signedIn) return;
    resizeQueued = true;
    requestAnimationFrame(() => { resizeQueued = false; renderView(); });
  });

  render();
}

init();
