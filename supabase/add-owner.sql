-- Gives one existing user access to the staff dashboard.
-- First create the user: Authentication > Users > Add user. Then put the same email below and run.

insert into public.staff (user_id)
select id from auth.users where email = 'OWNER_EMAIL_HERE'
on conflict do nothing
returning user_id; -- one row = it worked; no rows = wrong email, or already added
