-- CampusKit database: run this once in Supabase > SQL Editor > New query > Run.
-- Safe to re-run: it creates what is missing and replaces the functions.

create extension if not exists btree_gist;

-- A booking blocks its kit from start until 30 minutes after it ends (handover and checking).
create or replace function public.ck_block(s timestamptz, e timestamptz)
returns tstzrange language sql immutable as
$$ select tstzrange(s, e + interval '30 minutes', '[)') $$;

create table if not exists public.profiles (
  id uuid primary key references auth.users on delete cascade,
  email text,
  full_name text,
  group_name text,
  hostel text,
  phone text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.kits (
  id text primary key,
  name text not null,
  contents text[] not null default '{}',
  price int not null default 0 check (price >= 0),
  deposit int not null default 0 check (deposit >= 0),
  status text not null default 'available' check (status in ('available','maintenance')),
  sort int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  user_id uuid references auth.users on delete set null,
  kit_id text not null references public.kits on update cascade,
  group_name text not null,
  hostel text,
  phone text,
  night date not null,
  start_at timestamptz not null,
  end_at timestamptz not null,
  hours int not null check (hours between 1 and 12),
  price int not null default 0,
  deposit int not null default 0,
  status text not null default 'confirmed' check (status in ('confirmed','out','returned','cancelled')),
  practice boolean not null default false,
  created_at timestamptz not null default now(),
  picked_at timestamptz,
  returned_at timestamptz,
  cancelled_at timestamptz,
  late boolean,
  condition text check (condition in ('good','minor','damaged')),
  missing text[],
  deduction int,
  notes text,
  constraint no_double_booking exclude using gist (kit_id with =, public.ck_block(start_at, end_at) with &&)
    where (status in ('confirmed','out'))
);
create index if not exists bookings_user_idx on public.bookings (user_id);
create index if not exists bookings_start_idx on public.bookings (start_at);

create table if not exists public.attempts (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid references auth.users on delete set null,
  kit_id text,
  night date,
  start_at timestamptz,
  hours int,
  code text not null,
  practice boolean not null default false
);

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  var_cost int not null default 175
);
insert into public.settings (id) values (1) on conflict do nothing;

-- Columns added in later versions (safe to re-run)
alter table public.kits add column if not exists description text;
alter table public.kits add column if not exists active boolean not null default true;
alter table public.settings add column if not exists open_hour int not null default 14 check (open_hour between 0 and 23);
alter table public.settings add column if not exists close_hour int not null default 4 check (close_hour between 0 and 23);
alter table public.settings add column if not exists max_hours int not null default 6 check (max_hours between 1 and 12);

-- Build your own kit: customers drag loose games into a box. Each game has its own stock,
-- so the one-booking-per-kit rule applies to fixed kits only.
alter table public.kits add column if not exists custom boolean not null default false;
alter table public.bookings add column if not exists custom boolean not null default false;
alter table public.bookings add column if not exists items text[];
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'no_double_booking' and pg_get_constraintdef(oid) like '%custom%') then
    alter table public.bookings drop constraint if exists no_double_booking;
    alter table public.bookings add constraint no_double_booking exclude using gist (kit_id with =, public.ck_block(start_at, end_at) with &&)
      where (status in ('confirmed','out') and not custom);
  end if;
end $$;
create table if not exists public.games (
  id text primary key,
  name text not null,
  price int not null default 0 check (price >= 0),
  stock int not null default 1 check (stock between 0 and 50),
  active boolean not null default true,
  sort int not null default 0,
  created_at timestamptz not null default now()
);

-- Monitoring: every booking and kit change is recorded here by triggers
create table if not exists public.events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor uuid default auth.uid(),
  type text not null,
  booking_id uuid,
  ref text,
  kit_id text,
  detail jsonb
);
create index if not exists events_at_idx on public.events (at desc);

-- Monitoring: errors seen by people using the site
create table if not exists public.app_errors (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  message text not null check (length(message) <= 500),
  page text check (length(page) <= 100)
);

-- Who is an admin
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select coalesce((select is_admin from public.profiles where id = auth.uid()), false) $$;

-- New accounts get a profile automatically
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, full_name, group_name, hostel, phone)
  values (new.id, new.email,
          new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'group_name',
          new.raw_user_meta_data->>'hostel', new.raw_user_meta_data->>'phone')
  on conflict (id) do nothing;
  return new;
