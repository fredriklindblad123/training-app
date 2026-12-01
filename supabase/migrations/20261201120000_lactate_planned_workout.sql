-- Laktat kopplat till ett planerat pass (2026-12-01, begärt): laktatet
-- matas in per planerad intervall ("6 × 5 min" blir sex rader), också innan
-- passet kommit från klockan. Raderna märks "Rep n"; när passet synkats
-- hamnar de på motsvarande rep i varvtabellen (lib/day-laps.ts).

alter table lactate_tests
  add column planned_workout_id uuid references planned_workouts(id) on delete set null;
