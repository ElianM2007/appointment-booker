/**
 * book.js: the Northside Studio storefront and booking flow.
 *
 * HOW IT WORKS (good to know for the live defense)
 *  - All page state lives in ONE object: `state`.
 *  - Every user action changes `state`, then calls `render()`.
 *    render() redraws the stage, the time list and the summaries from state,
 *    so the summary can never disagree with the form.
 *  - Events are delegated: one 'click' listener on <body>, plus one
 *    'change', one 'input' and one 'submit' listener on the form.
 *    Buttons say what they do with data-action="...".
 *  - Services come from data/services.json via fetch() (js/config.js).
 *    The service menu, the booking choices and every price/duration use that one list.
 *
 * Stages: 'service' -> 'time' -> 'details', then 'done' after a booking is saved.
 */
'use strict';

import { el, clear, byId, applyBusinessName } from './dom.js';
import { loadConfig, formatPrice, formatDuration } from './config.js';
import {
  generateSlots, findNextOpenDate, bookingWindow, formatTime, formatDate,
  weekdayName, hoursFor, parseISODate, toMinutes,
} from './slots.js';
import { getBookings, addBooking, getOwner, onExternalChange, SlotTakenError } from './store.js';
import { cleanDetails, validateDetails, validateSelection } from './validate.js';
import { seal } from './crypto.js';

/**
 * Optional hero photo. No licensed photo ships with the project, so this is null
 * and the hero uses its typographic panel. To add one, put a photo you have the
 * rights to in img/ and set, for example:
 *   const HERO_PHOTO = { src: 'img/hero.jpg', alt: 'A stylist cutting a client’s hair at Northside Studio' };
 */
const HERO_PHOTO = null;

const STAGES = ['service', 'time', 'details'];
const DAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
const DAY_LABELS = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

const ui = {
  heroLead: byId('hero-lead'),
  heroMedia: byId('hero-media'),
  heroHours: byId('hero-hours'),
  hoursList: byId('hours-list'),
  menuStatus: byId('menu-status'),
  menuList: byId('menu-list'),
  loadStatus: byId('load-status'),
  loadRetry: byId('load-retry'),
  stepper: byId('stepper'),
  layout: byId('booking-layout'),
  form: byId('booking-form'),
  serviceList: byId('service-list'),
  date: byId('date'),
  dateHint: byId('date-hint'),
  slotList: byId('slot-list'),
  slotStatus: byId('slot-status'),
  slotHelp: byId('slot-help'),
  nextOpenButton: byId('next-open-button'),
  timeNotice: byId('time-notice'),
  reviewList: byId('review-list'),
  submit: byId('submit-button'),
  errorSummary: byId('error-summary'),
  errorList: byId('error-list'),
  confirmation: byId('confirmation'),
  confirmationTitle: byId('confirmation-title'),
  confirmationDetails: byId('confirmation-details'),
  summaryPanel: byId('summary-panel'),
  summaryMobile: byId('summary-mobile'),
  summaryShort: byId('summary-short'),
};

/** Which element to focus for each error (used by the error-summary links). */
const ERROR_TARGETS = { service: 'service-list', date: 'date', slot: 'slot-list', name: 'name', email: 'email', phone: 'phone', note: 'note' };
const FIELD_ORDER = ['service', 'date', 'slot', 'name', 'email', 'phone', 'note'];
const TEXT_FIELDS = ['date', 'name', 'email', 'phone', 'note'];

