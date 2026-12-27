/**
 * Aircraft weights, fuel capacity and dispatch constants used by flight
 * planning (systems/dispatch.ts). Edit freely: everything here is data.
 *
 * Sources and accuracy
 * - Fields marked 'p' in `src` are public manufacturer or type-certificate
 *   figures as best known, rounded (weights to 0.1 t, fuel to about 10 kg
 *   at 0.785-0.80 kg/L). They are not taken from an official document in
 *   this repository; verify before treating them as exact.
 * - Fields marked 'e' are estimates made to fit the type (for example
 *   freighter conversions, new types without published data).
 * - MTOW, range, cruise speed, runway length and average fuel burn are in
 *   data/aircraft.ts. Fuel flows derived below from the average burn are
 *   estimates.
 */

export interface PerfRow {
  /** Operating empty weight, tonnes (includes crew, catering and unusable fuel). */
  oewT: number;
  /** Maximum landing weight, tonnes. */
  mlwT: number;
  /** Maximum zero-fuel weight, tonnes. */
  mzfwT: number;
  /** Usable fuel capacity in kg (standard tanks unless noted). */
  fuelKg: number;
  /** Maximum certified flight level (hundreds of feet). */
  maxFL: number;
  /**
   * ETOPS approval in minutes for twin-engine types (0 = not approved).
   * -1 = three or four engines: exempt from twin-engine ETOPS limits here.
   */
  etopsMin: number;
  src: 'p' | 'e';
  note?: string;
}

// oewT, mlwT, mzfwT, fuelKg, maxFL, etopsMin, src, note
type Row = [number, number, number, number, number, number, 'p' | 'e', string?];

