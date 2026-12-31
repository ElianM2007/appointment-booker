# Appointment Booker

An open starter for online booking at any business that works by appointment: barbershops, hair
and beauty salons, nail studios, tattoo shops, massage, tutoring, pet grooming, repair shops.
Customers pick a service, a date and a free time and book in under a minute. The owner signs in
to a dashboard that answers "who is next?", marks clients as served and tracks revenue.

The example business is **Northside Studio**, a made-up barbershop. Everything that makes it a
barbershop (name, services, prices, durations, opening hours, photos, colors) is data or design
tokens, so you can turn it into your own business without touching the booking logic.

- **Try it with no setup:** download `appointment-booker-demo.zip` from the
  [latest release](../../releases/latest), unzip it and double-click `start.cmd` (or run
  `python3 server.py`). The demo keeps sample data in your browser. Staff login: `owner@demo.com` / `demo1234`.
- **How it was built, step by step from pseudocode (Spanish):** [docs/COMO-SE-HIZO.md](docs/COMO-SE-HIZO.md)
- **Set it up for a real business (Spanish):** [Guía de configuración](#guía-de-configuración-en-español)

| Booking | Staff dashboard |
| --- | --- |
| ![Booking page with the service menu](docs/screenshots/release/booking.png) | ![Staff dashboard with the appointment book](docs/screenshots/release/dashboard.png) |
| ![Home page](docs/screenshots/release/home.png) | ![Revenue view with the monthly chart](docs/screenshots/release/revenue.png) |

## What it does

**For customers**
- Service menu with durations and prices, and a home page with a lookbook and opening hours.
- Only real free times are offered. A 90-minute service never overlaps the next client.
- If a day is full or closed, one button jumps to the next day with free times.
- Clear errors, a stamped confirmation card and a booking reference. No account needed.

**For the owner**
- Email and password sign-in. Only accounts listed as staff can see client details.
- Appointment book grouped by day, with filters (Today, Upcoming, Past, All) and a single **Next up**.
- Mark as served, undo, cancel (with confirmation). Cancelled times open up again for customers.
- Revenue: earned (served) versus expected (booked), a monthly chart and the same numbers as a table.

**Under the hood**
- The database has the final word: overlapping appointments are impossible, even if two people press
  Confirm in the same second, and booking rules are checked again on the server.
- Times are stored as exact moments and shown in the business's time zone.
- Accessible (WCAG 2.1 AA aims: labels, focus management, 44px targets, reduced motion) and mobile first.

## How it is built

No frameworks, no libraries, no build step: semantic HTML, CSS custom properties and plain
JavaScript modules. The backend is [Supabase](https://supabase.com) (Postgres + Auth) on its free
plan, reached with `fetch()`. The static files can be hosted for free on Cloudflare Pages.

```text
Browser (static files)                         Supabase
index.html  book.html  owner.html              Postgres
   │           │           │                   ├─ shop, services        (anyone can read)
   └── js/config.js, js/store.js ─── js/api.js ┼─ taken_slots()         (free/busy only, no names)
                                    (fetch)    ├─ book_appointment()    (the only way to book)
                                               ├─ appointments          (staff only, Row Level Security)
                                               └─ Auth                  (owner sign-in)
```

| Path | What it is |
| --- | --- |
| `index.html`, `book.html`, `owner.html` | Home, booking flow, staff dashboard |
| `css/style.css` | Design tokens (`:root` variables: colors, fonts, spacing) and base styles |
| `css/components.css` | Layout and components, mobile first |
| `js/dom.js` | The only way pages build HTML (`textContent`, never `innerHTML`) |
| `js/api.js` | Every request to Supabase and the owner's session |
| `js/store.js` | Reading and writing bookings, with shape checks |
| `js/config.js` | Loads business settings and the service menu |
| `js/slots.js` | Pure date and time-slot logic (free times, overlaps, "active booking") |
| `js/validate.js` | Form rules shown to the customer |
| `js/book.js`, `js/owner.js`, `js/home.js` | One controller per page: a `state` object and `render()` |
| `js/revenue.js` | Revenue math and the SVG chart |
| `supabase/` | Database schema, access rules, starting data and the add-owner script |
| `configure.py` | Connects the site to your Supabase project (and refuses secret keys) |
| `demo/`, `build_demo.py` | The no-backend demo: a fake `api.js` with sample data |
| `server.py`, `start.cmd` | Small local server for testing (Python 3, standard library) |
| `.github/workflows/` | Daily ping (keeps a free Supabase project awake) and weekly encrypted backup |

## Make it yours

1. **Your services, prices and hours:** edit `supabase/seed.sql` before you run it, or later the
   `services` and `shop` tables in the Supabase Table Editor. No code changes.
2. **Your name and look:** the business name comes from the `shop` table. Colors and fonts are the
   `:root` tokens in `css/style.css`. The wordmark text is in the three HTML pages.
3. **Your photos:** replace the files in `img/` (same names), see `js/photos.js`. The included
   photos are Pexels stock images, listed in `img/PHOTO-CREDITS.md`.
4. **Different words:** "Haircut", "barber" and "Lookbook" only appear in the HTML pages and the seed
   data, so a salon, a studio or a clinic needs text edits, not new logic.

To try changes without a database: `python3 build_demo.py`, then `python3 dist/demo/server.py`.

## Run it locally

**Windows:** double-click `start.cmd`. **Any system:** `python3 server.py`. Both serve the site at
<http://127.0.0.1:8000/> and open Home and the staff page. Opening the HTML files directly won't work,
because ES modules need a server. The real site needs a Supabase project first (see the guide below);
the demo build doesn't.

## History

This started as a final project for a Web Development I course (Fall 2026), where all data lived in
the browser: bookings in `localStorage`, client details encrypted with Web Crypto and a staff passcode.
That version is kept under the git tag `course-version`. It then moved to Supabase so a real business
can use it: shared data, server-side rules and owner accounts. The class audit and test log is in
`docs/AUDIT-AND-TESTS.md`.

## Known limits

- One barber: the database never allows two overlapping appointments. More chairs need a `barber_id`.
- No emails or texts are sent; the confirmation says so.
- Refreshing the dashboard signs the owner out (the session is kept in memory only, on purpose).
- Anyone can send bookings with made-up emails. The database limits each email to 3 open bookings;
  [Cloudflare Turnstile](https://developers.cloudflare.com/turnstile/) is the recommended next step.
- `js/validate.js` helps the customer, but the rules that count are in `book_appointment()` (SQL).
- The front end was tested against a simulated Supabase API. Run the checklist in step 4 of the guide
  on your own project before taking real bookings.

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

### 5. Guardar los cambios

Haz commit y push de lo que cambió `configure.py` (las dos claves son públicas, no pasa nada).

### 6. Publicar en Cloudflare Pages

1. En <https://dash.cloudflare.com>, ve a **Workers & Pages**, crea un proyecto de **Pages** y conéctalo con
   este repositorio de GitHub.
2. Usa estos valores: rama de producción `main`, *framework preset* **None**, y además:
   - **Build command:** `mkdir -p public && cp -r *.html _headers css js img public/`
   - **Build output directory:** `public`

   Ese comando solo copia los archivos del sitio, para no publicar documentos internos.
3. Abre la dirección `.pages.dev` y repite las pruebas del paso 4. Cada push a `main` publica de nuevo.

### 7. Respaldo semanal y ping diario

Están en `.github/workflows/` y se ejecutan desde `main`.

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

## License

Code: [MIT](LICENSE). The photos in `img/` are Pexels stock images under the
[Pexels License](https://www.pexels.com/license/), see `img/PHOTO-CREDITS.md`; replace them with your own.
