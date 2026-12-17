# Audit and test log: Northside Studio redesign

> **Note (2026-12-17):** this log describes the course version (localStorage + Web Crypto, commit
> `e91e275`). The Supabase version replaces that storage; its access rules are in `supabase/migrations/`.

Date: 2026-11-27. Browser: Chromium (Claude desktop app browser pane).
Served with a local static server on test-only origins (`http://127.0.0.1:8765`, and
`:8766` for the failure test), so test bookings never touched anyone's real saved data.
Test owner passcode on the test origin: `northside-test`. All test data was erased afterwards.
Screenshots are in [`screenshots/`](screenshots/).

## 1. AI-assisted red-team audit (spec section 4.0)

Scope: every file in `js/`, both HTML pages, and the stored data shape. Method: a static scan
for unsafe sinks and inline code, a line-by-line review of each place user text reaches the DOM
or storage, then live attacks in the browser.

### Static scan

| Check | Result |
| --- | --- |
| `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval`, `new Function`, string timers in `js/` | **None** (only a comment in `dom.js` mentions `innerHTML`) |
| `style=""`, `<style>`, `on*=""`, inline `<script>` in HTML | **None** |
| `element.style` / `setAttribute('style')` in JS | **None** |
| CSP meta tag identical on both pages | **Yes** (one unique line) |
| User data in `href`/`src` | **None** (contact details are shown as text, not `mailto:` links) |

### Live attacks

| Attack | Observed result |
| --- | --- |
| Booked with name `<img src=x onerror=alert(1)> Test Client` and note `<script>alert(2)</script> first visit` | Shown as literal text on the confirmation and in the owner agenda. `document.querySelectorAll('img').length` stayed `0`, no script ran. |
| `element.innerHTML = …` and `insertAdjacentHTML(…)` from the console | **Blocked**: "This document requires 'TrustedHTML' assignment" (CSP `require-trusted-types-for 'script'`) |
| `setTimeout('window.__x = 1')` (string code) | **Blocked**: "requires 'TrustedScript' assignment"; `__x` stayed `0` |
| Creating an inline `<script>` and setting its text | **Blocked** by Trusted Types |
| Form bypass: submit with empty name, bad email, letters as phone | Rejected by `validate.js` with linked error summary + inline errors, focus moved to the summary |
| Form bypass: a time not offered (closed day, taken slot) | `validateSelection` rejects it; `addBooking` re-checks overlaps right before writing |
| Plaintext leakage: searched all of `localStorage` for the test name, email, phone and note | **Not found**. Only `id, serviceId, date, start, end, createdAt` and the `sealed` ciphertext are stored |
| Locked view: searched the whole DOM text (including hidden elements) after Lock | **No customer names, emails or notes**; agenda container had 0 children |

### Findings fixed in this pass

1. **Customer name left in the hidden cancel dialog after Lock** (`owner.js`). The dialog's text kept
   "Haircut for <name> …". Fix: `lock()` and `onDialogClose()` now clear it.
2. **Bidirectional override characters accepted** (`validate.js`). U+202E etc. can make a name display
   differently in the owner view. Fix: added U+202A–202E and U+2066–2069 to the blocked set.
3. **Email allowed markup characters** (`validate.js`). Harmless with `textContent`, but no real address
   needs `< > " ' \``. Fix: rejected them.
4. **Stored booking times were unbounded** (`store.js`). A tampered record could claim minute 99999.
   Fix: `isBooking` requires `0 ≤ start < end ≤ 1440`.
5. **Last confirmation stayed on screen after "Book another"** (`book.js`). On a shared device the next
   customer could see the previous name. Fix: `resetBooking()` clears it. The form is also reset as soon
   as a booking is saved, so plaintext details leave the inputs immediately.

Also fixed during testing (accessibility, not security): choosing a time with the arrow keys redrew the
time list and dropped keyboard focus to `<body>`. Now a time choice updates only the stage and summaries;
re-tested: focus stays on the chosen radio.

### Known limits (be ready to discuss)

