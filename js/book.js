/**
 * book.js: the Northside Studio booking page (a barbershop service menu).
 *
 * HOW IT WORKS (good to know for the live defense)
 *  - All page state lives in ONE object: `state`.
 *  - Every user action changes `state`, then calls `render()`, which redraws the stage,
 *    the open times and the inline summary from state. The summary can't disagree with the form.
 *  - Events are delegated: one 'click' listener on <body>, plus one 'change', one 'input'
 *    and one 'submit' listener on the form. Buttons say what they do with data-action="...".
 *  - Services come from the database via fetch() (js/config.js). The menu rows,
 *    every price and duration, and the summary all use that one list.
 *
 * Stages: 'service' -> 'time' -> 'details', then 'done' after a booking is saved.
 */
'use strict';

import { el, clear, byId, applyBusinessName } from './dom.js';
import { loadConfig, formatPrice, formatDuration } from './config.js';
import {
  generateSlots, findNextOpenDate, bookingWindow, formatTime, formatDate,
  weekdayName, hoursFor, parseISODate,
} from './slots.js';
import { todayText, renderWeek } from './hours.js';
import { photoFor } from './photos.js';
import { getTakenSlots, addBooking, SlotTakenError } from './store.js';
import { cleanDetails, validateDetails, validateSelection } from './validate.js';

const STAGES = ['service', 'time', 'details'];

/** What the summary's main button says on each stage (the next action, in words). */
const NEXT_LABELS = { service: 'See available times', time: 'Add your details' };
/** Why a booking could not be saved, by the code the database returns. */
const SAVE_ERRORS = {
  too_many_bookings: 'This email already has 3 upcoming appointments. Please contact the studio to book more.',
  invalid_details: 'The studio’s system didn’t accept these details. Please check them and try again.',
  invalid_selection: 'That service is no longer offered. Please reload the page and choose again.',
  // The request may have arrived even if the answer didn't, so never claim it failed for sure.
  other: 'We couldn’t confirm your booking. Check your connection and try again. If your time now shows as taken, your booking may have gone through: check with the studio.',
};
const BACK_LABELS = { time: 'Change service', details: 'Change time' };

const ui = {
  hoursToday: byId('hours-today'),
  loadStatus: byId('load-status'),
  loadRetry: byId('load-retry'),
  progress: byId('progress'),
  form: byId('booking-form'),
  serviceList: byId('service-list'),
  date: byId('date'),
  dateHint: byId('date-hint'),
  slotList: byId('slot-list'),
  slotStatus: byId('slot-status'),
  slotHelp: byId('slot-help'),
  nextOpenButton: byId('next-open-button'),
  timeNotice: byId('time-notice'),
  summary: byId('summary'),
  summaryText: byId('summary-text'),
  backButton: byId('back-button'),
  nextButton: byId('next-button'),
  submit: byId('submit-button'),
  errorSummary: byId('error-summary'),
  errorList: byId('error-list'),
  confirmation: byId('confirmation'),
  confirmationTitle: byId('confirmation-title'),
  confirmationDetails: byId('confirmation-details'),
  cardWhen: byId('card-when'),
  cardTime: byId('card-time'),
  cardDay: byId('card-day'),
  cardMonth: byId('card-month'),
  cardRef: byId('card-ref'),
  copyStatus: byId('copy-status'),
  servicePhoto: byId('service-photo'),
  cardService: byId('card-service'),
};

/** Which element to focus for each error (used by the error-summary links). */
const ERROR_TARGETS = { service: 'service-list', date: 'date', slot: 'slot-list', name: 'name', email: 'email', phone: 'phone', note: 'note' };
const FIELD_ORDER = ['service', 'date', 'slot', 'name', 'email', 'phone', 'note'];
const TEXT_FIELDS = ['date', 'name', 'email', 'phone', 'note'];

