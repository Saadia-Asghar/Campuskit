-- Database verification tests. Run in the Supabase SQL Editor AFTER schema.sql.
-- Everything happens inside a transaction that is rolled back, so no data is left behind.
-- Each of the 27 tests prints PASS or FAIL.
begin;
create temp table results (id text, scenario text, result text, detail text);
grant all on results to authenticated;
-- two test customers and one test admin
insert into auth.users (id, email) values
 ('00000000-0000-0000-0000-0000000000a1','test.customer1@example.com'),
 ('00000000-0000-0000-0000-0000000000a2','test.customer2@example.com'),
 ('00000000-0000-0000-0000-0000000000ad','test.admin@example.com');
update public.profiles set is_admin = true where id = '00000000-0000-0000-0000-0000000000ad';
insert into public.kits (id, name, contents, price, deposit, status) values
 ('test-k1','Test Kit 1','{a,b}',500,1000,'available'),
 ('test-k2','Test Kit 2','{a,b}',500,1000,'maintenance');
insert into public.kits (id, name, contents, price, deposit, status, active) values ('test-k3','Hidden Kit','{a}',500,0,'available',false);
insert into public.kits (id, name, price, deposit, custom) values ('test-byo','Test build your own',50,0,true);
insert into public.games (id, name, price, stock, active) values ('tg-a','Game A',100,1,true), ('tg-b','Game B',200,2,true), ('tg-x','Hidden game',100,1,false);

create or replace function pg_temp.as_user(u text) returns void language sql as
$$ select set_config('request.uid', u, true), set_config('request.jwt.claim.sub', u, true),
          set_config('request.jwt.claims', json_build_object('sub', u, 'role', 'authenticated')::text, true) $$;
create or replace function pg_temp.t(id text, scenario text, ok boolean, detail text) returns void language sql as
$$ insert into results values (id, scenario, case when ok then 'PASS' else 'FAIL' end, detail) $$;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');

do $$
declare r json; n date := (now() at time zone 'Asia/Karachi')::date + 3;
  s timestamptz := (n + time '19:00') at time zone 'Asia/Karachi';
begin
  r := public.book_kit('test-k1', n, s, 3, 'Test group A', 'H-1');
  perform pg_temp.t('DB-01','Successful booking', (r->>'ok')::boolean and r->'booking'->>'ref' like 'CK-%', r::text);
  r := public.book_kit('test-k1', n, s + interval '1 hour', 2, 'Test group A', 'H-1');
  perform pg_temp.t('DB-02','Double booking rejected', not (r->>'ok')::boolean and r->>'code' = 'clash', r::text);
  r := public.book_kit('test-k1', n, s + interval '3 hours 15 minutes', 1, 'Test group A', 'H-1');
  perform pg_temp.t('DB-03','15-minute gap rejected (30 needed)', r->>'code' = 'clash', r::text);
  r := public.book_kit('test-k1', n, s + interval '3 hours 30 minutes', 1, 'Test group A', 'H-1');
  perform pg_temp.t('DB-04','30-minute gap accepted', (r->>'ok')::boolean, r::text);
  r := public.book_kit('test-k2', n, s, 2, 'Test group A', 'H-1');
  perform pg_temp.t('DB-05','Kit in maintenance rejected', r->>'code' = 'maintenance', r::text);
  r := public.book_kit('test-k1', n - 5, s - interval '5 days', 2, 'Test group A', 'H-1');
  perform pg_temp.t('DB-06','Past start rejected', r->>'code' = 'past', r::text);
  r := public.book_kit('test-k1', n, (n + 1 + time '03:00') at time zone 'Asia/Karachi', 2, 'Test group A', 'H-1');
  perform pg_temp.t('DB-07','Ending after 4 am rejected', r->>'code' = 'hours', r::text);
end $$;

-- customer 2 cannot see customer 1's bookings, cannot insert directly, cannot make themselves admin
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2');
do $$
declare c int; ok boolean := false;
begin
  select count(*) into c from public.bookings where kit_id = 'test-k1';
  perform pg_temp.t('DB-08','Customers only see their own bookings', c = 0, c || ' visible');
  begin
    insert into public.bookings (ref, kit_id, group_name, night, start_at, end_at, hours)
      values ('CK-HACK','test-k1','x', current_date, now() + interval '2 days', now() + interval '2 days 2 hours', 2);
  exception when others then ok := true; end;
  perform pg_temp.t('DB-09','Direct insert blocked (must use book_kit)', ok, '');
  ok := false;
  begin update public.profiles set is_admin = true where id = auth.uid(); exception when others then ok := true; end;
  perform pg_temp.t('DB-10','Customer cannot make themselves admin', ok or not public.is_admin(), '');
  select count(*) into c from public.kit_busy(now(), now() + interval '30 days') where kit_id = 'test-k1';
  perform pg_temp.t('DB-11','Availability board shows busy slots without names', c = 2, c || ' busy slots');
end $$;