- Everything lives in one browser. A real studio needs a server so customers and owner share data.
- Anyone with the device can delete or add bookings (they can't read existing customer details).
- Date, time and service are plain text on purpose (needed to show availability).
- The 5-try unlock lockout is client-side; the real protection is PBKDF2 (600,000 rounds).
- A CSP in a `<meta>` tag can't set `frame-ancestors`; see section 3.

## 2. Functional test log

| Scenario | Steps | Observed |
| --- | --- | --- |
| Complete booking | "Book haircut" in the menu → Mon Nov 30 → 10:30 AM (arrow keys) → details → Confirm | Stage 2 opened with Haircut already selected; confirmation showed reference, service, date, time, duration, total, name; focus on "You're booked" |
| Persists after refresh | Reloaded the page, chose Color on Nov 30 | 10:30 haircut still blocks times |
| 90-min Color overlap | Color on Nov 30 with a haircut at 10:30–11:00 | Offered 9:00 (ends 10:30, touching is allowed), **not** 9:30, 10:00, 10:30; offered again from 11:00 to 3:30 (ends 5:00 close) |
| Service switch clears invalid time | Haircut 4:30 PM → switch to Color | Time cleared, notice "Your earlier time, 4:30 PM, isn't open for color…", step 3 disabled |
| Service switch keeps a valid time | Haircut 11:00 → Color | Kept 11:00 AM – 12:30 PM |
| Back navigation | Filled details → stepper "Date & time" → back to step 3 | Name/email still filled, chosen time still checked, focus on each stage heading |
| Closed day | Sunday Nov 29 | "We're closed on Sundays…" + button "Show Monday, November 30" which jumps and focuses the first open time |
| Fully booked day | Sample bookings filling Sat Dec 5, 9:00–2:00 | "Saturday, December 5 is fully booked for haircut…" + "Show Monday, December 7" |
| Past hours today | Opened late in the day | "There are no more open times today…" + next open day button |
| Continue without a time | Step 2 → Continue | "Choose one of the available times." shown and announced, focus to the date/time controls |
| Invalid details | Empty name, `not-an-email`, phone `abc` | Three linked errors, `aria-invalid="true"`, focus on the error summary |
| Failed catalog load | `:8766` returns HTTP 500 for `data/services.json` | Menu: "Sorry, we couldn't load the service menu…"; booking: "needs the service menu", **Try again** button; no empty hours box or broken layout |
| Owner unlock | Unlock with passcode | Next appointment (9:00 AM, Mon Nov 30, name, Color · 1 hr 30 min), Today 0 / Upcoming 8 / $475.00, agenda grouped by day and ordered by time |
| Find the booking | Agenda | Test booking listed at 10:30 AM with name, email, phone, note (as text) |
| Empty: filter "Today" | Show → Today | "Nothing booked for today", "You have 8 upcoming appointments on later days.", **View upcoming appointments** → switches filter and focuses it |
| Empty: no bookings at all | Fresh owner setup | "No appointments yet" + "Open the booking site" |
| Cancel (keyboard) | Focus Cancel → Enter → Tab → Enter | Dialog named the booking; after confirm: 7 bookings, Upcoming 7, revenue $455.00, status "Booking cancelled.", focus on the filter |
| Lock | Lock button | Unlock panel, status "Locked. Customer details have been cleared…", focus on passcode, no customer text anywhere in the DOM |

### Responsive and keyboard

| Viewport | Horizontal overflow | Notes |
| --- | --- | --- |
| 375 × 812 | None (`scrollWidth` = 375; no element past the right edge) | Header CTA reads "Book" (full name kept for screen readers); summary becomes an expandable `<details>`; agenda rows stack |
| 768 × 1024 | None | Service menu in aligned columns |
| 1440 × 900 | None | Content width 1152px; stage left, sticky summary right |

Keyboard: Tab order follows the page; time choices are a native radio group (arrow keys);
Enter on "Continue" moves focus to the next stage heading; the date input's own month/day/year
segments take Tab stops (native Chrome behavior). Focus ring is a 3px ink outline (16:1 on ivory).

### Contrast (computed with the WCAG formula)

Ink on ivory 16.0:1 · muted text 7.0:1 · burgundy text 9.2:1 · white on burgundy 10.2:1 ·
danger text 7.3:1 · hero text on burgundy 9.3:1 · control borders 3.6:1 (≥ 3:1). All pass AA.

## 3. CSP verification and hosting limitation

- Both pages carry the same meta CSP: `default-src 'none'; script-src 'self'; style-src 'self';
  img-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none';
  require-trusted-types-for 'script'; trusted-types 'none'`.
- Enforcement was verified in the browser (section 1). No CSP violations were logged during normal use.
- **Response headers:** `curl -I` against the local Python server shows only `Server`, `Date`,
  `Content-type`, `Content-Length`, `Last-Modified` (and the test server's `Cache-Control`).
  There is **no CSP header**, because a static dev server doesn't send one. When hosted, send the same
  policy as an HTTP header and add `frame-ancestors 'none'` (a meta tag cannot set it), e.g. a
  `_headers` file on Netlify/Cloudflare Pages or `add_header` in nginx.

## 4. Update 2026-11-29: revenue panel and "Mark as served"

What was added: `js/revenue.js` (pure revenue math + SVG chart), a `servedAt` field on bookings
(`store.js` shape-checks it and `setServed()` writes it), and a revenue panel on the left of the owner
workspace (below the agenda on phones).

Tested on the test origin with 18 encrypted sample bookings (August–December, 13 served):

| Check | Observed |
| --- | --- |
| Monthly totals | Aug $145, Sep $240, Oct $90, Nov $215 earned + $90 booked, Dec $115 booked; all match a hand calculation from `services.json` prices |
| Headline numbers | Earned this month $215.00, all time $690.00, 13 served, average $53.08 (690 / 13) |
| Mark as served (keyboard) | Enter on "Mark as served" → "✓ Served" badge + Undo, focus moved to Undo, status "Haircut at 11:00 AM marked as served.", this month $250.00, unmarked count 2 → 1 |
| Undo | Back to $215.00, 13 served, focus back on "Mark as served" |
| Future appointments | No "Mark as served" button (only Cancel) |
| Unmarked nudge | "2 finished appointments aren't marked as served yet…" → **Review past appointments** switches the filter to Past and focuses it |
| Chart accessibility | SVG has `role="img"` with `<title>` + `<desc>` ("Best month: September with $240 earned…"); earned bars are solid, booked bars dashed outlines (not color alone); the same numbers are in a real `<table>` |
| Layout | 1280px: revenue panel left (320px), schedule right; 375px: revenue after the agenda, no horizontal overflow |
| Lock | Dashboard hidden, no customer text in the DOM |
| Booking page with `servedAt` records | Reads all 18 bookings, overlap rules unchanged, no console errors |
| Static scan | Still no unsafe sinks, inline styles/handlers or `<div>` |

Security notes: `servedAt` is plain text (a timestamp, not personal data). A tampered non-date value is
rejected by `isBooking`. The chart uses `textContent` for every label.

## 5. Update 2026-11-30: one-click Windows launcher

`start.cmd` finds Python 3 (`py -3`, then `python`) and runs `server.py`, which binds
127.0.0.1:8000, prints both URLs, then opens `http://127.0.0.1:8000/` and
`http://127.0.0.1:8000/owner.html` in the default browser.

Checks actually run:

| Check | How | Observed |
| --- | --- | --- |
| Double-click launch | `Start-Process start.cmd` (Windows shell, same as Explorer double-click), started from `C:\` | Server listening on 127.0.0.1:8000 |
| Both tabs open and load | Relaunched with `start.cmd --verbose` | Default browser (Firefox) requested `/` and `/owner.html`, every CSS/JS module and both data files, all 200 |
| Startup message | Captured output | Both URLs and "Press Ctrl+C to stop the server." |
| Path with spaces / any folder | Run from `C:\` against `C:\Project for Web Dev\start.cmd` | Works |
| Python fallback | `PATH` without `py.exe` | Used `python` |
| No Python | `PATH` with neither | Install message, window waits for a key, exit code 1 |
| Port busy | Ran `start.cmd` while the server was already up | Clear message, "No browser tabs were opened", exit code 2, window waits |
| Allowlist / no listings | `curl` | App files 200 with correct types; `/css/`, `/js/`, `/data/` (directories), `/sm_da/alldb.db`, `/.git/config`, `/server.py`, `/start.cmd`, docs, README, CLAUDE.md all 404; raw `..` and encoded traversal 404; POST 405 |
| Headers | `curl -I` | CSP (copied from the page's meta tag) + `frame-ancestors 'none'`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, `text/javascript` for modules |
| Booking → owner | Two tabs on 127.0.0.1:8000 (built-in browser): owner setup + Lock, booked Haircut Tue Dec 1 10:00 in the client tab, unlocked in the owner tab | Booking in the agenda and as next appointment **without refreshing** the owner tab |
| Live update | Owner unlocked, second booking in the client tab | Owner agenda and totals updated without a refresh |
| Stop and relaunch | Stopped server, ran `start.cmd` again, reloaded owner tab | Same two URLs printed; both bookings still saved; owner view locked again (key is memory-only, as designed) |

Not tested: pressing Ctrl+C by hand in the console window (the server was stopped by ending the
process). On Ctrl+C, Windows may also ask "Terminate batch job (Y/N)?"; either answer closes it.
Test bookings were made in the built-in browser and erased; nothing was written to the
default browser's storage.

## 6. Update 2026-11-30: staff dashboard redesign (professor feedback)

Feedback: Revenue and Next Appointment looked more important than the list; calls to action were unclear;
the identity should feel like a barbershop. Changes: two staff views (Appointments default, Revenue),
"Next up" label on one row, one filled "Book appointment" button, row actions with specific verbs,
barbershop tokens (ink `#12190F`, forest green `#334A30`, deep red `#93130F`, warm ivory).

Bug fixed: "Upcoming" used `date >= today`, so served appointments stayed in it. It now uses
`isActiveBooking` (not served and not over), shared with "Next up" and "Upcoming revenue".

Tested in the built-in browser on `http://127.0.0.1:8000` (server started with `start.cmd --no-browser`),
with 10 encrypted sample bookings plus one made through the booking flow. Test data erased afterwards.

| Check | Observed |
| --- | --- |
| Empty schedule | "No appointments yet" + "Book appointment" link (only next step offered) |
| Upcoming filter | Excluded the served booking (Ana, 10:00) and the finished-unmarked one (Bo, 3:00 PM); showed 2 tonight + 3 later |
| Today filter | All 4 of today's bookings, with "✓ Served" / "Finished · not marked" statuses |
| Past filter | Earlier days newest first; no "Next up" label |
| Next up | Exactly one row (earliest active booking, 8:30 PM) in Upcoming and Today |
| First row visible (1440×900) | First appointment's action button ends at 386 px, no scrolling |
| Book appointment | Opened `index.html#book` at the Service step (new tab in a normal browser; the test pane opens it in the same tab); booked Haircut Tue Dec 1 10:30; it appeared in Upcoming (5 → 6) |
| Mark as served (keyboard, Enter) | Row left Upcoming (6 → 5), Next up moved to the next client, focus moved to the filter, announcement says where it went; under Today the row shows "✓ Served" + "Undo" and no Next up |
| Revenue after serving | Earned $160 → $195, expected $310 → $275, served 3 → 4, average $53.33 → $48.75 (hand-checked) |
| Undo | Row back to "Mark as served" (focused), Next up back on that row, Revenue back to $160 / $310 |
| Cancel appointment | Dialog "Cancel this appointment?" with "Keep appointment" focused; Keep changed nothing; confirming deleted it (11 → 10), Next up moved, expected $310 → $275, dialog text cleared |
| Keyboard | Tab order: skip link, wordmark, Appointments [current], Revenue, Book appointment, filter group (one stop, arrow keys switch), row actions in reading order; Enter on Revenue focuses its heading; browser Back returns to Appointments |
| Lock | No client text in the DOM, staff nav hidden, typing `#revenue` while locked still shows only the unlock form |
| 375 px | No horizontal overflow; reading order time → Next up → name → service → contact → note → actions; long name and long email wrap; filter labels not clipped (fixed during testing) |
| 768 px | Three-column rows (time / details / actions) after fixing a cramped four-column layout |
| Revenue chart | Drawn at its real width (fixed oversized labels found during testing): 13 px labels at 375 px and 1440 px |
| Storefront with new tokens | 1440 and 375 px checked; fixed a 17 px header overflow at 375 px caused by the wider wordmark |
| Contrast | 24 real foreground/background pairs pass AA (lowest: sage on hover fill 4.99:1; borders 3.6:1) |
| Static scan | No unsafe sinks, inline styles/handlers or `<div>`; CSP identical on both pages |

Not run: real screen readers, Firefox/Safari, a 768 px screenshot of Revenue (only overflow-checked),
and opening "Book appointment" as a true new tab (the test pane opens links in the same tab).

## 7. Update 2026-11-30: structural redesign (service menu + appointment book)

Goal: a visibly different layout, not just new colors. Before/after screenshots (color and grayscale)
are in `screenshots/before/` and `screenshots/after/`, all captured at 1280x800 and 375x812 from the
app started with `start.cmd --no-browser`, in a throwaway headless Edge profile driven over the
DevTools protocol (so no real browser data was touched).

Structural changes:
- Client: one-third dark brand panel with a bold condensed sign wordmark (compact masthead on phones);
  two-thirds booking workspace. The 2x2 service cards became one service menu of full-width radio rows
  (name + description left, duration + aligned price right, thin rules, check mark + tint + green bar
  when chosen). The full-width stepper became a compact progress indicator; the tall summary sidebar
  became an inline summary under the choices that shows the real choice and the next action
  ("Beard trim · 30 min · $20.00" + "Choose date & time"). The separate hero and menu sections are gone.
- Owner: dark navigation rail (Northside Studio, Appointments, Revenue, View booking site, Lock),
  a compact top bar on phones. The schedule header carries the big date and the one "Book appointment".
  Rows are time | client and service (email secondary) | status and actions, with a ruled time column
  and a small "Next up" marker. Empty filters show one line ("No appointments for today.") with no
  dashed box and no second booking button; only "All" says "No appointments yet."

Checks run:

| Check | Observed |
| --- | --- |
| Grayscale compare | Old client: header + 2x2 cards + right sidebar; new: dark left panel + full-width menu rows + inline summary. Old owner: top bar + heading; new: dark left rail + large date + time-column agenda |
| Keyboard, client | Space selects the focused service, ArrowDown moves to the next (Beard trim) and the summary follows; progress steps and summary buttons work; focus moves to each stage heading |
| Summary text | Before: "Pick a service from the menu to see open times." After choice: "Haircut · 30 min · $35.00" + "Choose date & time"; stage 2 adds the date and time + "Add your details" / "Change service"; stage 3 shows "Confirm booking" / "Change time" |
| Back navigation | Back to Service via the progress indicator, switching Color to Haircut kept the 9:00 AM time (still valid) |
| Invalid data | Empty name + bad email: linked error summary focused |
| Complete booking | Confirmed (receipt shown, focus on the heading); 1 booking stored; no plaintext name/email in localStorage |
| Reaches owner | After unlock the agenda shows "9:00 AM, Flow Test Client, Haircut · 30 min" with the Next up marker |
| Empty states | Today: "No appointments for today." + "Show upcoming (1)"; Past: "No past appointments."; fresh shop (All): "No appointments yet." |
| Overflow | scrollWidth = viewport for client, owner and revenue at 375, 768 and 1280 |
| Owner keyboard | Tab order: Book appointment, filter group, row actions; Enter on Revenue opens it and focuses its heading |
| Lock | No client text left, staff nav hidden, focus on passcode |
| CSP | insertAdjacentHTML still blocked by Trusted Types; static scan: no unsafe sinks, inline styles/handlers or div |
| Launcher | Server started through start.cmd; both views load from 127.0.0.1:8000; every referenced file is in server.py's allowlist |

Fixed during testing: the desktop wordmark overflowed the panel (now sized with container units,
20% of the panel width); the phone staff bar wrapped to three rows (now one row + tabs); the rail's
"View booking site" lost its spaces inside a flex container.

Not run: real screen readers, Firefox/Safari, a fresh double-click of start.cmd (launcher and
server code unchanged since the earlier launcher test), and a photo in the brand panel (none supplied).

## 8. Update 2026-12-01: "The Barber Club" restyle (style only)

Elian kept the layout, calls to action and behavior, and asked for the visual style of the attached
02-barber-club reference. Only `css/style.css` (tokens), `css/components.css` and one decorative image
in `index.html` changed; no JavaScript changed. Screenshots: `screenshots/barber-club/`.

Style mapped from the reference: warm paper `#F3F0E7`, charcoal ink `#242922`, brick red `#A93625`
primary buttons and eyebrows, square corners, Impact uppercase headings, bold letter-spaced labels,
charcoal + gold dark blocks, thick red rules, ink-outlined secondary buttons, and the reference's
barber-chair illustration (`img/barber-chair.svg`, plain SVG shown via `<img>`, checked for scripts
and external references: none) in the desktop brand panel.

Contrast (WCAG formula) for 27 real pairs, all AA: ink on paper 13.0:1, muted 5.7:1 (5.1:1 on the
sunk fill), red text on paper 5.7:1, cream on red button 6.1:1, gold on charcoal 8.7:1, danger 7.6:1,
served green on its tint 7.1:1, control borders 3.4:1.

Checks rerun (same scripts as section 7, throwaway headless Edge profile, server from `start.cmd`):
keyboard menu selection (Space/arrows), summary text and buttons at every stage, back navigation keeping
a valid time, invalid data, complete booking with no plaintext stored, booking reaching the owner agenda
with Next up, filter-specific empty states, no horizontal overflow at 375/768/1280 for client, owner and
revenue, owner tab order, Revenue via keyboard, Lock clearing client text, Trusted Types still blocking
HTML sinks. All passed with the same results as before the restyle.

Fixed during testing: the barber-chair art was cropped (now shown whole), and "10:00 AM" wrapped in
the wider Impact time column (column widened).

## 9. Update 2026-12-01: masthead, centred column and owner headings (local, not pushed)

Changes: compact horizontal masthead (cropped barber-chair emblem, wordmark, today's hours, native
`<details>` "View hours"); Owner access moved to the footer; booking flow in one centred ~850px column;
visible booking eyebrow removed (the h1 stays for screen readers); smaller stage heading and tighter
menu rows; selected service = sage background + dark check; primary action "See available times".
Owner: heading follows the active filter, each day group is headed by its real date (with Today /
Tomorrow), and Next up (charcoal + gold tag), Book appointment (red filled button) and Cancel
appointment (red ✕ text link) have distinct roles. Mark-as-served rules unchanged.

Checks run (throwaway headless Edge profile, server from `start.cmd`):

| Check | Observed |
| --- | --- |
| 1366x768, service selected | All four rows end at 500px, summary 516-589px: everything visible, no scroll |
| 390x844, service selected | Last row ends at 612px, summary 628-737px: nothing covered, no horizontal overflow |
| Primary action label | "See available times" |
| Today's hours / View hours | "Open today · 9:00 AM – 5:00 PM"; disclosure opens with 5 grouped rows |
| Back navigation | Filled details, went back to Service, came forward: service, time, name, email and note all kept |
| Complete booking, desktop | Haircut, Wed Dec 2, 9:00 AM confirmed |
| Complete booking, mobile | Beard trim, Wed Dec 2, 9:30 AM confirmed |
| Owner Upcoming | Heading "Upcoming appointments", group "Wednesday, December 2 · Tomorrow" (not today), both bookings, Next up on 9:00 AM |
| Heading per filter | "Today's appointments" (empty line shown), "Past appointments", "All appointments" |
| Roles | Next up charcoal rgb(37,42,39); Book appointment red rgb(169,54,37); Cancel appointment text in rgb(143,36,23) with no background |
| Lock / CSP | No client text after Lock; Trusted Types still blocks HTML sinks |

## 10. Update 2026-12-01: three pages (Home, Booking, Owner) and motion (local, not pushed)

Home (`index.html`) is new; the booking flow moved to `book.html` unchanged in behavior; the owner
"Book appointment" opens `book.html`; `server.py` allowlists `book.html` and still opens Home + Owner.
Home reads services and hours from the same JSON as booking (`js/home.js`, shared `js/hours.js`).
`book.html?service=<id>` preselects a service only if the id exists in services.json.

Checks run (throwaway headless Edge profile, server from `start.cmd`):

| Check | Observed |
| --- | --- |
| Home | Title, h1 "Northside Studio", wordmark reveal animation, 4 service links to `book.html?service=...`, "Open today · 9:00 AM – 5:00 PM", 5 grouped hours rows, no overflow at 1366 and 390 |
| Home -> Book an appointment | `/book.html`, service step, nothing preselected, instruction shown |
| Home -> Color (keyboard Enter) | `/book.html?service=color`, Color checked, summary "Color · 1 hr 30 min · $90.00", button "See available times"; switching to Haircut works |
| Summary divider | 1px border in the control-line color (no thick red rule) |
| Keyboard focus | Tab/Shift+Tab back into the menu: 3px solid ring on the chosen row |
| Booking, desktop | Stored count 0 -> 1, then card: "Wednesday, December 2 · 9:00 AM – 9:30 AM", "Haircut · 30 min · $35.00", stamp animation played, focus on the card heading |
| Booking, mobile 390x844 | Last menu row ends 612px, summary 628-733px; stored 1 -> 2, card "Beard trim · 30 min · $20.00" |
| Owner Upcoming | Heading "Upcoming appointments"; groups "Tuesday, December 1 · Today" and "Wednesday, December 2 · Tomorrow"; next client's time 28.8px vs 24px; cancel link muted until hover |
| Status change + Undo | Marking tonight's demo booking served in Upcoming: row leaves, Undo bar appears with focus on Undo; Undo restores the row with the one-time status animation and focuses "Mark as served" |
| Filter indicator | Label background/color transition 0.2s |
| Cancel confirmation | Dialog "Cancel this appointment?" with a filled red "Cancel appointment"; "Keep appointment" closes it without changes |
| Reduced motion | Home reveal and step animation report `none`, transitions 0s; content still visible and the preselect still works |
| Bad link | `book.html?service=<img src=x>`: ignored, nothing preselected, no injected element |
| Security | Trusted Types still block HTML sinks; no unsafe sinks, inline code or `<div>`; CSP identical on all three pages; `server.py` still 404 |

Missing photo assets (not invented): one editorial barbershop photograph for the Home hero (it shows
the barber-chair illustration from the style reference until then) and 2-3 studio photos for an
optional studio section (omitted). No verified address exists, so none is shown.

## 11. Update 2026-12-02: editorial "barber magazine" pass (local, not pushed)

Art direction only; booking logic, staff controls and storage unchanged.
- Photography: six stock photos from Pexels (Pexels License: free use, no attribution required),
  stored in `img/` at web sizes (about 1.1 MB total), listed with sources in `img/PHOTO-CREDITS.md`.
  They are stock images, not the studio's own; the Home studio note says so.
- Home: asymmetric cover (portrait bleeding to the right edge, "Haircuts, beard trims & color", CTA),
  "The Lookbook" with three looks (Haircut, Beard trim, Color) each linking to its preselected booking,
  and a dark studio spread with photo, hours and the full four-service menu.
- Booking: the chosen look's photo beside the list on desktop (same photo as its Lookbook card),
  a thumbnail inside the chosen row on phones; appointment card with a perforated day stub, big date
  and time, a copyable reference (Clipboard API, with a select-to-copy fallback) and the chair stamp.
- Owner: calendar-style day tile on each date group, tabular-numeral times, slim striped side marker
  for the next appointment.
- Motif: one diagonal stripe pattern from the barber pole, on photo corners, the current booking step
  and the next-appointment marker.

Checks run (throwaway headless Edge profile, server from `start.cmd`):

| Check | Observed |
| --- | --- |
| Images | No broken images on Home; all six photos served (200) |
| Home desktop 1366x768 | "Book an appointment" visible above the fold; 3 looks (Haircut, Beard trim, Color) link to `book.html?service=haircut / beard-trim / color`; full menu lists all 4 services |
| Home mobile 390x844 | CTA visible on first screen; cover cropped to 358x448 (4:5); no horizontal overflow |
| Look -> booking (keyboard Enter on "Book color") | `book.html?service=color`, Color checked, photo beside the list = `img/look-color.jpg` (same as its Lookbook card), caption "Color" |
| Change before booking | Switched to Haircut: radio, summary and photo (`img/look-haircut.jpg`, fade-in) all follow |
| Keyboard focus | 3px solid ring on the chosen row |
| Booking desktop | Stored 0 -> 1, then card: "2 Dec", "Wednesday, December 2", "9:00 AM – 9:30 AM", "Haircut · 30 min · $35.00", stamp animation; Copy -> "Copied" |
| Booking mobile | Beard trim from `?service=beard-trim`: thumbnail only in the chosen row, side photo hidden, no overflow; stored 1 -> 2, card shown |
| Owner | Three date groups with calendar tiles (1 Tue Dec, 2 Wed Dec, 4 Fri Dec); times use tabular numerals on one line; next appointment has the striped side marker; no overflow at 1366 or 390 |
| Reduced motion | Photo swap, cover title and row transitions report `none` / 0s; the preselect still works |
| Security | Trusted Types still block HTML sinks; no unsafe sinks, inline code or `<div>`; CSP identical on all three pages |

Fixed during testing: the desktop cover pushed the CTA below the fold (now a fixed-height spread);
photo `height` attributes overrode the CSS crops (now `height: auto`); owner times wrapped; the
mobile thumbnail misaligned the row.

## 12. Not verified

- Real screen readers (NVDA, VoiceOver). Structure, labels and live regions were checked in the
  accessibility tree, not by listening.
- Firefox and Safari. Only Chromium was used.
- axe-core was not re-run on the redesign (no extra tools were installed).
- The 30-second unlock lockout and cross-tab live updates were not re-tested (code unchanged).
- A supplied hero photo (none exists yet; see `img/README.md`).
