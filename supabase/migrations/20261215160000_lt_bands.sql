-- Tid i tre band ur LT1 och LT2 i stället för fem pulszoner (2026-12-15,
-- begärt: "pulszonerna som används för Form är låg, mellan, hög, vilket
-- utgår från LT1 och LT2. Är det inte det vi ska förhålla oss till?").
--
-- Varje aktivitet får sekunder under LT1, mellan LT1 och LT2 och på eller
-- över LT2, räknat ur pulskurvan mot trösklarna som gällde på passets dag:
--
--   aktiva stegtest (lactate_tests.active), äldst först. Ett test gäller
--   från sitt datum till nästa; före det första gäller det första. Från det
--   senaste aktiva testet gäller profilens värden (trösklarna nu, som kan
--   ha justerats för hand). Utan aktiva test: profilens värden.
--
-- Samma regel som web/src/lib/threshold-history.ts thresholdsOn. Ändras den
-- ena ska den andra ändras.
--
-- Ersätter de fem zonerna (compute_lab_zones, hr_zone_sets) i appens vyer.
-- Där slogs zon 1–2 / 3 / 4–5 ihop till tre band, vilket lade bandgränsen
-- uppåt vid Aktivitus Z4 (193), 4 slag under LT2 (197). Nu går den vid LT2.
-- De gamla kolumnerna och funktionen ligger kvar orörda.

alter table public.activities
  add column if not exists lt_band_low_seconds numeric,
  add column if not exists lt_band_mid_seconds numeric,
  add column if not exists lt_band_high_seconds numeric,
  add column if not exists lt_band_lt1 integer,
  add column if not exists lt_band_lt2 integer;

comment on column public.activities.lt_band_low_seconds is 'Sekunder under LT1 (pulskurvan), mot trösklarna som gällde på passets dag.';
comment on column public.activities.lt_band_mid_seconds is 'Sekunder från LT1 till under LT2.';
comment on column public.activities.lt_band_high_seconds is 'Sekunder på eller över LT2.';
comment on column public.activities.lt_band_lt1 is 'LT1 som banden räknades mot.';
comment on column public.activities.lt_band_lt2 is 'LT2 som banden räknades mot.';

create or replace function compute_lt_bands(p_user_id uuid, p_activity_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  with tests as (
    select tested_on, lt1_hr, lt2_hr,
      row_number() over (order by tested_on, created_at) as rn
    from lactate_tests
    where user_id = p_user_id and kind = 'steg' and active
  ),
  prof as (select lt1_hr, lt2_hr from profiles where id = p_user_id),
  target as (
    select a.id, (a.start_time at time zone 'Europe/Stockholm')::date as day
    from activities a
    where a.user_id = p_user_id
      and (p_activity_id is null or a.id = p_activity_id)
  ),
  chosen as (
    select t.id,
      coalesce(
        (select k.rn from tests k where k.tested_on <= t.day order by k.rn desc limit 1),
        1
      ) as rn
    from target t
  ),
  th as (
    select c.id,
      case
        when (select count(*) from tests) = 0 or c.rn = (select max(rn) from tests) then (select lt1_hr from prof)
        else k.lt1_hr
      end as lt1,
      case
        when (select count(*) from tests) = 0 or c.rn = (select max(rn) from tests) then (select lt2_hr from prof)
        else k.lt2_hr
      end as lt2
    from chosen c
    left join tests k on k.rn = c.rn
  ),
  samples as (
    select th.id, u.hr,
      u.off - lag(u.off) over (partition by th.id order by u.i) as dt
    from th
    join activity_hr_streams s on s.activity_id = th.id
    cross join lateral unnest(s.offsets, s.hr) with ordinality as u(off, hr, i)
    where th.lt1 is not null and th.lt2 is not null
  ),
  totals as (
    select sm.id,
      sum(sm.dt) filter (where sm.hr < th.lt1) as lo,
      sum(sm.dt) filter (where sm.hr >= th.lt1 and sm.hr < th.lt2) as mid,
      sum(sm.dt) filter (where sm.hr >= th.lt2) as hi
    from samples sm
    join th on th.id = sm.id
    where sm.hr > 0 and sm.dt > 0 and sm.dt <= 30
    group by sm.id
  ),
  result as (
    select th.id,
      case when t.id is not null then th.lt1 end as lt1,
      case when t.id is not null then th.lt2 end as lt2,
      coalesce(t.lo, case when t.id is not null then 0 end) as lo,
      coalesce(t.mid, case when t.id is not null then 0 end) as mid,
      coalesce(t.hi, case when t.id is not null then 0 end) as hi
    from th left join totals t on t.id = th.id
  )
  update activities a set
    lt_band_low_seconds = r.lo,
    lt_band_mid_seconds = r.mid,
    lt_band_high_seconds = r.hi,
    lt_band_lt1 = r.lt1,
    lt_band_lt2 = r.lt2
  from result r
  where a.id = r.id
    and (a.lt_band_low_seconds is distinct from r.lo
      or a.lt_band_mid_seconds is distinct from r.mid
      or a.lt_band_high_seconds is distinct from r.hi
      or a.lt_band_lt1 is distinct from r.lt1
      or a.lt_band_lt2 is distinct from r.lt2);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function compute_lt_bands(uuid, uuid) from public, anon, authenticated;

-- Ny kurva: räkna om aktivitetens zontid, band och varv.
create or replace function activity_hr_streams_recompute()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform compute_lab_zones(new.user_id, new.activity_id);
  perform compute_lt_bands(new.user_id, new.activity_id);
  perform compute_split_hr(new.activity_id);
  return new;
end;
$$;

-- Ett stegtest blir aktivt, slutar vara det, får nya trösklar eller tas
-- bort: räkna om löparens band.
create or replace function lactate_tests_recompute_bands()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(new.kind, old.kind) = 'steg' and (
       tg_op <> 'UPDATE'
       or new.active is distinct from old.active
       or new.lt1_hr is distinct from old.lt1_hr
       or new.lt2_hr is distinct from old.lt2_hr
       or new.tested_on is distinct from old.tested_on)
     and (coalesce(new.active, false) or coalesce(old.active, false)) then
    perform compute_lt_bands(coalesce(new.user_id, old.user_id));
  end if;
  return null;
end;
$$;

drop trigger if exists lactate_tests_recompute_bands on lactate_tests;
create trigger lactate_tests_recompute_bands
  after insert or update or delete on lactate_tests
  for each row execute function lactate_tests_recompute_bands();

-- Trösklarna nu ändras (synk från aktivt test eller för hand).
create or replace function profiles_recompute_bands()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform compute_lt_bands(new.id);
  return null;
end;
$$;

drop trigger if exists profiles_recompute_bands on profiles;
create trigger profiles_recompute_bands
  after update of lt1_hr, lt2_hr on profiles
  for each row
  when (old.lt1_hr is distinct from new.lt1_hr or old.lt2_hr is distinct from new.lt2_hr)
  execute function profiles_recompute_bands();

-- Fyll i för alla med trösklar.
select compute_lt_bands(id) from profiles where lt1_hr is not null and lt2_hr is not null;