end $$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Row-level security
alter table public.profiles enable row level security;
alter table public.kits enable row level security;
alter table public.bookings enable row level security;
alter table public.attempts enable row level security;
alter table public.settings enable row level security;
alter table public.games enable row level security;

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles for update using (id = auth.uid() or public.is_admin());
-- Table access for the website (row-level security above decides which rows)
grant usage on schema public to anon, authenticated;
grant select on public.kits, public.settings, public.games to anon;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
-- customers may change their contact details but never is_admin
revoke update on public.profiles from anon, authenticated;
grant update (full_name, group_name, hostel, phone) on public.profiles to authenticated;

drop policy if exists "kits read" on public.kits;
create policy "kits read" on public.kits for select using (true);
drop policy if exists "kits admin write" on public.kits;
create policy "kits admin write" on public.kits for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "games read" on public.games;
create policy "games read" on public.games for select using (true);
drop policy if exists "games admin write" on public.games;
create policy "games admin write" on public.games for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "bookings read" on public.bookings;
create policy "bookings read" on public.bookings for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists "bookings admin update" on public.bookings;
create policy "bookings admin update" on public.bookings for update using (public.is_admin()) with check (public.is_admin());
-- no insert policy: bookings are only created through book_kit() below

drop policy if exists "attempts admin read" on public.attempts;
create policy "attempts admin read" on public.attempts for select using (public.is_admin());

drop policy if exists "settings admin" on public.settings;
drop policy if exists "settings read" on public.settings;
create policy "settings read" on public.settings for select using (true);
drop policy if exists "settings admin write" on public.settings;
create policy "settings admin write" on public.settings for update using (public.is_admin()) with check (public.is_admin());

alter table public.events enable row level security;
alter table public.app_errors enable row level security;
drop policy if exists "events admin read" on public.events;
create policy "events admin read" on public.events for select using (public.is_admin());
drop policy if exists "errors insert own" on public.app_errors;
create policy "errors insert own" on public.app_errors for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "errors admin read" on public.app_errors;
create policy "errors admin read" on public.app_errors for select using (public.is_admin());

create or replace function public.log_booking_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    insert into public.events (type, booking_id, ref, kit_id, detail)
      values ('created', new.id, new.ref, new.kit_id, jsonb_build_object('night', new.night, 'start_at', new.start_at, 'group', new.group_name, 'practice', new.practice, 'items', new.items));
  elsif new.status is distinct from old.status then
    insert into public.events (type, booking_id, ref, kit_id, detail)
      values (case new.status when 'out' then 'picked_up' when 'returned' then 'returned' when 'cancelled' then 'cancelled' else new.status end,
              new.id, new.ref, new.kit_id,
              jsonb_build_object('late', new.late, 'missing', coalesce(array_length(new.missing, 1), 0), 'condition', new.condition, 'by_customer', new.user_id = auth.uid()));
  end if;
  return new;
end $$;
drop trigger if exists booking_events on public.bookings;
create trigger booking_events after insert or update on public.bookings for each row execute function public.log_booking_event();

create or replace function public.log_kit_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.events (type, kit_id, detail)
    values (case when tg_op = 'INSERT' then 'kit_added' when new.status <> old.status then 'kit_' || new.status when new.active <> old.active then case when new.active then 'kit_shown' else 'kit_hidden' end else 'kit_edited' end,
            new.id, jsonb_build_object('name', new.name, 'price', new.price));
  return new;
end $$;
drop trigger if exists kit_events on public.kits;
create trigger kit_events after insert or update on public.kits for each row execute function public.log_kit_event();

create or replace function public.log_game_event() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.events (type, detail)
    values (case when tg_op = 'INSERT' then 'game_added' when new.active <> old.active then case when new.active then 'game_shown' else 'game_hidden' end else 'game_edited' end,
            jsonb_build_object('name', new.name, 'price', new.price, 'stock', new.stock));
  return new;
end $$;
drop trigger if exists game_events on public.games;
create trigger game_events after insert or update on public.games for each row execute function public.log_game_event();

-- Admins promote or demote other accounts (never themselves, so nobody locks the shop)
create or replace function public.set_admin(p_user uuid, p_flag boolean) returns json
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then return json_build_object('ok', false, 'code', 'not_admin'); end if;
  if p_user = auth.uid() then return json_build_object('ok', false, 'code', 'self'); end if;
  update public.profiles set is_admin = p_flag where id = p_user;
  insert into public.events (type, detail) values (case when p_flag then 'admin_added' else 'admin_removed' end, jsonb_build_object('user', p_user));
  return json_build_object('ok', found);