const ROWS: Record<string, Row> = {
  // Turboprops and utility
  atr42: [11.6, 18.3, 16.7, 4500, 250, 0, 'p'],
  atr72: [13.5, 22.35, 21.0, 5000, 250, 0, 'p'],
  q400: [17.8, 28.0, 25.9, 5320, 270, 0, 'p'],
  c208: [2.4, 3.9, 3.6, 1010, 120, 0, 'e', 'Single engine; MZFW estimated'],
  dhc6: [3.4, 5.58, 5.2, 1150, 100, 0, 'e', 'MZFW estimated'],
  sf340: [8.1, 12.93, 11.8, 2600, 250, 0, 'p'],
  atr72f: [12.0, 22.35, 21.0, 5000, 250, 0, 'e', 'Freighter OEW estimated'],
  // Regional jets
  crj700: [19.7, 30.4, 28.3, 8850, 410, 0, 'p'],
  crj900: [21.8, 34.0, 32.0, 8820, 410, 0, 'p'],
  e145: [12.1, 19.3, 17.9, 4170, 370, 0, 'p'],
  e175: [21.9, 34.0, 31.7, 9340, 410, 0, 'p'],
  e190: [28.0, 44.0, 40.8, 12970, 410, 0, 'p'],
  e190e2: [33.0, 49.05, 46.7, 13690, 410, 0, 'e'],
  e195e2: [35.7, 54.0, 51.8, 13690, 410, 120, 'e'],
  ssj100: [24.5, 41.0, 40.0, 12690, 400, 0, 'p'],
  arj21: [25.7, 40.5, 37.5, 10390, 390, 0, 'e'],
  // Narrowbodies
  a220: [37.1, 61.0, 58.0, 17730, 410, 180, 'p'],
  a319ceo: [40.8, 62.5, 58.5, 18730, 390, 180, 'p'],
  a319neo: [42.6, 63.9, 60.3, 18730, 390, 180, 'e'],
  a320ceo: [42.6, 66.0, 62.5, 19000, 390, 180, 'p'],
  a320neo: [44.3, 67.4, 64.3, 18730, 390, 180, 'p'],
  a321ceo: [48.5, 77.8, 73.8, 18500, 390, 180, 'p'],
  a321neo: [50.1, 79.2, 75.6, 25860, 390, 180, 'p', 'Long-range configuration with three additional centre tanks'],
  a321xlr: [51.5, 79.2, 75.6, 32600, 390, 180, 'e', 'Rear centre tank; capacity estimated'],
  b73g: [38.1, 58.6, 55.2, 20890, 410, 180, 'p'],
  b738: [41.4, 66.4, 62.7, 20890, 410, 180, 'p'],
  b38m: [45.1, 69.3, 65.9, 20730, 410, 180, 'p'],
  b39m: [50.3, 74.4, 70.9, 20730, 410, 180, 'e'],
  b3xm: [50.3, 74.8, 71.0, 20730, 410, 180, 'e'],
  b752: [58.4, 89.8, 83.5, 34180, 420, 180, 'p'],
  c919: [42.1, 66.6, 62.0, 19560, 390, 0, 'e'],
  mc21: [46.0, 69.1, 63.8, 20400, 400, 0, 'e'],
  // Widebodies
  b763: [90.0, 145.1, 133.8, 73000, 430, 180, 'p'],
  b764: [103.9, 158.8, 149.7, 72700, 430, 180, 'p'],
  a332: [120.6, 182.0, 170.0, 109200, 410, 240, 'p'],
  a333: [124.5, 187.0, 175.0, 109200, 410, 240, 'p'],
  a338: [132.0, 186.0, 176.0, 109200, 410, 180, 'e'],
  a339: [135.0, 191.0, 181.0, 109200, 410, 180, 'e'],
  a346: [177.8, 265.0, 251.0, 153800, 410, -1, 'p'],
  b788: [119.9, 172.4, 161.0, 101000, 430, 330, 'p'],
  b789: [128.9, 192.8, 181.4, 101500, 430, 330, 'p'],
  b78x: [135.5, 201.8, 192.8, 101500, 410, 330, 'p'],
  a359: [142.4, 207.0, 195.7, 110500, 430, 370, 'p'],
  a35k: [155.0, 236.0, 223.0, 124800, 430, 370, 'p'],
  b772: [138.1, 213.2, 195.0, 137000, 430, 330, 'p'],
  b77l: [145.1, 223.2, 209.1, 145000, 430, 330, 'p'],
  b77w: [167.8, 251.3, 237.7, 145000, 430, 330, 'p'],
  b778: [175.0, 260.0, 245.0, 158400, 430, 330, 'e'],
  b779: [181.4, 266.0, 255.0, 158400, 430, 330, 'e'],
  b744: [178.8, 285.8, 242.7, 173500, 450, -1, 'p'],
  b748: [220.1, 312.1, 295.7, 194500, 430, -1, 'p'],
  a388: [277.0, 394.0, 369.0, 254000, 430, -1, 'p'],
  // Freighters (payload = MZFW - OEW)
  b738f: [38.8, 66.4, 62.7, 20890, 410, 180, 'e', 'Converted freighter; OEW estimated'],
  a321f: [45.8, 77.8, 73.8, 18500, 390, 180, 'e', 'Converted freighter; OEW estimated'],
  b752f: [48.5, 89.8, 88.0, 34180, 420, 180, 'e', 'Converted freighter; weights estimated'],
  b763f: [86.0, 147.9, 140.2, 73000, 430, 180, 'p'],
  a332f: [109.0, 182.0, 179.0, 76600, 410, 240, 'p'],
  md11f: [111.4, 213.9, 203.0, 117000, 430, -1, 'e'],
  b77f: [144.4, 260.8, 248.1, 145000, 430, 330, 'p'],
  a35f: [134.0, 250.0, 245.0, 124800, 430, 180, 'e', 'In development; all weights estimated'],
  b748f: [191.5, 346.1, 329.0, 184000, 430, -1, 'e'],
  b778f: [160.0, 285.0, 278.0, 158400, 430, 330, 'e', 'In development; all weights estimated'],
};

export const PERFORMANCE: Record<string, PerfRow> = Object.fromEntries(
  Object.entries(ROWS).map(([id, [oewT, mlwT, mzfwT, fuelKg, maxFL, etopsMin, src, note]]) => [id, { oewT, mlwT, mzfwT, fuelKg, maxFL, etopsMin, src, note }]),
);

/**
 * Dispatch rules and standard values. Regulatory values follow ICAO Annex 6
 * and EASA Air OPS as noted; the rest are estimates for the game.
 */
