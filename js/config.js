/**
 * config.js: loads the business settings and service menu with the Fetch API,
 * then checks their shape so a bad file can't break or inject into the page.
 */
'use strict';

const ID_PATTERN = /^[a-z0-9-]{1,40}$/;
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;
const DAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

async function getJson(url) {
  const response = await fetch(url, { headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status})`);
  return response.json();
}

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
  if (!ok) throw new Error('services.json has an invalid service entry');
  return Object.freeze({ ...service });
}

function checkBusiness(business) {
  const ok =
    business &&
    isText(business.name, 80) &&
    typeof business.tagline === 'string' &&
    /^[A-Z]{3}$/.test(business.currency) &&
    Number.isInteger(business.slotStepMinutes) && business.slotStepMinutes >= 5 &&
    Number.isInteger(business.leadTimeMinutes) && business.leadTimeMinutes >= 0 &&
    Number.isInteger(business.bookingWindowDays) && business.bookingWindowDays >= 1 &&
    business.hours && typeof business.hours === 'object';
  if (!ok) throw new Error('business.json is missing required settings');

  for (const day of DAY_KEYS) {
    const range = business.hours[day];
    if (range === null) continue;
    const valid = Array.isArray(range) && range.length === 2 &&
      TIME_PATTERN.test(range[0]) && TIME_PATTERN.test(range[1]) && range[0] < range[1];
    if (!valid) throw new Error(`business.json has invalid hours for ${day}`);
  }
  return Object.freeze({ ...business, hours: Object.freeze({ ...business.hours }) });
}

/** Load and validate both config files at once. */
export async function loadConfig() {
  const [business, services] = await Promise.all([
    getJson('data/business.json'),
    getJson('data/services.json'),
  ]);
  if (!Array.isArray(services) || services.length === 0) {
    throw new Error('services.json must be a non-empty list');
  }
  return Object.freeze({
    business: checkBusiness(business),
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
