# Northside Studio: appointment booking

A zero-framework website for an independent haircut and color studio, with two
experiences: customers browse the service menu and book a time, and the owner runs
the day from a passcode-protected workspace built around "What's my next appointment?"

Built for COP2830 Web Development I (Fall 2026) with semantic HTML5, CSS custom
properties and vanilla ES6+ modules. No libraries, no build step.

## Run it

**Windows, one click:** double-click `start.cmd` in File Explorer (VS Code can be closed).
It starts a small local server and opens two browser tabs:

- Home page: <http://127.0.0.1:8000/> (booking is at <http://127.0.0.1:8000/book.html>)
- Owner dashboard: <http://127.0.0.1:8000/owner.html>

Leave the black window open while you use the site; close it or press **Ctrl+C** to stop.
It needs Python 3 (no extra packages). If Python is missing, the window says how to install it.
If port 8000 is busy (usually because the site is already running in another window), it says so
and opens nothing. It never switches ports, because bookings are saved per address.

**Any system:** `python3 server.py` (add `--no-browser` to skip the tabs, `--verbose` to log requests).

Always use the `127.0.0.1:8000` addresses above. `localhost:8000` or another port is a different
browser "origin" with its own separate storage, so bookings saved there won't show up here.
Web Crypto needs `localhost`/`127.0.0.1` or HTTPS, so opening the HTML files directly won't work.

## How to use

1. Open **Owner access** (footer) and create a passcode (8+ characters). This makes the encryption keys.
2. On the booking page, pick a service from the menu (the summary under it shows your choice and the
   next step), choose a date and time, enter your details and confirm.
3. In the staff dashboard (**Owner access**), unlock to see **Appointments**: the next client is
   labelled **Next up**, each row has its action (**Mark as served**, **Undo**, **Cancel appointment**),
   and **Book appointment** opens the booking flow. **Revenue** (second tab) shows money earned from
   served appointments, money expected from active bookings, a monthly chart and a table.
   **Lock** clears every decrypted detail from the page and memory.

To rebrand, edit `data/business.json` (name, hours, slot length) and `data/services.json`.
To add a hero photo, see `img/README.md`.

## How it meets the spec

| Spec item | Where |
| --- | --- |
| Semantic HTML5, no div buttons | `index.html`, `owner.html`: `header`, `nav`, `main`, `section`, `aside`, `figure`, `fieldset`/`legend`, `details`, `dialog`, real `button`s and radio inputs; no `<div>` at all |
| WCAG 2.1 AA | Labels on all inputs, linked error summary + inline errors, live regions, skip link, focus moved to each stage heading, visible focus ring, 44px targets, measured AA contrast, selected states shown with check marks and text, reduced motion |
| `:root` tokens, Grid, Flexbox | `css/style.css` (tokens, shared by both pages), `css/components.css` (Grid for hero, menu rows, slots, agenda; Flexbox for rows) |
| Strict mode, ES6+, event delegation | ES modules + `'use strict'`; one `click` listener on `body` per page, one `change`/`input`/`submit` on the form, `data-action` buttons |
| Reactive DOM state | `state` object + `render()` in `js/book.js` and `js/owner.js`; `storage` event keeps tabs in sync |
| Fetch API | `js/config.js` loads `data/*.json` with loading, failure and **Try again** states |
| Secure client storage | Contact details encrypted with Web Crypto (RSA-OAEP + AES-GCM, PBKDF2 600k rounds); only date/time/service are plain |
| No `innerHTML`/`eval`, `textContent` only | `js/dom.js`; Trusted Types in the CSP make HTML sinks throw |
| Strict CSP | Same meta tag on both pages (see `docs/AUDIT-AND-TESTS.md` for header notes) |
| Red-team audit | `docs/AUDIT-AND-TESTS.md` |
| CLAUDE.md constitution | `CLAUDE.md` |

## Known limits

- Everything lives in one browser. A real business needs a server so customers and owner share data.
- No emails or texts are sent; the confirmation says so.
- A CSP in a `<meta>` tag can't set `frame-ancestors`; a real host should send the CSP as an HTTP header.

## Turning it into a product later

The front end is ready to sit on a small API: swap `store.js` for `fetch()` calls to a
backend (bookings table, owner login, email confirmations) and keep the rest. Ideas:
SMS/email reminders, staff calendars, deposits, Google Calendar export.