const state = {
  config: null,       // { business, services } from data/*.json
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

/** The menu rows under the hero. Each row has its own "Book haircut" style button. */
function renderMenu() {
  clear(ui.menuList);
  for (const service of state.config.services) {
    ui.menuList.append(
      el('li', { class: 'menu-item' },
        el('h3', { class: 'menu-item__name', text: service.name }),
        el('p', { class: 'menu-item__description', text: service.description }),
        el('p', { class: 'menu-item__duration numeric' },
          el('span', { class: 'visually-hidden', text: 'Duration: ' }),
          formatDuration(service.durationMinutes),
        ),
        el('p', { class: 'menu-item__price numeric' },
          el('span', { class: 'visually-hidden', text: 'Price: ' }),
          money(service.priceCents),
        ),
        el('p', { class: 'menu-item__action' },
          el('button', {
            class: 'button button--outline',
            type: 'button',
            dataset: { action: 'book-service', service: service.id },
            text: `Book ${service.name.toLowerCase()}`,
          }),
        ),
      ),
    );
  }
  ui.menuList.hidden = false;
}

/** Opening hours in the hero, built from business.json (consecutive equal days are grouped). */
function renderHours() {
  const { hours } = state.config.business;
  const groups = [];
  for (const day of DAY_ORDER) {
    const value = hours[day] ? `${formatTime(toMinutes(hours[day][0]))} – ${formatTime(toMinutes(hours[day][1]))}` : 'Closed';
    const last = groups[groups.length - 1];
    if (last && last.value === value) last.to = day;
    else groups.push({ from: day, to: day, value });
  }
  clear(ui.hoursList);
  for (const group of groups) {
    const days = group.from === group.to ? DAY_LABELS[group.from] : `${DAY_LABELS[group.from]} – ${DAY_LABELS[group.to]}`;
    ui.hoursList.append(
      el('dt', { text: days }),
      el('dd', { class: 'numeric', text: group.value }),
    );
  }
  ui.heroHours.hidden = false; // only shown once real hours are loaded
}

/** The radio buttons in stage 1. */
function renderServiceOptions() {
  clear(ui.serviceList);
  for (const service of state.config.services) {
    const inputId = `service-${service.id}`;
    ui.serviceList.append(
      el('li', { class: 'choice' },
        el('input', {
          class: 'choice__input', type: 'radio', name: 'service', id: inputId,
          value: service.id, required: true, checked: service.id === state.serviceId,
        }),
        el('label', { class: 'choice__label', for: inputId },
          el('span', { class: 'choice__name', text: service.name }),
          el('span', { class: 'choice__meta numeric', text: `${formatDuration(service.durationMinutes)} · ${money(service.priceCents)}` }),
          el('span', { class: 'choice__description', text: service.description }),
        ),
      ),
    );
  }
}

/** Keep the checked radio in step with state (e.g. after "Book color" in the menu). */
function syncServiceRadios() {
  for (const input of ui.serviceList.querySelectorAll('input[name="service"]')) {
    input.checked = input.value === state.serviceId;
  }
}

/** Show the active stage, hide the others, and update the step indicator. */
function renderStage() {
  const done = state.stage === 'done';
  ui.form.hidden = done;
  ui.confirmation.hidden = !done;
  ui.summaryPanel.hidden = done;
  ui.summaryMobile.hidden = done;

  for (const section of ui.form.querySelectorAll('.stage')) {
    section.hidden = section.dataset.stage !== state.stage;
  }

  const currentIndex = STAGES.indexOf(state.stage);
  for (const button of ui.stepper.querySelectorAll('[data-action="go-stage"]')) {
    const index = STAGES.indexOf(button.dataset.stage);
    const isCurrent = button.dataset.stage === state.stage;
    const isComplete = done || index < currentIndex;
    button.disabled = done || !canOpenStage(button.dataset.stage);
    button.classList.toggle('is-current', isCurrent);
    button.classList.toggle('is-complete', isComplete && !isCurrent);
    if (isCurrent) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
    // Not just color: screen readers hear the state, sighted users see a check mark.
    button.querySelector('.stepper__state').textContent = isCurrent ? ' (current step)' : isComplete ? ' (done)' : '';
  }
}

/**
 * Work out the open times for the chosen service + date, then draw them.
 * If the time the customer had picked is no longer open (different service,
 * different day, or booked in another tab) it is cleared here and we say so.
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
    state.openSlots = generateSlots({ business, service, dateISO: state.date, bookings: getBookings() });
    if (state.openSlots.length === 0) {
      const closed = !hoursFor(business, date);
      if (closed) ui.slotStatus.textContent = `We’re closed on ${weekdayName(state.date)}s.`;
      else if (state.date === min) ui.slotStatus.textContent = `There are no more open times today for ${service.name.toLowerCase()}.`;
      else ui.slotStatus.textContent = `${formatDate(state.date)} is fully booked for ${service.name.toLowerCase()}.`;
      state.nextOpenDate = findNextOpenDate({ business, service, fromISO: state.date, bookings: getBookings() });
      if (state.nextOpenDate) {
        ui.slotStatus.textContent += ' Pick another date, or jump to the next day with open times.';
        ui.nextOpenButton.textContent = `Show ${formatDate(state.nextOpenDate)}`;
        ui.slotHelp.hidden = false;
      } else {
        ui.slotStatus.textContent += ' There are no open times left in the booking window. Please call the studio.';
      }
    } else {
      ui.slotStatus.textContent = `${state.openSlots.length} open times on ${formatDate(state.date)} for ${service.name.toLowerCase()} (${formatDuration(service.durationMinutes)}).`;
    }
  }

  // Drop a chosen time that is no longer valid, and tell the customer why.
  if (state.start !== null && !state.openSlots.some((slot) => slot.start === state.start)) {
    state.start = null;
    state.notice = service && previousStart !== null
      ? `Your earlier time, ${formatTime(previousStart)}, isn’t open for ${service.name.toLowerCase()} on this day. Please choose a new time.`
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

/** The rows shown in the summary panels and in the stage 3 review. */
function summaryRows() {
  const service = selectedService();
  const notYet = 'Not chosen yet';
  return [
    ['Service', service ? service.name : notYet],
    ['Date', state.date && service ? formatDate(state.date) : notYet],
    ['Time', state.start !== null && service ? `${formatTime(state.start)} – ${formatTime(state.start + service.durationMinutes)}` : notYet],
    ['Duration', service ? formatDuration(service.durationMinutes) : notYet],
  ];
}

function fillList(list, rows) {
  clear(list);
  for (const [term, value] of rows) {
    list.append(el('dt', { text: term }), el('dd', { class: value === 'Not chosen yet' ? 'is-empty' : null, text: value }));
  }
}

/** Both summaries (desktop panel + mobile expandable) and the review come from summaryRows(). */
function renderSummary() {
  const service = selectedService();
  const rows = summaryRows();
  const total = service ? money(service.priceCents) : money(0);

  for (const list of document.querySelectorAll('[data-summary-list]')) fillList(list, rows);
  for (const node of document.querySelectorAll('[data-summary-total]')) node.textContent = total;

  fillList(ui.reviewList, [...rows, ['Total', total]]);

  ui.summaryShort.textContent = service
    ? [service.name, state.start !== null ? `${formatDate(state.date, { weekday: 'short', month: 'short', day: 'numeric' })}, ${formatTime(state.start)}` : null, total]
      .filter(Boolean).join(' · ')
    : 'Nothing chosen yet';
}

function render() {
  renderSlots();
  renderStage();
  renderSummary();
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
}

/** "Continue" button: check the current stage, then move on. */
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
      setFieldError('slot', 'Choose one of the available times.');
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

/** A "Book haircut" button in the menu: preselect the service and skip straight to times. */
function bookService(serviceId) {
  if (!state.config.services.some((service) => service.id === serviceId)) return;
  if (state.stage === 'done') resetBooking();
  state.serviceId = serviceId;
  state.notice = '';
  syncServiceRadios();
  setFieldError('service', null);
  goToStage('time');
}

/** Header "Book an appointment": go to the service choices. */
function startBooking() {
  if (state.stage === 'done') resetBooking();
  goToStage('service');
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

  if (action === 'start-booking') {
    event.preventDefault();
    startBooking();
  } else if (action === 'book-service') {
    bookService(trigger.dataset.service);
  } else if (action === 'go-stage') {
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

/** Typing in a details field clears its error. */
function onInput(event) {
  const field = event.target.name;
  if (['name', 'email', 'phone', 'note'].includes(field)) setFieldError(field, null);
}

async function onSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  // Pressing Enter in stage 1 or 2 acts like "Continue", not "Confirm".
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

  const owner = getOwner();
  if (!owner) {
    showDetailErrors({}, 'Online booking isn’t set up yet: the studio owner needs to create a passcode on the Owner page first.');
    return;
  }

  setBusy(true);
  try {
    const booking = {
      id: crypto.randomUUID(),
      serviceId: service.id,
      date: state.date,
      start: state.start,
      end: state.start + service.durationMinutes,
      createdAt: new Date().toISOString(),
      sealed: await seal(details, owner.publicKey), // contact details are encrypted before saving
    };
    addBooking(booking); // checks for overlaps one last time right before writing
    showConfirmation(booking, service, details);
  } catch (error) {
    if (error instanceof SlotTakenError) {
      goToStage('time');
      setFieldError('slot', 'Sorry, that time was just taken. Please choose another.');
    } else {
      showDetailErrors({}, 'We couldn’t save your booking in this browser. Please try again.');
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

function showConfirmation(booking, service, details) {
  fillList(ui.confirmationDetails, [
    ['Reference', booking.id.slice(0, 8).toUpperCase()],
    ['Service', service.name],
    ['Date', formatDate(booking.date)],
    ['Time', `${formatTime(booking.start)} – ${formatTime(booking.end)}`],
    ['Duration', formatDuration(service.durationMinutes)],
    ['Total', money(service.priceCents)],
    ['Name', details.name],
  ]);
  clearErrors();
  ui.form.reset(); // the plain-text details leave the page as soon as they are saved
  state.stage = 'done';
  renderStage();
  ui.confirmationTitle.focus();
}

function resetBooking() {
  ui.form.reset();
  clear(ui.confirmationDetails); // don't leave the last customer's name on a shared screen
  clearErrors();
  state.serviceId = null;
  state.start = null;
  state.notice = '';
  state.date = bookingWindow(state.config.business).min;
  ui.date.value = state.date;
  state.stage = 'service';
  syncServiceRadios();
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
  ui.dateHint.textContent = `You can book up to ${state.config.business.bookingWindowDays} days ahead. Times are in your local time.`;
}

function setUpHero() {
  const names = state.config.services.map((service) => service.name.toLowerCase());
  const list = new Intl.ListFormat('en', { type: 'disjunction' }).format(names);
  ui.heroLead.textContent = `Book a ${list} online. Pick an open time that suits you in under a minute.`;

  if (HERO_PHOTO) {
    ui.heroMedia.classList.add('hero__media--photo');
    ui.heroMedia.prepend(el('img', { class: 'hero__photo', src: HERO_PHOTO.src, alt: HERO_PHOTO.alt, width: 1600, height: 1200 }));
  }
}

function showLoadFailure() {
  const message = 'Sorry, we couldn’t load the service menu. Check your connection and try again.';
  ui.menuStatus.textContent = message;
  ui.loadStatus.textContent = 'The booking form needs the service menu to work.';
  ui.menuStatus.hidden = false;
  ui.loadStatus.hidden = false;
  ui.loadRetry.hidden = false;
}

let listenersReady = false;

async function init() {
  ui.menuStatus.textContent = 'Loading services…';
  ui.loadStatus.textContent = 'Loading the booking form…';
  ui.loadRetry.hidden = true;

  try {
    state.config = await loadConfig();
  } catch {
    showLoadFailure();
    return;
  }

  applyBusinessName(state.config.business.name);
  renderMenu();
  renderHours();
  renderServiceOptions();
  setUpHero();
  setUpDate();

  if (!listenersReady) {
    ui.form.addEventListener('change', onChange);
    ui.form.addEventListener('input', onInput);
    ui.form.addEventListener('submit', onSubmit);
    onExternalChange(render); // another tab booked something: refresh open times
    listenersReady = true;
  }

  ui.menuStatus.hidden = true;
  ui.loadStatus.hidden = true;
  ui.stepper.hidden = false;
  ui.layout.hidden = false;
  render();
}

document.body.addEventListener('click', onClick);
init();
