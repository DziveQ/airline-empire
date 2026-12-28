/**
 * Scheduled maintenance checks, deferred defects (MEL) and repair data.
 * Edit freely: everything here is data.
 *
 * 'p' = public figure as best known, rounded (for example from published
 * maintenance planning document intervals); not copied from an official
 * document in this repository. 'e' = estimate made for the game.
 * Check downtimes for heavy checks are game pacing (see data/timing.ts).
 */
import type { AircraftCategory } from './aircraft';

export type CheckType = 'A' | 'C';

export interface CheckInterval {
  /** Flight hours, flight cycles and calendar days; the check is due at whichever comes first. */
  fh: number;
  fc: number;
  days: number;
  src: 'p' | 'e';
}

/**
 * Check intervals by category. A320 family: A-check 750 FH / 750 FC / 120
 * days and C-check 7,500 FH / 5,000 FC / 24 months in recent MPD revisions
 * ('p'); other categories are estimates of the same order.
 */
export const CHECK_INTERVALS: Record<CheckType, Record<AircraftCategory, CheckInterval>> = {
  A: {
    turboprop: { fh: 500, fc: 500, days: 90, src: 'e' },
    regional: { fh: 600, fc: 600, days: 100, src: 'e' },
    narrowbody: { fh: 750, fc: 750, days: 120, src: 'p' },
    widebody: { fh: 800, fc: 400, days: 120, src: 'e' },
    jumbo: { fh: 800, fc: 400, days: 120, src: 'e' },
    freighter: { fh: 750, fc: 600, days: 120, src: 'e' },
  },
  C: {
    turboprop: { fh: 5000, fc: 5000, days: 730, src: 'e' },
    regional: { fh: 6000, fc: 5000, days: 730, src: 'e' },
    narrowbody: { fh: 7500, fc: 5000, days: 730, src: 'p' },
    widebody: { fh: 10000, fc: 3000, days: 730, src: 'e' },
    jumbo: { fh: 10000, fc: 3000, days: 730, src: 'e' },
    freighter: { fh: 7500, fc: 4000, days: 730, src: 'e' },
  },
};

export const CHECKS = {
  /** A-check labour and materials (e): about 400 man-hours at 75 USD plus parts, scaled by category. */
  aCheckUsd: { turboprop: 18_000, regional: 25_000, narrowbody: 40_000, widebody: 70_000, jumbo: 90_000, freighter: 45_000 } as Record<AircraftCategory, number>,
  /** Engineers tied up during an A-check and a C-check (e). */
  aCheckEngineers: 3,
  cCheckEngineers: 8,
  /** Daily check (pre-flight inspection by a certifying engineer): at least every 48 h (e; MPD daily-check intervals are 24-48 h). */
  dailyIntervalH: 48,
  /** Done in overnight or other long ground time once this much time has passed since the last one (e). */
  dailyPlanAfterH: 20,
  /** Done in a short turnaround (delaying it) only when this close to the interval limit (e). */
  dailyForceAfterH: 44,
  /** Daily check duration and cost (e). */
  dailyCheckMin: 60,
  dailyCheckUsd: 350,
  /** Third-party MRO: available at airports of this size and up, slower and dearer than an own hangar (e). */
  mroMinAirportSize: 3,
  mroCostFactor: 1.4,
  mroTimeFactor: 1.25,
  /** Maintenance controllers start a check this early (share of the interval used) when a suitable gap exists. */
  planFromShare: 0.85,
  /** Without maintenance controllers, a check starts only when due. */
  unplannedShare: 1,
};

/** Standard MEL repair intervals by category in calendar days ('p'; category A items carry their own limit). */
export const MEL_DAYS = { B: 3, C: 10, D: 120 } as const;
export type MelCategory = keyof typeof MEL_DAYS;

export interface DefectEffects {
  /** Maximum flight level while deferred. */
  maxFL?: number;
  /** Take-off runway requirement multiplier. */
  runwayFactor?: number;
  /** Landing distance multiplier. */
  landingFactor?: number;
  /** Brake cooling time multiplier. */
  brakeCoolFactor?: number;
  /** Extra turnaround minutes (ground power, air start). */
  extraTurnMin?: number;
  /** Ground equipment cost per turnaround, USD. */
  groundUsd?: number;
  /** No dispatch when thunderstorms are forecast at departure or destination. */
  noThunderstorm?: boolean;
  /** Passenger satisfaction points. */
  satisfaction?: number;
}

