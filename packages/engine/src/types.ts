import type { Cents } from './core/money';
import type { RngState } from './core/rng';
import type { DispatchOverrides, FlightRelease } from './systems/dispatch';
import type { CabinConfig } from './data/aircraft';
import type { FacilityId, Capability } from './data/progression';
import type { RegionId } from './data/countries';
import type { CabinProduct, CampaignKind, MissionKind } from './data/commercial';

export type Positioning = 'ultra_low_cost' | 'low_cost' | 'standard' | 'premium' | 'luxury';
export type Difficulty = 'easy' | 'normal' | 'hard';
export type CabinClass = 'F' | 'J' | 'Y';

export type LedgerCategory =
  | 'ticketRevenue' | 'cargoRevenue' | 'ancillaryRevenue' | 'otherIncome'
  | 'fuel' | 'airportFees' | 'navigation' | 'handling' | 'catering' | 'maintenance' | 'distribution'
  | 'salaries' | 'training' | 'leases' | 'insurance' | 'marketing' | 'research'
  | 'infrastructure' | 'administration' | 'carbon' | 'compensation' | 'crewTravel' | 'interest'
  | 'depreciation' | 'tax' | 'assetSales' | 'otherExpense';

export const REVENUE_CATEGORIES: LedgerCategory[] = ['ticketRevenue', 'cargoRevenue', 'ancillaryRevenue', 'otherIncome'];

// ------------------------------------------------------------------ World

export interface EconomyState {
  /** Jet fuel USD per kg (before inflation index). */
  fuelPrice: number;
  fuelMean: number;
  /** Cumulative price level since start (1 = start). */
  inflationIndex: number;
  /** Annual inflation rate. */
  inflationRate: number;
  /** Central bank base rate (annual). */
  baseRate: number;
  phase: 'expansion' | 'peak' | 'recession' | 'recovery';
  phaseDays: number;
  /** Global demand multiplier from the business cycle. */
  cycleIndex: number;
  /** Regional exchange-rate index vs USD (1 = start). */
  fx: Record<RegionId, number>;
  /** Regional demand multipliers (events, tourism trends). */
  regionDemand: Record<RegionId, number>;
  /** Lease market tightness (aircraft shortages). */
  leaseMarket: number;
  maintenanceCostIndex: number;
  /** Carbon levy USD per tonne CO2, per region (0 = none). */
  carbonPrice: Record<RegionId, number>;
  history: { day: number; fuel: number; cycle: number; baseRate: number; inflation: number }[];
}

export interface AirportState {
  open: boolean;
  /** Multiplier on landing and passenger fees (regulatory changes). */
  feeMultiplier: number;
  /** Extra tourism demand multiplier (tourism booms). */
  tourismBoost: number;
  /** Fuel price multiplier (local shortages). */
  fuelMultiplier: number;
  /** Closed until tick (weather, strikes). */
  closedUntil: number;
  /** Weekly movements used by all companies (recomputed daily). */
  slotsUsed: number;
  /** Delay pressure 0..1 from congestion. */
  congestion: number;
  /** Ground staff strike until tick (heavy delays and cancellations). */
  strikeUntil: number;
}

export interface ActiveEvent {
  id: string;
  type: string;
  startTick: number;
  endTick: number;
  /** Free-form parameters (airport, model, region, magnitude). */
  params: Record<string, string | number>;
  headline: string;
}

export interface NewsItem {
  id: string;
  tick: number;
  category: 'economy' | 'company' | 'competitor' | 'event' | 'airport' | 'industry' | 'achievement' | 'warning';
  headline: string;
  body: string;
  companyId?: string;
  /** Only shown to this company (private notification). */
  private?: boolean;
}

export interface UsedListing {
  id: string;
  modelId: string;
  ageYears: number;
  condition: number;
  flightHours: number;
  price: Cents;
  seller: string;
  listedDay: number;
}

export interface StaffCandidate {
  id: string;
  name: string;
  role: ExecutiveRole;
  skill: number;
  experience: number;
  salary: Cents; // annual
  age: number;
}

/** Contract product. General freight is the default for saves before v0.3. */
export type CargoKind = 'general' | 'express' | 'special' | 'ecommerce';

