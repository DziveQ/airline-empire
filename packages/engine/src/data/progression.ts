/**
 * Progression content: research technologies, executive skill trees and
 * company upgrades. Every entry produces modifier values (see
 * systems/modifiers.ts) or unlocks a capability; nothing is cosmetic.
 */

export type ModifierKey =
  | 'fuelEfficiency' // fraction of fuel burn saved
  | 'fuelHedging' // fraction of fuel price deviation absorbed
  | 'maintenanceCost' // fraction of maintenance cost saved
  | 'maintenanceDowntime' // fraction of heavy check downtime saved
  | 'reliability' // fraction of breakdown probability removed
  | 'turnaround' // fraction of turnaround time saved
  | 'utilizationCap' // extra schedulable hours per aircraft per week
  | 'delayReduction' // fraction of delay probability removed
  | 'satisfaction' // flat satisfaction points
  | 'loyalty' // loyalty growth multiplier
  | 'premiumDemand' // logit utility bonus for F/J
  | 'demandUtility' // logit utility bonus all classes
  | 'marketingEfficiency' // awareness gained per dollar
  | 'loanRate' // percentage points off loan interest (0.0025 = 0.25pp)
  | 'financingFees' // fraction off lease rates and loan fees
  | 'adminCost' // fraction off administration overhead
  | 'forecastAccuracy' // reduces estimate noise (0..1)
  | 'connectionTime' // fraction off minimum connection time
  | 'connectionUtility' // logit utility bonus for connecting itineraries
  | 'hubCapacity' // fraction extra gate capacity at bases
  | 'groundCost' // fraction off handling costs
  | 'cargoRevenue' // cargo yield uplift
  | 'cargoCost' // fraction off cargo handling costs
  | 'yieldBonus' // revenue uplift from revenue management
  | 'ancillary' // ancillary revenue multiplier bonus
  | 'crewEfficiency' // fraction off crew requirements
  | 'trainingSpeed' // faster skill growth for workforce
  | 'researchSpeed' // research point multiplier bonus
  | 'carbonCost'; // fraction off carbon levies

export type Effects = Partial<Record<ModifierKey, number>>;

export type Capability = 'longHaul' | 'widebody' | 'superjumbo' | 'cargoOps' | 'autoPricing' | 'loyaltyProgram' | 'firstClass';

export const CAPABILITY_LABELS: Record<Capability, string> = {
  longHaul: 'Long-haul operations (routes over 5,500 km)',
  widebody: 'Widebody aircraft operations',
  superjumbo: 'Super-heavy (A380 / 747) operations',
  cargoOps: 'Dedicated freighter & cargo contract operations',
  autoPricing: 'Automatic route pricing',
  loyaltyProgram: 'Frequent flyer program',
  firstClass: 'First class cabins',
};

// ---------------------------------------------------------------- Research
export type TechCategory =
  | 'Aircraft efficiency' | 'Fuel optimization' | 'Operational systems' | 'Artificial intelligence'
  | 'Passenger services' | 'Airport infrastructure' | 'Maintenance technology' | 'Digital ticketing'
  | 'Revenue management' | 'Logistics' | 'Sustainability' | 'Human resources';

export interface Tech {
  id: string;
  name: string;
  category: TechCategory;
  description: string;
  rp: number;
  costM: number;
  requires: string[];
  effects: Effects;
  unlocks?: Capability[];
}

