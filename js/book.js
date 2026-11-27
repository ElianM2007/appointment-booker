/**
 * book.js: the customer booking page.
 *
 * State lives in one object (`state`). Every user action updates `state`
 * and then calls a render function that redraws only what changed.
 * One 'change' and one 'submit' listener on the form handle every input
 * (event delegation), so no element gets its own handler.
 */
'use strict';

import { el, clear, byId, applyBusinessName } from './dom.js';
import { loadConfig, formatPrice, formatDuration } from './config.js';
import { generateSlots, bookingWindow, formatTime, formatDate, weekdayName, hoursFor, parseISODate } from './slots.js';
import { getBookings, addBooking, getOwner, onExternalChange, SlotTakenError } from './store.js';
import { cleanDetails, validateDetails, validateSelection } from './validate.js';
import { seal } from './crypto.js';

const ui = {
  form: byId('booking-form'),
  loadStatus: byId('load-status'),
  tagline: byId('tagline'),
  serviceList: byId('service-list'),
  date: byId('date'),
  dateHint: byId('date-hint'),
  slotList: byId('slot-list'),
  slotStatus: byId('slot-status'),
  summaryText: byId('summary-text'),
  submit: byId('submit-button'),
  errorSummary: byId('error-summary'),
  errorList: byId('error-list'),
  confirmation: byId('confirmation'),
  confirmationTitle: byId('confirmation-title'),
  confirmationDetails: byId('confirmation-details'),
};

/** Which input to focus for each error, used by the error summary links. */
const ERROR_TARGETS = { service: 'service-list', date: 'date', slot: 'slot-list', name: 'name', email: 'email', phone: 'phone', note: 'note' };
const FIELD_ORDER = ['service', 'date', 'slot', 'name', 'email', 'phone', 'note'];

const state = {
  config: null,
  serviceId: null,
  date: '',
  start: null,
  openSlots: [],
  busy: false,
};

const selectedService = () => state.config.services.find((service) => service.id === state.serviceId) ?? null;

/* ---------- rendering ---------- */

function renderServices() {
  const { services, business } = state.config;
  clear(ui.serviceList);
  for (const service of services) {
    const inputId = `service-${service.id}`;
    ui.serviceList.append(
      el('li', { class: 'service' },
        el('input', { class: 'service__input', type: 'radio', name: 'service', id: inputId, value: service.id, required: true }),
        el('label', { class: 'service__label', for: inputId },
          el('span', { class: 'service__name', text: service.name }),
          el('span', { class: 'service__meta', text: `${formatDuration(service.durationMinutes)} · ${formatPrice(service.priceCents, business.currency)}` }),
          el('span', { class: 'service__description', text: service.description }),
        ),
      ),
    );
  }
}

function renderSlots() {
  const service = selectedService();
  clear(ui.slotList);
  state.openSlots = [];

  if (!service) {
    ui.slotStatus.textContent = 'Choose a service to see open times.';
    return;
  }
  if (!state.date) {
    ui.slotStatus.textContent = 'Choose a date to see open times.';
    return;
  }
  const date = parseISODate(state.date);
  if (date && !hoursFor(state.config.business, date)) {
    ui.slotStatus.textContent = `We’re closed on ${weekdayName(state.date)}s. Please pick another day.`;
    state.start = null;
    return;
  }

  state.openSlots = generateSlots({
    business: state.config.business,
    service,
    dateISO: state.date,
    bookings: getBookings(),
  });

  // If the time the user had picked is gone (e.g. booked in another tab), drop it.
  if (!state.openSlots.some((slot) => slot.start === state.start)) state.start = null;

  if (state.openSlots.length === 0) {
    ui.slotStatus.textContent = `No open times on ${formatDate(state.date)}. Please try another day.`;
    return;
  }

  ui.slotStatus.textContent = `${state.openSlots.length} open times on ${formatDate(state.date)}.`;
  for (const slot of state.openSlots) {
    const inputId = `slot-${slot.start}`;
    ui.slotList.append(
      el('li', { class: 'slot' },
        el('input', { class: 'slot__input', type: 'radio', name: 'slot', id: inputId, value: slot.start, checked: slot.start === state.start }),
        el('label', { class: 'slot__label', for: inputId, text: formatTime(slot.start) }),
      ),
    );
  }
}

function renderSummary() {
  const service = selectedService();
  if (!service) {
    ui.summaryText.textContent = 'Choose a service and time to see a summary.';
    return;
  }
  const price = formatPrice(service.priceCents, state.config.business.currency);
  const when = state.start === null
    ? 'pick a time'
    : `${formatDate(state.date)} at ${formatTime(state.start)}`;
  ui.summaryText.textContent = `${service.name} (${formatDuration(service.durationMinutes)}, ${price}), ${when}.`;
}

function render() {
  renderSlots();
  renderSummary();
}

/* ---------- errors ---------- */

function setFieldError(field, message) {
  const errorNode = document.getElementById(`${field}-error`);
  const input = document.getElementById(ERROR_TARGETS[field]);
  if (errorNode) {
    errorNode.textContent = message ?? '';
    errorNode.hidden = !message;
  }
  if (input && ['date', 'name', 'email', 'phone', 'note'].includes(field)) {
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }
}

