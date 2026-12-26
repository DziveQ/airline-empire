/**
 * Commercial content: onboard product options, marketing campaigns,
 * mission templates and alliances.
 */
import type { Positioning } from '../types';

// ---------------------------------------------------------------- Onboard product

export type ProductKey = 'catering' | 'ife' | 'wifi' | 'seats' | 'baggage' | 'amenities';

export interface ProductOption {
  label: string;
  description: string;
  /** Satisfaction points on every flight. */
  sat: number;
  /** Logit utility for all classes. */
  utility?: number;
  /** Logit utility for First and Business. */
  premiumUtility?: number;
  /** Ancillary revenue multiplier delta (0.1 = +10%). */
  ancillary?: number;
  /** Catering cost multiplier. */
  cateringMult?: number;
  /** Running cost per aircraft per day (USD, before inflation). */
  perAircraftDay?: number;
}

export interface ProductDef {
  key: ProductKey;
  name: string;
  description: string;
  options: ProductOption[];
}

export const PRODUCT_DEFS: ProductDef[] = [
  {
    key: 'catering',
    name: 'Catering',
    description: 'Food and drink in all cabins. Drives catering cost per passenger.',
    options: [
      { label: 'Buy on board', description: 'Everything is for sale.', sat: -5, cateringMult: 0.35, ancillary: 0.15 },
      { label: 'Snack & drink', description: 'A complimentary snack and soft drink.', sat: -1.5, cateringMult: 0.75 },
      { label: 'Full meal service', description: 'Hot meals on longer sectors.', sat: 0, cateringMult: 1 },
      { label: 'Premium dining', description: 'Chef-designed menus and a wine list.', sat: 4, cateringMult: 1.6, premiumUtility: 0.05 },
    ],
  },
  {
    key: 'ife',
    name: 'Inflight entertainment',
    description: 'Screens and content. A running cost per aircraft.',
    options: [
      { label: 'None', description: 'Bring a book.', sat: -2 },
      { label: 'Overhead screens', description: 'Shared screens and audio channels.', sat: 0, perAircraftDay: 120 },
      { label: 'Seatback screens', description: 'Personal screens with films and maps.', sat: 2.5, utility: 0.01, perAircraftDay: 350 },
      { label: 'Premium streaming', description: 'Large 4K screens, live TV and a deep library.', sat: 4, utility: 0.02, perAircraftDay: 650 },
    ],
  },
  {
    key: 'wifi',
    name: 'Connectivity',
    description: 'Satellite wifi. Paid wifi earns ancillary revenue; free wifi wins customers.',
    options: [
      { label: 'No wifi', description: 'Offline flights.', sat: 0 },
      { label: 'Paid wifi', description: 'Messaging and browsing passes for sale.', sat: 1, ancillary: 0.06, perAircraftDay: 250 },
      { label: 'Free wifi', description: 'Fast free wifi for everyone.', sat: 3.5, utility: 0.02, perAircraftDay: 450 },
    ],
  },
  {
    key: 'seats',
    name: 'Seat comfort',
    description: 'Economy seat pitch and seat quality.',
    options: [
      { label: 'Slimline high pitch', description: 'Thin seats, tight pitch, extra-legroom rows for sale.', sat: -4, utility: -0.03, ancillary: 0.05 },
      { label: 'Standard pitch', description: 'Industry standard comfort.', sat: 0 },
      { label: 'Extra legroom', description: 'Generous pitch throughout the cabin.', sat: 4, utility: 0.03, perAircraftDay: 400 },
    ],
  },
  {
    key: 'baggage',
    name: 'Baggage policy',
    description: 'Checked bag allowance in economy.',
    options: [
      { label: 'All bags paid', description: 'Every checked bag is an extra.', sat: -1.5, utility: -0.01, ancillary: 0.25 },
      { label: 'One bag included', description: 'One checked bag in the fare.', sat: 0 },
      { label: 'Generous allowance', description: 'Two bags and sports equipment free.', sat: 1.5, utility: 0.02, ancillary: -0.3 },
    ],
  },
  {
    key: 'amenities',
    name: 'Premium amenities',
    description: 'Amenity kits, pyjamas and bedding in First and Business.',
    options: [
      { label: 'None', description: 'Blanket on request.', sat: 0, premiumUtility: -0.04 },
      { label: 'Amenity kits', description: 'Branded kits and proper bedding.', sat: 0.5, premiumUtility: 0.02, perAircraftDay: 60 },
      { label: 'Luxury amenities', description: 'Designer kits, pyjamas and turndown service.', sat: 1, premiumUtility: 0.06, perAircraftDay: 180 },
    ],
  },
];

export type CabinProduct = Record<ProductKey, number>;