export const TECHS: Tech[] = [
  { id: 'aero1', name: 'Winglet Retrofit Program', category: 'Aircraft efficiency', description: 'Retrofit winglets and sharklets across the fleet.', rp: 150, costM: 0.5, requires: [], effects: { fuelEfficiency: 0.02 } },
  { id: 'aero2', name: 'Advanced Flight Planning', category: 'Aircraft efficiency', description: 'Wind-optimal routings and step climbs.', rp: 400, costM: 1.5, requires: ['aero1'], effects: { fuelEfficiency: 0.03 } },
  { id: 'aero3', name: 'Lightweight Cabin Materials', category: 'Aircraft efficiency', description: 'Composite seats, galleys and trolleys.', rp: 1200, costM: 4, requires: ['aero2'], effects: { fuelEfficiency: 0.03 } },
  { id: 'aero4', name: 'Next-Gen Engine Optimization', category: 'Aircraft efficiency', description: 'Partnership with engine makers for performance restoration.', rp: 4000, costM: 12, requires: ['aero3'], effects: { fuelEfficiency: 0.05 } },
  { id: 'fuel1', name: 'Fuel Hedging Desk', category: 'Fuel optimization', description: 'Financial hedges absorb part of fuel price swings.', rp: 300, costM: 1, requires: [], effects: { fuelHedging: 0.3 } },
  { id: 'fuel2', name: 'Single-Engine Taxi Procedures', category: 'Fuel optimization', description: 'Standard procedures for ground fuel savings.', rp: 250, costM: 0.4, requires: [], effects: { fuelEfficiency: 0.015 } },
  { id: 'fuel3', name: 'Strategic Fuel Contracts', category: 'Fuel optimization', description: 'Long-term supply contracts at major bases.', rp: 1500, costM: 5, requires: ['fuel1'], effects: { fuelHedging: 0.2 } },
  { id: 'ops1', name: 'Long-Haul Operations (ETOPS)', category: 'Operational systems', description: 'Certification for extended over-water and long-range flights.', rp: 500, costM: 2, requires: [], effects: {}, unlocks: ['longHaul'] },
  { id: 'ops2', name: 'Widebody Type Certification', category: 'Operational systems', description: 'Crew and maintenance certification for twin-aisle aircraft.', rp: 1500, costM: 6, requires: ['ops1'], effects: {}, unlocks: ['widebody'] },
  { id: 'ops3', name: 'Super-Heavy Operations', category: 'Operational systems', description: 'Ground and crew capability for A380 / 747 class aircraft.', rp: 5000, costM: 15, requires: ['ops2'], effects: {}, unlocks: ['superjumbo'] },
  { id: 'ops4', name: 'Integrated Operations Control Center', category: 'Operational systems', description: 'Centralized dispatch, crew and maintenance control.', rp: 800, costM: 3, requires: [], effects: { delayReduction: 0.1 } },
  { id: 'ops5', name: 'Predictive Disruption Management', category: 'Operational systems', description: 'Recover schedules before disruptions cascade.', rp: 3000, costM: 9, requires: ['ops4', 'ai1'], effects: { delayReduction: 0.12, reliability: 0.05 } },
  { id: 'ai1', name: 'Machine Learning Platform', category: 'Artificial intelligence', description: 'Data platform for operational and commercial models.', rp: 1000, costM: 4, requires: [], effects: { forecastAccuracy: 0.3 } },
  { id: 'ai2', name: 'AI Demand Forecasting', category: 'Artificial intelligence', description: 'Market-level demand prediction.', rp: 2500, costM: 8, requires: ['ai1', 'rm1'], effects: { forecastAccuracy: 0.4, yieldBonus: 0.02 } },
  { id: 'ai3', name: 'Autonomous Crew Rostering', category: 'Artificial intelligence', description: 'Optimized pairings reduce crew requirements.', rp: 3500, costM: 10, requires: ['ai1'], effects: { crewEfficiency: 0.08 } },
  { id: 'ps1', name: 'Service Design Studio', category: 'Passenger services', description: 'Research-driven onboard service standards.', rp: 300, costM: 0.8, requires: [], effects: { satisfaction: 2 } },
  { id: 'ps2', name: 'Lie-Flat Seat Program', category: 'Passenger services', description: 'Develop a competitive premium seat.', rp: 1200, costM: 5, requires: ['ps1'], effects: { premiumDemand: 0.15 } },
  { id: 'ps3', name: 'Inflight Connectivity', category: 'Passenger services', description: 'Satellite wifi and streaming.', rp: 1500, costM: 6, requires: ['ps1'], effects: { satisfaction: 3, ancillary: 0.1 } },
  { id: 'inf1', name: 'Hub Flow Engineering', category: 'Airport infrastructure', description: 'Faster transfers through redesigned passenger flows.', rp: 600, costM: 2, requires: [], effects: { connectionTime: 0.1 } },
  { id: 'inf2', name: 'Automated Gate Management', category: 'Airport infrastructure', description: 'Dynamic gate allocation increases base capacity.', rp: 2000, costM: 7, requires: ['inf1'], effects: { hubCapacity: 0.15 } },
  { id: 'inf3', name: 'Biometric Boarding', category: 'Airport infrastructure', description: 'Faster boarding and seamless identity checks.', rp: 3000, costM: 9, requires: ['inf2'], effects: { turnaround: 0.05, satisfaction: 2 } },
  { id: 'mx1', name: 'Reliability Engineering', category: 'Maintenance technology', description: 'Root-cause analysis of technical defects.', rp: 300, costM: 1, requires: [], effects: { reliability: 0.08 } },
  { id: 'mx2', name: 'Condition-Based Maintenance', category: 'Maintenance technology', description: 'Replace parts on condition rather than fixed intervals.', rp: 1000, costM: 3.5, requires: ['mx1'], effects: { maintenanceCost: 0.06 } },
  { id: 'mx3', name: 'Predictive Engine Health Monitoring', category: 'Maintenance technology', description: 'Sensor analytics predict failures before they happen.', rp: 3500, costM: 10, requires: ['mx2', 'ai1'], effects: { reliability: 0.15, maintenanceCost: 0.05 } },
  { id: 'mx4', name: 'Rapid Heavy-Check Processes', category: 'Maintenance technology', description: 'Lean hangar processes shorten C-checks.', rp: 1800, costM: 5, requires: ['mx2'], effects: { maintenanceDowntime: 0.3 } },
  { id: 'dig1', name: 'Direct Online Sales', category: 'Digital ticketing', description: 'Own website reduces distribution costs.', rp: 200, costM: 0.5, requires: [], effects: { adminCost: 0.05, yieldBonus: 0.01 } },
  { id: 'dig2', name: 'Mobile App & Self-Service', category: 'Digital ticketing', description: 'Self-service rebooking, boarding passes and bag tags.', rp: 700, costM: 2, requires: ['dig1'], effects: { satisfaction: 2, groundCost: 0.05 } },
  { id: 'dig3', name: 'NDC Distribution', category: 'Digital ticketing', description: 'Rich content distribution through modern channels.', rp: 2000, costM: 6, requires: ['dig2'], effects: { yieldBonus: 0.02 } },
  { id: 'rm1', name: 'Fare Class Optimization', category: 'Revenue management', description: 'Nested booking classes capture willingness to pay.', rp: 500, costM: 1.5, requires: [], effects: { yieldBonus: 0.03 } },
  { id: 'rm2', name: 'Network Revenue Management', category: 'Revenue management', description: 'Origin-destination control across the network.', rp: 2500, costM: 8, requires: ['rm1'], effects: { yieldBonus: 0.04, connectionUtility: 0.1 } },
  { id: 'rm3', name: 'Continuous Pricing', category: 'Revenue management', description: 'Real-time price points per request.', rp: 6000, costM: 15, requires: ['rm2', 'ai2'], effects: { yieldBonus: 0.05 } },
  { id: 'log1', name: 'Cargo Operations Certificate', category: 'Logistics', description: 'Operate freighters and accept cargo contracts.', rp: 600, costM: 2, requires: [], effects: {}, unlocks: ['cargoOps'] },
  { id: 'log2', name: 'Cargo Revenue Management', category: 'Logistics', description: 'Dynamic freight pricing.', rp: 1500, costM: 4, requires: ['log1'], effects: { cargoRevenue: 0.08 } },
  { id: 'log3', name: 'Automated Cargo Terminals', category: 'Logistics', description: 'Robotic sorting and build-up.', rp: 3000, costM: 9, requires: ['log2'], effects: { cargoCost: 0.15 } },
  { id: 'log4', name: 'Express Logistics Network', category: 'Logistics', description: 'Time-definite products at premium yields.', rp: 6000, costM: 16, requires: ['log3'], effects: { cargoRevenue: 0.12 } },
  { id: 'sus1', name: 'Carbon Accounting', category: 'Sustainability', description: 'Measure and optimize emissions.', rp: 300, costM: 0.8, requires: [], effects: { carbonCost: 0.1 } },
  { id: 'sus2', name: 'Sustainable Aviation Fuel Supply', category: 'Sustainability', description: 'SAF blending offsets carbon levies.', rp: 2500, costM: 8, requires: ['sus1'], effects: { carbonCost: 0.35, satisfaction: 1 } },
  { id: 'sus3', name: 'Electric Ground Fleet', category: 'Sustainability', description: 'Electric tugs and ground power.', rp: 1200, costM: 3, requires: ['sus1'], effects: { groundCost: 0.06, carbonCost: 0.05 } },
  { id: 'aero5', name: 'Riblet Drag-Reduction Film', category: 'Aircraft efficiency', description: 'Shark-skin surface film cuts skin friction drag.', rp: 2500, costM: 7, requires: ['aero3'], effects: { fuelEfficiency: 0.02 } },
  { id: 'fuel4', name: 'Fuel Tankering Optimizer', category: 'Fuel optimization', description: 'Carry fuel from cheap stations when the burn penalty is worth it.', rp: 900, costM: 2.5, requires: ['fuel2'], effects: { fuelEfficiency: 0.01, fuelHedging: 0.05 } },
  { id: 'ops6', name: 'Advanced Weather Routing', category: 'Operational systems', description: 'Live convective weather avoidance and turbulence forecasts.', rp: 1400, costM: 4, requires: ['ops4'], effects: { delayReduction: 0.06, fuelEfficiency: 0.01 } },
  { id: 'ops7', name: 'Turnaround Command Center', category: 'Operational systems', description: 'Every turn tracked minute by minute from one control room.', rp: 2200, costM: 6, requires: ['ops4'], effects: { turnaround: 0.05 } },
  { id: 'ai4', name: 'Virtual Service Agents', category: 'Artificial intelligence', description: 'Automated rebooking and customer service around the clock.', rp: 2800, costM: 8, requires: ['ai1', 'dig2'], effects: { satisfaction: 2, adminCost: 0.04 } },
  { id: 'ai5', name: 'Network Planning Optimizer', category: 'Artificial intelligence', description: 'Fleet assignment and schedule models squeeze more from every tail.', rp: 5000, costM: 14, requires: ['ai2'], effects: { forecastAccuracy: 0.2, utilizationCap: 3, connectionUtility: 0.05 } },
  { id: 'ps4', name: 'Signature Dining Program', category: 'Passenger services', description: 'Chef partnerships and regional menus for premium cabins.', rp: 1800, costM: 5, requires: ['ps1'], effects: { premiumDemand: 0.06, satisfaction: 1 } },
  { id: 'ps5', name: 'Next-Gen Entertainment Platform', category: 'Passenger services', description: 'Bring-your-own-device streaming and a refreshed content library.', rp: 2400, costM: 7, requires: ['ps3'], effects: { satisfaction: 2, ancillary: 0.05 } },
  { id: 'ps6', name: 'Accessible Travel Program', category: 'Passenger services', description: 'Assistance, training and equipment for passengers with reduced mobility.', rp: 600, costM: 1.5, requires: ['ps1'], effects: { satisfaction: 1.5, loyalty: 0.05 } },
  { id: 'inf4', name: 'Self Bag-Drop Network', category: 'Airport infrastructure', description: 'Automated bag drops at every base.', rp: 1000, costM: 3, requires: ['inf1'], effects: { groundCost: 0.04, delayReduction: 0.03 } },
  { id: 'inf5', name: 'Smart Transfer System', category: 'Airport infrastructure', description: 'Tracked transfer bags and protected connections.', rp: 4500, costM: 12, requires: ['inf2', 'rm2'], effects: { connectionUtility: 0.1, connectionTime: 0.08 } },
  { id: 'mx5', name: 'Drone Hull Inspections', category: 'Maintenance technology', description: 'Drones inspect a fuselage in an hour instead of a shift.', rp: 2200, costM: 6, requires: ['mx2'], effects: { maintenanceDowntime: 0.15, reliability: 0.04 } },
  { id: 'mx6', name: 'Additive Spare Parts', category: 'Maintenance technology', description: '3D-printed certified parts cut inventory and lead times.', rp: 5000, costM: 14, requires: ['mx3'], effects: { maintenanceCost: 0.07 } },
  { id: 'dig4', name: 'Cyber Security Operations', category: 'Digital ticketing', description: 'A security operations center protects booking and operations systems.', rp: 1200, costM: 3.5, requires: ['dig1'], effects: { adminCost: 0.02 } },
  { id: 'dig5', name: 'Personalized Offers Engine', category: 'Digital ticketing', description: 'Tailored seat, bag and upgrade offers for every traveller.', rp: 3000, costM: 9, requires: ['dig3', 'ai1'], effects: { ancillary: 0.12, yieldBonus: 0.01 } },
  { id: 'rm4', name: 'Corporate Sales Desk', category: 'Revenue management', description: 'Negotiated fares for companies and travel agencies.', rp: 900, costM: 2.5, requires: ['rm1'], effects: { yieldBonus: 0.015, demandUtility: 0.01 } },
  { id: 'log5', name: 'Cold Chain Certification', category: 'Logistics', description: 'Temperature-controlled pharma and perishables handling.', rp: 2000, costM: 5, requires: ['log2'], effects: { cargoRevenue: 0.06 } },
  { id: 'log6', name: 'E-commerce Integration', category: 'Logistics', description: 'Direct links with online retailers and parcel networks.', rp: 3500, costM: 10, requires: ['log3'], effects: { cargoRevenue: 0.05, cargoCost: 0.05 } },
  { id: 'sus5', name: 'Carbon Offset Program', category: 'Sustainability', description: 'Certified offsets sold with every ticket.', rp: 800, costM: 2, requires: ['sus1'], effects: { carbonCost: 0.05, satisfaction: 1, loyalty: 0.05 } },
  { id: 'sus6', name: 'Electric Taxiing Systems', category: 'Sustainability', description: 'Wheel motors let aircraft taxi with engines off.', rp: 4000, costM: 12, requires: ['sus3'], effects: { fuelEfficiency: 0.015, groundCost: 0.03 } },
  { id: 'hr1', name: 'Pilot Cadet Academy', category: 'Human resources', description: 'Train your own pilots from zero hours.', rp: 800, costM: 2.5, requires: [], effects: { trainingSpeed: 0.15 } },
  { id: 'hr2', name: 'Fatigue Risk Management', category: 'Human resources', description: 'Science-based rosters keep crews rested.', rp: 1500, costM: 4, requires: ['hr1'], effects: { crewEfficiency: 0.04, delayReduction: 0.03 } },
  { id: 'hr3', name: 'Employee Wellbeing Program', category: 'Human resources', description: 'Health, childcare and career support for all staff.', rp: 2500, costM: 6, requires: ['hr2'], effects: { trainingSpeed: 0.1, satisfaction: 1 } },
  { id: 'sus4', name: 'Hydrogen Research Consortium', category: 'Sustainability', description: 'Multi-year consortium on next-generation propulsion.', rp: 12000, costM: 40, requires: ['sus2', 'aero4'], effects: { fuelEfficiency: 0.06, carbonCost: 0.2 } },
];