export const DISPATCH = {
  /** EASA standard mass, all-adult, including hand baggage (kg). */
  paxMassKg: 84,
  /** EASA standard checked-bag mass (kg). */
  bagMassKg: 15,
  /** Checked bags per passenger (estimate): short sectors carry fewer. */
  bagsPerPax: (distanceKm: number) => (distanceKm < 1500 ? 0.6 : 1.0),
  /** Contingency fuel: 5% of trip fuel, at least 5 minutes holding (ICAO / EASA). */
  contingencyPct: 0.05,
  contingencyMinHoldMin: 5,
  /** Final reserve: 30 minutes holding at 1,500 ft for turbine aircraft (ICAO). */
  finalReserveMin: 30,
  /** Isolated aerodrome: 2 hours of normal cruise fuel including final reserve (ICAO, turbine). */
  isolatedReserveMin: 120,
  /** An alternate farther than this from the destination is not planned (destination treated as isolated). */
  maxAlternateKm: 700,
  /** Missed approach, climb and approach allowance on the way to the alternate, in minutes of cruise flow (estimate). */
  alternateAllowanceMin: 8,
  /** Fuel flows relative to cruise flow (estimates). */
  holdFlowRatio: 0.85,
  taxiFlowRatio: 0.28,
  /** Extra fuel burn of the climb compared with cruise, in minutes of cruise flow (estimate). */
  climbPenaltyMin: 8,
  /** Airborne time added to cruise time for climb, descent and approach (estimate). */
  airborneAllowanceMin: 12,
  /** Buffer airlines add to scheduled block times for congestion and winds (estimate). */
  schedulePaddingMin: 5,
  /** Burn sensitivity to aircraft weight: +10% weight = +5% burn (estimate). */
  weightSensitivity: 0.5,
  /** Default cost index. Higher = faster and more fuel. Range 0-100 in this game. */
  defaultCostIndex: 30,
  /** Fuel penalty per 1,000 ft below / above the optimum level (estimates). */
  levelPenaltyBelow: 0.006,
  levelPenaltyAbove: 0.008,
  /** Required runway grows by this fraction per degree C above 15 C (estimate). */
  runwayTempFactor: 0.01,
  /** Landing distance at MLW as a share of the take-off field length at MTOW (estimate). */
  landingFieldRatio: 0.75,
  /** Below these shares of the type's runway requirement the flight is blocked outright. */
  minTakeoffRunwayRatio: 0.55,
  minLandingRunwayRatio: 0.5,
  /** ETOPS: twin-engine flights more than 60 minutes from an adequate airport need approval (ICAO). */
  etopsThresholdMin: 60,
  /** One-engine-inoperative cruise speed as a share of normal cruise speed (estimate). */
  oeiSpeedRatio: 0.75,
  /** Smallest runway (m) that counts as an adequate en-route airport (estimate). */
  adequateRunwayM: 1800,
  /** Taxi times by airport size (1 small ... 5 mega hub), minutes (estimates). */
  taxiOutMin: [0, 6, 9, 12, 15, 19],
  taxiInMin: [0, 3, 5, 6, 8, 10],
  /** Delay that counts as late (industry standard D15/A15). */
  lateMin: 15,
} as const;

/** Turnaround and flight-phase timing in minutes (estimates). */
export const FLIGHT_TIMING = {
  /** Flight plan computed this long before scheduled departure. */
  planBeforeMin: 120,
  /** Dispatch release this long before scheduled departure. */
  releaseBeforeMin: 60,
  /** Pushback and engine start after doors close; part of the taxi-out time. */
  pushbackMin: 4,
  /** A late inbound aircraft can turn in this share of the scheduled turnaround (minimum turn time). */
  minTurnRatio: 0.8,
  /** A departure that would be later than this is cancelled instead (crew duty limits; estimate until crew rules arrive). */
  maxDelayMin: 360,
};

/** Boarding time by aircraft category, minutes (estimates). */
export const BOARDING_MIN: Record<string, number> = { turboprop: 15, regional: 20, narrowbody: 25, widebody: 40, jumbo: 50, freighter: 0 };
