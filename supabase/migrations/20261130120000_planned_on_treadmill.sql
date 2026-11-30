-- Ett planerat pass kan markeras som löpbandspass (2026-11-30, begärt),
-- oavsett om ett mätt band finns. Bandet (treadmill_id) väljs dessutom om
-- det är ett av de mätta; då visas vad bandet ska ställas på.

alter table planned_workouts
  add column on_treadmill boolean not null default false;

-- Pass där ett band redan valts går på band.
update planned_workouts set on_treadmill = true where treadmill_id is not null;
