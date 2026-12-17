/**
 * slots.js: pure functions for dates and open time slots.
 * No DOM and no storage here, so this file is easy to test and to explain.
 * Times are stored as "minutes after midnight" (e.g. 9:30 AM = 570).
 */
'use strict';

const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

/** "09:30" -> 570 */
export function toMinutes(hhmm) {
  const [hours, minutes] = hhmm.split(':').map(Number);
  return hours * 60 + minutes;
}

/** Date -> "2026-11-27" using the visitor's local calendar. */
export function toISODate(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** "2026-11-27" -> local Date at midnight, or null if the text isn't a real date. */
export function parseISODate(text) {
  if (typeof text !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(text)) return null;
  const [y, m, d] = text.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return date.getMonth() === m - 1 && date.getDate() === d ? date : null;
}

let shopTimeZone; // set once by config.js; undefined = the visitor's own time zone

export function setShopTimeZone(timeZone) {
  shopTimeZone = timeZone;
}

/**
 * "Now" on the shop's wall clock: a Date whose getHours(), getDate()... read what a clock in
 * the shop shows. A customer booking from another time zone must still see the shop's today.
 */
export function shopNow(moment = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: shopTimeZone, hourCycle: 'h23',
    year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(moment);
  const get = (type) => Number(parts.find((part) => part.type === type).value);
  return new Date(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
}

export function addDays(date, days) {
  const copy = new Date(date);
  copy.setDate(copy.getDate() + days);
  return copy;
}

/** Opening hours for a date, as [openMinutes, closeMinutes], or null when closed. */
export function hoursFor(business, date) {
  const range = business.hours[DAY_KEYS[date.getDay()]];
  return range ? [toMinutes(range[0]), toMinutes(range[1])] : null;
}

/** First and last bookable dates as ISO strings. */
export function bookingWindow(business, now = shopNow()) {
  return {
    min: toISODate(now),
    max: toISODate(addDays(now, business.bookingWindowDays)),
  };
}

/** Do two time ranges overlap? Touching ends (10:00-10:30 and 10:30-11:00) do not. */
export function overlaps(a, b) {
  return a.start < b.end && b.start < a.end;
}

/**
 * Every open start time for one service on one date.
 * @returns {{start:number,end:number}[]}
 */
export function generateSlots({ business, service, dateISO, bookings, now = shopNow() }) {
  const date = parseISODate(dateISO);
  if (!date || !service) return [];

  const { min, max } = bookingWindow(business, now);
  if (dateISO < min || dateISO > max) return [];

  const hours = hoursFor(business, date);
  if (!hours) return [];
  const [open, close] = hours;

  const sameDay = bookings.filter((booking) => booking.date === dateISO);
  const earliest = dateISO === min
    ? now.getHours() * 60 + now.getMinutes() + business.leadTimeMinutes
    : 0;

  const slots = [];
  for (let start = open; start + service.durationMinutes <= close; start += business.slotStepMinutes) {
    const slot = { start, end: start + service.durationMinutes };
    if (start < earliest) continue;
    if (sameDay.some((booking) => overlaps(booking, slot))) continue;
    slots.push(slot);
  }
  return slots;
}

/**
 * The first date after `fromISO` (inside the booking window) that still has
 * at least one open time for this service, or null if there is none.
 * Used to help a customer who picked a closed or fully booked day.
 */
export function findNextOpenDate({ business, service, fromISO, bookings, now = shopNow() }) {
  const start = parseISODate(fromISO);
  if (!start || !service) return null;
  const { max } = bookingWindow(business, now);
  for (let date = addDays(start, 1); toISODate(date) <= max; date = addDays(date, 1)) {
    const dateISO = toISODate(date);
    if (generateSlots({ business, service, dateISO, bookings, now }).length > 0) return dateISO;
  }
  return null;
}

/**
 * Is this booking still waiting for the barber?
 * Active = NOT marked as served AND its end time hasn't passed yet.
 *
 * Why both rules: a served booking is finished work, so it must not appear under
 * "Upcoming" or get the "Next up" label (that was the bug in the professor's screenshot).
 * We compare with the END time, not the start, so a client who is in the chair right now
 * still counts until the barber marks them served or their slot is over.
 * Cancelled bookings are never loaded (see js/store.js), so they can never be active.
 */
export function isActiveBooking(booking, now = shopNow()) {
  if (booking.servedAt) return false;
  const today = toISODate(now);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  return booking.date > today || (booking.date === today && booking.end > nowMinutes);
}

/** 570 -> "9:30 AM" in the visitor's locale. */
export function formatTime(minutes) {
  const date = new Date(2000, 0, 1, Math.floor(minutes / 60), minutes % 60);
  return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** "2026-11-27" -> "Friday, November 27" */
export function formatDate(dateISO, options = { weekday: 'long', month: 'long', day: 'numeric' }) {
  const date = parseISODate(dateISO);
  return date ? date.toLocaleDateString(undefined, options) : dateISO;
}

export function weekdayName(dateISO) {
  return formatDate(dateISO, { weekday: 'long' });
}