function clearErrors() {
  for (const field of FIELD_ORDER) setFieldError(field, null);
  clear(ui.errorList);
  ui.errorSummary.hidden = true;
}

/** Show inline errors plus a summary at the top, then move focus to the summary. */
function showErrors(errors, generalMessage) {
  clearErrors();
  if (generalMessage) {
    ui.errorList.append(el('li', { text: generalMessage }));
  }
  for (const field of FIELD_ORDER) {
    if (!errors[field]) continue;
    setFieldError(field, errors[field]);
    ui.errorList.append(
      el('li', {}, el('a', { href: `#${ERROR_TARGETS[field]}`, dataset: { field }, text: errors[field] })),
    );
  }
  ui.errorSummary.hidden = false;
  ui.errorSummary.focus();
}

/** Error-summary links: move focus to the first real input for that field. */
function focusField(field) {
  if (field === 'service') {
    (ui.serviceList.querySelector('input:checked') ?? ui.serviceList.querySelector('input'))?.focus();
  } else if (field === 'slot') {
    (ui.slotList.querySelector('input') ?? ui.date).focus();
  } else {
    document.getElementById(ERROR_TARGETS[field])?.focus();
  }
}

/* ---------- events (delegated) ---------- */

function onChange(event) {
  const { name, value } = event.target;
  if (name === 'service') {
    state.serviceId = value;
    setFieldError('service', null);
  } else if (name === 'date') {
    state.date = value;
    state.start = null;
    setFieldError('date', null);
  } else if (name === 'slot') {
    state.start = Number(value);
    setFieldError('slot', null);
    renderSummary();
    return; // the slot list itself doesn't need redrawing
  } else {
    return;
  }
  render();
}

function onInput(event) {
  const field = event.target.name;
  if (['name', 'email', 'phone', 'note'].includes(field)) setFieldError(field, null);
}

function onErrorLinkClick(event) {
  const link = event.target.closest('a[data-field]');
  if (!link) return;
  event.preventDefault();
  focusField(link.dataset.field);
}

async function onSubmit(event) {
  event.preventDefault();
  if (state.busy) return;

  // Re-check everything against live data; the HTML attributes can be bypassed.
  renderSlots();
  const service = selectedService();
  const details = cleanDetails(new FormData(ui.form));
  const errors = {
    ...validateSelection({ service, dateISO: state.date, start: state.start, openSlots: state.openSlots }),
    ...validateDetails(details),
  };
  if (Object.keys(errors).length > 0) {
    showErrors(errors);
    return;
  }

  const owner = getOwner();
  if (!owner) {
    showErrors({}, 'Online booking isn’t set up yet. Please call the business, or ask the owner to finish setup.');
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
      sealed: await seal(details, owner.publicKey),
    };
    addBooking(booking);
    showConfirmation(booking, service, details);
  } catch (error) {
    if (error instanceof SlotTakenError) {
      render();
      showErrors({ slot: 'Sorry, that time was just taken. Please choose another.' });
    } else {
      showErrors({}, 'We couldn’t save your booking on this device. Please try again.');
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

/* ---------- confirmation ---------- */

function showConfirmation(booking, service, details) {
  clear(ui.confirmationDetails);
  const rows = [
    ['Reference', booking.id.slice(0, 8).toUpperCase()],
    ['Service', service.name],
    ['When', `${formatDate(booking.date)} at ${formatTime(booking.start)}`],
    ['Name', details.name],
    ['Email', details.email],
  ];
  for (const [term, value] of rows) {
    ui.confirmationDetails.append(el('dt', { text: term }), el('dd', { text: value }));
  }
  clearErrors();
  ui.form.hidden = true;
  ui.confirmation.hidden = false;
  ui.confirmationTitle.focus();
}

function bookAnother() {
  ui.form.reset();
  state.serviceId = null;
  state.start = null;
  state.date = ui.date.min;
  ui.date.value = state.date;
  ui.confirmation.hidden = true;
  ui.form.hidden = false;
  render();
  ui.serviceList.querySelector('input')?.focus();
}

/* ---------- start up ---------- */

function setUpDate() {
  const { min, max } = bookingWindow(state.config.business);
  ui.date.min = min;
  ui.date.max = max;
  ui.date.value = min;
  state.date = min;
  ui.dateHint.textContent = `You can book up to ${state.config.business.bookingWindowDays} days ahead.`;
}

async function init() {
  try {
    state.config = await loadConfig();
  } catch {
    ui.loadStatus.textContent = 'Sorry, we couldn’t load the booking page. Please refresh to try again.';
    return;
  }

  applyBusinessName(state.config.business.name);
  document.title = `Book an appointment | ${state.config.business.name}`;
  ui.tagline.textContent = state.config.business.tagline;
  renderServices();
  setUpDate();
  render();

  ui.form.addEventListener('change', onChange);
  ui.form.addEventListener('input', onInput);
  ui.form.addEventListener('submit', onSubmit);
  ui.errorSummary.addEventListener('click', onErrorLinkClick);
  ui.confirmation.addEventListener('click', (event) => {
    if (event.target.closest('[data-action="book-another"]')) bookAnother();
  });
  onExternalChange(render); // another tab booked something: refresh open times

  ui.loadStatus.textContent = '';
  ui.loadStatus.hidden = true;
  ui.form.hidden = false;
}

init();