export interface CargoContract {
  id: string;
  kind?: CargoKind;
  origin: string;
  destination: string;
  kgPerWeek: number;
  ratePerKg: Cents;
  weeks: number;
  penaltyPerKg: Cents;
  expiresDay: number;
  /** Set when accepted. */
  companyId?: string;
  startDay?: number;
  weeksDone?: number;
  deliveredThisWeek?: number;
  shortfallKg?: number;
}

export interface WorldState {
  version: number;
  id: string;
  name: string;
  seed: number;
  rng: RngState;
  /** Hours since the epoch (see core/time.ts). Advanced only by the event queue. */
  tick: number;
  /** Days since 1970-01-01 of tick 0; always a Monday. */
  epochDay: number;
  /** UTC milliseconds the world has been simulated up to. */
  now: number;
  /** Pending timed events, sorted by (at, seq). */
  queue: QueuedEvent[];
  queueSeq: number;
  difficulty: Difficulty;
  nextId: number;
  economy: EconomyState;
  airports: Record<string, AirportState>;
  companies: Record<string, Company>;
  aircraft: Record<string, Aircraft>;
  routes: Record<string, Route>;
  loans: Record<string, Loan>;
  usedMarket: UsedListing[];
  staffMarket: StaffCandidate[];
  cargoContracts: CargoContract[];
  /** Factory backlog days per model (manufacturer delays). */
  productionDelay: Record<string, number>;
  /** Models grounded by authorities until tick. */
  groundedModels: Record<string, number>;
  events: ActiveEvent[];
  news: NewsItem[];
  /** Today's planned flights (bookings), regenerated at 00:00. */
  flightsToday: FlightInstance[];
  /** Daily industry statistics for market share charts. */
  marketHistory: { day: number; shares: Record<string, number> }[];
  alliances: Alliance[];
}

/**
 * A timed event in the world queue. `at` is UTC milliseconds; events with
 * the same `at` run in `seq` order, so processing is deterministic.
 */
export interface QueuedEvent {
  at: number;
  seq: number;
  kind: 'hour' | 'flight' | 'work' | 'issue';
  flightId?: string;
  /** Operations decision that times out ('issue' events). */
  issueId?: string;
  companyId?: string;
  /** Aircraft for 'work' (hangar modification) events. */
  aircraftId?: string;
  phase?: FlightEventPhase;
}

/** Per-player presence, used for the "While you were away" report. */
export interface Presence {
  seenAt: number;
  cash: number;
  flights: number;
  pax: number;
  delayed: number;
  cancelled: number;
  revenue: number;
  /** Tick when the player was last seen; news from then on is reported. */
  tick: number;
}

export interface Alliance {
  id: string;
  name: string;
  color: string;
  motto: string;
  members: string[];
  /** Member company id -> day joined. */
  joined: Record<string, number>;
}

// ------------------------------------------------------------------ Commercial

export interface Campaign {
  id: string;
  defId: string;
  kind: CampaignKind;
  /** Airport code or route id for targeted campaigns. */
  target?: string;
  startDay: number;
  endDay: number;
  costPerDay: Cents;
}

export interface Mission {
  id: string;
  kind: MissionKind;
  title: string;
  description: string;
  target: number;
  /** Counter value when accepted (for cumulative goals). */
  baseline: number;
  progress: number;
  durationDays: number;
  acceptedDay?: number;
  deadlineDay?: number;
  offerExpiresDay: number;
  airport?: string;
  rewardCash: Cents;
  rewardXp: number;
}

export interface MissionBoard {
  offers: Mission[];
  active: Mission[];
  /** Recent outcomes, newest last. */
  log: { title: string; day: number; success: boolean; rewardCash: Cents }[];
  completed: number;
  failed: number;
  nextRefreshDay: number;
}

// ------------------------------------------------------------------ Company

export type WorkforceCategory = 'pilots' | 'firstOfficers' | 'cabinCrew' | 'engineers' | 'groundStaff' | 'operations' | 'finance' | 'marketing' | 'dispatchers' | 'crewPlanners' | 'mxControllers';

export interface Workforce {
  headcount: number;
  /** 0..100 average skill. */
  skill: number;
  morale: number;
  fatigue: number;
  /** Average experience in years. */
  experience: number;
  /** Salary multiplier vs market (0.7..1.6). */
  salaryLevel: number;
  /** Training program intensity 0..3. */
  trainingLevel: number;
  /** Hires in the recruitment pipeline. */
  pipeline: { count: number; arrivalDay: number }[];
  /** Promotions in progress (first officers -> captains). */
  promotions?: { count: number; doneDay: number }[];
}

