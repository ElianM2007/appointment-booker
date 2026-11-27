# Booker: small-business appointment booking

A zero-framework appointment booker for a small local business (barber, salon,
tutor, repair shop). Customers pick a service and an open time; the owner sees
and manages bookings on a passcode-protected dashboard.

Built for COP2830 Web Development I (Fall 2026) with plain HTML5, CSS custom
properties and vanilla ES6+ modules. No libraries, no build step.

## Run it

ES modules and `fetch()` don't work from `file://`, so serve the folder:

```sh
cd booker
python3 -m http.server 8000
# open http://localhost:8000/owner.html first and set a passcode
# then book at http://localhost:8000/
```

(VS Code's "Live Server" extension works too.) Web Crypto needs `localhost` or HTTPS.

## How to use

1. Open **Owner** and create a passcode (8+ characters). This makes the encryption keys.
2. Open **Book**, choose a service, date and time, enter details, confirm.
3. Back on **Owner**, unlock with the passcode to see and cancel bookings.
   Open both pages in two tabs: a new booking appears on the dashboard without a refresh.

To rebrand, edit `data/business.json` (name, hours, slot length) and `data/services.json`.

## How it meets the spec

| Spec item | Where |
| --- | --- |
| Semantic HTML5, no div buttons | `index.html`, `owner.html` use `main`, `section`, `fieldset`, `table`, `dialog`, real `button`s and radio inputs |
| WCAG 2.1 AA | Labels on all inputs, error summary with links + inline errors (`aria-invalid`, `aria-describedby`), live regions, skip link, visible focus, 44px targets, AA contrast in light and dark, reduced motion. Checked with axe-core: 0 violations. |
| `:root` tokens, Grid, Flexbox | `css/style.css` (tokens), `css/components.css` (Grid for services, slots, stats; Flexbox for layout) |
| Strict mode, ES6+ | ES modules (always strict) plus explicit `'use strict'` |
| Event delegation | One `change`/`submit` listener on the booking form; one `click` listener on `main` in the dashboard |
| Reactive DOM state | `state` object + `render()`; `storage` event keeps tabs in sync |
| Fetch API | `js/config.js` loads `data/*.json` |
| Secure client storage | Contact details encrypted with Web Crypto (RSA-OAEP + AES-GCM, PBKDF2 600k rounds); only date/time/service are plain |
| No `innerHTML`/`eval`, `textContent` only | `js/dom.js`; tested by booking with `<img src=x onerror=alert(1)>` as the name |
| Strict CSP | Same meta tag on both pages: `default-src 'none'`, `script-src 'self'`, `style-src 'self'`, `require-trusted-types-for 'script'` |
| CLAUDE.md constitution | `CLAUDE.md` |

## Security notes (for the red-team audit)

- **XSS:** no HTML sinks exist; Trusted Types in the CSP makes `innerHTML` throw even if one is added by mistake.
- **Form bypass:** every submit re-runs `validate.js` and re-checks the slot against stored bookings right before saving.
- **Local data leakage:** names, emails, phones and notes are ciphertext in localStorage. The private key is only ever in memory, non-extractable, and cleared on **Lock**.
- **Known limits (be ready to discuss):**
  - Everything lives in one browser. A real business needs a server so customers and owner share data.
  - Anyone with access to the device can delete or fake bookings (they can't read existing ones).
  - The 5-try lockout is client-side and only slows a casual guesser; the PBKDF2 cost is the real protection.
  - A CSP in a `<meta>` tag can't set `frame-ancestors`; a real host should send the CSP as an HTTP header.

## Turning it into a product later

The front end is ready to sit on a small API: swap `store.js` for `fetch()` calls to a
backend (bookings table, owner login, email confirmations) and keep the rest. Ideas:
SMS/email reminders, staff calendars, deposits, Google Calendar export.