/** What each positioning offered before the product system existed; effects are relative to this. */
export const DEFAULT_PRODUCT: Record<Positioning, CabinProduct> = {
  ultra_low_cost: { catering: 0, ife: 0, wifi: 0, seats: 0, baggage: 0, amenities: 0 },
  low_cost: { catering: 1, ife: 0, wifi: 1, seats: 0, baggage: 0, amenities: 0 },
  standard: { catering: 2, ife: 1, wifi: 1, seats: 1, baggage: 1, amenities: 1 },
  premium: { catering: 3, ife: 2, wifi: 1, seats: 1, baggage: 1, amenities: 1 },
  luxury: { catering: 3, ife: 3, wifi: 2, seats: 2, baggage: 2, amenities: 2 },
};

// ---------------------------------------------------------------- Campaigns

export type CampaignKind = 'brand' | 'airport' | 'route' | 'corporate' | 'leisure' | 'loyalty';

export interface CampaignDef {
  id: string;
  name: string;
  kind: CampaignKind;
  description: string;
  days: number;
  /** Cost per day in USD thousands (before inflation). */
  costKPerDay: number;
  /** Awareness points gained per day (before diminishing returns). */
  awareness?: number;
  /** Logit utility bonus inside the campaign's scope. */
  utility?: number;
  /** Loyalty points per day. */
  loyalty?: number;
  minLevel: number;
}

export const CAMPAIGNS: CampaignDef[] = [
  { id: 'digital', name: 'Digital ad burst', kind: 'brand', description: 'Search and social ads raise awareness quickly and cheaply.', days: 30, costKPerDay: 12, awareness: 0.1, minLevel: 1 },
  { id: 'route_launch', name: 'Route launch', kind: 'route', description: 'Posters, press and introductory fares for one route.', days: 45, costKPerDay: 5, utility: 0.3, minLevel: 1 },
  { id: 'seat_sale', name: 'Network seat sale', kind: 'leisure', description: 'A headline sale that pulls leisure travellers your way.', days: 14, costKPerDay: 15, utility: 0.22, awareness: 0.03, minLevel: 2 },
  { id: 'destination', name: 'Destination promotion', kind: 'airport', description: 'Co-op campaign with a tourism board for one airport.', days: 60, costKPerDay: 10, utility: 0.18, minLevel: 2 },
  { id: 'corporate', name: 'Corporate accounts drive', kind: 'corporate', description: 'Sales calls and negotiated fares for business travellers.', days: 90, costKPerDay: 18, utility: 0.12, minLevel: 3 },
  { id: 'double_miles', name: 'Double miles', kind: 'loyalty', description: 'Bonus loyalty points on every flight.', days: 30, costKPerDay: 22, loyalty: 0.12, minLevel: 3 },
  { id: 'tv', name: 'National TV campaign', kind: 'brand', description: 'Prime-time TV across your home market.', days: 45, costKPerDay: 55, awareness: 0.22, utility: 0.02, minLevel: 4 },
  { id: 'sponsorship', name: 'Sports sponsorship', kind: 'brand', description: 'Shirt sponsorship of a major club for a season.', days: 180, costKPerDay: 30, awareness: 0.06, utility: 0.03, minLevel: 6 },
];

export const CAMPAIGN_BY_ID: Record<string, CampaignDef> = Object.fromEntries(CAMPAIGNS.map((c) => [c.id, c]));

// ---------------------------------------------------------------- Missions

export type MissionKind = 'pax' | 'flights' | 'cargo' | 'revenue' | 'routes' | 'fleet' | 'destination' | 'otp' | 'satisfaction' | 'awareness' | 'countries';

export const MISSION_TITLES: Record<MissionKind, string> = {
  pax: 'Passenger drive',
  flights: 'Operational tempo',
  cargo: 'Freight push',
  revenue: 'Revenue target',
  routes: 'Network growth',
  fleet: 'Fleet expansion',
  destination: 'New destination',
  otp: 'On-time pledge',
  satisfaction: 'Service pledge',
  awareness: 'Brand recognition',
  countries: 'International reach',
};

// ---------------------------------------------------------------- Alliances

export interface AllianceDef {
  id: string;
  name: string;
  color: string;
  motto: string;
}

export const ALLIANCES: AllianceDef[] = [
  { id: 'polaris', name: 'Polaris Alliance', color: '#2563eb', motto: 'One sky, every direction.' },
  { id: 'equinox', name: 'Equinox Group', color: '#c2410c', motto: 'Balanced networks, shared horizons.' },
  { id: 'zenith', name: 'Zenith Partnership', color: '#0f766e', motto: 'Higher together.' },
];

export const ALLIANCE_RULES = {
  maxMembers: 6,
  minLevel: 3,
  minFleet: 3,
  minReputation: 45,
  /** One-off joining fee, USD. */
  joinFee: 2_000_000,
  /** Monthly dues: base + per aircraft, USD. */
  duesBase: 40_000,
  duesPerAircraft: 6_000,
  /** Days before a former member may join again. */
  cooldownDays: 180,
  /** Utility bonus on markets touching a partner's base. */
  partnerUtility: 0.08,
  /** Handling cost discount at partner bases. */
  partnerHandling: 0.1,
  /** Loyalty growth multiplier bonus. */
  loyaltyBonus: 0.25,
};