export type ExecutiveRole = 'COO' | 'CFO' | 'CMO' | 'CTO' | 'HubManager';

export interface Executive {
  id: string;
  name: string;
  role: ExecutiveRole;
  skill: number;
  experience: number;
  salary: Cents;
  morale: number;
  hiredDay: number;
  contractEndDay: number;
  /** Base airport for hub managers. */
  base?: string;
  age: number;
}

export interface Base {
  airport: string;
  isHub: boolean;
  openedDay: number;
  facilities: Record<FacilityId, number>;
  /** Facility upgrades under construction. */
  construction: { facility: FacilityId; level: number; doneTick: number }[];
}

export interface Loan {
  id: string;
  companyId: string;
  kind: 'term' | 'aircraft' | 'emergency';
  principal: Cents;
  outstanding: Cents;
  annualRate: number;
  termMonths: number;
  monthsPaid: number;
  monthlyPayment: Cents;
  startDay: number;
  aircraftId?: string;
}

/** Why passengers lost satisfaction. Values are passenger-weighted satisfaction points. */
export type FeedbackCause = 'delay' | 'cancellation' | 'cabin' | 'condition' | 'service';

/** A pay demand from the crew unions. Unanswered by the deadline, it becomes a strike. */
export interface LaborDemand {
  pct: number;
  issuedTick: number;
  deadlineTick: number;
}

export interface DayFinance {
  day: number;
  revenue: Cents;
  expenses: Cents;
  byCategory: Partial<Record<LedgerCategory, Cents>>;
  pax: number;
  cargoKg: number;
  flights: number;
  seatsFlown: number;
  ask: number; // available seat km
  rpk: number; // revenue passenger km
  cash: Cents;
  fleet: number;
  valuation: Cents;
  /** Average passenger satisfaction that day (absent before v0.3). */
  sat?: number;
  /** Lost satisfaction by cause (absent before v0.3). */
  feedback?: Partial<Record<FeedbackCause, number>>;
}

export interface MonthFinance {
  month: number;
  revenue: Cents;
  expenses: Cents;
  operatingProfit: Cents;
  netProfit: Cents;
  byCategory: Partial<Record<LedgerCategory, Cents>>;
  pax: number;
  ask: number;
  rpk: number;
  cashEnd: Cents;
  debtEnd: Cents;
}

export interface Reputation {
  overall: number;
  punctuality: number;
  safety: number;
  service: number;
  value: number;
  cabin: number;
  employees: number;
}

export interface AIProfile {
  personality: string;
  priceFactor: number;
  growth: number;
  maxDebtRatio: number;
  cashReserveDays: number;
  categories: string[];
  configPreset: 'high_density' | 'economy' | 'balanced' | 'business' | 'premium';
  minRouteKm: number;
  maxRouteKm: number;
  leasePreference: number;
  lastExpansionDay: number;
  lastReviewDay: number;
  /** Airport pair -> day this airline last started a fare war there (absent before v0.3). */
  fareWars?: Record<string, number>;
}

