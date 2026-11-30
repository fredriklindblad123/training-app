-- Klockans värden och testledarens värden var för sig (2026-11-30, begärt).
--
-- Ett stick från ett pass sparade tidigare EN fart och EN puls: förifyllda
-- från klockan och kanske ändrade av den som tog testet. Efteråt gick det
-- inte att se vilket som var vilket. Nu:
--   speed_kmh, heart_rate         = testledarens egna värden (null = inget angett)
--   garmin_speed_kmh, garmin_heart_rate, garmin_duration_seconds
--                                 = klockans värden för varvet, en ögonblicksbild
--                                   när testet sparades
--   split_index                   = klockans varv (merged_splits) som sticket hör till
-- Garmin-synken rör aldrig lactate_samples, så inget av detta skrivs över.

alter table lactate_samples
  add column split_index integer,
  add column garmin_speed_kmh numeric(4,2),
  add column garmin_heart_rate integer,
  add column garmin_duration_seconds numeric;
