# Laktattrösklar: förslag, aktivt test och vilka trösklar som gäller när

Infört 2026-12-15. Koden: `web/src/lib/lactate-thresholds.ts` (förslaget),
`web/src/lib/threshold-history.ts` (vilka trösklar som gäller vilken dag),
`web/src/components/ThresholdPanel.tsx` (tolkningen på Laktat), banden i
`web/src/lib/zone-sources.ts`, migrationerna `20261215120000_lactate_test_active.sql`
och `20261215160000_lt_bands.sql`.

## Fallgropar

- **Förslaget är prövat mot ett enda test med facit.** Det är Aktivitus
  stegtest 29/9. Regeln är rimlig, men den är inte bevisad. Skärmen kallar
  den därför ett förslag, och det som sparas är alltid tolkarens värden.
- **Ett nytt aktivt test gäller inte bakåt.** Allt som räknar tröskelbaserat
  på pass ur det förflutna ska hämta trösklarna med
  `thresholdsOn(history, profile, passetsDatum)`, inte läsa
  `profiles.lt1_hr/lt2_hr` direkt. Profilen visar bara trösklarna *nu*.
- **Det äldsta aktiva testet gäller också bakåt.** Det finns inget före det.
  Att släppa trösklarna helt hade tömt alla vyer bakåt. Banden
  (`compute_lt_bands`) gör samma val.
- **Handinmatade trösklar under Inställningar vinner för perioden efter det
  senaste aktiva testet.** Annars hade en ändring där inte fått någon
  verkan. Laktatsidan säger ut när profilen och det senaste testet skiljer
  sig.
- **Banden räknas i databasen, inte i appen.** `compute_lt_bands` körs när
  en pulskurva kommer in, när ett stegtest blir aktivt eller ändras, och när
  profilens LT1/LT2 ändras. Varje pass sparar också trösklarna det räknades
  mot (`lt_band_lt1/lt2`). Ett nytt band-mått ska läsa kolumnerna, inte
  räkna om ur `profiles`.
- **Plats 1 och 3 är noll.** I appen ligger banden i den gamla
  femzonsvektorn `labZoneSeconds` på plats 0, 2 och 4. Kod som visar zoner
  ska bara visa de platserna när banden används (`LT_BAND_INDEXES`).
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

## Tid i zon: tre band

Sedan 2026-12-15 visas tid i zon i tre band, inte i fem zoner:

| Band | Puls |
|---|---|
| Under LT1 | under LT1 |
| LT1–LT2 | LT1 till LT2 − 1 |
| Över LT2 | LT2 och över |

Gränserna är desamma som Form räknar med. De fem zonerna användes inte
till något annat än att visas, och två av deras gränser var lånade ur
Aktivitus rapport, inte uppmätta. Banden har inga lånade gränser.

Utfall på produktionsdata vid bytet, timmar totalt:

| | Under LT1 | LT1–LT2 | Över LT2 | LT1 / LT2 |
|---|---|---|---|---|
| Alice | 258,2 | 51,7 | 2,4 | 183 / 197 |
| Fredrik | 16,6 | 10,1 | 1,2 | 150 / 167 |

Med Aktivitus fem zoner började tröskelzonen vid 193. Nu går gränsen exakt
vid LT2, så tid mellan 193 och 196 räknas som LT1–LT2.

Laboratoriets inskrivna zoner för 29/9 (`hr_zone_sets`) ligger kvar och
ritas bakom pulskurvan i testets diagram. Kolumnerna `lab_zone_*` och
`hr_zone_sets.derived` används inte längre. Ingen uppsättning med
`derived = true` hann skapas.
