/**
 * store.js: the app's single source of truth, kept in localStorage.
 * Anything read back from storage is treated as untrusted (a user or an
 * extension could edit it), so every record is shape-checked on the way in.
 *
 * Stored keys:
 *   booker.v1.bookings  list of bookings; contact details are encrypted (see crypto.js)
 *   booker.v1.owner     the owner's public key and passcode-locked private key
 */
'use strict';

import { overlaps } from './slots.js';

const KEYS = Object.freeze({ bookings: 'booker.v1.bookings', owner: 'booker.v1.owner' });

export class SlotTakenError extends Error {
  constructor() {
    super('That time is no longer available.');
    this.name = 'SlotTakenError';
  }
}

function read(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback; // corrupt JSON or storage blocked
  }
}

function write(key, value) {
  localStorage.setItem(key, JSON.stringify(value)); // may throw if storage is full or blocked
}

const isString = (value) => typeof value === 'string';

function isSealed(sealed) {
  return sealed && isString(sealed.iv) && isString(sealed.key) && isString(sealed.data);
}

function isBooking(booking) {
  return Boolean(
    booking &&
    isString(booking.id) &&
    isString(booking.serviceId) &&
    /^\d{4}-\d{2}-\d{2}$/.test(booking.date) &&
    Number.isInteger(booking.start) &&
    Number.isInteger(booking.end) &&
    booking.start >= 0 && booking.end <= 24 * 60 && // inside one day
    booking.start < booking.end &&
    isString(booking.createdAt) &&
    // Optional: when the owner marked the service as done (ISO time). Missing = not served yet.
    (booking.servedAt === undefined || (isString(booking.servedAt) && !Number.isNaN(Date.parse(booking.servedAt)))) &&
    isSealed(booking.sealed),
  );
}

function isOwner(owner) {
  return Boolean(
    owner && owner.version === 1 && owner.publicKey && typeof owner.publicKey === 'object' &&
    isString(owner.salt) && isString(owner.iv) && isString(owner.wrappedPrivateKey),
  );
}

/** All valid bookings, sorted by date then time. */
export function getBookings() {
  const list = read(KEYS.bookings, []);
  if (!Array.isArray(list)) return [];
  return list
    .filter(isBooking)
    .sort((a, b) => a.date.localeCompare(b.date) || a.start - b.start);
}

/**
 * Save a booking. The slot is re-checked here, right before writing,
 * in case another tab booked it after this page drew the time list.
 */
export function addBooking(booking) {
  if (!isBooking(booking)) throw new TypeError('Invalid booking');
  const list = getBookings();
  if (list.some((other) => other.date === booking.date && overlaps(other, booking))) {
    throw new SlotTakenError();
  }
  write(KEYS.bookings, [...list, booking]);
}

/**
 * Mark a booking as served (the customer got their service) or undo it.
 * Only the timestamp is added; customer details stay encrypted.
 */
export function setServed(id, served) {
  const list = getBookings().map((booking) => {
    if (booking.id !== id) return booking;
    const { servedAt, ...rest } = booking; // drop any old value first
    return served ? { ...rest, servedAt: new Date().toISOString() } : rest;
  });
  write(KEYS.bookings, list);
}

/** Cancelling deletes the record, so no customer data is kept longer than needed. */
export function cancelBooking(id) {
  write(KEYS.bookings, getBookings().filter((booking) => booking.id !== id));
}

export function getOwner() {
  const owner = read(KEYS.owner, null);
  return isOwner(owner) ? owner : null;
}

export function saveOwner(owner) {
  if (!isOwner(owner)) throw new TypeError('Invalid owner record');
  write(KEYS.owner, owner);
}

/** Wipe everything this app stored on this device. */
export function resetAll() {
  localStorage.removeItem(KEYS.bookings);
  localStorage.removeItem(KEYS.owner);
}

/** Run `callback` when another tab changes our data (keeps every open page in sync). */
export function onExternalChange(callback) {
  window.addEventListener('storage', (event) => {
    if (event.key === null || Object.values(KEYS).includes(event.key)) callback();
  });
}