export const TECH_BY_ID: Record<string, Tech> = Object.fromEntries(TECHS.map((t) => [t.id, t]));

// ---------------------------------------------------------------- Skills
export type SkillTree = 'Operations' | 'Finance' | 'Customer' | 'Engineering' | 'Marketing' | 'Logistics';

export interface SkillNode {
  id: string;
  tree: SkillTree;
  name: string;
  description: string;
  maxLevel: number;
  requires: { id: string; level: number }[];
  /** Effects added per level. */
  effects: Effects;
  /** Base money cost (level n costs base x n^1.6). */
  baseCostK: number;
  /** Grid position for the tree view. */
  col: number;
  row: number;
}

export const SKILLS: SkillNode[] = [
  { id: 'op_turn', tree: 'Operations', name: 'Rapid Turnaround Drills', description: 'Ground team drills shorten turnarounds.', maxLevel: 3, requires: [], effects: { turnaround: 0.04 }, baseCostK: 200, col: 0, row: 0 },
  { id: 'op_util', tree: 'Operations', name: 'Utilization Planning', description: 'More schedulable hours per aircraft each week.', maxLevel: 3, requires: [{ id: 'op_turn', level: 1 }], effects: { utilizationCap: 3 }, baseCostK: 300, col: 0, row: 1 },
  { id: 'op_delay', tree: 'Operations', name: 'On-Time Culture', description: 'Fewer delays across the network.', maxLevel: 3, requires: [], effects: { delayReduction: 0.06 }, baseCostK: 200, col: 1, row: 0 },
  { id: 'op_sched', tree: 'Operations', name: 'Schedule Optimization', description: 'Better banked schedules and buffers.', maxLevel: 2, requires: [{ id: 'op_delay', level: 1 }], effects: { connectionTime: 0.05, delayReduction: 0.03 }, baseCostK: 350, col: 1, row: 1 },
  { id: 'op_dispatch', tree: 'Operations', name: 'Dispatch Excellence', description: 'Optimized fuel loads and dispatch decisions.', maxLevel: 3, requires: [{ id: 'op_sched', level: 1 }], effects: { fuelEfficiency: 0.01, delayReduction: 0.03 }, baseCostK: 500, col: 1, row: 2 },
  { id: 'fin_loan', tree: 'Finance', name: 'Banking Relationships', description: 'Lower interest on new loans.', maxLevel: 3, requires: [], effects: { loanRate: 0.0025 }, baseCostK: 250, col: 0, row: 0 },
  { id: 'fin_fees', tree: 'Finance', name: 'Lease Negotiation', description: 'Cheaper leases and financing fees.', maxLevel: 3, requires: [], effects: { financingFees: 0.03 }, baseCostK: 250, col: 1, row: 0 },
  { id: 'fin_fore', tree: 'Finance', name: 'Financial Forecasting', description: 'More accurate route and demand estimates.', maxLevel: 2, requires: [{ id: 'fin_loan', level: 1 }], effects: { forecastAccuracy: 0.15 }, baseCostK: 300, col: 0, row: 1 },
  { id: 'fin_admin', tree: 'Finance', name: 'Lean Administration', description: 'Lower overhead costs.', maxLevel: 3, requires: [{ id: 'fin_fees', level: 1 }], effects: { adminCost: 0.06 }, baseCostK: 300, col: 1, row: 1 },
  { id: 'fin_hedge', tree: 'Finance', name: 'Treasury Management', description: 'Smooths fuel price exposure.', maxLevel: 2, requires: [{ id: 'fin_fore', level: 1 }], effects: { fuelHedging: 0.15 }, baseCostK: 450, col: 0, row: 2 },
  { id: 'cx_loyal', tree: 'Customer', name: 'Loyalty Marketing', description: 'Faster loyalty growth.', maxLevel: 3, requires: [], effects: { loyalty: 0.15 }, baseCostK: 250, col: 0, row: 0 },
  { id: 'cx_sat', tree: 'Customer', name: 'Service Excellence', description: 'Higher passenger satisfaction.', maxLevel: 3, requires: [], effects: { satisfaction: 2 }, baseCostK: 250, col: 1, row: 0 },
  { id: 'cx_prem', tree: 'Customer', name: 'Premium Sales', description: 'More premium passengers choose you.', maxLevel: 3, requires: [{ id: 'cx_sat', level: 1 }], effects: { premiumDemand: 0.06 }, baseCostK: 350, col: 1, row: 1 },
  { id: 'cx_brand', tree: 'Customer', name: 'Brand Stewardship', description: 'Your brand becomes a reason to fly.', maxLevel: 3, requires: [{ id: 'cx_loyal', level: 1 }], effects: { demandUtility: 0.03 }, baseCostK: 400, col: 0, row: 1 },
  { id: 'eng_mx', tree: 'Engineering', name: 'Maintenance Planning', description: 'Lower maintenance costs.', maxLevel: 3, requires: [], effects: { maintenanceCost: 0.04 }, baseCostK: 250, col: 0, row: 0 },
  { id: 'eng_rel', tree: 'Engineering', name: 'Reliability Program', description: 'Fewer technical failures.', maxLevel: 3, requires: [], effects: { reliability: 0.06 }, baseCostK: 250, col: 1, row: 0 },
  { id: 'eng_fast', tree: 'Engineering', name: 'Line Maintenance Speed', description: 'Shorter heavy check downtime.', maxLevel: 2, requires: [{ id: 'eng_mx', level: 1 }], effects: { maintenanceDowntime: 0.15 }, baseCostK: 300, col: 0, row: 1 },
  { id: 'eng_fuel', tree: 'Engineering', name: 'Engine Wash Program', description: 'Restores engine efficiency.', maxLevel: 3, requires: [{ id: 'eng_rel', level: 1 }], effects: { fuelEfficiency: 0.01 }, baseCostK: 350, col: 1, row: 1 },
  { id: 'mkt_adv', tree: 'Marketing', name: 'Advertising Efficiency', description: 'More awareness per marketing dollar.', maxLevel: 3, requires: [], effects: { marketingEfficiency: 0.1 }, baseCostK: 200, col: 0, row: 0 },
  { id: 'mkt_pen', tree: 'Marketing', name: 'Market Penetration', description: 'Win share in contested markets.', maxLevel: 3, requires: [{ id: 'mkt_adv', level: 1 }], effects: { demandUtility: 0.03 }, baseCostK: 350, col: 0, row: 1 },
  { id: 'mkt_aw', tree: 'Marketing', name: 'Brand Campaigns', description: 'Broader reach and recall.', maxLevel: 3, requires: [], effects: { marketingEfficiency: 0.05, demandUtility: 0.01 }, baseCostK: 250, col: 1, row: 0 },
  { id: 'mkt_acq', tree: 'Marketing', name: 'Customer Acquisition', description: 'Ancillary sales and new customers.', maxLevel: 2, requires: [{ id: 'mkt_pen', level: 1 }], effects: { ancillary: 0.05, demandUtility: 0.02 }, baseCostK: 400, col: 0, row: 2 },
  { id: 'lg_hub', tree: 'Logistics', name: 'Hub Efficiency', description: 'More gate capacity and cheaper handling.', maxLevel: 3, requires: [], effects: { hubCapacity: 0.05, groundCost: 0.03 }, baseCostK: 250, col: 0, row: 0 },
  { id: 'lg_conn', tree: 'Logistics', name: 'Connection Management', description: 'Shorter connections, more attractive transfers.', maxLevel: 3, requires: [], effects: { connectionTime: 0.06, connectionUtility: 0.05 }, baseCostK: 300, col: 1, row: 0 },
  { id: 'lg_cargo', tree: 'Logistics', name: 'Cargo Handling', description: 'Cheaper and better cargo handling.', maxLevel: 3, requires: [{ id: 'lg_hub', level: 1 }], effects: { cargoCost: 0.06, cargoRevenue: 0.02 }, baseCostK: 300, col: 0, row: 1 },
  { id: 'op_crew', tree: 'Operations', name: 'Crew Pairing Mastery', description: 'Efficient pairings need fewer crews.', maxLevel: 3, requires: [{ id: 'op_util', level: 1 }], effects: { crewEfficiency: 0.02 }, baseCostK: 450, col: 0, row: 2 },
  { id: 'op_irr', tree: 'Operations', name: 'Irregular Ops Recovery', description: 'Recover faster when things go wrong.', maxLevel: 2, requires: [{ id: 'op_dispatch', level: 1 }], effects: { delayReduction: 0.04, reliability: 0.02 }, baseCostK: 600, col: 1, row: 3 },
  { id: 'fin_tax', tree: 'Finance', name: 'Tax Planning', description: 'Structure the group for lower overhead.', maxLevel: 2, requires: [{ id: 'fin_admin', level: 1 }], effects: { adminCost: 0.03, financingFees: 0.02 }, baseCostK: 450, col: 1, row: 2 },
  { id: 'fin_ir', tree: 'Finance', name: 'Investor Relations', description: 'Lenders trust you with cheaper capital.', maxLevel: 3, requires: [{ id: 'fin_hedge', level: 1 }], effects: { loanRate: 0.002 }, baseCostK: 600, col: 0, row: 3 },
  { id: 'cx_comp', tree: 'Customer', name: 'Complaint Resolution', description: 'Turn bad experiences into loyal customers.', maxLevel: 3, requires: [{ id: 'cx_prem', level: 1 }], effects: { satisfaction: 1.5, loyalty: 0.05 }, baseCostK: 450, col: 1, row: 2 },
  { id: 'cx_vip', tree: 'Customer', name: 'VIP Programme', description: 'Recognition for your most valuable travellers.', maxLevel: 2, requires: [{ id: 'cx_brand', level: 1 }], effects: { premiumDemand: 0.05, loyalty: 0.1 }, baseCostK: 550, col: 0, row: 2 },
  { id: 'eng_parts', tree: 'Engineering', name: 'Parts Pooling', description: 'Share rotables with other operators.', maxLevel: 3, requires: [{ id: 'eng_fast', level: 1 }], effects: { maintenanceCost: 0.03 }, baseCostK: 450, col: 0, row: 2 },
  { id: 'eng_diag', tree: 'Engineering', name: 'Digital Diagnostics', description: 'Faults diagnosed before the aircraft lands.', maxLevel: 2, requires: [{ id: 'eng_fuel', level: 1 }], effects: { reliability: 0.04, maintenanceDowntime: 0.05 }, baseCostK: 550, col: 1, row: 2 },
  { id: 'mkt_social', tree: 'Marketing', name: 'Social Media Presence', description: 'Cheap reach through your own channels.', maxLevel: 3, requires: [{ id: 'mkt_aw', level: 1 }], effects: { marketingEfficiency: 0.06, demandUtility: 0.01 }, baseCostK: 350, col: 1, row: 1 },
  { id: 'mkt_spons', tree: 'Marketing', name: 'Sponsorship Deals', description: 'Your logo on jerseys and stadiums.', maxLevel: 2, requires: [{ id: 'mkt_social', level: 1 }], effects: { demandUtility: 0.02, loyalty: 0.05 }, baseCostK: 500, col: 1, row: 2 },
  { id: 'lg_bank', tree: 'Logistics', name: 'Hub Banking', description: 'Waves of arrivals and departures maximize connections.', maxLevel: 3, requires: [{ id: 'lg_conn', level: 1 }], effects: { connectionUtility: 0.05, connectionTime: 0.03 }, baseCostK: 450, col: 1, row: 2 },
  { id: 'lg_express', tree: 'Logistics', name: 'Express Freight', description: 'Premium time-definite cargo products.', maxLevel: 2, requires: [{ id: 'lg_cargo', level: 1 }], effects: { cargoRevenue: 0.04 }, baseCostK: 500, col: 0, row: 2 },
  { id: 'lg_turn', tree: 'Logistics', name: 'Ramp Logistics', description: 'Faster ramp processes.', maxLevel: 2, requires: [{ id: 'lg_hub', level: 1 }], effects: { turnaround: 0.03 }, baseCostK: 350, col: 1, row: 1 },
];

