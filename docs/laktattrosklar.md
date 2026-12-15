# Laktattrösklar: förslag, aktivt test och vilka trösklar som gäller när

Infört 2026-12-15. Koden: `web/src/lib/lactate-thresholds.ts` (förslaget),
`web/src/lib/threshold-history.ts` (vilka trösklar som gäller vilken dag),
`web/src/components/ThresholdPanel.tsx` (tolkningen på Laktat), migrationen
`20261215120000_lactate_test_active.sql`.

## Fallgropar

- **Förslaget är prövat mot ett enda test med facit.** Det är Aktivitus
  stegtest 29/9. Regeln är rimlig, men den är inte bevisad. Skärmen kallar
  den därför ett förslag, och det som sparas är alltid tolkarens värden.
- **Ett nytt aktivt test gäller inte bakåt.** Allt som räknar tröskelbaserat
  på pass ur det förflutna ska hämta trösklarna med
  `thresholdsOn(history, profile, passetsDatum)`, inte läsa
  `profiles.lt1_hr/lt2_hr` direkt. Profilen visar bara trösklarna *nu*.
- **Det äldsta aktiva testet gäller också bakåt.** Det finns inget före det.
  Att släppa trösklarna helt hade tömt alla vyer bakåt. Zonerna
  (`zone-sources.ts`) gör samma val.
- **Handinmatade trösklar under Inställningar vinner för perioden efter det
  senaste aktiva testet.** Annars hade en ändring där inte fått någon
  verkan. Laktatsidan säger ut när profilen och det senaste testet skiljer
  sig.
- **Pulszonerna (tid i zon) styrs inte av aktivt test.** De räknas av
  `compute_lab_zones` mot `hr_zone_sets`, som bara har laboratoriets zoner.
  Att härleda fem zoner ur LT1 och LT2 vore ett nytt mått. Det måste prövas
  innan det byggs.
- **Översikten (dashboard) använder profilens trösklar.** Den visar dagens
  pass, och för dem gäller alltid trösklarna nu. Veckans plan mot utfall kan
  ha några dagar före ett test som blev aktivt mitt i veckan. Det är känt
  och har lämnats så.

## Förslaget

| | Regel | 29/9, appen | 29/9, laboratoriet |
|---|---|---|---|
| LT1 | sista steget under lägsta laktatet under arbete + 1,0 mmol/l | 13,0 km/h, 183 | 13,0 km/h, 183 |
| LT2 | farten där kurvan passerar 4 mmol/l, linjärt mellan stegen | 14,5 km/h, 195 | 15,0 km/h, 197 |

Vilovärdet före start räknas inte. Det är ofta högre än de första stegen:
på 29/9 var det 1,3 mmol/l mot 0,9 på 10 och 11 km/h.

Prövade metoder för LT2 på 29/9. Kolumnen "utan sista steget" visar resultatet
om testet hade brutits ett steg tidigare.

| Metod | km/h | utan sista steget |
|---|---|---|
| Dmax | 13,9 | – |
| Modifierad Dmax (Bishop) | 14,0 | 13,3 |
| Exponentiell Dmax | 14,2 | 13,2 |
| Lägsta + 1,5 mmol/l | 13,7 | – |
| Lägsta + 2,0 mmol/l | 14,1 | – |
| 4 mmol/l | 14,55 | 14,55 |

Alla metoder hamnar under laboratoriets 15,0. 4 mmol/l ligger närmast och
är den enda som står still när testet bryts tidigare. Det sista steget på
29/9 var bara 3:00 av 4:00, så den stabiliteten behövs.

4 mmol/l är en fast nivå. För en löpare vars tröskel ligger långt från den
blir förslaget fel, och därför går det att justera.

## Aktivt test

- `lactate_tests.active`: testets LT1 och LT2 är löparens trösklar från
  `tested_on` tills nästa aktiva test.
- Efter varje ändring sätter `syncProfileThresholds` (i `laktat/actions.ts`)
  profilen till det senaste aktiva testets värden. Finns inget aktivt test
  kvar rensas profilen, men bara om den fortfarande har det borttagna
  testets värden.
- Dagvyn räknar plan mot utfall och passgranskning mot dagens trösklar.
- Trender använder trösklarna i periodens slut. Byttes de under perioden
  gäller följande:
  - Pulsvyn i växlarna och pulsen på distanspassen räknar bara pass från
    bytet, och det står utskrivet.
  - Graferna över tid ritar varje periods LT-linjer för sig.
  - Fartvyn räknar hela perioden. Den bygger inte på trösklarna.
