-- Zoner räknade ur ett stegtests trösklar (2026-12-15, begärt, väg A).
--
-- När ett stegtest blir aktivt skapas en zonuppsättning ur dess LT1 och LT2
-- med Aktivitus struktur (web/src/lib/zones-from-thresholds.ts), giltig från
-- testdatumet. compute_lab_zones väljer redan uppsättningen som gällde på
-- passets datum, så de nya zonerna gäller bara framåt.
--
-- derived skiljer appens uppsättningar från dem som skrivits in ur en
-- laboratorierapport. Bara de härledda tas bort när testet slutar vara
-- aktivt eller raderas; laboratoriets zoner är källdata och rörs aldrig
-- automatiskt.

alter table public.hr_zone_sets
  add column if not exists derived boolean not null default false;

comment on column public.hr_zone_sets.derived is
  'Räknad av appen ur ett stegtests LT1/LT2 (inte inskriven ur en laboratorierapport).';
