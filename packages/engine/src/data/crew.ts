/**
 * Flight crew rules and crew planning constants. Edit freely: everything here
 * is data.
 *
 * Duty limits follow EASA Air OPS flight time limitations (Regulation (EU)
 * No 83/2014, ORO.FTL and CS FTL.1) for acclimatised crews, simplified:
 * - 'p' = public regulatory figure, rounded as best known. Not copied from an
 *   official document in this repository; verify before treating as exact.
 * - 'e' = estimate made for the game.
 *
 * Not modelled: acclimatisation and time-zone crossing, split duty, standby
 * time counting towards the FDP, the 14/28-day and yearly duty and flight-time
 * limits, extended recovery rest, and individual pilots (crews are pairs).
 */

export const FTL = {
  /**
   * Maximum basic daily FDP in minutes by the local start time of the FDP,
   * for one or two sectors (ORO.FTL.205(b)(1) table) ('p'). Each entry is
   * [first local minute of the band, maximum FDP minutes]; a band runs to the
   * next entry. 17:00-04:59 is 11:00.
   */
  fdpBands: [
    [0, 660], [300, 720], [315, 735], [330, 750], [345, 765], [360, 780], [810, 765], [840, 750], [870, 735],
    [900, 720], [930, 705], [960, 690], [990, 675], [1020, 660],
  ] as [number, number][],
  /** FDP reduction per sector from the third sector (ORO.FTL.205(b)) ('p'). */
  perSectorReductionMin: 30,
  /** The basic FDP never drops below this ('p'). */
  minFdpMin: 540,
  /**
   * Augmented crew maximum FDP in minutes (CS FTL.1.205(c)) ('p'). Widebody
   * types carry class 1 rest facilities (bunks); narrowbodies class 3 (a
   * reclining seat). Limited to three sectors.
   */
  augmented: {
    class1: { 3: 960, 4: 1020 },
    class3: { 3: 840, 4: 900 },
  } as Record<'class1' | 'class3', Record<3 | 4, number>>,
  /** Ultra-long-haul beyond 17 h FDP needs a specific approval; assumed granted up to this (e). */
  ulrFdpMin: 1200,
  /** Commander's discretion: FDP may be extended by up to 2 h, 3 h with an augmented crew (ORO.FTL.205(f)) ('p'). */
  discretionMin: 120,
  discretionAugmentedMin: 180,
  /** Minimum rest at the home base: at least the preceding duty, and at least 12 h (ORO.FTL.235(a)) ('p'). */
  restHomeMin: 720,
  /** Minimum rest away from base: at least the preceding duty, and at least 10 h (ORO.FTL.235(b)) ('p'). */
  restAwayMin: 600,
  /** Duty hours in any 7 consecutive days (ORO.FTL.210(a)) ('p'). */
  maxDuty7dMin: 3600,
  /** Reporting time before the first departure of a duty (e; operators publish 45-60 min). */
  reportMin: 60,
  /** Post-flight duty after the last on-block (e). */
  postFlightMin: 30,
};

export const CREW_PLANNING = {
  /** Crew planners roster slip crews against the scheduled block plus this margin for winds and taxi (e). */
  blockBufferPct: 25,
  /** Share of each pilot pair available for flying on a given day; the rest is leave, training, office and days off (e). */
  availability: 0.8,
  /** Chance that a pilot reports sick at the start of a duty, per crew pair (e; airline sick rates run at 3-5% of days). */
  sickPerDuty: 0.012,
  /** A sick crew is off for this long (e). */
  sickHours: 48,
  /** Positioning a crew pair as passengers: ticket per pilot = base + per km (e). */
  positionTicketUsd: { base: 120, perKm: 0.09 },
  /** Positioning adds this to the flight time for check-in and transfers (e). */
  positionExtraMin: 90,
  /** Type rating course cost per pilot (e; commercial A320 or 737 type ratings run at 25,000-35,000 USD). */
  typeRatingUsdPerPilot: 30_000,
  /** Default share of crew pairs kept on standby at each base. */
  defaultStandbyPct: 10,
  /** Hotel and allowances per pilot per night away from base (e). */
  layoverUsdPerPilot: 180,
};

/**
 * Type ratings by aircraft family. Families not listed are their own rating.
 * Pilots rated on one family cannot fly another without a type rating course.
 * Common ratings ('p'): the A320ceo and A320neo families share one rating;
 * the 737NG and 737 MAX share one with differences training.
 */
export const TYPE_RATING: Record<string, string> = {
  A320ceo: 'A320',
  A320neo: 'A320',
  '737NG': '737',
  '737 MAX': '737',
  'E-Jet E2': 'E-Jet',
  A330neo: 'A330',
};

export function ratingOf(family: string): string {
  return TYPE_RATING[family] ?? family;
}
