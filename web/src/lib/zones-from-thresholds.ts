/* Fem pulszoner ur ett stegtests LT1 och LT2 (2026-12-15, begärt, väg A).
 *
 * Strukturen är Aktivitus, avläst ur deras rapport för testet 29/9 (Z1 <160,
 * Z2 160–183, Z3 183–193, Z4 193–200 = T− och T+, Z5 200–207; LT1 183,
 * LT2 197):
 *
 *   Z3 börjar vid LT1                        följer av testet
 *   Z4 är bandet runt LT2: T− under, T+ över  utgår från LT2
 *   Z5 börjar ovanför bandet, slutar vid max  utgår från LT2 och maxpuls
 *   Z2 börjar en bit under LT1               LÅNAT
 *
 * Fallgropar
 * - Två konstanter är LÅNADE från ett enda test och inte förklarade av
 *   Aktivitus: var Z2 börjar (23 slag under LT1) och bandets bredd runt LT2
 *   (4 under, 3 över). Med ett test går det inte att skilja "23 slag" från
 *   "87 % av LT1" eller "77 % av maxpuls" — alla ger 160 på 29/9 men olika
 *   svar på nästa test. Därför är zonerna ett förslag som går att justera,
 *   och skärmen säger vilka gränser som är lånade. Se docs/laktattrosklar.md.
 * - Slag och inte procent, för att avvikelsen ska vara lätt att se och
 *   justera: "23 slag under LT1" kan man kontrollräkna i huvudet.
 * - Kräver att LT2 ligger minst Z4_BELOW_LT2 + 1 slag över LT1, annars
 *   hamnar Z4 under Z3 (databasen kräver z2 < z3 < z4 < z5). */

/** Z2:s undre gräns, slag under LT1. Lånat från Aktivitus 29/9 (183 − 160). */
export const Z2_BELOW_LT1 = 23;
/** Z4 (T−) börjar så här många slag under LT2. Lånat (197 − 193). */
export const Z4_BELOW_LT2 = 4;
/** Z5 börjar så här många slag över LT2 (T+ slutar). Lånat (200 − 197). */
export const Z5_ABOVE_LT2 = 3;

export type ZoneBounds = { z2Low: number; z3Low: number; z4Low: number; z5Low: number; maxHr: number | null };

export function zonesFromThresholds(lt1Hr: number, lt2Hr: number, maxHr: number | null): ZoneBounds | null {
  const z = {
    z2Low: lt1Hr - Z2_BELOW_LT1,
    z3Low: lt1Hr,
    z4Low: lt2Hr - Z4_BELOW_LT2,
    z5Low: lt2Hr + Z5_ABOVE_LT2,
    maxHr: maxHr != null && maxHr > lt2Hr + Z5_ABOVE_LT2 ? maxHr : null,
  };
  return zoneOrderError(z) ? null : z;
}

/** Felet i klartext om gränserna inte ligger i ordning, annars null. */
export function zoneOrderError(z: ZoneBounds): string | null {
  if (!(z.z2Low < z.z3Low && z.z3Low < z.z4Low && z.z4Low < z.z5Low)) {
    return "Zongränserna måste stiga: Z2 < Z3 < Z4 < Z5.";
  }
  if (z.maxHr != null && z.maxHr <= z.z5Low) return "Maxpulsen måste ligga över där Z5 börjar.";
  if (z.z2Low < 60 || (z.maxHr ?? z.z5Low) > 240) return "En zongräns ser inte rätt ut.";
  return null;
}