-- the exclusion constraint itself (even an admin writing directly cannot double-book)
select pg_temp.as_user('00000000-0000-0000-0000-0000000000ad');
do $$
declare ok boolean := false; b public.bookings;
begin
  select * into b from public.bookings where kit_id = 'test-k1' order by start_at limit 1;
  begin
    reset role;
    insert into public.bookings (ref, kit_id, group_name, night, start_at, end_at, hours)
      values ('CK-RACE', 'test-k1', 'race', b.night, b.start_at + interval '30 minutes', b.end_at, 2);
  exception when exclusion_violation then ok := true; end;
  perform pg_temp.t('DB-12','Database constraint blocks simultaneous double booking', ok, '');
end $$;

set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$
declare r json; n date := (now() at time zone 'Asia/Karachi')::date + 3; c int;
begin
  r := public.book_kit('test-k3', n, (n + time '19:00') at time zone 'Asia/Karachi', 2, 'Test group A');
  perform pg_temp.t('DB-13','Hidden kit cannot be booked', r->>'code' = 'no_kit', r::text);
  select count(*) into c from public.events;
  perform pg_temp.t('DB-14','Customers cannot read the activity log', c = 0, c || ' visible');
  r := public.set_admin('00000000-0000-0000-0000-0000000000a2', true);
  perform pg_temp.t('DB-15','Customers cannot make anyone admin', r->>'code' = 'not_admin', r::text);
end $$;
reset role;
update public.settings set max_hours = 3 where id = 1;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000ad');
do $$
declare r json; n date := (now() at time zone 'Asia/Karachi')::date + 4; c int;
begin
  r := public.book_kit('test-k1', n, (n + time '15:00') at time zone 'Asia/Karachi', 4, 'Admin test');
  perform pg_temp.t('DB-16','Longest booking setting is enforced (max 3 h)', r->>'code' = 'hours', r::text);
  select count(*) into c from public.events where ref is not null and type = 'created';
  perform pg_temp.t('DB-17','Every new booking is recorded in the activity log', c >= 2, c || ' created events');
  r := public.set_admin('00000000-0000-0000-0000-0000000000ad', false);
  perform pg_temp.t('DB-18','Admins cannot remove their own admin access', r->>'code' = 'self', r::text);
  r := public.set_admin('00000000-0000-0000-0000-0000000000a2', true);
  perform pg_temp.t('DB-19','Admins can promote another account', (r->>'ok')::boolean, r::text);
end $$;

reset role;
-- build your own kit
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$
declare r json; n date := (now() at time zone 'Asia/Karachi')::date + 5; s timestamptz := (n + time '19:00') at time zone 'Asia/Karachi'; c int;
begin
  r := public.book_kit('test-byo', n, s, 2, 'Test group A', p_items => array['tg-a','tg-b']);
  perform pg_temp.t('DB-20','Build-your-own booking prices the games picked (50 + 100 + 200)', (r->>'ok')::boolean and (r->'booking'->>'price')::int = 350, r::text);
  r := public.book_kit('test-byo', n, s + interval '1 hour', 2, 'Test group A', p_items => array['tg-b']);
  perform pg_temp.t('DB-21','A game with 2 copies can go to two groups at once', (r->>'ok')::boolean, r::text);
  r := public.book_kit('test-byo', n, s + interval '1 hour', 2, 'Test group A', p_items => array['tg-a']);
  perform pg_temp.t('DB-22','The last copy of a game cannot be booked twice', r->>'code' = 'game_busy' and r->>'game' = 'Game A', r::text);
  r := public.book_kit('test-byo', n, s, 2, 'Test group A', p_items => array[]::text[]);
  perform pg_temp.t('DB-23','An empty box is rejected', r->>'code' = 'no_items', r::text);
  r := public.book_kit('test-byo', n, s + interval '6 hours', 1, 'Test group A', p_items => array['tg-x']);
  perform pg_temp.t('DB-24','Hidden games cannot be picked', r->>'code' = 'no_game', r::text);
end $$;
reset role;
-- waitlist and feedback: anyone can add, only admins can read
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true), set_config('request.jwt.claim.sub', '', true);
insert into public.waitlist (user_id, name, hostel, group_size, accept_750, heard, consent) values (null, 'Test signup', 'H-1', 6, 'acceptable', 'instagram', true);
insert into public.feedback (user_id, rating, accept_750, consent) values (null, 5, 'acceptable', true);
reset role;
set local role authenticated;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1');
do $$ declare c int; begin
  select count(*) into c from public.waitlist;
  perform pg_temp.t('DB-25','Customers cannot read the waitlist', c = 0, c || ' visible');
end $$;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000ad');
do $$ declare c int; d int; begin
  select count(*) into c from public.waitlist where name = 'Test signup';
  perform pg_temp.t('DB-26','Signing up for the waitlist works without an account, and admins see it', c = 1, c || ' found');
  select count(*) into d from public.feedback where rating = 5;
  perform pg_temp.t('DB-27','Feedback works without an account, and admins see it', d >= 1, d || ' found');
end $$;
reset role;
select * from results order by id;
rollback;
