/**
 * api.js (DEMO BUILD): stands in for Supabase so the site can be tried without a project.
 * build_demo.py copies this file over js/api.js. It has the same exports as the real js/api.js
 * and answers the same paths with sample data kept in this browser. Nothing is sent anywhere.
 * Demo staff login: owner@demo.com / demo1234
 */
'use strict';

import { el } from './dom.js';

const KEY = 'northside-demo-v1';
const DEMO_EMAIL = 'owner@demo.com';
const DEMO_PASSWORD = 'demo1234';
const TZ = 'America/New_York';
const WEEK = ['09:00', '17:00'];

const SHOP = {
  id: true, name: 'Northside Studio', tagline: 'Haircuts, color and styling.', currency: 'USD', time_zone: TZ,
  slot_step_minutes: 30, lead_time_minutes: 60, booking_window_days: 30,
  hours: { sun: null, mon: WEEK, tue: WEEK, wed: WEEK, thu: ['10:00', '19:00'], fri: WEEK, sat: ['09:00', '14:00'] },
};
const SERVICES = [
  ['haircut', 'Haircut', 'Wash, cut and style.', 30, 3500],
  ['beard-trim', 'Beard trim', 'Shape and line-up with a hot towel finish.', 30, 2000],
  ['color', 'Color', 'Single-process color, includes a consultation.', 90, 9000],
  ['kids-cut', 'Kids cut', 'For ages 12 and under.', 30, 2500],
].map(([id, name, description, duration_minutes, price_cents], index) => ({ id, name, description, duration_minutes, price_cents, active: true, sort_order: index }));

let session = false;

export class ApiError extends Error {
  constructor(code, status = 0) {
    super(`Request failed (${code})`);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
  }
}

/* ---------- shop clock ---------- */

function shopParts(moment = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(moment);
  const get = (type) => parts.find((part) => part.type === type).value;
  return { day: `${get('year')}-${get('month')}-${get('day')}`, minutes: Number(get('hour')) * 60 + Number(get('minute')) };
}
function addDaysISO(iso, days) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}
const weekdayKey = (iso) => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][new Date(`${iso}T12:00:00Z`).getUTCDay()];
const toMin = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/* ---------- sample data ---------- */

function sampleRows() {
  const today = shopParts().day;
  const rows = [];
  const names = ['Marcus Reed', 'Dani Flores', 'Theo Grant', 'Ana Ruiz', 'Sam Okafor', 'Leo Park', 'Maya Chen', 'Jordan Blake', 'Chris Vega', 'Noah Kim'];
  let n = 0;
  // About four months of history, all served, so Revenue has something to show.
  for (let offset = -120; offset <= 6; offset += 1) {
    const day = addDaysISO(today, offset);
    const range = SHOP.hours[weekdayKey(day)];
    if (!range) continue;
    const perDay = offset < 0 ? 2 + (Math.abs(offset) % 3) : 2;
    for (let i = 0; i < perDay; i += 1) {
      const service = SERVICES[(n + i) % SERVICES.length];
      const start = toMin(range[0]) + 60 + i * 120;
      if (start + service.duration_minutes > toMin(range[1])) continue;
      const past = offset < 0;
      const name = names[n % names.length];
      rows.push({
        id: crypto.randomUUID(), service_id: service.id, day, start_minutes: start, end_minutes: start + service.duration_minutes,
        client_name: name, client_email: `${name.split(' ')[0].toLowerCase()}@example.com`,
        client_phone: n % 2 ? `(555) 010-${String(1000 + n).slice(-4)}` : '', note: n % 7 === 0 ? 'Same as last time, please.' : '',
        price_cents: service.price_cents, status: past ? 'served' : 'booked', served_at: past ? new Date().toISOString() : null,
        created_at: new Date().toISOString(),
      });
      n += 1;
    }
  }
  return rows;
}

function loadRows() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(saved)) return saved;
  } catch { /* storage blocked or corrupt: start over */ }
  return sampleRows();
}
let rows = loadRows();
function saveRows() {
  try { localStorage.setItem(KEY, JSON.stringify(rows)); } catch { /* the demo still works in memory */ }
}
saveRows();

/* ---------- the fake server: same paths and rules as the real one ---------- */

const pause = () => new Promise((resolve) => { setTimeout(resolve, 250); });
const fail = (code, status = 400) => { throw new ApiError(code, status); };