end $$;
revoke all on function public.set_admin(uuid, boolean) from public, anon;
grant execute on function public.set_admin(uuid, boolean) to authenticated;

-- Health check used by the monitoring page
create or replace function public.ping() returns timestamptz language sql stable as $$ select now() $$;
grant execute on function public.ping() to anon, authenticated;

-- Busy slots for the availability board (no names, no refs)
create or replace function public.kit_busy(p_from timestamptz, p_to timestamptz)
returns table (kit_id text, start_at timestamptz, end_at timestamptz, status text)
language sql stable security definer set search_path = public as $$
  select b.kit_id, b.start_at, b.end_at, b.status from public.bookings b
  where b.status in ('confirmed','out') and not b.custom and b.end_at > p_from and b.start_at < p_to
$$;

-- Which loose games are out when (for the build-your-own shelf; no names, no refs)
create or replace function public.game_busy(p_from timestamptz, p_to timestamptz)
returns table (game_id text, start_at timestamptz, end_at timestamptz)
language sql stable security definer set search_path = public as $$
  select g, b.start_at, b.end_at from public.bookings b, unnest(b.items) g
  where b.custom and b.status in ('confirmed','out') and b.end_at > p_from and b.start_at < p_to
$$;

-- The one way to create a booking. Checks every rule, then the exclusion constraint
-- stops two people taking the same slot even if they press Book at the same moment.
drop function if exists public.book_kit(text,date,timestamptz,int,text,text,text,boolean);
drop function if exists public.book_kit(text,date,timestamptz,int,text,text,text,boolean,text);
create or replace function public.book_kit(
  p_kit text, p_night date, p_start timestamptz, p_hours int,
  p_group text, p_hostel text default null, p_phone text default null, p_practice boolean default false,
  p_notes text default null, p_items text[] default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  k public.kits; uid uuid := auth.uid(); v_end timestamptz; ns timestamptz; c_start timestamptz; c_end timestamptz; r text; b public.bookings;
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; i int; code text := null; st public.settings; span int;
  v_items text[]; v_price int; v_game text; g public.games; n int;
begin
  select * into st from public.settings where id = 1;
  span := ((coalesce(st.close_hour, 4) - coalesce(st.open_hour, 14) + 24) % 24);
  if span = 0 then span := 24; end if;
  if uid is null then return json_build_object('ok', false, 'code', 'signin'); end if;
  if not public.is_admin() then p_practice := false; end if;
  select * into k from public.kits where id = p_kit and active;
  if not found then return json_build_object('ok', false, 'code', 'no_kit'); end if;
  v_end := p_start + make_interval(hours => p_hours);
  ns := (p_night + make_time(coalesce(st.open_hour, 14), 0, 0)) at time zone 'Asia/Karachi';
  if p_start < now() - interval '5 minutes' then code := 'past';
  elsif p_hours is null or p_hours < 1 or p_hours > coalesce(st.max_hours, 6) or p_start < ns or v_end > ns + make_interval(hours => span) then code := 'hours';
  elsif k.status = 'maintenance' then code := 'maintenance';
  elsif k.custom then
    select array_agg(distinct x order by x) into v_items from unnest(coalesce(p_items, '{}')) x where coalesce(trim(x), '') <> '';
    select count(*), coalesce(sum(price), 0) into n, v_price from public.games where id = any(coalesce(v_items, '{}')) and active;
    if v_items is null then code := 'no_items';
    elsif array_length(v_items, 1) > 12 then code := 'too_many';
    elsif n <> array_length(v_items, 1) then code := 'no_game';
    else
      -- lock each game in a fixed order so two people grabbing the last copy cannot both get it
      for g in select * from public.games where id = any(v_items) order by id loop
        perform pg_advisory_xact_lock(hashtext('campuskit-game:' || g.id));
        select count(*) into n from public.bookings x
          where x.custom and x.status in ('confirmed','out') and g.id = any(x.items)
            and public.ck_block(x.start_at, x.end_at) && public.ck_block(p_start, v_end);
        if n >= g.stock then code := 'game_busy'; v_game := g.name; exit; end if;
      end loop;
      v_price := k.price + v_price;
    end if;
  else
    select x.start_at, x.end_at into c_start, c_end from public.bookings x
      where x.kit_id = p_kit and x.status in ('confirmed','out') and not x.custom
        and public.ck_block(x.start_at, x.end_at) && public.ck_block(p_start, v_end) limit 1;
    if found then code := 'clash'; end if;
  end if;
  if code is not null then
    insert into public.attempts (user_id, kit_id, night, start_at, hours, code, practice)
      values (uid, p_kit, p_night, p_start, p_hours, code, p_practice);
    return json_build_object('ok', false, 'code', code, 'clash_start', c_start, 'clash_end', c_end, 'game', v_game);
  end if;
  if coalesce(trim(p_group), '') = '' then return json_build_object('ok', false, 'code', 'no_group'); end if;
  for attempt in 1..8 loop
    r := 'CK-';
    for i in 1..4 loop r := r || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    begin
      insert into public.bookings (ref, user_id, kit_id, group_name, hostel, phone, night, start_at, end_at, hours, price, deposit, practice, notes, custom, items)
        values (r, uid, p_kit, trim(p_group), nullif(trim(p_hostel), ''), nullif(trim(p_phone), ''), p_night, p_start, v_end, p_hours,
                case when k.custom then v_price else k.price end, k.deposit, p_practice, nullif(left(trim(p_notes), 500), ''), k.custom, case when k.custom then v_items end)
        returning * into b;
      return json_build_object('ok', true, 'booking', row_to_json(b));
    exception
      when unique_violation then null; -- ref taken, try another
      when exclusion_violation then
        insert into public.attempts (user_id, kit_id, night, start_at, hours, code, practice)
          values (uid, p_kit, p_night, p_start, p_hours, 'clash', p_practice);
        return json_build_object('ok', false, 'code', 'clash');
    end;
  end loop;
  return json_build_object('ok', false, 'code', 'error');
end $$;

-- Customers cancel their own upcoming bookings
create or replace function public.cancel_my_booking(p_id uuid) returns json
language plpgsql security definer set search_path = public as $$
begin
  update public.bookings set status = 'cancelled', cancelled_at = now()
    where id = p_id and user_id = auth.uid() and status = 'confirmed';
  return json_build_object('ok', found);
end $$;

revoke all on function public.book_kit(text,date,timestamptz,int,text,text,text,boolean,text,text[]) from public, anon;
grant execute on function public.book_kit(text,date,timestamptz,int,text,text,text,boolean,text,text[]) to authenticated;
revoke all on function public.cancel_my_booking(uuid) from public, anon;
grant execute on function public.cancel_my_booking(uuid) to authenticated;
grant execute on function public.kit_busy(timestamptz,timestamptz) to anon, authenticated;
grant execute on function public.game_busy(timestamptz,timestamptz) to anon, authenticated;

-- Real-time: admins see new orders instantly, customers see their own bookings change
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.bookings; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.kits; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.events; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.games; exception when duplicate_object then null; end;
  end if;
end $$;

-- Starter kit (add more kits, or change the price, in Admin > Inventory)
insert into public.kits (id, name, description, contents, price, deposit, sort) values
 ('night-kit-1','Hostel Game Night Kit', 'One-night rental for your group''s hostel game night. You sort the venue, we bring the games.', array['UNO','Monopoly','Monopoly Deal','Ludo','Jenga'], 750, 0, 1)
on conflict (id) do nothing;

-- Build your own kit and the game shelf (prices add up to PKR 750 for the five classics; change them in Admin > Kits)
insert into public.kits (id, name, description, contents, price, deposit, sort, custom) values
 ('build-your-own','Build your own kit', 'Drag the games you want into the box. You pay for what you pick.', '{}', 0, 0, 0, true)
on conflict (id) do nothing;
insert into public.games (id, name, price, stock, sort) values
 ('uno','UNO',100,2,1), ('monopoly','Monopoly',250,1,2), ('monopoly-deal','Monopoly Deal',100,1,3), ('ludo','Ludo',100,2,4), ('jenga','Jenga',200,1,5),
 ('scrabble','Scrabble',200,1,6), ('chess','Chess',100,2,7), ('cards','Playing cards',50,3,8), ('taboo','Taboo',150,1,9), ('pictionary','Pictionary',150,1,10)
on conflict (id) do nothing;

-- Waitlist and feedback (M4/M5 evidence). Anyone can sign up without an account; only admins can read.
create table if not exists public.waitlist (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  name text not null check (length(name) between 1 and 100),
  phone text check (length(phone) <= 30),
  email text check (length(email) <= 120),
  hostel text check (length(hostel) <= 40),
  group_name text check (length(group_name) <= 80),
  group_size int check (group_size between 1 and 50),
  when_play text check (when_play in ('this_week','this_month','later')),
  accept_750 text check (accept_750 in ('yes','maybe','no')),
  price_change text check (length(price_change) <= 500),
  interviewed_m2 text check (interviewed_m2 in ('yes','no','not_sure')),
  games text check (length(games) <= 300)
);
create table if not exists public.feedback (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  booking_ref text check (length(booking_ref) <= 12),
  rating int check (rating between 1 and 5),
  accept_750 text check (accept_750 in ('yes','maybe','no')),
  price_change text check (length(price_change) <= 500),
  went_well text check (length(went_well) <= 800),
  improve text check (length(improve) <= 800),
  book_again text check (book_again in ('yes','maybe','no'))
);
alter table public.waitlist enable row level security;
alter table public.feedback enable row level security;
grant insert on public.waitlist, public.feedback to anon, authenticated;
grant select, delete on public.waitlist, public.feedback to authenticated;
grant usage, select on all sequences in schema public to anon, authenticated;
drop policy if exists "waitlist anyone joins" on public.waitlist;
create policy "waitlist anyone joins" on public.waitlist for insert to anon, authenticated with check (user_id is null or user_id = auth.uid());
drop policy if exists "waitlist admin" on public.waitlist;
create policy "waitlist admin" on public.waitlist for select using (public.is_admin());
drop policy if exists "waitlist admin delete" on public.waitlist;
create policy "waitlist admin delete" on public.waitlist for delete using (public.is_admin());
drop policy if exists "feedback anyone" on public.feedback;
create policy "feedback anyone" on public.feedback for insert to anon, authenticated with check (user_id is null or user_id = auth.uid());
drop policy if exists "feedback admin" on public.feedback;
create policy "feedback admin" on public.feedback for select using (public.is_admin());
drop policy if exists "feedback admin delete" on public.feedback;
create policy "feedback admin delete" on public.feedback for delete using (public.is_admin());
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.waitlist; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.feedback; exception when duplicate_object then null; end;
  end if;
end $$;
-- Pilot cost model (M3): PKR 175 variable cost per rental, no deposit
alter table public.settings alter column var_cost set default 175;
update public.settings set var_cost = 175 where id = 1 and var_cost = 150;
-- Public count for the home page (a number only)
create or replace function public.waitlist_count() returns int language sql stable security definer set search_path = public as $$ select count(*)::int from public.waitlist $$;
grant execute on function public.waitlist_count() to anon, authenticated;
-- Comments on the waitlist and a features question on feedback (Shajia and Saadia's plan)
alter table public.waitlist add column if not exists comments text check (length(comments) <= 800);
alter table public.feedback add column if not exists features text check (length(features) <= 800);
-- Report fields (Section 7): reservation night and kit, price acceptance scale, source, consent
alter table public.waitlist add column if not exists night date;
alter table public.waitlist add column if not exists kit_id text;
alter table public.waitlist add column if not exists heard text check (heard in ('instagram','whatsapp','friend','other'));
alter table public.waitlist add column if not exists consent boolean not null default false;
alter table public.feedback add column if not exists consent boolean not null default false;
alter table public.waitlist drop constraint if exists waitlist_accept_750_check;
alter table public.waitlist add constraint waitlist_accept_750_check check (accept_750 in ('acceptable','too_high','too_low','yes','maybe','no'));
alter table public.feedback drop constraint if exists feedback_accept_750_check;
alter table public.feedback add constraint feedback_accept_750_check check (accept_750 in ('acceptable','too_high','too_low','yes','maybe','no'));
-- Admins mark who has been messaged that bookings are open
alter table public.waitlist add column if not exists notified_at timestamptz;
grant update (notified_at) on public.waitlist to authenticated;
drop policy if exists "waitlist admin update" on public.waitlist;
create policy "waitlist admin update" on public.waitlist for update using (public.is_admin()) with check (public.is_admin());
-- One key per form submission, so a retry after a dropped connection never saves the same answer twice
alter table public.waitlist add column if not exists client_key text;
alter table public.feedback add column if not exists client_key text;
create unique index if not exists waitlist_client_key on public.waitlist (client_key);
create unique index if not exists feedback_client_key on public.feedback (client_key);
