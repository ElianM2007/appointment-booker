-- Shop settings and service menu. Run once, after the migration.
-- Later changes: edit these rows in the Supabase Table Editor; the site shows them on refresh.

insert into public.shop
  (name, tagline, currency, time_zone, slot_step_minutes, lead_time_minutes, booking_window_days, hours)
values
  ('Northside Studio', 'Haircuts, color and styling. Book in under a minute.', 'USD',
   'America/New_York', -- CHANGE THIS if the shop is in another time zone
   30, 60, 30,
   '{"sun": null,
     "mon": ["09:00", "17:00"], "tue": ["09:00", "17:00"], "wed": ["09:00", "17:00"],
     "thu": ["10:00", "19:00"], "fri": ["09:00", "17:00"], "sat": ["09:00", "14:00"]}');

insert into public.services (id, name, description, duration_minutes, price_cents, sort_order) values
  ('haircut',    'Haircut',    'Wash, cut and style.',                            30, 3500, 1),
  ('beard-trim', 'Beard trim', 'Shape and line-up with a hot towel finish.',      30, 2000, 2),
  ('color',      'Color',      'Single-process color, includes a consultation.',  90, 9000, 3),
  ('kids-cut',   'Kids cut',   'For ages 12 and under.',                          30, 2500, 4);