const state = {
  config: null,       // { business, services } from the database
  taken: [],          // times already booked: { date, start, end }, no customer data
  stage: 'service',   // which stage is showing
  serviceId: null,    // chosen service id, e.g. 'color'
  date: '',           // chosen date, 'YYYY-MM-DD'
  start: null,        // chosen start time in minutes after midnight, e.g. 600 = 10:00 AM
  openSlots: [],      // times that are free for the chosen service and date
  nextOpenDate: null, // first later day with free times (shown when a day is full)
  notice: '',         // message when a previously chosen time had to be cleared
  busy: false,        // true while saving
};

const selectedService = () => state.config?.services.find((service) => service.id === state.serviceId) ?? null;
const money = (cents) => formatPrice(cents, state.config.business.currency);
const shortDate = (iso) => formatDate(iso, { weekday: 'short', month: 'short', day: 'numeric' });

/** A stage can be opened once everything before it has been chosen. */
function canOpenStage(stage) {
  if (stage === 'service') return true;
  if (stage === 'time') return Boolean(selectedService());
  if (stage === 'details') return Boolean(selectedService()) && state.start !== null;
  return false;
}

/* =====================================================================
   Rendering: read from state, write to the DOM. Nothing else changes the page.
   ===================================================================== */

/** Today's hours in the masthead and the week in "View hours" (shared code in js/hours.js). */
function renderHours() {
  ui.hoursToday.textContent = todayText(state.config.business);
  renderWeek(state.config.business);
}

/**
 * The service menu: one native radio per row, so the whole row is clickable and arrow keys
 * move between services. Name + description on the left, duration + price on the right.
 */
function renderServiceMenu() {
  clear(ui.serviceList);
  for (const service of state.config.services) {
    const inputId = `service-${service.id}`;
    ui.serviceList.append(
      el('li', { class: 'menu__item' },
        el('input', {
          class: 'menu__input', type: 'radio', name: 'service', id: inputId,
          value: service.id, required: true, checked: service.id === state.serviceId,
        }),
        el('label', { class: 'menu__row', for: inputId },
          el('span', { class: 'menu__check', 'aria-hidden': 'true' }),
          el('img', { class: `menu__thumb ${photoFor(service.id).crop}`, src: photoFor(service.id).src, alt: '', width: 1000, height: 1400, loading: 'lazy' }),
          el('span', { class: 'menu__name', text: service.name }),
          el('span', { class: 'menu__description', text: service.description }),
          el('span', { class: 'menu__duration numeric', text: formatDuration(service.durationMinutes) }),
          el('span', { class: 'menu__price numeric', text: money(service.priceCents) }),
        ),
      ),
    );
  }
}

/** Show the active stage, hide the others, and update the compact progress indicator. */
function renderStage() {
  const done = state.stage === 'done';
  ui.form.hidden = done;
  ui.confirmation.hidden = !done;

  for (const section of ui.form.querySelectorAll('.stage')) {
    section.hidden = section.dataset.stage !== state.stage;
  }

  const currentIndex = STAGES.indexOf(state.stage);
  for (const button of ui.progress.querySelectorAll('[data-action="go-stage"]')) {
    const index = STAGES.indexOf(button.dataset.stage);
    const isCurrent = button.dataset.stage === state.stage;
    const isComplete = done || index < currentIndex;
    button.disabled = done || isCurrent || !canOpenStage(button.dataset.stage);
    button.classList.toggle('is-current', isCurrent);
    button.classList.toggle('is-complete', isComplete && !isCurrent);
    if (isCurrent) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
    // Not color alone: screen readers hear the state, sighted users see a check mark.
    button.querySelector('.progress__state').textContent = isCurrent ? ' (current step)' : isComplete ? ' (done)' : '';
  }
}

/**
 * Work out the open times for the chosen service + date, then draw them.
 * If the time the customer had picked is no longer open (different service,
 * different day, or just booked by someone else) it is cleared here and we say so.
 */