/** The same checks as book_appointment() in supabase/migrations. */
function bookAppointment(body) {
  const service = SERVICES.find((item) => item.id === body.p_service_id);
  if (!service) fail('invalid_selection');
  const { day: today, minutes: nowMin } = shopParts();
  const day = body.p_day;
  const start = body.p_start_minutes;
  const range = SHOP.hours[weekdayKey(day)];
  const end = start + service.duration_minutes;
  if (!range || day < today || day > addDaysISO(today, SHOP.booking_window_days) ||
      start < toMin(range[0]) || end > toMin(range[1]) || (start - toMin(range[0])) % SHOP.slot_step_minutes !== 0 ||
      (day === today && start < nowMin + SHOP.lead_time_minutes)) fail('slot_unavailable');
  const email = String(body.p_email).toLowerCase();
  if (rows.filter((row) => row.client_email === email && row.status === 'booked' && row.day >= today).length >= 3) fail('too_many_bookings');
  if (rows.some((row) => row.status !== 'cancelled' && row.day === day && row.start_minutes < end && start < row.end_minutes)) fail('23P01');
  const row = {
    id: crypto.randomUUID(), service_id: service.id, day, start_minutes: start, end_minutes: end,
    client_name: body.p_name, client_email: email, client_phone: body.p_phone ?? '', note: body.p_note ?? '',
    price_cents: service.price_cents, status: 'booked', served_at: null, created_at: new Date().toISOString(),
  };
  rows.push(row);
  saveRows();
  return row.id;
}

async function handle(path, { method = 'GET', body } = {}, staff = false) {
  await pause();
  rows = loadRows(); // another tab (the booking page) may have added one
  const url = new URL(path, 'https://demo.invalid');
  const route = url.pathname;
  const query = url.searchParams;
  if (route === '/rest/v1/shop') return [SHOP];
  if (route === '/rest/v1/services') return SERVICES;
  if (route === '/rest/v1/rpc/taken_slots') {
    const today = shopParts().day;
    return rows.filter((row) => row.status !== 'cancelled' && row.day >= today)
      .map((row) => ({ day: row.day, start_minutes: row.start_minutes, end_minutes: row.end_minutes }));
  }
  if (route === '/rest/v1/rpc/book_appointment') return bookAppointment(body);
  if (!staff) fail('42501', 401);
  if (route === '/rest/v1/rpc/is_staff') return true;
  if (route === '/rest/v1/staff_appointments') {
    const from = query.get('day')?.slice(4) ?? '';
    const limit = Number(query.get('limit'));
    const offset = Number(query.get('offset'));
    return rows.filter((row) => row.status !== 'cancelled' && row.day >= from)
      .sort((a, b) => a.day.localeCompare(b.day) || a.start_minutes - b.start_minutes)
      .slice(offset, offset + limit);
  }
  if (route === '/rest/v1/appointments' && method === 'PATCH') {
    const row = rows.find((item) => `eq.${item.id}` === query.get('id') && item.status !== 'cancelled');
    if (!row) return [];
    Object.assign(row, { status: body.status, served_at: body.served_at });
    saveRows();
    return [{ id: row.id }];
  }
  return fail('not_found', 404);
}

/* ---------- same exports as the real api.js ---------- */

export const publicRequest = (path, options) => handle(path, options, false);
export async function staffRequest(path, options = {}) {
  if (!session) throw new ApiError('signed_out', 401);
  return handle(path, options, true);
}
export const isSignedIn = () => session;
export async function signIn(email, password) {
  await pause();
  if (email.trim().toLowerCase() !== DEMO_EMAIL || password !== DEMO_PASSWORD) throw new ApiError('invalid_credentials', 400);
  session = true;
}
export async function signOut() {
  session = false;
}

/** Start the sample data over (button in the demo banner). */
function resetDemo() {
  rows = sampleRows();
  saveRows();
  location.reload();
}

/* ---------- demo banner on every page ---------- */

const banner = el('aside', { class: 'demo-banner', 'aria-label': 'Demo preview' },
  el('p', { class: 'demo-banner__text', text: 'Demo preview: sample data stored only in this browser, nothing is sent. Staff login: owner@demo.com / demo1234' }),
  el('button', { class: 'button button--text button--small', type: 'button', id: 'demo-reset', text: 'Reset demo' }),
);
document.body.prepend(banner);
banner.addEventListener('click', (event) => {
  if (event.target.closest('#demo-reset')) resetDemo();
});
