/**
 * Aircraft catalog. Figures are simplified real-world values.
 * seatUnits: cabin floor area expressed in economy-seat units.
 *   An economy seat uses 1 unit, business 2.5, first 4.
 * fuelKgPerKm: average cruise burn at typical load.
 */
export type AircraftCategory = 'turboprop' | 'regional' | 'narrowbody' | 'widebody' | 'jumbo' | 'freighter';

export interface AircraftModel {
  id: string;
  manufacturer: string;
  family: string;
  name: string;
  category: AircraftCategory;
  seatUnits: number;
  rangeKm: number;
  speedKmh: number;
  fuelKgPerKm: number;
  mtowT: number;
  runwayM: number;
  /** List price in USD millions (new). */
  priceM: number;
  /** Direct maintenance cost USD per block hour when new. */
  maintPerHour: number;
  /** Relative dispatch reliability: 1 = average, higher is better. */
  reliability: number;
  /** Belly cargo kg (passenger) or max payload kg (freighter). */
  cargoKg: number;
  freighter: boolean;
  /** Manufacturer still builds it (false = used market only). */
  inProduction: boolean;
  /** Required company capability to operate. */
  requires?: 'widebody' | 'superjumbo' | 'cargoOps';
  /** Base factory lead time in days. */
  leadDays: number;
}

type Row = [string, string, string, string, AircraftCategory, number, number, number, number, number, number, number, number, number, number, boolean, boolean, number];

// id, manufacturer, family, name, category, seatUnits, range, speed, fuelKgKm, mtow, runway, priceM, maint/h, reliability, cargoKg, freighter, inProduction, leadDays
const ROWS: Row[] = [
  ['atr42', 'ATR', 'ATR', 'ATR 42-600', 'turboprop', 48, 1300, 556, 1.0, 18.6, 1100, 19, 600, 1.05, 800, false, true, 60],
  ['atr72', 'ATR', 'ATR', 'ATR 72-600', 'turboprop', 72, 1500, 510, 1.25, 23, 1300, 26, 750, 1.05, 1200, false, true, 60],
  ['q400', 'De Havilland', 'Dash 8', 'Dash 8-400', 'turboprop', 82, 2000, 667, 1.6, 30, 1400, 32, 900, 0.95, 1300, false, true, 75],
  ['crj900', 'Bombardier', 'CRJ', 'CRJ900', 'regional', 90, 2900, 830, 2.3, 38, 1950, 42, 1350, 1.0, 1500, false, false, 0],
  ['e175', 'Embraer', 'E-Jet', 'E175', 'regional', 88, 3700, 829, 2.1, 40, 1800, 46, 1300, 1.08, 1800, false, true, 75],
  ['e195e2', 'Embraer', 'E-Jet E2', 'E195-E2', 'regional', 146, 4800, 833, 2.6, 62, 1970, 60, 1500, 1.05, 2600, false, true, 90],
  ['a220', 'Airbus', 'A220', 'A220-300', 'narrowbody', 160, 6300, 830, 2.6, 70, 1890, 82, 1500, 0.98, 3000, false, true, 120],
  ['a319neo', 'Airbus', 'A320neo', 'A319neo', 'narrowbody', 160, 6900, 830, 2.8, 75.5, 2000, 95, 1700, 1.02, 3500, false, true, 120],
  ['a320ceo', 'Airbus', 'A320ceo', 'A320ceo', 'narrowbody', 180, 6100, 833, 3.3, 78, 2100, 98, 1900, 1.05, 3800, false, false, 0],
  ['a320neo', 'Airbus', 'A320neo', 'A320neo', 'narrowbody', 194, 6300, 833, 2.9, 79, 2100, 111, 1800, 1.02, 3800, false, true, 150],
  ['a321neo', 'Airbus', 'A320neo', 'A321neo', 'narrowbody', 244, 7400, 833, 3.4, 97, 2300, 129, 2000, 1.0, 5000, false, true, 180],
  ['a321xlr', 'Airbus', 'A320neo', 'A321XLR', 'narrowbody', 244, 8700, 833, 3.5, 101, 2500, 142, 2100, 0.98, 4000, false, true, 210],
  ['b738', 'Boeing', '737NG', '737-800', 'narrowbody', 189, 5400, 842, 3.3, 79, 2300, 96, 1900, 1.06, 4000, false, false, 0],
  ['b38m', 'Boeing', '737 MAX', '737 MAX 8', 'narrowbody', 210, 6500, 839, 3.0, 82, 2300, 121, 1850, 0.97, 4100, false, true, 150],
  ['b3xm', 'Boeing', '737 MAX', '737 MAX 10', 'narrowbody', 230, 5700, 839, 3.3, 89.7, 2500, 135, 1950, 0.96, 4500, false, true, 180],
  ['b763', 'Boeing', '767', '767-300ER', 'widebody', 375, 11000, 851, 5.6, 187, 2650, 220, 3800, 0.98, 12000, false, false, 0],
  ['a333', 'Airbus', 'A330', 'A330-300', 'widebody', 440, 11750, 871, 6.8, 242, 2700, 264, 4100, 1.0, 15000, false, false, 0],
  ['a339', 'Airbus', 'A330neo', 'A330-900', 'widebody', 460, 13300, 871, 6.0, 251, 2800, 296, 4000, 0.99, 15000, false, true, 240],
  ['b788', 'Boeing', '787', '787-8', 'widebody', 359, 13600, 903, 5.4, 228, 2600, 248, 3600, 0.98, 12000, false, true, 240],
  ['b789', 'Boeing', '787', '787-9', 'widebody', 406, 14000, 903, 5.9, 254, 2800, 292, 3900, 0.98, 14000, false, true, 270],
  ['b78x', 'Boeing', '787', '787-10', 'widebody', 440, 11900, 903, 6.4, 254, 2900, 338, 4100, 0.98, 16000, false, true, 300],
  ['a359', 'Airbus', 'A350', 'A350-900', 'widebody', 440, 15000, 903, 6.6, 283, 2700, 317, 4300, 1.02, 16000, false, true, 300],
  ['a35k', 'Airbus', 'A350', 'A350-1000', 'widebody', 480, 16100, 903, 7.3, 319, 2900, 366, 4700, 1.01, 18000, false, true, 330],
  ['b77w', 'Boeing', '777', '777-300ER', 'widebody', 550, 13650, 892, 8.2, 351, 3050, 375, 5200, 1.03, 20000, false, false, 0],
  ['b779', 'Boeing', '777X', '777-9', 'widebody', 500, 13500, 905, 8.0, 351, 3050, 442, 5300, 0.95, 21000, false, true, 360],
  ['b748', 'Boeing', '747', '747-8I', 'jumbo', 605, 14300, 917, 11.0, 448, 3100, 418, 7500, 0.98, 22000, false, false, 0],
  ['a388', 'Airbus', 'A380', 'A380-800', 'jumbo', 868, 15200, 903, 13.0, 575, 3000, 446, 8000, 0.97, 18000, false, false, 0],
  ['atr72f', 'ATR', 'ATR', 'ATR 72-600F', 'freighter', 0, 1500, 510, 1.3, 23, 1300, 27, 780, 1.04, 8500, true, true, 90],
  ['b738f', 'Boeing', '737NG', '737-800BCF', 'freighter', 0, 3700, 842, 3.4, 79, 2300, 45, 1950, 1.03, 23000, true, true, 60],
  ['b763f', 'Boeing', '767', '767-300F', 'freighter', 0, 6000, 851, 5.8, 187, 2650, 220, 3900, 1.0, 52000, true, true, 240],
  ['a332f', 'Airbus', 'A330', 'A330-200F', 'freighter', 0, 7400, 871, 6.5, 233, 2700, 241, 4100, 1.0, 70000, true, true, 270],
  ['b77f', 'Boeing', '777', '777F', 'freighter', 0, 9070, 892, 8.5, 348, 3050, 352, 5300, 1.03, 102000, true, true, 300],
  ['b748f', 'Boeing', '747', '747-8F', 'freighter', 0, 8130, 908, 11.5, 448, 3100, 419, 7400, 0.99, 137000, true, false, 0],
];