export interface Company {
  id: string;
  name: string;
  code: string;
  color: string;
  ownerUserId: string | null;
  isAI: boolean;
  ai?: AIProfile;
  hqCountry: string;
  status: 'active' | 'bankrupt';
  /** Set when the airline was taken over instead of liquidated (absent before v0.3). */
  acquiredBy?: string;
  foundedDay: number;
  positioning: Positioning;
  cash: Cents;
  reputation: Reputation;
  awareness: number;
  satisfaction: number;
  loyalty: number;
  bases: Record<string, Base>;
  workforce: Record<WorkforceCategory, Workforce>;
  executives: Executive[];
  xp: number;
  level: number;
  skillPoints: number;
  skills: Record<string, { level: number; trainingUntilTick?: number; pendingLevel?: number }>;
  research: { completed: string[]; active: { techId: string; progress: number }[]; budgetPerDay: Cents; points: number };
  upgrades: Record<string, { level: number; installingLevel?: number; doneTick?: number }>;
  marketingPerDay: Cents;
  maintenancePolicy: 'minimal' | 'standard' | 'intensive';
  /** Dispatch policy: default cost index and discretionary extra fuel (minutes of holding). */
  dispatch?: { costIndex: number; extraFuelMin: number };
  /** Today's running ledger, closed into history at midnight. */
  ledger: Partial<Record<LedgerCategory, Cents>>;
  todayStats: { pax: number; cargoKg: number; flights: number; seats: number; ask: number; rpk: number; delayed: number; cancelled: number; satisfactionSum: number; feedback?: Partial<Record<FeedbackCause, number>>; cancelledPax?: number };
  history: DayFinance[];
  months: MonthFinance[];
  monthAcc: Partial<Record<LedgerCategory, Cents>>;
  monthStats: { pax: number; ask: number; rpk: number };
  taxLossCarry: Cents;
  creditRating: string;
  negativeCashDays: number;
  stats: { totalPax: number; totalFlights: number; totalCargoKg: number; totalRevenue: Cents; peakFleet: number; incidents: number; onTime: number; delayed: number; cancelled: number };
  achievements: Record<string, number>;
  lastLevelUpDay?: number;
  /** Human players only: last time they had the game open. */
  presence?: Presence;
  /** Operational factors recomputed daily from workforce coverage and quality. */
  ops: OpsFactors;
  /** Labor strike in progress until tick. */
  strikeUntilTick: number;
  /** Open union pay demand, if any (absent before v0.3). */
  labor?: LaborDemand | null;
  product: CabinProduct;
  campaigns: Campaign[];
  campaignsLaunched: number;
  missions: MissionBoard;
  allianceId: string | null;
  /** May not join an alliance before this day. */
  allianceCooldownDay: number;
  /** Cockpit crew pairs with duty and rest state (absent before v6). */
  crew?: CrewTeam[];
  /** Operations control policies (absent before v6). */
  opsPolicy?: OpsPolicy;
  /** Open and recent operations decisions (absent before v6). */
  issues?: OpsIssue[];
}

/**
 * A cockpit crew pair (captain and first officer) on one type rating. Pairs
 * carry their duty and rest state so duty limits, rest, standby and
 * positioning can be enforced flight by flight.
 */
export interface CrewTeam {
  id: string;
  /** Home base airport. */
  base: string;
  /** Type rating (data/crew.ts). */
  rating: string;
  /** Airport where the pair is, or is heading to. */
  loc: string;
  status: 'line' | 'standby' | 'training' | 'off';
  /** Not available before this time (training, sickness, positioning), UTC ms. */
  freeAt: number;
  /** Current or last duty: report time and end (last on-block plus post-flight duty), UTC ms; 0 = none yet. */
  dutyStart: number;
  dutyEnd: number;
  /** Airport where the current duty started (its local time sets the duty limit). */
  dutyFrom: string;
  sectors: number;
  /** Pilots on the flights of this duty (3 or 4 = augmented). */
  pilots: number;
  /** Commander's discretion used in this duty, minutes. */
  discretionMin?: number;
  aircraftId?: string;
  /** Flight assigned and not yet on-block. */
  flightId?: string;
  /** Recent duties within 7 days: [start UTC ms, minutes]. */
  recent: [number, number][];
}

export interface OpsPolicy {
  /** Delays beyond this make staff look for another option or cancel (minutes). */
  maxDelayMin: number;
  /** When staff should leave the decision to the player. */
  callMe: 'never' | 'major' | 'always';
  /** Minutes the player has to decide before staff (or the duty officer) act. */
  decisionWindowMin: number;
  /** Share of crew pairs on standby at each base, percent. */
  standbyPct: number;
  allowSwap: boolean;
  allowPositioning: boolean;
  deferDefects: boolean;
  commanderDiscretion: boolean;
}

export type OpsDesk = 'dispatch' | 'crew' | 'maintenance';
export type IssueKind = 'crew' | 'aircraft' | 'defect' | 'curfew' | 'destination' | 'late';
export type IssueOptionKey = 'delay' | 'swap' | 'standby' | 'position' | 'cancel' | 'divert' | 'defer' | 'fix' | 'discretion';

