/**
 * Every duration in the game, in one place.
 *
 * The world runs in real time (1 game second = 1 real second), so these are
 * real hours. Most are game-pacing choices, not real-world figures: a real
 * C-check takes weeks and a new aircraft takes years to build, which would
 * leave a new player with nothing to do. Values that are real-world estimates
 * say so. Early items are short on purpose so there is always something
 * finishing soon; later levels take days.
 */
export const TIMING = {
  /**
   * Research points accrue every hour at this multiple of the daily rate, so
   * a 150 RP first technology takes about 1.5 hours at the default budget and
   * the 12,000 RP top technologies take about 5 days. Game pacing.
   */
  researchRpPerHourFactor: 44,
  /** Executive skill training, by target level (1-based). Game pacing. */
  skillTrainingHours: [1, 4, 12, 24, 48, 96],
  /** Company upgrade installation, by target level (1-based). Game pacing. */
  upgradeInstallHours: [1, 6, 24, 72, 168],
  /** Base facility construction, by target level (1-based). Game pacing. */
  facilityBuildHours: [2, 12, 36, 96, 192, 336],
  /** A new-build aircraft arrives after this many hours per catalogue lead day. Game pacing. */
  newDeliveryHoursPerLeadDay: 0.5,
  /** Leased-new aircraft from a lessor's order book. Game pacing. */
  lessorDeliveryHours: 12,
  /** Used aircraft (bought or leased from the second-hand market). Game pacing. */
  usedDeliveryHours: 6,
  /** Cabin reconfiguration downtime. Game pacing. */
  refitHours: 12,
  /** Ferry and acceptance after a base transfer. Game pacing. */
  transferHours: 6,
  /** Heavy (C) check downtime before modifiers. Game pacing; real checks take 1-4 weeks. */
  cCheckHours: { narrowbody: 24, widebody: 36, minimum: 8 },
  /** A-check downtime: one night shift (estimate of a typical overnight A-check). */
  aCheckHours: 8,
  /** Pilot type rating course when crew planners move a crew pair to another type. Game pacing; a real course takes 4-8 weeks. */
  typeRatingHours: 48,
  /** Hiring lead time by staff category, in days (pipeline is processed daily). Game pacing. */
  hireDays: { pilots: 3, firstOfficers: 2, cabinCrew: 1, engineers: 2, groundStaff: 1, operations: 1, finance: 1, marketing: 1, dispatchers: 1, crewPlanners: 1, mxControllers: 1 } as Record<string, number>,
  /** First officer to captain upgrade training, in days. Game pacing. */
  promotionDays: 3,
  /** Away time after which the player gets a "While you were away" report. */
  awayReportAfterMs: 10 * 60_000,
} as const;

export function levelHours(table: readonly number[], level: number): number {
  return table[Math.min(table.length, Math.max(1, level)) - 1];
}
