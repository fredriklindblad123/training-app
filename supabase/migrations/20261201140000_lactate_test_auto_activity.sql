-- Planerat laktattest kopplas till klockans pass när det kommer in
-- (2026-12-01, begärt). Fylls testet i innan klockan synkat finns inget pass
-- att koppla till; utan det här blev testet och Garmin-passet aldrig ihopkopplade.
--
-- Bara tester som hör till ett planerat laktattest (planned_workout_id),
-- inte ett fristående test från Laktat-sidan: ett labbtest hos Aktivitus
-- ska inte kopplas till dagens distanspass.
--
-- Ett pass som någon valt själv i formuläret (activity_auto = false och
-- activity_id satt) rörs aldrig. Ett automatiskt valt pass byts om ett
-- bättre kommer in samma dag: löpband före ute när testet gjordes på
-- löpband, sedan längst.
--
-- Kopplingen ändrar inga värden. Testets fart, puls, laktat och Borg är de
-- som matats in för hand; Garmin-passet är det genomförda passet.

alter table lactate_tests
  add column activity_auto boolean not null default false;

create or replace function link_planned_lactate_tests() returns trigger
language plpgsql
set search_path = public
as $$
declare
  day date := (new.start_time at time zone 'Europe/Stockholm')::date;
begin
  if new.source is distinct from 'garmin' or coalesce(new.activity_type, '') not ilike '%running%' then
    return new;
  end if;

  update lactate_tests t
     set activity_id = (
           select a.id
             from activities a
            where a.user_id = t.user_id
              and a.source = 'garmin'
              and a.activity_type ilike '%running%'
              and (a.start_time at time zone 'Europe/Stockholm')::date = t.tested_on
            order by (a.activity_type in ('treadmill_running', 'indoor_running')) = (t.surface = 'lopband') desc,
                     a.duration_seconds desc nulls last
            limit 1
         ),
         activity_auto = true
   where t.user_id = new.user_id
     and t.planned_workout_id is not null
     and t.tested_on = day
     and (t.activity_id is null or t.activity_auto);

  return new;
end;
$$;

create trigger activities_link_planned_lactate_tests
  after insert or update of duration_seconds, activity_type, start_time on activities
  for each row execute function link_planned_lactate_tests();
