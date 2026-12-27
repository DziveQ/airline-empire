/**
 * Aircraft part modifications (v0.6 phase 3): landing gear, engines and fuel
 * tanks. Every option changes the simulation, usually with a trade-off.
 *
 * Source flags, as in performance.ts:
 *   'p' public figure, rounded, from memory: to be verified;
 *   'e' estimate made for this game.
 * Costs and downtimes are estimates unless flagged otherwise.
 */

export type PartGroup = 'gear' | 'engine' | 'tank';

export interface ModEffects {
  /** Change to operating empty weight, kg. */
  oewKg?: number;
  /** Change to usable fuel capacity, kg. */
  fuelKg?: number;
  /** Change to cargo hold capacity, kg. */
  cargoKg?: number;
  /** Multiplier on fuel burn (0.99 = 1% less). */
  burnFactor?: number;
  /** Multiplier on the take-off runway the aircraft needs. */
  runwayFactor?: number;
  /** Multiplier on engine deterioration per flight hour. */
  wearFactor?: number;
  /** Multiplier on brake cooling time after landing. */
  brakeCoolFactor?: number;
  /** Change to maintenance cost per flight, as a fraction (0.02 = +2%). */
  maintenance?: number;
  /** A service action that resets engine hours since shop visit (not a lasting mod). */
  resetEngine?: boolean;
}

export interface ModOption {
  id: string;
  part: PartGroup;
  name: string;
  description: string;
  /** Models that can take this option. */
  models: string[];
  /** Research needed (tech id from data/progression.ts), if any. */
  research?: string;
  /** Options that must already be installed. */
  requires?: string[];
  /** Options that cannot be installed together with this one. */
  excludes?: string[];
  /** Cost in USD (parts, labour and certification). */
  costUsd: number;
  /** Hours the aircraft is grounded in the hangar. */
  downtimeHours: number;
  /** Engineers busy for the whole job. */
  engineers: number;
  effects: ModEffects;
  src: 'p' | 'e';
  note: string;
}

const A320_FAMILY = ['a320neo'];

export const MOD_OPTIONS: ModOption[] = [
  {
    id: 'gear_carbon',
    part: 'gear',
    name: 'Carbon brakes',
    description: 'Replace steel heat packs with carbon brakes. Lighter and more heat tolerant, but dearer heat sinks.',
    models: A320_FAMILY,
    research: 'mx1',
    costUsd: 650_000,
    downtimeHours: 12,
    engineers: 3,
    effects: { oewKg: -300, brakeCoolFactor: 0.85, maintenance: 0.015 },
    src: 'e',
    note: 'Weight saving of about 300 kg is a commonly quoted figure for the A320 family; cost and maintenance effect are estimates',
  },
  {
    id: 'gear_fans',
    part: 'gear',
    name: 'Brake cooling fans',
    description: 'Electric fans in the main wheels halve brake cooling time on the ground, at a small weight penalty.',
    models: A320_FAMILY,
    costUsd: 120_000,
    downtimeHours: 8,
    engineers: 2,
    effects: { oewKg: 40, brakeCoolFactor: 0.5 },
    src: 'e',
    note: 'Estimates',
  },
  {
    id: 'eng_pip',
    part: 'engine',
    name: 'Fuel-burn improvement kit',
    description: 'Engine maker hardware kit (blades, seals and software) that lowers fuel burn.',
    models: A320_FAMILY,
    research: 'mod1',
    costUsd: 1_400_000,
    downtimeHours: 36,
    engineers: 4,
    effects: { burnFactor: 0.99, oewKg: 10 },
    src: 'e',
    note: 'About 1% burn improvement is typical of such kits; values are estimates',
  },
  {
    id: 'eng_thrust',
    part: 'engine',
    name: 'Higher thrust rating',
    description: 'Re-rate the engines to a higher take-off thrust. Shorter take-off runs and better hot-day performance; faster engine wear and slightly higher burn.',
    models: A320_FAMILY,
    costUsd: 300_000,
    downtimeHours: 6,
    engineers: 2,
    effects: { runwayFactor: 0.93, burnFactor: 1.005, wearFactor: 1.25 },
    src: 'e',
    note: 'Estimates; real ratings and fees depend on the engine contract',
  },
  {
    id: 'eng_shop',
    part: 'engine',
    name: 'Performance restoration shop visit',
    description: 'Swap in overhauled engines. Restores fuel burn lost to wear and resets hours since shop visit.',
    models: A320_FAMILY,
    costUsd: 5_500_000,
    downtimeHours: 24,
    engineers: 4,
    effects: { resetEngine: true },
    src: 'e',
    note: 'Narrowbody shop visits cost several million USD per engine pair; estimate',
  },
  {
    id: 'tank_act1',
    part: 'tank',
    name: 'Additional centre tank (1 ACT)',
    description: 'A fuel tank installed in the aft cargo hold. More range, less cargo space and a heavier aircraft.',
    models: A320_FAMILY,
    research: 'ops1',
    costUsd: 900_000,
    downtimeHours: 48,
    engineers: 4,
    effects: { fuelKg: 2450, oewKg: 320, cargoKg: -450 },
    src: 'p',
    note: 'Tank of about 3,100 litres (2,450 kg) is the public figure for an A321neo ACT, rounded; tank weight, lost hold space and cost are estimates',
  },
  {
    id: 'tank_act2',
    part: 'tank',
    name: 'Second additional centre tank (2 ACT)',
    description: 'A second tank in the aft hold. Even more range, at the cost of more cargo space and weight.',
    models: A320_FAMILY,
    research: 'ops1',
    requires: ['tank_act1'],
    costUsd: 900_000,
    downtimeHours: 36,
    engineers: 4,
    effects: { fuelKg: 2450, oewKg: 320, cargoKg: -450 },
    src: 'p',
    note: 'Same tank as the first ACT; tank weight, lost hold space and cost are estimates',
  },
];

export const MOD_BY_ID: Record<string, ModOption> = Object.fromEntries(MOD_OPTIONS.map((o) => [o.id, o]));

/** Wear model for part condition (estimates). */
export const PART_LIFE = {
  /** Engine flight hours between performance restoration shop visits. */
  engineShopVisitFH: 15_000,
  /** Fuel burn deterioration: +1% per this many hours since shop visit... */
  engineDeteriorationFH: 5_000,
  /** ...up to this much. */
  engineDeteriorationMax: 0.03,
  /** Landing gear overhaul interval in cycles. */
  gearOverhaulCycles: 20_000,
};

/** Brake cooling after landing (estimates). */
export const BRAKE_COOLING = {
  /** Base minutes at a light landing. */
  baseMin: 12,
  /** Extra minutes per 0.1 of landing weight / MLW above 0.75. */
  perTenthAboveMin: 12,
  /** Multiplier on runways shorter than shortRunwayM. */
  shortRunwayFactor: 1.3,
  shortRunwayM: 2500,
  /** Multiplier above hotC at the arrival airport. */
  hotFactor: 1.2,
  hotC: 25,
};
