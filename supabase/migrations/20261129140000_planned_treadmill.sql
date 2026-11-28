-- Ett planerat pass kan köras på ett mätt löpband (2026-11-29).
--
-- Löparen (eller tränaren) väljer bandet på passet. Appen visar då vad
-- bandet ska ställas på för passets planerade fart, räknat med bandets
-- kalibrering (treadmill_calibrations), och synken räknar om farten i
-- löparens Garmin-kommentar med samma band. Tomt = inget band valt; då
-- gäller löparens eget band (profiles.treadmill_id) för synken.

alter table planned_workouts
  add column treadmill_id uuid references treadmills(id) on delete set null;
