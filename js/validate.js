/**
 * validate.js: form rules, checked again in JavaScript on submit.
 * HTML attributes (required, maxlength, type=email) help the user, but anyone
 * can remove them in DevTools, so these checks are the real gate.
 */
'use strict';

export const LIMITS = Object.freeze({ name: 80, email: 254, phone: 20, note: 300 });

// No spaces, and no characters that only make sense in markup (< > " ' `).
const EMAIL = /^[^\s@<>"'`]+@[^\s@<>"'`]+\.[^\s@<>"'`]{2,}$/;
const PHONE = /^\+?[\d\s().-]{7,20}$/;
// Control characters (except tab/newline in the note) have no business in a booking.
// Bidirectional overrides (U+202A-202E, U+2066-2069) are blocked too: they can make
// a name display differently from what it really is on the owner's screen.
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/;

/** Trim and normalise the raw form values. */
export function cleanDetails(formData) {
  const get = (key) => String(formData.get(key) ?? '').trim();
  return {
    name: get('name').replace(/\s+/g, ' '),
    email: get('email').toLowerCase(),
    phone: get('phone'),
    note: get('note'),
  };
}

/** @returns {Object<string,string>} field name -> error message (empty object = valid) */
export function validateDetails({ name, email, phone, note }) {
  const errors = {};

  if (name.length < 2) errors.name = 'Enter your name.';
  else if (name.length > LIMITS.name) errors.name = `Use up to ${LIMITS.name} letters for your name.`;
  else if (CONTROL.test(name)) errors.name = 'Your name contains characters we can’t accept.';

  if (!email) errors.email = 'Enter your email address.';
  else if (email.length > LIMITS.email || !EMAIL.test(email)) errors.email = 'Enter an email address like name@example.com.';

  if (phone && (!PHONE.test(phone) || CONTROL.test(phone))) {
    errors.phone = 'Enter a phone number using digits, spaces, dashes or a leading +.';
  }

  if (note.length > LIMITS.note) errors.note = `Keep your note under ${LIMITS.note} characters.`;
  else if (CONTROL.test(note)) errors.note = 'Your note contains characters we can’t accept.';

  return errors;
}

/** Check the service and time the user picked against what is really on offer. */
export function validateSelection({ service, dateISO, start, openSlots }) {
  const errors = {};
  if (!service) errors.service = 'Choose a service.';
  if (!dateISO) errors.date = 'Choose a date.';
  else if (service && !openSlots.some((slot) => slot.start === start)) {
    errors.slot = 'Choose one of the available times.';
  }
  return errors;
}
