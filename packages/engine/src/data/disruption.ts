/**
 * Disruption data: night curfews, passenger care and compensation, missed
 * connections, slot and diversion rules, and operations-control defaults.
 * Edit freely: everything here is data.
 *
 * 'p' = public figure as best known, rounded; not copied from an official
 * document in this repository. 'e' = estimate made for the game.
 */

export interface Curfew {
  /** Local start and end minute of the day (no take-offs or landings in between). */
  from: number;
  to: number;
  src: 'p' | 'e';
  note?: string;
}

const hm = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
const cf = (from: string, to: string, src: 'p' | 'e', note?: string): Curfew => ({ from: hm(from), to: hm(to), src, note });

/**
 * Night curfews at airports in the game, simplified to a hard ban on all
 * movements (real rules have quotas, exemptions and delayed-arrival windows).
 */
export const CURFEWS: Record<string, Curfew> = {
  FRA: cf('23:00', '05:00', 'p', 'Night flight ban'),
  ZRH: cf('23:30', '06:00', 'p'),
  GVA: cf('00:00', '06:00', 'p'),
  SYD: cf('23:00', '06:00', 'p', 'Sydney Airport Curfew Act'),
  ADL: cf('23:00', '06:00', 'p'),
  ORY: cf('23:30', '06:00', 'p'),
  LCY: cf('22:30', '06:30', 'p'),
  NRT: cf('00:00', '06:00', 'p'),
  BER: cf('00:00', '05:00', 'p'),
  DUS: cf('23:00', '06:00', 'p', 'Home-based late arrivals allowed until 23:30 in reality'),
  HAM: cf('23:00', '06:00', 'p'),
  STR: cf('23:30', '06:00', 'p'),
  ITM: cf('21:00', '07:00', 'p'),
  LIN: cf('23:00', '06:00', 'e'),
};

/** True when a local minute of the day falls inside a curfew. */
export function inCurfew(c: Curfew, localMin: number): boolean {
  return c.from < c.to ? localMin >= c.from && localMin < c.to : localMin >= c.from || localMin < c.to;
}

export const COMPENSATION = {
  /** EU261-style cancellation compensation per passenger by distance (USD) ('p': EUR 250/400/600 rounded). */
  cancelUsd: (km: number) => (km > 3500 ? 300 : km > 1500 ? 200 : 125),
  /** Share of eligible passengers who claim (e). */
  claimRate: 0.5,
  /** Arrival delay that makes passengers eligible for compensation (EU261, Sturgeon ruling) ('p'). */
  delayEligibleMin: 180,
  /** Delay compensation per passenger (USD) after the claim rate is applied elsewhere (e). */
  delayUsd: (km: number) => (km > 3500 ? 150 : 80),
  delayClaimRate: 0.4,
  /** Care (meals, calls) per passenger and hour of delay beyond 2 h (e). */
  careUsdPerHour: 12,
  /** Hotel night for a passenger stranded overnight (e). */
  hotelUsd: 110,
};

export const CONNECTIONS = {
  /** Connection buffer: arrivals later than this start to break connections (e). */
  bufferMin: 30,
  /** All connections are lost at this arrival delay (e). */
  allLostMin: 150,
  /** Share of connecting passengers whose onward flight leaves from the arrival airport (e). */
  onwardShare: 0.5,
  /** Rebooking and care per missed-connection passenger (e). */
  rebookUsd: 120,
};

export const SLOTS = {
  /** Eurocontrol-style departure slot window: up to this many minutes late keeps the slot ('p': -5/+10 min CTOT tolerance). */
  toleranceMin: 10,
  /** Airports this congested (0..1) are slot coordinated; a missed slot means a new one (e). */
  coordinatedCongestion: 0.5,
  /** New slot after a missed one: minutes, uniform in [min, max] (e). */
  reslotMin: [10, 45] as [number, number],
};

export const DIVERSION = {
  /** Chance to divert when thunderstorms sit over the destination at arrival (e). */
  thunderstormChance: 0.12,
  /** Chance to divert in low-visibility conditions at airports without CAT III (size below 4) (e). */
  lowVisChance: 0.25,
  /** Holding before deciding to divert, minutes (e). */
  holdMin: 20,
  /** Ground transport per passenger from the alternate (e), or rebooking when the alternate is far. */
  busUsd: 45,
  busMaxKm: 350,
  rebookUsd: 150,
};

export const OPS_CONTROL = {
  /** Default policy: delays beyond this make staff look for another option or cancel (minutes). */
  maxDelayMin: 240,
  /** Default time the player has to answer a decision before staff or the duty officer act (minutes). */
  decisionWindowMin: 10,
  /** Staff response time in minutes at full quality and at none (e). */
  responseMin: [2, 20] as [number, number],
  /** Low-quality staff sometimes pick the second-best option: chance at quality 0 (e). */
  errorAtZero: 0.35,
  /** Estimated value of one minute of delay per passenger, used only to rank options (e). */
  delayValueUsdPerPaxMin: 0.6,
  /** Open and recent decisions kept per airline. */
  keepIssues: 60,
};