function renderSlots() {
  const service = selectedService();
  const previousStart = state.start;
  clear(ui.slotList);
  state.openSlots = [];
  state.nextOpenDate = null;
  ui.slotHelp.hidden = true;

  const { business } = state.config;
  const { min, max } = bookingWindow(business);
  const date = parseISODate(state.date);

  if (!service) {
    ui.slotStatus.textContent = 'Choose a service first.';
  } else if (!date) {
    ui.slotStatus.textContent = 'Choose a date to see open times.';
  } else if (state.date < min || state.date > max) {
    ui.slotStatus.textContent = `Choose a date between ${formatDate(min)} and ${formatDate(max)}.`;
  } else {
    state.openSlots = generateSlots({ business, service, dateISO: state.date, bookings: state.taken });
    if (state.openSlots.length === 0) {
      const closed = !hoursFor(business, date);
      if (closed) ui.slotStatus.textContent = `We’re closed on ${weekdayName(state.date)}s.`;
      else if (state.date === min) ui.slotStatus.textContent = `No more open times today for ${service.name.toLowerCase()}.`;
      else ui.slotStatus.textContent = `${formatDate(state.date)} is fully booked for ${service.name.toLowerCase()}.`;
      state.nextOpenDate = findNextOpenDate({ business, service, fromISO: state.date, bookings: state.taken });
      if (state.nextOpenDate) {
        ui.slotStatus.textContent += ' Pick another date, or jump to the next open day.';
        ui.nextOpenButton.textContent = `Show ${formatDate(state.nextOpenDate)}`;
        ui.slotHelp.hidden = false;
      } else {
        ui.slotStatus.textContent += ' There are no open times left in the booking window.';
      }
    } else {
      ui.slotStatus.textContent = `${state.openSlots.length} open times on ${formatDate(state.date)}.`;
    }
  }

  // Drop a chosen time that is no longer valid, and tell the customer why.
  if (state.start !== null && !state.openSlots.some((slot) => slot.start === state.start)) {
    state.start = null;
    state.notice = service && previousStart !== null
      ? `${formatTime(previousStart)} isn’t open for ${service.name.toLowerCase()} on this day. Please pick a new time.`
      : '';
  }
  ui.timeNotice.textContent = state.notice;
  ui.timeNotice.hidden = !state.notice;

  for (const slot of state.openSlots) {
    const inputId = `slot-${slot.start}`;
    ui.slotList.append(
      el('li', { class: 'slot' },
        el('input', { class: 'slot__input', type: 'radio', name: 'slot', id: inputId, value: slot.start, checked: slot.start === state.start }),
        el('label', { class: 'slot__label numeric', for: inputId },
          formatTime(slot.start),
          el('span', { class: 'visually-hidden', text: ` to ${formatTime(slot.end)}` }),
        ),
      ),
    );
  }
}

/**
 * The inline summary under the choices. Before a choice: one useful instruction.
 * After: the actual choice (from the service menu) next to the next action, e.g.
 *   "Haircut · 30 min · $35.00"   [Choose date & time]
 */
function renderSummary() {
  const service = selectedService();
  clear(ui.summaryText);

  if (!service) {
    ui.summaryText.append(el('span', { class: 'summary__hint', text: 'Pick a service from the menu to see open times.' }));
  } else {
    const parts = [service.name, formatDuration(service.durationMinutes)];
    if (state.stage !== 'service' && state.start !== null) parts.push(`${shortDate(state.date)}, ${formatTime(state.start)}`);
    ui.summaryText.append(
      el('strong', { class: 'summary__choice', text: parts.join(' · ') }),
      el('span', { class: 'summary__price numeric', text: money(service.priceCents) }),
    );
    if (state.stage === 'time' && state.start === null) {
      ui.summaryText.append(el('span', { class: 'summary__hint', text: 'Pick an open time.' }));
    }
  }

  // Buttons: Back on stages 2-3, the next action once it is possible, Confirm on stage 3.
  const stage = state.stage;
  ui.summary.hidden = stage === 'done';
  ui.backButton.hidden = !BACK_LABELS[stage];
  ui.backButton.textContent = BACK_LABELS[stage] ?? 'Back';
  const nextStageName = STAGES[STAGES.indexOf(stage) + 1];
  ui.nextButton.hidden = !NEXT_LABELS[stage] || !canOpenStage(nextStageName);
  ui.nextButton.textContent = NEXT_LABELS[stage] ?? 'Continue';
  ui.submit.hidden = stage !== 'details';
}

