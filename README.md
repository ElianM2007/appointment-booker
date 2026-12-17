# Northside Studio: appointment booking

A zero-framework website for an independent haircut and color studio, with two
experiences: customers browse the service menu and book a time, and the owner runs
the day from a password-protected workspace built around "What's my next appointment?"

Built for COP2830 Web Development I (Fall 2026) with semantic HTML5, CSS custom
properties and vanilla ES6+ modules. No libraries, no build step. Bookings live in a
[Supabase](https://supabase.com) Postgres database, reached with plain `fetch()`.

**Primera vez: sigue la [guía de configuración](#guía-de-configuración-en-español).** Until the site is
connected to a Supabase project, the pages open but can't load the menu or take bookings.

## Run it

**Windows, one click:** double-click `start.cmd` in File Explorer (VS Code can be closed).
It starts a small local server and opens two browser tabs:

- Home page: <http://127.0.0.1:8000/> (booking is at <http://127.0.0.1:8000/book.html>)
- Owner dashboard: <http://127.0.0.1:8000/owner.html>

Leave the black window open while you use the site; close it or press **Ctrl+C** to stop.
It needs Python 3 (no extra packages). If Python is missing, the window says how to install it.
If port 8000 is busy (usually because the site is already running in another window), it says so
and opens nothing.

**Any system:** `python3 server.py` (add `--no-browser` to skip the tabs, `--verbose` to log requests).

Opening the HTML files directly won't work: ES modules need a server.

## How to use

1. On the booking page, pick a service from the menu (the summary under it shows your choice and the
   next step), choose a date and time, enter your details and confirm.
2. In the staff dashboard (**Owner access**), sign in to see **Appointments**: the next client is
   labelled **Next up**, each row has its action (**Mark as served**, **Undo**, **Cancel appointment**),
   and **Book appointment** opens the booking flow. **Revenue** (second tab) shows money earned from
   served appointments, money expected from active bookings, a monthly chart and a table.
   **Sign out** clears every client detail from the page and memory.

To change prices, services, hours or the name, edit the `services` and `shop` tables in Supabase.
To add a hero photo, see `img/README.md`.

## How it meets the spec

| Spec item | Where |
| --- | --- |
| Semantic HTML5, no div buttons | `index.html`, `owner.html`: `header`, `nav`, `main`, `section`, `aside`, `figure`, `fieldset`/`legend`, `details`, `dialog`, real `button`s and radio inputs; no `<div>` at all |
| WCAG 2.1 AA | Labels on all inputs, linked error summary + inline errors, live regions, skip link, focus moved to each stage heading, visible focus ring, 44px targets, measured AA contrast, selected states shown with check marks and text, reduced motion |
| `:root` tokens, Grid, Flexbox | `css/style.css` (tokens, shared by both pages), `css/components.css` (Grid for hero, menu rows, slots, agenda; Flexbox for rows) |
| Strict mode, ES6+, event delegation | ES modules + `'use strict'`; one `click` listener on `body` per page, one `change`/`input`/`submit` on the form, `data-action` buttons |
| Reactive DOM state | `state` object + `render()` in `js/book.js` and `js/owner.js`; the dashboard picks up new bookings every minute |
| Fetch API | `js/api.js` makes every request; loading, failure and **Try again** states in `js/book.js` |
| Secure data storage | Nothing is stored in the browser. Contact details live in Postgres behind Row Level Security and least-privilege grants (`supabase/migrations/`). The course version with Web Crypto + localStorage is commit `e91e275` |
| No `innerHTML`/`eval`, `textContent` only | `js/dom.js`; Trusted Types in the CSP make HTML sinks throw |
| Strict CSP | Same meta tag on both pages (see `docs/AUDIT-AND-TESTS.md` for header notes) |
| Red-team audit | `docs/AUDIT-AND-TESTS.md` |
| CLAUDE.md constitution | `CLAUDE.md` |

## Known limits

- One barber: the database never allows two overlapping appointments. More chairs need a `barber_id`.
- No emails or texts are sent; the confirmation says so.
- Refreshing the dashboard signs the owner out (the session is kept in memory only, on purpose).
- Anyone can send bookings with made-up emails. The database limits each email to 3 open bookings;
  [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) is the recommended next step.
- `js/validate.js` helps the customer, but the rules that count are in `book_appointment()` (SQL).

## Guía de configuración en español

Todo cabe en los planes gratis de Supabase y Cloudflare. Hazlo en este orden.

### 1. Crear el proyecto en Supabase

1. Entra en <https://supabase.com/dashboard> y crea un proyecto (**New project**), en la región más
   cercana a la barbería. Guarda la contraseña de la base de datos: la usarás en el paso 7.
2. Abre **SQL Editor**, pega todo el contenido de
   [`supabase/migrations/20261217000000_booking_schema.sql`](supabase/migrations/20261217000000_booking_schema.sql)
   y pulsa **Run**.
3. Haz lo mismo con [`supabase/seed.sql`](supabase/seed.sql). Antes revisa la zona horaria
   (`America/New_York`), los horarios y los precios.

### 2. Crear el usuario del dueño

1. En **Authentication > Users > Add user**, crea el usuario con su correo y una contraseña larga.
2. En **SQL Editor**, ejecuta [`supabase/add-owner.sql`](supabase/add-owner.sql) con ese mismo correo en
   lugar de `OWNER_EMAIL_HERE`. Debe devolver una fila.
3. En la configuración de **Authentication**, desactiva el registro de usuarios nuevos (*Allow new users to
   sign up*). Aunque alguien se registre, no vería las citas, pero así queda cerrado.

### 3. Conectar el sitio

En **Project Settings > API Keys** copia la **publishable key** (`sb_publishable_...`) y la URL del proyecto.
Desde la carpeta del proyecto:

```powershell
py -3 configure.py https://TU-PROYECTO.supabase.co sb_publishable_TU_CLAVE
```

Nunca uses ni compartas la clave `sb_secret_...` o `service_role`: da acceso total. El script la rechaza.

### 4. Probar en tu computadora

Abre `start.cmd` y comprueba:

- [ ] Inicio y la página de reservas muestran los servicios y precios.
- [ ] Puedes reservar una cita, y esa hora desaparece para el siguiente cliente.
- [ ] Con dos pestañas en la misma hora, la segunda recibe "that time was just taken".
- [ ] El dueño entra en **Owner access**, ve la cita, la marca como atendida, lo deshace y la cancela.
- [ ] Al cancelar, la hora vuelve a estar libre.

### 5. Guardar los cambios y pasarlos a `main`

Haz commit y push de lo que cambió `configure.py` y une la rama con `main` cuando todo funcione.

### 6. Publicar en Cloudflare Pages

1. En <https://dash.cloudflare.com>, ve a **Workers & Pages**, crea un proyecto de **Pages** y conéctalo con
   este repositorio de GitHub.
2. Usa estos valores: rama de producción `main`, *framework preset* **None**, y además:
   - **Build command:** `mkdir -p public && cp -r *.html _headers css js img public/`
   - **Build output directory:** `public`

   Ese comando solo copia los archivos del sitio, para no publicar documentos internos.
3. Abre la dirección `.pages.dev` y repite las pruebas del paso 4. Cada push a `main` publica de nuevo.

### 7. Respaldo semanal y ping diario

Están en `.github/workflows/` y solo se ejecutan cuando están en `main`.

- **Ping diario:** no necesita nada más. Supabase pausa los proyectos gratis con poca actividad durante una
  semana; una lectura diaria debería evitarlo, aunque Supabase no lo garantiza.
- **Respaldo semanal:** en GitHub, **Settings > Secrets and variables > Actions**, crea dos secretos:
  - `SUPABASE_DB_URL`: en Supabase, botón **Connect**, la cadena **Session pooler** con la contraseña de la
    base de datos (la conexión directa no funciona desde GitHub).
  - `BACKUP_PASSPHRASE`: una frase larga. Guárdala también fuera de GitHub: sin ella no se puede abrir.

  Después ve a **Actions > Weekly encrypted backup > Run workflow** para probarlo. Para abrir un respaldo:
  `gpg --output backup.sql --decrypt backup.sql.gpg`. Incluye las citas, los servicios y los ajustes, pero
  no los usuarios: después de restaurar hay que repetir el paso 2.

### Antes de usarlo con clientes reales

- Cambia el nombre, los horarios, los precios y las fotos por los de la barbería.
- Añade un aviso de privacidad: el sitio guarda nombres, correos y teléfonos.
- Añade Cloudflare Turnstile contra reservas falsas.
