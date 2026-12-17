/**
 * store.js: every read and write of bookings, so the pages never build a URL themselves.
 * Rows from the server are shape-checked and renamed here (start_minutes -> start).
 *
 * In the app a booking is { id, serviceId, date, start, end, priceCents, servedAt, details }.
 * `date` is the shop's calendar day and start/end are minutes after midnight there; the
 * database converts them to and from exact moments (timestamptz).
 */
'use strict';

import { publicRequest, staffRequest, ApiError } from './api.js';

const PAGE_SIZE = 1000; // Supabase returns at most 1000 rows per request by default
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Database codes that all mean "somebody else has that time". */
const TAKEN_CODES = ['23P01', '23505', 'slot_unavailable'];

export class SlotTakenError extends Error {
  constructor() {
    super('That time is no longer available.');
    this.name = 'SlotTakenError';
  }
}

const isTimeRange = (row) => Boolean(
  row && /^\d{4}-\d{2}-\d{2}$/.test(row.day) &&
  Number.isInteger(row.start_minutes) && Number.isInteger(row.end_minutes) &&
  row.start_minutes < row.end_minutes,
);

const toRange = (row) => ({ date: row.day, start: row.start_minutes, end: row.end_minutes });

function toBooking(row) {
  return {
    ...toRange(row),
    id: row.id,
    serviceId: row.service_id,
    priceCents: row.price_cents,
    servedAt: row.served_at,
    details: { name: row.client_name, email: row.client_email, phone: row.client_phone, note: row.note },
  };
}

const isBookingRow = (row) => isTimeRange(row) && UUID.test(row.id) &&
  typeof row.client_name === 'string' && Number.isInteger(row.price_cents);

/* ---------- visitors ---------- */

/** Times already taken, without any customer data. */
export async function getTakenSlots() {
  const rows = await publicRequest('/rest/v1/rpc/taken_slots', { method: 'POST', body: {} });
  if (!Array.isArray(rows)) throw new ApiError('bad_response');
  return rows.filter(isTimeRange).map(toRange);
}

/** Save a booking and return its id. The database has the final word on whether it is free. */
export async function addBooking({ serviceId, date, start, details }) {
  try {
    return await publicRequest('/rest/v1/rpc/book_appointment', {
      method: 'POST',
      body: {
        p_service_id: serviceId, p_day: date, p_start_minutes: start,
        p_name: details.name, p_email: details.email, p_phone: details.phone, p_note: details.note,
      },
    });
  } catch (error) {
    if (TAKEN_CODES.includes(error.code)) throw new SlotTakenError();
    throw error;
  }
}

/* ---------- staff ---------- */

/** All bookings that aren't cancelled, by date and time. `from` skips earlier days. */
export async function getBookings(from = null) {
  const since = from ? `&day=gte.${from}` : '';
  const bookings = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const rows = await staffRequest(
      `/rest/v1/staff_appointments?select=*&status=neq.cancelled${since}&order=day,start_minutes,id&limit=${PAGE_SIZE}&offset=${offset}`,
    );
    if (!Array.isArray(rows)) throw new ApiError('bad_response');
    bookings.push(...rows.filter(isBookingRow).map(toBooking));
    if (rows.length < PAGE_SIZE) return bookings;
  }
}

async function updateBooking(id, changes) {
  const rows = await staffRequest(`/rest/v1/appointments?id=eq.${encodeURIComponent(id)}&status=neq.cancelled&select=id`, {
    method: 'PATCH', body: changes, headers: { Prefer: 'return=representation' },
  });
  if (rows?.length !== 1) throw new ApiError('not_found'); // e.g. cancelled on another device
}

/** Mark a booking as served or undo it. Returns the new servedAt (null = not served). */
export async function setServed(id, served) {
  const servedAt = served ? new Date().toISOString() : null;
  await updateBooking(id, { status: served ? 'served' : 'booked', served_at: servedAt });
  return servedAt;
}

/** The record stays in the database as "cancelled"; its time opens up again for customers. */
export const cancelBooking = (id) => updateBooking(id, { status: 'cancelled', served_at: null });
