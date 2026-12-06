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
  hours int not null check (hours between 1 and 6),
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
  var_cost int not null default 150
);
insert into public.settings (id) values (1) on conflict do nothing;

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

drop policy if exists "profiles read" on public.profiles;
create policy "profiles read" on public.profiles for select using (id = auth.uid() or public.is_admin());
drop policy if exists "profiles update own" on public.profiles;
create policy "profiles update own" on public.profiles for update using (id = auth.uid() or public.is_admin());
-- customers may change their contact details but never is_admin
revoke update on public.profiles from anon, authenticated;
grant update (full_name, group_name, hostel, phone) on public.profiles to authenticated;

drop policy if exists "kits read" on public.kits;
create policy "kits read" on public.kits for select using (true);
drop policy if exists "kits admin write" on public.kits;
create policy "kits admin write" on public.kits for all using (public.is_admin()) with check (public.is_admin());

drop policy if exists "bookings read" on public.bookings;
create policy "bookings read" on public.bookings for select using (user_id = auth.uid() or public.is_admin());
drop policy if exists "bookings admin update" on public.bookings;
create policy "bookings admin update" on public.bookings for update using (public.is_admin()) with check (public.is_admin());
-- no insert policy: bookings are only created through book_kit() below

drop policy if exists "attempts admin read" on public.attempts;
create policy "attempts admin read" on public.attempts for select using (public.is_admin());

drop policy if exists "settings admin" on public.settings;
create policy "settings admin" on public.settings for all using (public.is_admin()) with check (public.is_admin());

-- Busy slots for the availability board (no names, no refs)
create or replace function public.kit_busy(p_from timestamptz, p_to timestamptz)
returns table (kit_id text, start_at timestamptz, end_at timestamptz, status text)
language sql stable security definer set search_path = public as $$
  select b.kit_id, b.start_at, b.end_at, b.status from public.bookings b
  where b.status in ('confirmed','out') and b.end_at > p_from and b.start_at < p_to
$$;

-- The one way to create a booking. Checks every rule, then the exclusion constraint
-- stops two people taking the same slot even if they press Book at the same moment.
drop function if exists public.book_kit(text,date,timestamptz,int,text,text,text,boolean);
create or replace function public.book_kit(
  p_kit text, p_night date, p_start timestamptz, p_hours int,
  p_group text, p_hostel text default null, p_phone text default null, p_practice boolean default false,
  p_notes text default null)
returns json language plpgsql security definer set search_path = public as $$
declare
  k public.kits; uid uuid := auth.uid(); v_end timestamptz; ns timestamptz; c_start timestamptz; c_end timestamptz; r text; b public.bookings;
  alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; i int; code text := null;
begin
  if uid is null then return json_build_object('ok', false, 'code', 'signin'); end if;
  if not public.is_admin() then p_practice := false; end if;
  select * into k from public.kits where id = p_kit;
  if not found then return json_build_object('ok', false, 'code', 'no_kit'); end if;
  v_end := p_start + make_interval(hours => p_hours);
  ns := (p_night + time '14:00') at time zone 'Asia/Karachi';
  if p_start < now() - interval '5 minutes' then code := 'past';
  elsif p_hours is null or p_hours < 1 or p_hours > 6 or p_start < ns or v_end > ns + interval '14 hours' then code := 'hours';
  elsif k.status = 'maintenance' then code := 'maintenance';
  else
    select x.start_at, x.end_at into c_start, c_end from public.bookings x
      where x.kit_id = p_kit and x.status in ('confirmed','out')
        and public.ck_block(x.start_at, x.end_at) && public.ck_block(p_start, v_end) limit 1;
    if found then code := 'clash'; end if;
  end if;
  if code is not null then
    insert into public.attempts (user_id, kit_id, night, start_at, hours, code, practice)
      values (uid, p_kit, p_night, p_start, p_hours, code, p_practice);
    return json_build_object('ok', false, 'code', code, 'clash_start', c_start, 'clash_end', c_end);
  end if;
  if coalesce(trim(p_group), '') = '' then return json_build_object('ok', false, 'code', 'no_group'); end if;
  for attempt in 1..8 loop
    r := 'CK-';
    for i in 1..4 loop r := r || substr(alphabet, 1 + floor(random() * length(alphabet))::int, 1); end loop;
    begin
      insert into public.bookings (ref, user_id, kit_id, group_name, hostel, phone, night, start_at, end_at, hours, price, deposit, practice, notes)
        values (r, uid, p_kit, trim(p_group), nullif(trim(p_hostel), ''), nullif(trim(p_phone), ''), p_night, p_start, v_end, p_hours, k.price, k.deposit, p_practice, nullif(left(trim(p_notes), 500), ''))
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

revoke all on function public.book_kit(text,date,timestamptz,int,text,text,text,boolean,text) from public, anon;
grant execute on function public.book_kit(text,date,timestamptz,int,text,text,text,boolean,text) to authenticated;
revoke all on function public.cancel_my_booking(uuid) from public, anon;
grant execute on function public.cancel_my_booking(uuid) to authenticated;
grant execute on function public.kit_busy(timestamptz,timestamptz) to anon, authenticated;

-- Real-time: admins see new orders instantly, customers see their own bookings change
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin alter publication supabase_realtime add table public.bookings; exception when duplicate_object then null; end;
    begin alter publication supabase_realtime add table public.kits; exception when duplicate_object then null; end;
  end if;
end $$;

-- Starter kit (add more kits, or change the price, in Admin > Inventory)
insert into public.kits (id, name, contents, price, deposit, sort) values
 ('night-kit-1','Hostel Game Night Kit', array['UNO','Monopoly','Monopoly Deal','Ludo','Jenga'], 750, 0, 1)
on conflict (id) do nothing;
