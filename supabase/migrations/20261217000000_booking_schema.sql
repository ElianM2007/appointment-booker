-- =====================================================================
-- Northside Studio: booking database (run once in the Supabase SQL Editor)
--
-- Who can do what:
--   anon (any visitor)     read shop + services, read taken times (no names),
--                          book through book_appointment(). Nothing else.
--   authenticated          the same as a visitor, unless the user is listed in `staff`.
--   staff (the owner)      read appointments, mark served / undo / cancel.
--
-- Two independent locks protect customer data: GRANTs (which columns and tables a role may
-- touch at all) and Row Level Security (which rows). Being signed in is NOT enough: Supabase
-- lets anyone sign up by default, so every staff rule checks the `staff` table.
-- =====================================================================

begin;

-- ---------- tables ----------

-- One row with the shop's settings (the check on `id` makes a second row impossible).
create table public.shop (
  id                  boolean primary key default true check (id),
  name                text not null check (char_length(name) between 1 and 80),
  tagline             text not null default '',
  currency            text not null check (currency ~ '^[A-Z]{3}$'),
  time_zone           text not null,                 -- e.g. 'America/New_York'
  slot_step_minutes   int  not null check (slot_step_minutes between 5 and 240),
  lead_time_minutes   int  not null check (lead_time_minutes >= 0),
  booking_window_days int  not null check (booking_window_days between 1 and 365),
  hours               jsonb not null                 -- {"mon": ["09:00","17:00"], "sun": null, ...}
);

create table public.services (
  id               text primary key check (id ~ '^[a-z0-9-]{1,40}$'),
  name             text not null check (char_length(name) between 1 and 60),
  description      text not null default '' check (char_length(description) <= 200),
  duration_minutes int  not null check (duration_minutes between 5 and 480),
  price_cents      int  not null check (price_cents >= 0),
  active           boolean not null default true,    -- set to false instead of deleting
  sort_order       int  not null default 0
);

create table public.appointments (
  id           uuid primary key default gen_random_uuid(),
  service_id   text not null references public.services (id),
  starts_at    timestamptz not null,
  ends_at      timestamptz not null,
  client_name  text not null check (char_length(client_name) between 2 and 80),
  client_email text not null check (char_length(client_email) <= 254),
  client_phone text not null default '' check (char_length(client_phone) <= 20),
  note         text not null default '' check (char_length(note) <= 300),
  price_cents  int  not null check (price_cents >= 0), -- price on the day it was booked
  status       text not null default 'booked' check (status in ('booked', 'served', 'cancelled')),
  served_at    timestamptz,
  created_at   timestamptz not null default now(),
  check (starts_at < ends_at),
  check ((status = 'served') = (served_at is not null)),
  -- THE double-booking guard. Two appointments that are not cancelled may never overlap, even if
  -- two customers press "Confirm" in the same instant. A unique(starts_at) would miss a 90-minute
  -- color at 10:00 colliding with a haircut at 10:30. (One barber; see README to add more.)
  constraint appointments_no_overlap
    exclude using gist (tstzrange(starts_at, ends_at) with &&) where (status <> 'cancelled')
);
create index appointments_starts_at_idx on public.appointments (starts_at);
create index appointments_email_idx on public.appointments (client_email);

-- Which signed-in users are the shop's staff. Only the SQL Editor can change this table.
create table public.staff (
  user_id uuid primary key references auth.users (id) on delete cascade
);

-- ---------- functions ----------
-- "security definer" = runs with the rights of its creator, so it can read tables the caller
-- can't. The empty search_path stops anyone from swapping in a fake table with the same name.

create function public.is_staff() returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.staff where user_id = (select auth.uid()));
$$;

-- Times that are already taken, as shop-local day + minutes after midnight. No customer data.
create function public.taken_slots()
returns table (day date, start_minutes int, end_minutes int)
language sql stable security definer set search_path = ''
as $$
  select t.starts::date,
         (extract(epoch from t.starts - date_trunc('day', t.starts)) / 60)::int,
         (extract(epoch from t.ends   - date_trunc('day', t.starts)) / 60)::int
  from (
    select a.starts_at at time zone s.time_zone as starts,
           a.ends_at   at time zone s.time_zone as ends
    from public.appointments a cross join public.shop s
    where a.status <> 'cancelled' and a.ends_at > now()
  ) t
  order by t.starts;
$$;

-- The only way to create an appointment. The browser checks the same rules to be helpful, but
-- anyone can call the API directly, so the rules that count are the ones here.
create function public.book_appointment(
  p_service_id text, p_day date, p_start_minutes int,
  p_name text, p_email text, p_phone text default '', p_note text default ''
) returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_shop    public.shop;
  v_service public.services;
  v_range   jsonb;
  v_open    int;
  v_close   int;
  v_start   timestamptz;
  v_today   date;
  v_name    text := btrim(coalesce(p_name, ''));
  v_email   text := lower(btrim(coalesce(p_email, '')));
  v_phone   text := btrim(coalesce(p_phone, ''));
  v_note    text := btrim(coalesce(p_note, ''));
  v_id      uuid;