/**
 * The editorial photo beside the service list (desktop). A new <img> is created each time the
 * choice changes, so its short fade-in animation plays (skipped with prefers-reduced-motion).
 * Arriving from Home with ?service=color shows the same photo as Color's Lookbook card.
 */
let shownPhoto = null;
function renderServicePhoto() {
  const photo = photoFor(state.serviceId);
  if (photo === shownPhoto) return;
  shownPhoto = photo;
  const service = selectedService();
  clear(ui.servicePhoto);
  ui.servicePhoto.append(
    el('img', { class: `service-photo__img ${photo.crop}`, src: photo.src, alt: '', width: 1000, height: 1400 }),
    el('figcaption', { class: 'service-photo__caption', text: service ? service.name : 'Choose your service' }),
  );
}

function render() {
  renderSlots();
  renderStage();
  renderSummary();
  renderServicePhoto();
}

/* =====================================================================
   Moving between stages
   ===================================================================== */

/** Show a stage and move keyboard/screen-reader focus to its heading. */
function goToStage(stage) {
  if (!canOpenStage(stage)) return;
  state.stage = stage;
  render();
  byId(`stage-${stage}-title`).focus();
  if (stage === 'time') syncTaken();
}

/**
 * Get the latest taken times while the customer is choosing one, and redraw only if they changed.
 * A failure is ignored here: the database checks the time again when the booking is saved.
 */
async function syncTaken() {
  let taken;
  try { taken = await getTakenSlots(); } catch { return; }
  if (JSON.stringify(taken) === JSON.stringify(state.taken)) return;
  state.taken = taken;
  if (state.stage !== 'time') return;
  const focusedId = document.activeElement?.id ?? '';
  render();
  // Redrawing replaces the radios, so give focus back to keyboard users who were on one.
  if (/^slot-\d+$/.test(focusedId)) (document.getElementById(focusedId) ?? ui.slotList.querySelector('input') ?? ui.date).focus();
}

/** The summary's main button: check the current stage, then move on. */
function nextStage() {
  if (state.stage === 'service') {
    if (!selectedService()) {
      setFieldError('service', 'Choose a service to continue.');
      ui.serviceList.querySelector('input')?.focus();
      return;
    }
    goToStage('time');
  } else if (state.stage === 'time') {
    render(); // re-check the times against the latest bookings first
    if (!state.date) {
      setFieldError('date', 'Choose a date.');
      ui.date.focus();
      return;
    }
    if (state.start === null) {
      setFieldError('slot', 'Choose one of the open times.');
      (ui.slotList.querySelector('input') ?? ui.date).focus();
      return;
    }
    goToStage('details');
  }
}

function previousStage() {
  const index = STAGES.indexOf(state.stage);
  if (index > 0) goToStage(STAGES[index - 1]);
}

/* =====================================================================
   Errors
   ===================================================================== */