export interface DefectDef {
  id: string;
  name: string;
  /** ATA chapter. */
  ata: string;
  /** MEL category when it may be deferred; null = no-go item (aircraft on ground until fixed). */
  mel: MelCategory | null;
  /** Relative frequency. */
  weight: number;
  /** Repair time once parts and engineers are there, hours. */
  repairHours: number;
  /** Engineers needed for the repair. */
  engineers: number;
  /** Parts and materials, USD. */
  partUsd: number;
  /** Operational restrictions while deferred. */
  effects: DefectEffects;
  src: 'e';
  note?: string;
}

/** Technical defects written up in the tech log (all estimates). */
export const DEFECTS: DefectDef[] = [
  { id: 'apu', name: 'APU inoperative', ata: '49', mel: 'C', weight: 12, repairHours: 3, engineers: 2, partUsd: 9_000, effects: { extraTurnMin: 10, groundUsd: 180 }, src: 'e', note: 'Ground power and air start unit needed at every turnaround' },
  { id: 'pack', name: 'One air-conditioning pack inoperative', ata: '21', mel: 'C', weight: 10, repairHours: 2, engineers: 2, partUsd: 6_000, effects: { maxFL: 315, satisfaction: -2 }, src: 'e', note: 'Single-pack operation limits the cruise level' },
  { id: 'wxr', name: 'Weather radar inoperative', ata: '34', mel: 'C', weight: 7, repairHours: 2, engineers: 1, partUsd: 15_000, effects: { noThunderstorm: true }, src: 'e', note: 'No dispatch into forecast thunderstorms' },
  { id: 'rev', name: 'One thrust reverser deactivated', ata: '78', mel: 'C', weight: 8, repairHours: 4, engineers: 2, partUsd: 12_000, effects: { landingFactor: 1.1 }, src: 'e' },
  { id: 'brake', name: 'One main wheel brake deactivated', ata: '32', mel: 'B', weight: 8, repairHours: 2, engineers: 2, partUsd: 7_000, effects: { landingFactor: 1.15, runwayFactor: 1.05, brakeCoolFactor: 1.3 }, src: 'e' },
  { id: 'lav', name: 'Lavatory inoperative', ata: '38', mel: 'C', weight: 14, repairHours: 1, engineers: 1, partUsd: 800, effects: { satisfaction: -3 }, src: 'e' },
  { id: 'ife', name: 'In-flight entertainment partly inoperative', ata: '44', mel: 'D', weight: 12, repairHours: 2, engineers: 1, partUsd: 2_500, effects: { satisfaction: -2 }, src: 'e' },
  { id: 'oven', name: 'Galley oven inoperative', ata: '25', mel: 'D', weight: 10, repairHours: 1, engineers: 1, partUsd: 3_000, effects: { satisfaction: -2 }, src: 'e', note: 'Fewer hot meals on board' },
  { id: 'tyre', name: 'Main wheel tyre worn or cut', ata: '32', mel: null, weight: 7, repairHours: 1, engineers: 2, partUsd: 3_500, effects: {}, src: 'e' },
  { id: 'hyd', name: 'Hydraulic leak', ata: '29', mel: null, weight: 4, repairHours: 4, engineers: 2, partUsd: 8_000, effects: {}, src: 'e' },
  { id: 'avionics', name: 'Flight control computer fault', ata: '27', mel: null, weight: 3, repairHours: 2, engineers: 2, partUsd: 45_000, effects: {}, src: 'e', note: 'Line-replaceable unit change' },
  { id: 'flap', name: 'Flap actuator fault', ata: '27', mel: null, weight: 2, repairHours: 8, engineers: 3, partUsd: 30_000, effects: {}, src: 'e' },
  { id: 'engine', name: 'Engine damage found on inspection (bird strike)', ata: '72', mel: null, weight: 1, repairHours: 20, engineers: 4, partUsd: 90_000, effects: {}, src: 'e', note: 'Borescope inspection and module repair or engine change' },
];

export const DEFECT_BY_ID: Record<string, DefectDef> = Object.fromEntries(DEFECTS.map((d) => [d.id, d]));

export const REPAIRS = {
  /** Cheap common parts (wheels, filters, lamps) are held in airline or pooled stock at larger airports (size 3 and up) (e). */
  stockedPartUsd: 5_000,
  /** Tech-log defects per flight relative to the old breakdown probability; most are deferrable (e). */
  defectRateFactor: 5,
  /** Parts in stock at an own base with a maintenance hangar; elsewhere they travel as AOG shipments (e). */
  partsShipHours: 8,
  /** AOG courier cost on top of the part, USD (e). */
  aogShipUsd: 2_500,
  /** Engineers at an outstation without an own base come from a contractor after a call-out (e). */
  contractorCallOutHours: 2,
  contractorCostFactor: 1.5,
  /** Labour rate per engineer-hour, USD (e). */
  labourUsdPerHour: 85,
};