export interface IssueOption {
  key: IssueOptionKey;
  label: string;
  detail: string;
  /** Estimated direct cost, cents (compensation, refunds, tickets, repairs). */
  cost: Cents;
  /** Expected departure delay, minutes. */
  delayMin: number;
  /** Departure not before this time (delay options), UTC ms. */
  until?: number;
  aircraftId?: string;
  teamIds?: string[];
  /** Alternate airport (divert options). */
  airport?: string;
  recommended?: boolean;
}

export interface OpsIssue {
  id: string;
  kind: IssueKind;
  desk: OpsDesk;
  flightId?: string;
  aircraftId?: string;
  defectId?: string;
  title: string;
  detail: string;
  createdAt: number;
  /** Staff or the duty officer act at this time unless the player has decided. */
  decideBy: number;
  /** Who is expected to decide. */
  waiting: 'player' | 'staff';
  options: IssueOption[];
  /** Where the flight's lifecycle resumes after the decision, and the push-back time it was checked against. */
  stage?: 'release' | 'turn' | 'board';
  offBlock?: number;
  resolved?: { key: IssueOptionKey; by: 'player' | 'staff' | 'rule'; at: number; text: string };
}

/** A technical defect in the tech log. */
export interface Defect {
  id: string;
  /** Defect definition (data/maintenance.ts). */
  code: string;
  foundAt: number;
  airport: string;
  /** Deferred under the MEL until this time, UTC ms. Undefined = open (no-go, or not yet decided). */
  dueAt?: number;
  /** A deferral decision is pending; the aircraft is still prepared for its next flight meanwhile. */
  pending?: boolean;
}

export interface OpsFactors {
  /** Ground staff coverage/skill (>1 = short-staffed); feeds delayAdd. */
  groundFactor: number;
  /** Fraction of flights cancelled for lack of crew. */
  crewCancelRate: number;
  /** Additive delay probability from fatigue, ops staff and morale. */
  delayAdd: number;
  /** Additive breakdown multiplier from engineer coverage/skill (1 = neutral). */
  engineeringFactor: number;
  /** Satisfaction points from cabin crew skill/morale. */
  serviceBonus: number;
  /** Multiplier on administration overhead from finance staff coverage. */
  adminFactor: number;
  /** Multiplier on marketing effectiveness from marketing staff coverage. */
  marketingFactor: number;
}

// ------------------------------------------------------------------ Fleet

export interface Rotation {
  id: string;
  routeId: string;
  /** Departure from base, minute of week (0 = Monday 00:00). */
  startMinute: number;
}

export interface Aircraft {
  id: string;
  companyId: string;
  modelId: string;
  registration: string;
  name: string;
  builtDay: number; // can be negative (built before world start)
  acquiredDay: number;
  ownership: 'owned' | 'leased';
  lease?: { type: 'operating' | 'finance'; monthlyPayment: Cents; deposit: Cents; startDay: number; endDay: number; termMonths: number; residual: Cents };
  loanId?: string;
  config: CabinConfig;
  base: string;
  status: 'active' | 'maintenance' | 'grounded' | 'delivering' | 'refit';
  statusUntilTick: number;
  condition: number;
  flightHours: number;
  cycles: number;
  hoursSinceA: number;
  hoursSinceC: number;
  lastCDay: number;
  purchasePrice: Cents;
  bookValue: Cents;
  rotations: Rotation[];
  /** Airport where the aircraft is (or last was) on the ground. */
  loc?: string;
  /** Flight the aircraft is flying (off-block to on-block). */
  inFlight?: string | null;
  /** Last on-block time, UTC ms. */
  lastOnBlockAt?: number;
  /** Installed part modifications (ids from data/aircraftMods.ts). */
  mods?: string[];
  /** Hangar work in progress: a modification, a scheduled check or a repair. */
  work?: { kind?: 'mod' | 'check' | 'repair'; optionId: string; airport: string; startAt: number; doneAt: number; engineers?: number; third?: boolean };
  /** Cycles since the last A and C checks, and when they were done (UTC ms); absent before v6. */
  cyclesSinceA?: number;
  cyclesSinceC?: number;
  lastAAt?: number;
  lastCAt?: number;
  /** Last daily check, UTC ms. */
  lastDailyAt?: number;
  /** Open and deferred defects. */
  defects?: Defect[];
  /** Engine equivalent flight hours since the last shop visit. */
  engineWearFH?: number;
  /** Landing gear cycles since overhaul. */
  gearCycles?: number;
  /** Minutes the brakes need to cool after the last landing. */
  brakeCoolMin?: number;
  /** Rolling 30-day stats, one entry per day flown. */
  perf: { day: number; revenue: Cents; cost: Cents; flights: number; pax: number; hours: number }[];
}