export const SKILL_BY_ID: Record<string, SkillNode> = Object.fromEntries(SKILLS.map((s) => [s.id, s]));

export function skillCost(node: SkillNode, level: number): { points: number; costK: number; days: number } {
  return { points: level, costK: Math.round(node.baseCostK * Math.pow(level, 1.6)), days: 10 * level + 4 };
}

// ---------------------------------------------------------------- Upgrades
export interface UpgradeDef {
  id: string;
  name: string;
  description: string;
  levels: { costM: number; upkeepK: number; days: number; effects: Effects; unlocks?: Capability[] }[];
  requiresTech?: string;
  requiresCapability?: Capability;
}

function lv(costM: number, upkeepK: number, days: number, effects: Effects, unlocks?: Capability[]) {
  return { costM, upkeepK, days, effects, unlocks };
}

export const UPGRADES: UpgradeDef[] = [
  { id: 'revenue_mgmt', name: 'Revenue Management Software', description: 'Booking-class controls lift yields. Level 2 unlocks automatic pricing.', levels: [lv(2, 40, 14, { yieldBonus: 0.02 }), lv(6, 100, 30, { yieldBonus: 0.02 }, ['autoPricing']), lv(15, 220, 45, { yieldBonus: 0.02 }), lv(35, 450, 60, { yieldBonus: 0.02 })] },
  { id: 'auto_sched', name: 'Automated Scheduling', description: 'Tighter schedules and smarter crew pairings.', levels: [lv(1.5, 30, 14, { turnaround: 0.03, crewEfficiency: 0.03 }), lv(5, 80, 30, { turnaround: 0.03, crewEfficiency: 0.03 }), lv(14, 180, 45, { turnaround: 0.03, crewEfficiency: 0.03, utilizationCap: 4 })] },
  { id: 'adv_mx', name: 'Advanced Maintenance Systems', description: 'Digital maintenance records and planning.', levels: [lv(2, 40, 20, { maintenanceCost: 0.05, reliability: 0.04 }), lv(7, 110, 30, { maintenanceCost: 0.05, reliability: 0.04 }), lv(18, 240, 45, { maintenanceCost: 0.05, reliability: 0.04 })] },
  { id: 'loyalty', name: 'Customer Loyalty Program', description: 'Frequent flyer program builds repeat business.', levels: [lv(3, 60, 30, { loyalty: 0.2, demandUtility: 0.02 }, ['loyaltyProgram']), lv(8, 140, 30, { loyalty: 0.2, demandUtility: 0.02 }), lv(20, 300, 45, { loyalty: 0.2, demandUtility: 0.02 }), lv(45, 600, 60, { loyalty: 0.2, demandUtility: 0.03 })] },
  { id: 'premium_cabin', name: 'Premium Cabin Development', description: 'Premium products. Level 1 unlocks First class cabins.', levels: [lv(4, 50, 30, { premiumDemand: 0.06, satisfaction: 1 }, ['firstClass']), lv(10, 120, 45, { premiumDemand: 0.06, satisfaction: 1 }), lv(25, 260, 60, { premiumDemand: 0.08, satisfaction: 1 })] },
  { id: 'digital_checkin', name: 'Digital Check-in', description: 'Online and kiosk check-in.', levels: [lv(0.8, 15, 10, { delayReduction: 0.04, satisfaction: 1, groundCost: 0.03 }), lv(3, 40, 20, { delayReduction: 0.04, satisfaction: 1, groundCost: 0.03 }), lv(8, 90, 30, { delayReduction: 0.04, satisfaction: 1, groundCost: 0.03 })] },
  { id: 'baggage', name: 'Baggage Automation', description: 'Automated sorting and tracking reduce mishandled bags.', levels: [lv(1.5, 25, 20, { satisfaction: 1.5, groundCost: 0.03, turnaround: 0.02 }), lv(5, 70, 30, { satisfaction: 1.5, groundCost: 0.03, turnaround: 0.02 }), lv(12, 150, 45, { satisfaction: 1.5, groundCost: 0.03, turnaround: 0.02 })] },
  { id: 'ground_ops', name: 'Improved Ground Operations', description: 'Modern ground equipment and processes.', levels: [lv(1.2, 25, 14, { turnaround: 0.04, delayReduction: 0.03 }), lv(4, 60, 30, { turnaround: 0.04, delayReduction: 0.03 }), lv(10, 130, 45, { turnaround: 0.04, delayReduction: 0.03 })] },
  { id: 'crew_mgmt', name: 'Advanced Crew Management', description: 'Rostering software reduces crew needs and fatigue.', levels: [lv(1.5, 30, 14, { crewEfficiency: 0.05 }), lv(5, 80, 30, { crewEfficiency: 0.05 }), lv(13, 170, 45, { crewEfficiency: 0.05 })] },
  { id: 'fuel_opt', name: 'Fuel Optimization Suite', description: 'Fuel monitoring and pilot feedback.', levels: [lv(2, 35, 14, { fuelEfficiency: 0.02 }), lv(6, 90, 30, { fuelEfficiency: 0.02 }), lv(16, 200, 45, { fuelEfficiency: 0.02 })] },
  { id: 'ai_forecast', name: 'AI Demand Forecasting Suite', description: 'Better forecasts and price recommendations.', requiresTech: 'ai1', levels: [lv(3, 60, 20, { forecastAccuracy: 0.2, yieldBonus: 0.015 }), lv(9, 140, 30, { forecastAccuracy: 0.2, yieldBonus: 0.015 }), lv(22, 300, 45, { forecastAccuracy: 0.2, yieldBonus: 0.015 })] },
  { id: 'cargo_sys', name: 'Cargo Management System', description: 'Cargo booking and capacity control.', requiresCapability: 'cargoOps', levels: [lv(2, 40, 20, { cargoRevenue: 0.05, cargoCost: 0.05 }), lv(6, 100, 30, { cargoRevenue: 0.05, cargoCost: 0.05 }), lv(15, 220, 45, { cargoRevenue: 0.05, cargoCost: 0.05 })] },
  { id: 'training_academy', name: 'Training Academy', description: 'In-house academy accelerates staff development.', levels: [lv(2.5, 50, 30, { trainingSpeed: 0.25 }), lv(8, 120, 45, { trainingSpeed: 0.25 }), lv(20, 260, 60, { trainingSpeed: 0.3 })] },
  { id: 'ops_center', name: 'Network Operations Center', description: '24/7 control room for the whole network.', levels: [lv(2.5, 50, 20, { delayReduction: 0.04, reliability: 0.02 }), lv(7, 120, 30, { delayReduction: 0.04, reliability: 0.02 }), lv(18, 250, 45, { delayReduction: 0.04, reliability: 0.02 })] },
  { id: 'lounge_network', name: 'Lounge Partnership Network', description: 'Contract lounges at outstations for premium travellers.', levels: [lv(1.5, 45, 14, { premiumDemand: 0.03, satisfaction: 1 }), lv(5, 110, 30, { premiumDemand: 0.03, satisfaction: 1 }), lv(12, 230, 45, { premiumDemand: 0.03, satisfaction: 1 })] },
  { id: 'corporate_sales', name: 'Corporate Sales Team', description: 'Account managers sign corporate travel contracts.', levels: [lv(1, 40, 14, { yieldBonus: 0.01, demandUtility: 0.015 }), lv(4, 90, 30, { yieldBonus: 0.01, demandUtility: 0.015 }), lv(11, 190, 45, { yieldBonus: 0.01, demandUtility: 0.015 })] },
  { id: 'ancillary_store', name: 'Ancillary Web Store', description: 'Sell seats, bags, meals and upgrades online.', levels: [lv(0.8, 20, 14, { ancillary: 0.08 }), lv(3, 50, 20, { ancillary: 0.08 }), lv(8, 110, 30, { ancillary: 0.08 })] },
  { id: 'flight_sim', name: 'Flight Simulator Center', description: 'Own full-flight simulators for type ratings and recurrent checks.', levels: [lv(4, 70, 45, { trainingSpeed: 0.15, crewEfficiency: 0.02 }), lv(10, 150, 60, { trainingSpeed: 0.15, crewEfficiency: 0.02 }), lv(24, 300, 75, { trainingSpeed: 0.15, crewEfficiency: 0.02 })] },
  { id: 'green_program', name: 'Fleet Sustainability Office', description: 'Emissions reporting, SAF purchasing and efficiency targets.', requiresTech: 'sus1', levels: [lv(1.5, 30, 20, { carbonCost: 0.08, fuelEfficiency: 0.005 }), lv(5, 70, 30, { carbonCost: 0.08, fuelEfficiency: 0.005 }), lv(12, 150, 45, { carbonCost: 0.08, fuelEfficiency: 0.005 })] },
  { id: 'data_warehouse', name: 'Enterprise Data Warehouse', description: 'One source of truth for every operational and commercial metric.', levels: [lv(1.5, 35, 20, { forecastAccuracy: 0.15, adminCost: 0.02 }), lv(5, 80, 30, { forecastAccuracy: 0.15, adminCost: 0.02 }), lv(13, 170, 45, { forecastAccuracy: 0.15, adminCost: 0.02 })] },
  { id: 'research_lab', name: 'Research Laboratory', description: 'Dedicated R&D facility increases research output.', levels: [lv(3, 60, 30, { researchSpeed: 0.2 }), lv(10, 150, 45, { researchSpeed: 0.25 }), lv(25, 320, 60, { researchSpeed: 0.3 })] },
];