begin
  if char_length(v_name) not between 2 and 80
     or char_length(v_email) > 254 or v_email !~ '^[^[:space:]@<>"''`]+@[^[:space:]@<>"''`]+\.[^[:space:]@<>"''`]{2,}$'
     or (v_phone <> '' and v_phone !~ '^\+?[0-9 ().-]{7,20}$')
     or char_length(v_note) > 300 then
    raise exception 'invalid_details';
  end if;

  select * into v_shop from public.shop;
  select * into v_service from public.services where id = p_service_id and active;
  if v_shop.id is null or v_service.id is null or p_day is null or p_start_minutes is null then
    raise exception 'invalid_selection';
  end if;

  -- Inside the booking window?
  v_today := (now() at time zone v_shop.time_zone)::date;
  if p_day < v_today or p_day > v_today + v_shop.booking_window_days then
    raise exception 'slot_unavailable';
  end if;

  -- Inside opening hours, and on the slot grid?
  v_range := v_shop.hours -> (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from p_day)::int + 1];
  if v_range is null or jsonb_typeof(v_range) <> 'array' then
    raise exception 'slot_unavailable';
  end if;
  v_open  := extract(epoch from (v_range ->> 0)::time)::int / 60;
  v_close := extract(epoch from (v_range ->> 1)::time)::int / 60;
  if p_start_minutes < v_open
     or p_start_minutes + v_service.duration_minutes > v_close
     or (p_start_minutes - v_open) % v_shop.slot_step_minutes <> 0 then
    raise exception 'slot_unavailable';
  end if;

  -- Shop wall-clock time -> exact moment (handles daylight saving), then the notice period.
  v_start := (p_day + make_interval(mins => p_start_minutes)) at time zone v_shop.time_zone;
  if v_start < now() + make_interval(mins => v_shop.lead_time_minutes) then
    raise exception 'slot_unavailable';
  end if;

  -- One booking at a time, so simultaneous requests queue instead of deadlocking.
  perform pg_advisory_xact_lock(20261217);

  -- Light abuse limit: 3 open bookings per email. (Cloudflare Turnstile is the stronger next step.)
  if (select count(*) from public.appointments
      where client_email = v_email and status = 'booked' and ends_at > now()) >= 3 then
    raise exception 'too_many_bookings';
  end if;

  -- If the time is taken, appointments_no_overlap rejects this with code 23P01.
  insert into public.appointments
    (service_id, starts_at, ends_at, client_name, client_email, client_phone, note, price_cents)
  values
    (v_service.id, v_start, v_start + make_interval(mins => v_service.duration_minutes),
     v_name, v_email, v_phone, v_note, v_service.price_cents)
  returning id into v_id;
  return v_id;
end;
$$;

-- What the dashboard reads: appointments with shop-local day and minutes.
-- security_invoker = the view obeys the caller's own RLS rules, so it leaks nothing.
create view public.staff_appointments with (security_invoker = true) as
select a.id, a.service_id,
       (a.starts_at at time zone s.time_zone)::date as day,
       (extract(epoch from (a.starts_at at time zone s.time_zone)::time) / 60)::int as start_minutes,
       (extract(epoch from (a.starts_at at time zone s.time_zone)::time) / 60
         + extract(epoch from a.ends_at - a.starts_at) / 60)::int as end_minutes,
       a.client_name, a.client_email, a.client_phone, a.note,
       a.price_cents, a.status, a.served_at, a.created_at
from public.appointments a cross join public.shop s;

-- ---------- Row Level Security ----------

alter table public.shop         enable row level security;
alter table public.services     enable row level security;
alter table public.appointments enable row level security;
alter table public.staff        enable row level security; -- no policies: nobody reads it directly

create policy "Everyone can read the shop settings" on public.shop
  for select to anon, authenticated using (true);
create policy "Everyone can read the service menu" on public.services
  for select to anon, authenticated using (true);
create policy "Staff can read appointments" on public.appointments
  for select to authenticated using ((select public.is_staff()));
create policy "Staff can update appointments" on public.appointments
  for update to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));

-- ---------- grants: start from zero, then add only what each role needs ----------

revoke all on public.shop, public.services, public.appointments, public.staff, public.staff_appointments
  from public, anon, authenticated;
revoke all on function public.is_staff(), public.taken_slots(),
  public.book_appointment(text, date, int, text, text, text, text)
  from public, anon, authenticated;

grant usage on schema public to anon, authenticated;
grant select on public.shop, public.services to anon, authenticated;
grant select on public.appointments, public.staff_appointments to authenticated;
grant update (status, served_at) on public.appointments to authenticated; -- these two columns only
grant execute on function public.taken_slots() to anon, authenticated;
grant execute on function public.book_appointment(text, date, int, text, text, text, text) to anon, authenticated;
grant execute on function public.is_staff() to authenticated;

commit;