// ------------------------------------------------------------------ Routes

export interface RouteDayStat {
  day: number;
  pax: number;
  paxConnecting: number;
  seats: number;
  revenue: Cents;
  cost: Cents;
  cargoKg: number;
  flights: number;
  demand: number;
  /** Direct cost breakdown (absent in saves from before v0.3). */
  fuel?: Cents;
  fees?: Cents;
  service?: Cents;
  maint?: Cents;
}

export interface Route {
  id: string;
  companyId: string;
  origin: string;
  destination: string;
  distanceKm: number;
  openedDay: number;
  /** One-way fares (cents) and cargo rate per kg (cents). */
  prices: { F: Cents; J: Cents; Y: Cents; cargo: Cents };
  autoPricing: boolean;
  history: RouteDayStat[];
  satisfaction: number;
  /** Unconstrained demand (both directions) captured in today's bookings. */
  demandToday: number;
}

/** A scheduled leg operating today, with its bookings. */
export interface FlightInstance {
  id: string;
  companyId: string;
  aircraftId: string;
  routeId: string;
  rotationId: string;
  from: string;
  to: string;
  depTick: number;
  arrTick: number;
  blockMin: number;
  distanceKm: number;
  seats: CabinConfig;
  pax: CabinConfig;
  paxConnecting: number;
  revenue: Cents;
  cargoKg: number;
  cargoRevenue: Cents;
  ancillary: Cents;
  /** Coarse status kept for boards and counters: 'airborne' covers off-block to on-block. */
  status: 'scheduled' | 'airborne' | 'landed' | 'cancelled' | 'delayed';
  /** Departure delay in minutes (off-block against scheduled). */
  delayMin: number;
  /** Scheduled departure and arrival, UTC ms. */
  std: number;
  sta: number;
  phase: FlightPhase;
  /** Actual time each phase started, UTC ms. */
  times: Partial<Record<FlightPhase, number>>;
  /** The lifecycle event this flight expects next (stale events are ignored). */
  next?: FlightEventPhase;
  /** Released, but the aircraft has not arrived or an earlier flight still needs it. */
  waitingAircraft?: boolean;
  /** Manual dispatch changes made before release. */
  dispatch?: DispatchOverrides;
  /** Full dispatch release (kept for human airlines only, to limit save size). */
  release?: FlightRelease;
  /** Why the flight was not released or was cancelled. */
  blocks?: string[];
  cancelReason?: string;
  delayCauses?: { code: string; label: string; min: number }[];
  /** Turnaround before this departure. */
  turn?: TurnTask[];
  /** Planned flight times and fuel burn (all airlines). */
  ops?: { airMin: number; taxiOutMin: number; taxiInMin: number; burnKg: number; lwRatio?: number };
  /** When the aircraft is ready to push back (doors closed), UTC ms. */
  readyAt?: number;
  offload?: { pax: number; cargoKg: number };
  /** Crew pairs operating the flight and the number of pilots (3-4 = augmented). */
  crew?: string[];
  pilots?: number;
  /** Open operations decision holding this flight. */
  issueId?: string;
  /** Landed (or planned to land) at this alternate instead of the destination. */
  diverted?: string;
  /** Departure held until this time by an operations decision (crew rest, repair, curfew). */
  hold?: { until: number; code: string; label: string };
  /** Money for the completed flight (human airlines only). */
  result?: { revenue: Cents; costs: Record<string, Cents>; profit: Cents };
}

export type FlightPhase = 'scheduled' | 'planned' | 'released' | 'boarding' | 'offblock' | 'taxi' | 'airborne' | 'landed' | 'onblock' | 'turnaround' | 'completed' | 'cancelled';
export type FlightEventPhase = 'plan' | 'release' | 'board' | 'offblock' | 'taxi' | 'airborne' | 'landed' | 'onblock' | 'done';

export interface TurnTask {
  key: string;
  label: string;
  start: number;
  end: number;
  after: string[];
}

export type Capabilities = Partial<Record<Capability, boolean>>;