function setFieldError(field, message) {
  const errorNode = document.getElementById(`${field}-error`);
  const input = document.getElementById(ERROR_TARGETS[field]);
  if (errorNode) {
    errorNode.textContent = message ?? '';
    errorNode.hidden = !message;
  }
  if (input && TEXT_FIELDS.includes(field)) {
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

function clearErrors() {
  for (const field of FIELD_ORDER) setFieldError(field, null);
  clear(ui.errorList);
  ui.errorSummary.hidden = true;
}

/** Inline errors plus a linked summary at the top of stage 3, which gets focus. */
function showDetailErrors(errors, generalMessage) {
  clear(ui.errorList);
  if (generalMessage) ui.errorList.append(el('li', { text: generalMessage }));
  for (const field of ['name', 'email', 'phone', 'note']) {
    setFieldError(field, errors[field] ?? null);
    if (!errors[field]) continue;
    ui.errorList.append(
      el('li', {}, el('a', { href: `#${ERROR_TARGETS[field]}`, dataset: { field }, text: errors[field] })),
    );
  }
  ui.errorSummary.hidden = false;
  ui.errorSummary.focus();
}

/* =====================================================================
   Events (delegated)
   ===================================================================== */

/** One click listener for the whole page. */
function onClick(event) {
  const errorLink = event.target.closest('a[data-field]');
  if (errorLink) {
    event.preventDefault();
    document.getElementById(ERROR_TARGETS[errorLink.dataset.field])?.focus();
    return;
  }

  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const { action } = trigger.dataset;

  if (action === 'retry-load') {
    init();
    return;
  }
  if (!state.config) return; // nothing else works until the menu has loaded

  if (action === 'go-stage') {
    goToStage(trigger.dataset.stage);
  } else if (action === 'next') {
    nextStage();
  } else if (action === 'back') {
    previousStage();
  } else if (action === 'next-open-day' && state.nextOpenDate) {
    state.date = state.nextOpenDate;
    ui.date.value = state.date;
    setFieldError('date', null);
    render();
    (ui.slotList.querySelector('input') ?? ui.date).focus();
  } else if (action === 'copy-ref') {
    copyReference();
  } else if (action === 'book-another') {
    resetBooking();
    goToStage('service');
  }
}

/** Radio buttons and the date input. */
function onChange(event) {
  const { name, value } = event.target;
  if (name === 'service') {
    state.serviceId = value;
    state.notice = '';
    setFieldError('service', null);
  } else if (name === 'date') {
    state.date = value;
    state.notice = '';
    setFieldError('date', null);
  } else if (name === 'slot') {
    state.start = Number(value);
    state.notice = '';
    setFieldError('slot', null);
    ui.timeNotice.hidden = true;
    // Don't redraw the time list here: that would destroy the radio that has
    // keyboard focus, and arrow-key users would be thrown back to the page top.
    renderStage();
    renderSummary();
    return;
  } else {
    return;
  }
  render();
}

/** Copy the booking reference; falls back to selecting it so Ctrl+C works. */
async function copyReference() {
  const text = ui.cardRef.textContent;
  try {
    await navigator.clipboard.writeText(text);
    ui.copyStatus.textContent = 'Copied';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(ui.cardRef);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    ui.copyStatus.textContent = 'Selected: press Ctrl+C to copy';
  }
}

/** Typing in a details field clears its error. */
function onInput(event) {
  const field = event.target.name;
  if (['name', 'email', 'phone', 'note'].includes(field)) setFieldError(field, null);
}

async function onSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  // Pressing Enter in stage 1 or 2 acts like the "next" button, not "Confirm".
  if (state.stage !== 'details') {
    nextStage();
    return;
  }

  // Re-check everything against live data; HTML attributes can be bypassed in DevTools.
  renderSlots();
  const service = selectedService();
  const selectionErrors = validateSelection({ service, dateISO: state.date, start: state.start, openSlots: state.openSlots });
  if (selectionErrors.service) {
    goToStage('service');
    setFieldError('service', selectionErrors.service);
    return;
  }
  if (selectionErrors.date || selectionErrors.slot) {
    goToStage('time');
    if (selectionErrors.date) setFieldError('date', selectionErrors.date);
    if (selectionErrors.slot) setFieldError('slot', 'That time is no longer available. Please choose another.');
    return;
  }

  const details = cleanDetails(new FormData(ui.form));
  const errors = validateDetails(details);
  if (Object.keys(errors).length > 0) {
    showDetailErrors(errors);
    return;
  }

  setBusy(true);
  try {
    const booking = { serviceId: service.id, date: state.date, start: state.start, end: state.start + service.durationMinutes };
    const id = await addBooking({ ...booking, details }); // the database refuses a time that is taken
    state.taken = [...state.taken, booking];
    showConfirmation({ ...booking, id }, service, details);
  } catch (error) {
    if (error instanceof SlotTakenError) {
      state.taken = await getTakenSlots().catch(() => state.taken);
      state.start = null;
      goToStage('time');
      setFieldError('slot', 'Sorry, that time was just taken. Please choose another.');
    } else {
      showDetailErrors({}, SAVE_ERRORS[error.code] ?? SAVE_ERRORS.other);
    }
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  state.busy = busy;
  ui.submit.disabled = busy;
  ui.submit.textContent = busy ? 'Saving…' : 'Confirm booking';
  ui.form.setAttribute('aria-busy', String(busy));
}

/* =====================================================================
   Confirmation and reset
   ===================================================================== */

function fillList(list, rows) {
  clear(list);
  for (const [term, value] of rows) list.append(el('dt', { text: term }), el('dd', { text: value }));
}

/**
 * Only called AFTER the database has stored the booking, so the card never shows a booking that
 * wasn't saved. The card shows the real service, date and time; the chair "stamp" animates once
 * because the section is revealed (CSS animation, skipped with prefers-reduced-motion).
 */
function showConfirmation(booking, service, details) {
  ui.cardDay.textContent = formatDate(booking.date, { day: 'numeric' });
  ui.cardMonth.textContent = formatDate(booking.date, { month: 'short' });
  ui.cardWhen.textContent = formatDate(booking.date, { weekday: 'long', month: 'long', day: 'numeric' });
  ui.cardTime.textContent = `${formatTime(booking.start)} – ${formatTime(booking.end)}`;
  ui.cardService.textContent = `${service.name} · ${formatDuration(service.durationMinutes)} · ${money(service.priceCents)}`;
  ui.cardRef.textContent = booking.id.slice(0, 8).toUpperCase();
  ui.copyStatus.textContent = '';
  fillList(ui.confirmationDetails, [['Name', details.name]]);
  clearErrors();
  ui.form.reset(); // the plain-text details leave the page as soon as they are saved
  state.stage = 'done';
  renderStage();
  renderSummary();
  ui.confirmationTitle.focus();
}

function resetBooking() {
  ui.form.reset();
  clearErrors();
  clear(ui.confirmationDetails); // don't leave the last customer's name on a shared screen
  for (const node of [ui.cardWhen, ui.cardTime, ui.cardDay, ui.cardMonth, ui.cardService, ui.cardRef, ui.copyStatus]) node.textContent = '';
  state.serviceId = null;
  state.start = null;
  state.notice = '';
  state.date = bookingWindow(state.config.business).min;
  ui.date.value = state.date;
  state.stage = 'service';
  for (const input of ui.serviceList.querySelectorAll('input')) input.checked = false;
}

/* =====================================================================
   Start up
   ===================================================================== */

function setUpDate() {
  const { min, max } = bookingWindow(state.config.business);
  ui.date.min = min;
  ui.date.max = max;
  ui.date.value = min;
  state.date = min;
  ui.dateHint.textContent = `Book up to ${state.config.business.bookingWindowDays} days ahead. Times are the studio’s local time.`;
}

function showLoadFailure(error) {
  ui.loadStatus.textContent = error.code === 'not_configured'
    ? 'Online booking isn’t connected yet. Please contact the studio.'
    : 'Sorry, we couldn’t load the service menu. Check your connection and try again.';
  ui.loadStatus.hidden = false;
  ui.loadRetry.hidden = false;
}

let listenersReady = false;

async function init() {
  ui.loadStatus.textContent = 'Loading the service menu…';
  ui.loadRetry.hidden = true;

  try {
    [state.config, state.taken] = await Promise.all([loadConfig(), getTakenSlots()]);
  } catch (error) {
    showLoadFailure(error);
    return;
  }

  applyBusinessName(state.config.business.name);
  renderHours();
  // Home page links look like book.html?service=color. Accept only an id that really is in
  // the menu (the URL is user-controlled), and stay on step 1 so it can still be changed.
  const requested = new URLSearchParams(location.search).get('service');
  if (requested && state.config.services.some((service) => service.id === requested)) {
    state.serviceId = requested;
  }
  renderServiceMenu();
  setUpDate();

  if (!listenersReady) {
    ui.form.addEventListener('change', onChange);
    ui.form.addEventListener('input', onInput);
    ui.form.addEventListener('submit', onSubmit);
    // Coming back to this tab after a while: refresh the open times.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.stage === 'time') syncTaken();
    });
    listenersReady = true;
  }

  ui.loadStatus.hidden = true;
  ui.progress.hidden = false;
  ui.form.hidden = false;
  render();
}

document.body.addEventListener('click', onClick);
init();