export const UPGRADE_BY_ID: Record<string, UpgradeDef> = Object.fromEntries(UPGRADES.map((u) => [u.id, u]));

// ---------------------------------------------------------------- Hub facilities
export type FacilityId = 'terminal' | 'maintenance' | 'lounge' | 'cargo' | 'groundHandling' | 'checkin' | 'baggage';

export const FACILITIES: Record<FacilityId, { name: string; description: string; maxLevel: number; baseCostM: number; upkeepK: number; days: number }> = {
  terminal: { name: 'Terminal & Gates', description: 'Each level adds gates (departure capacity) at this base.', maxLevel: 6, baseCostM: 2, upkeepK: 25, days: 30 },
  maintenance: { name: 'Maintenance Hangar', description: 'Cheaper maintenance and shorter checks for aircraft based here.', maxLevel: 5, baseCostM: 4, upkeepK: 35, days: 45 },
  lounge: { name: 'Premium Lounge', description: 'Premium passenger satisfaction and demand.', maxLevel: 5, baseCostM: 1.5, upkeepK: 20, days: 25 },
  cargo: { name: 'Cargo Terminal', description: 'Cargo capacity, lower cargo handling costs, more cargo demand.', maxLevel: 5, baseCostM: 2.5, upkeepK: 25, days: 35 },
  groundHandling: { name: 'Ground Handling', description: 'Shorter turnarounds and lower handling costs.', maxLevel: 5, baseCostM: 1.2, upkeepK: 15, days: 20 },
  checkin: { name: 'Check-in Capacity', description: 'Fewer departure delays, better satisfaction.', maxLevel: 5, baseCostM: 0.8, upkeepK: 10, days: 15 },
  baggage: { name: 'Baggage Handling', description: 'Fewer mishandled bags, faster minimum connection time.', maxLevel: 5, baseCostM: 1, upkeepK: 12, days: 20 },
};

/** Facility level n at an airport of given size. Cost scales with airport size and level^1.7. */
export function facilityCost(f: FacilityId, level: number, airportSize: number): { cost: number; upkeepK: number; days: number } {
  const def = FACILITIES[f];
  const sizeF = 0.5 + airportSize * 0.25;
  return {
    cost: Math.round(def.baseCostM * Math.pow(level, 1.7) * sizeF * 1e6 * 100),
    upkeepK: Math.round(def.upkeepK * level * sizeF),
    days: def.days + level * 5,
  };
}
