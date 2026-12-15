-- Aktivt stegtest (2026-12-15, begärt).
--
-- Ett aktivt test är ett vars LT1 och LT2 används som löparens trösklar,
-- från testdatumet och framåt. Ett nyare aktivt test ersätter det förra
-- bara från sitt eget datum: pass före det räknas fortfarande mot trösklarna
-- som gällde då. Det äldsta aktiva testet gäller också bakåt, eftersom det
-- inte finns något före det. Se web/src/lib/threshold-history.ts.
--
-- profiles.lt1_hr/lt2_hr är fortfarande "trösklarna nu" och hålls i takt
-- med det senaste aktiva testet av appen.

alter table public.lactate_tests
  add column if not exists active boolean not null default false;

comment on column public.lactate_tests.active is
  'Testets LT1/LT2 är löparens trösklar från tested_on tills nästa aktiva test.';

-- Det som redan gällde: stegtest vars trösklar är profilens (Aktivitus 29/9).
update public.lactate_tests t
   set active = true
  from public.profiles p
 where p.id = t.user_id
   and t.kind = 'steg'
   and t.lt2_hr is not null
   and t.lt2_hr = p.lt2_hr
   and coalesce(t.lt1_hr, -1) = coalesce(p.lt1_hr, -1);
