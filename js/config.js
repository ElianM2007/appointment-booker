/**
 * config.js: loads the shop settings and service menu from the database (js/api.js, Fetch API),
 * then checks their shape so a bad row can't break or inject into the page.
 * To change a price or the hours, edit the row in Supabase: no code change is needed.
 */
'use strict';

import { publicRequest } from './api.js';
import { setShopTimeZone } from './slots.js';

const ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function isText(value, max) {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= max;
}

function checkService(service) {
  const ok =
    service &&
    ID_PATTERN.test(service.id) &&
    isText(service.name, 60) &&
    typeof service.description === 'string' && service.description.length <= 200 &&
    Number.isInteger(service.durationMinutes) &&
    service.durationMinutes >= 5 && service.durationMinutes <= 480 &&
    Number.isInteger(service.priceCents) && service.priceCents >= 0;
  if (!ok) throw new Error('The services table has an invalid row');
  return Object.freeze({ ...service });
}

function checkBusiness(business) {
  const ok =
    business &&
    isText(business.name, 80) &&
    typeof business.tagline === 'string' &&
    /^[A-Z]{3}$/.test(business.currency) &&
    isText(business.timeZone, 60) &&
    Number.isInteger(business.slotStepMinutes) && business.slotStepMinutes >= 5 &&
    Number.isInteger(business.leadTimeMinutes) && business.leadTimeMinutes >= 0 &&
    Number.isInteger(business.bookingWindowDays) && business.bookingWindowDays >= 1 &&
    business.hours && typeof business.hours === 'object';
  if (!ok) throw new Error('The shop table is missing required settings');

  for (const day of DAY_KEYS) {
    const range = business.hours[day];
    if (range === null || range === undefined) continue; // closed
    const valid = Array.isArray(range) && range.length === 2 &&
      TIME_PATTERN.test(range[0]) && TIME_PATTERN.test(range[1]) && range[0] < range[1];
    if (!valid) throw new Error(`The shop table has invalid hours for ${day}`);
  }
  return Object.freeze({ ...business, hours: Object.freeze({ ...business.hours }) });
}

/** Database column names -> the names the app uses. */
const toBusiness = (row) => row && ({
  name: row.name,
  tagline: row.tagline,
  currency: row.currency,
  timeZone: row.time_zone,
  slotStepMinutes: row.slot_step_minutes,
  leadTimeMinutes: row.lead_time_minutes,
  bookingWindowDays: row.booking_window_days,
  hours: row.hours,
});
const toService = (row) => row && ({
  id: row.id,
  name: row.name,
  description: row.description,
  durationMinutes: row.duration_minutes,
  priceCents: row.price_cents,
});

/**
 * Load and validate the shop settings and the menu at once. Customers only get active services;
 * the dashboard asks for all of them, because old bookings may use a retired one.
 */
export async function loadConfig({ includeInactive = false } = {}) {
  const [shopRows, serviceRows] = await Promise.all([
    publicRequest('/rest/v1/shop?select=*'),
    publicRequest(`/rest/v1/services?select=*&order=sort_order,name${includeInactive ? '' : '&active=is.true'}`),
  ]);
  if (!Array.isArray(serviceRows) || serviceRows.length === 0) throw new Error('The services table is empty');
  const services = serviceRows.map(toService);
  const business = checkBusiness(toBusiness(shopRows?.[0]));
  setShopTimeZone(business.timeZone); // "today" and "now" follow the shop, not the visitor
  return Object.freeze({
    business,
    services: Object.freeze(services.map(checkService)),
  });
}

export function formatPrice(cents, currency) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(cents / 100);
}

export function formatDuration(minutes) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} hr` : `${hours} hr ${rest} min`;
}