export const AIRCRAFT_MODELS: AircraftModel[] = ROWS.map((r) => {
  const [id, manufacturer, family, name, category, seatUnits, rangeKm, speedKmh, fuelKgPerKm, mtowT, runwayM, priceM, maintPerHour, reliability, cargoKg, freighter, inProduction, leadDays] = r;
  const requires: AircraftModel['requires'] = freighter
    ? 'cargoOps'
    : category === 'jumbo'
      ? 'superjumbo'
      : category === 'widebody'
        ? 'widebody'
        : undefined;
  return { id, manufacturer, family, name, category, seatUnits, rangeKm, speedKmh, fuelKgPerKm, mtowT, runwayM, priceM, maintPerHour, reliability, cargoKg, freighter, inProduction, requires, leadDays };
});

export const MODELS: Record<string, AircraftModel> = Object.fromEntries(AIRCRAFT_MODELS.map((m) => [m.id, m]));

export const SEAT_UNITS = { F: 4, J: 2.5, Y: 1 } as const;

export interface CabinConfig {
  F: number;
  J: number;
  Y: number;
}

export type ConfigPreset = 'high_density' | 'economy' | 'balanced' | 'business' | 'premium';

export const CONFIG_PRESETS: Record<ConfigPreset, { label: string; F: number; J: number }> = {
  high_density: { label: 'High density (all economy)', F: 0, J: 0 },
  economy: { label: 'Economy-heavy', F: 0, J: 0.1 },
  balanced: { label: 'Balanced', F: 0, J: 0.25 },
  business: { label: 'Business-heavy', F: 0, J: 0.42 },
  premium: { label: 'Premium (with First)', F: 0.12, J: 0.36 },
};

/** Build a cabin layout from a preset: fractions are of the floor area. */
export function presetConfig(model: AircraftModel, preset: ConfigPreset): CabinConfig {
  if (model.freighter) return { F: 0, J: 0, Y: 0 };
  const p = CONFIG_PRESETS[preset];
  const F = Math.floor((model.seatUnits * p.F) / SEAT_UNITS.F);
  const J = Math.floor((model.seatUnits * p.J) / SEAT_UNITS.J);
  const Y = Math.floor(model.seatUnits - F * SEAT_UNITS.F - J * SEAT_UNITS.J);
  return { F, J, Y };
}

export function configUnits(c: CabinConfig): number {
  return c.F * SEAT_UNITS.F + c.J * SEAT_UNITS.J + c.Y * SEAT_UNITS.Y;
}

export function totalSeats(c: CabinConfig): number {
  return c.F + c.J + c.Y;
}
