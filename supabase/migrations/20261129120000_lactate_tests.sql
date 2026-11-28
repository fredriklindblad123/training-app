-- Laktattester som egen modell (2026-11-29).
--
-- Gruppen har en egen laktatmätare (TaiDoc, kalibrerad mot Olympiatoppen) och
-- ska mäta både stegtest, som Alices test på Aktivitus 29/9, och laktat under
-- vanliga pass, på löpband eller bana. Ett test är en rad i lactate_tests,
-- och varje stick är en rad i lactate_samples.
--
-- Varför en ny modell. Stegtestet låg i hr_zone_sets + lactate_test_steps,
-- och samma test låg dessutom som åtta lösa stick i lactate_readings. En
-- zonuppsättning är något man STYR efter; ett test är något man MÄTT. Ett
-- passtest ger inga zoner alls, och ett nytt stegtest ska inte flytta
-- zonerna förrän någon bestämt det. hr_zone_sets ligger kvar orörd och
-- styr zonerna som förut; ett test kan peka på den zonuppsättning det gav
-- (zone_set_id).
--
-- Mätaren sparas per test: ett laboratorievärde och ett TaiDoc-värde är
-- inte direkt jämförbara, och det ska synas i jämförelsen.
--
-- Farten är alltid VERKLIG fart. Ett test på löpband kan peka på ett mätt
-- band (treadmill_id); då sparas bandets visade fart i belt_speed_kmh och den
-- verkliga, omräknad med bandets kalibrering, i speed_kmh.

create table lactate_tests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  tested_on date not null,
  kind text not null check (kind in ('steg', 'pass')),
  surface text not null check (surface in ('lopband', 'bana_ute', 'bana_inne', 'vag')),
  incline_pct numeric,
  treadmill_id uuid references treadmills(id) on delete set null,
  analyzer text not null,
  activity_id uuid references activities(id) on delete set null,
  zone_set_id uuid references hr_zone_sets(id) on delete set null,
  -- Trösklarna som testet visade, satta av den som tolkat testet. Appen
  -- räknar inte fram dem själv.
  lt1_hr integer,
  lt1_speed_kmh numeric(4,1),
  lt2_hr integer,
  lt2_speed_kmh numeric(4,1),
  note text,
  created_by uuid not null references profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  check (lt1_hr is null or lt2_hr is null or lt1_hr < lt2_hr)
);

create index lactate_tests_user_idx on lactate_tests(user_id, tested_on desc);

create table lactate_samples (
  id uuid primary key default gen_random_uuid(),
  test_id uuid not null references lactate_tests(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  seq integer not null,
  -- "Vila", "Steg 3", "Efter rep 4" ...
  label text,
  -- Stegtest: sekunder från start när sticket togs (slutet av steget).
  offset_seconds integer,
  speed_kmh numeric(4,2),
  belt_speed_kmh numeric(4,2),
  heart_rate integer,
  lactate_mmol numeric(4,1) not null check (lactate_mmol >= 0 and lactate_mmol < 40),
  rpe integer check (rpe between 6 and 20),
  unique (test_id, seq)
);

create index lactate_samples_test_idx on lactate_samples(test_id, seq);

alter table lactate_tests enable row level security;
alter table lactate_samples enable row level security;

create policy "lactate_tests: egna eller coachad löpares"
  on lactate_tests for all
  using (
    auth.uid() = user_id
    or exists (select 1 from coach_athletes ca
               where ca.coach_id = auth.uid() and ca.athlete_id = lactate_tests.user_id)
  )
  with check (
    auth.uid() = user_id
    or exists (select 1 from coach_athletes ca
               where ca.coach_id = auth.uid() and ca.athlete_id = lactate_tests.user_id)
  );

create policy "lactate_samples: egna eller coachad löpares"
  on lactate_samples for all
  using (
    auth.uid() = user_id
    or exists (select 1 from coach_athletes ca
               where ca.coach_id = auth.uid() and ca.athlete_id = lactate_samples.user_id)
  )
  with check (
    auth.uid() = user_id
    or exists (select 1 from coach_athletes ca
               where ca.coach_id = auth.uid() and ca.athlete_id = lactate_samples.user_id)
  );

-- Alices stegtest på Aktivitus 29/9 flyttas in. Det ligger kvar i
-- hr_zone_sets (zonerna) och lactate_test_steps; det här är samma test i den
-- nya modellen, kopplat till zonuppsättningen och till passet.
with z as (
  select id, user_id, valid_from, lt1_hr, lt1_speed_kmh, lt2_hr, lt2_speed_kmh
  from hr_zone_sets
  where source = 'test_lactate' and label = 'Laktattest Aktivitus'
), t as (
  insert into lactate_tests (user_id, tested_on, kind, surface, incline_pct, analyzer,
                             activity_id, zone_set_id, lt1_hr, lt1_speed_kmh, lt2_hr, lt2_speed_kmh,
                             note, created_by)
  select z.user_id, z.valid_from, 'steg', 'lopband', 0, 'Aktivitus (laboratorium)',
         (select r.activity_id from lactate_readings r
           where r.user_id = z.user_id and r.measured_at::date = z.valid_from and r.activity_id is not null
           limit 1),
         z.id, z.lt1_hr, z.lt1_speed_kmh, z.lt2_hr, z.lt2_speed_kmh,
         'Stegtest 4 min per steg. Sista steget avbrutet efter cirka 3 min.', z.user_id
  from z
  returning id, user_id, zone_set_id
)
insert into lactate_samples (test_id, user_id, seq, label, offset_seconds, speed_kmh, heart_rate, lactate_mmol, rpe)
select t.id, t.user_id,
       row_number() over (partition by t.id order by s.offset_seconds) - 1,
       case when s.speed_kmh is null then 'Vila'
            else 'Steg ' || (row_number() over (partition by t.id order by s.offset_seconds) - 1) end,
       s.offset_seconds, s.speed_kmh, s.heart_rate, s.lactate_mmol, s.rpe
from t join lactate_test_steps s on s.zone_set_id = t.zone_set_id;
