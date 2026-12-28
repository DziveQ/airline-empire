/**
 * Runtime validation of client commands. The engine validates game rules;
 * this layer guarantees the payload has the right shape and types before it
 * reaches the engine.
 */
import { z } from 'zod';

const id = z.string().min(1).max(64);
const code = z.string().regex(/^[A-Z0-9]{3}$/);
const money = z.number().finite().nonnegative().max(1e15);
const int = (min: number, max: number) => z.number().int().min(min).max(max);
const preset = z.enum(['high_density', 'economy', 'balanced', 'business', 'premium']);
const config = z.object({ F: int(0, 200), J: int(0, 300), Y: int(0, 900) });
const category = z.enum(['pilots', 'firstOfficers', 'cabinCrew', 'engineers', 'groundStaff', 'operations', 'finance', 'marketing', 'dispatchers', 'crewPlanners', 'mxControllers']);
const facility = z.enum(['terminal', 'maintenance', 'lounge', 'cargo', 'groundHandling', 'checkin', 'baggage']);
const price = z.number().int().min(0).max(100_000_000);

export const commandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('fleet.buyNew'), modelId: id, preset: preset.optional(), config: config.optional(), base: code, financing: z.enum(['cash', 'loan']).optional(), downPaymentPct: z.number().min(0).max(1).optional(), loanTermMonths: int(12, 240).optional() }),
  z.object({ type: z.literal('fleet.buyUsed'), listingId: id, preset: preset.optional(), config: config.optional(), base: code, financing: z.enum(['cash', 'loan', 'lease']).optional(), downPaymentPct: z.number().min(0).max(1).optional(), loanTermMonths: int(12, 240).optional(), leaseTermMonths: int(6, 240).optional() }),
  z.object({ type: z.literal('fleet.lease'), modelId: id, leaseType: z.enum(['operating', 'finance']), termMonths: int(6, 240), preset: preset.optional(), config: config.optional(), base: code }),
  z.object({ type: z.literal('fleet.sell'), aircraftId: id }),
  z.object({ type: z.literal('fleet.returnLease'), aircraftId: id }),
  z.object({ type: z.literal('fleet.saleLeaseback'), aircraftId: id, termMonths: int(6, 240) }),
  z.object({ type: z.literal('fleet.reconfigure'), aircraftId: id, preset: preset.optional(), config: config.optional() }),
  z.object({ type: z.literal('fleet.transfer'), aircraftId: id, base: code }),
  z.object({ type: z.literal('fleet.cCheck'), aircraftId: id }),
  z.object({ type: z.literal('fleet.rename'), aircraftId: id, name: z.string().max(40) }),
  z.object({ type: z.literal('route.open'), origin: code, destination: code }),
  z.object({ type: z.literal('route.close'), routeId: id }),
  z.object({ type: z.literal('route.setPrices'), routeId: id, F: price.optional(), J: price.optional(), Y: price.optional(), cargo: price.optional(), autoPricing: z.boolean().optional() }),
  z.object({ type: z.literal('schedule.add'), aircraftId: id, routeId: id, count: int(1, 42).optional(), startMinutes: z.array(int(0, 10079)).max(42).optional(), preferredHour: int(0, 23).optional() }),
  z.object({ type: z.literal('schedule.remove'), aircraftId: id, rotationId: id }),
  z.object({ type: z.literal('schedule.clear'), aircraftId: id }),
  z.object({ type: z.literal('base.open'), airport: code, hub: z.boolean() }),
  z.object({ type: z.literal('base.close'), airport: code }),
  z.object({ type: z.literal('base.setHub'), airport: code }),
  z.object({ type: z.literal('base.upgrade'), airport: code, facility }),
  z.object({ type: z.literal('staff.hire'), category, count: int(1, 5000) }),
  z.object({ type: z.literal('staff.fire'), category, count: int(1, 50000) }),
  z.object({ type: z.literal('staff.setSalary'), category, level: z.number().min(0.7).max(1.6) }),
  z.object({ type: z.literal('staff.setTraining'), category, level: int(0, 3) }),
  z.object({ type: z.literal('staff.promote'), count: int(1, 1000) }),
  z.object({ type: z.literal('labor.respond'), accept: z.boolean() }),
  z.object({ type: z.literal('staff.autoHire') }),
  z.object({ type: z.literal('exec.hire'), candidateId: id, base: code.optional() }),
  z.object({ type: z.literal('exec.fire'), executiveId: id }),
  z.object({ type: z.literal('finance.loan'), amount: money, termMonths: int(6, 240) }),
  z.object({ type: z.literal('finance.repay'), loanId: id, amount: money.optional() }),
  z.object({ type: z.literal('company.budgets'), marketingPerDay: money.optional(), researchPerDay: money.optional(), maintenancePolicy: z.enum(['minimal', 'standard', 'intensive']).optional() }),
  z.object({ type: z.literal('company.positioning'), positioning: z.enum(['ultra_low_cost', 'low_cost', 'standard', 'premium', 'luxury']) }),
  z.object({ type: z.literal('company.settings'), name: z.string().min(2).max(40).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }),
  z.object({ type: z.literal('research.start'), techId: id }),
  z.object({ type: z.literal('research.cancel'), techId: id }),
  z.object({ type: z.literal('skill.learn'), skillId: id }),
  z.object({ type: z.literal('upgrade.buy'), upgradeId: id }),
  z.object({ type: z.literal('cargo.accept'), contractId: id }),
  z.object({
    type: z.literal('product.set'),
    product: z.object({ catering: int(0, 3), ife: int(0, 3), wifi: int(0, 2), seats: int(0, 2), baggage: int(0, 2), amenities: int(0, 2) }).partial(),
  }),
  z.object({ type: z.literal('marketing.launch'), campaignId: id, target: id.optional() }),
  z.object({ type: z.literal('marketing.cancel'), id }),
  z.object({ type: z.literal('mission.accept'), missionId: id }),
  z.object({ type: z.literal('mission.abandon'), missionId: id }),
  z.object({ type: z.literal('alliance.join'), allianceId: id }),
  z.object({ type: z.literal('alliance.leave') }),
  z.object({ type: z.literal('aircraft.modify'), aircraftId: id, optionId: z.string().min(1).max(40) }),
  z.object({ type: z.literal('flight.dispatch'), flightId: z.string().min(1).max(120), costIndex: int(0, 100).optional(), cruiseFL: int(10, 450).nullable().optional(), extraFuelKg: z.number().finite().min(0).max(400_000).optional() }),
  z.object({ type: z.literal('dispatch.policy'), costIndex: int(0, 100).optional(), extraFuelMin: int(0, 60).optional() }),
  z.object({ type: z.literal('maintenance.check'), aircraftId: id, check: z.enum(['A', 'C']) }),
  z.object({ type: z.literal('maintenance.repair'), aircraftId: id, defectId: id }),
  z.object({ type: z.literal('ops.decide'), issueId: id, option: z.enum(['delay', 'swap', 'standby', 'position', 'cancel', 'divert', 'defer', 'fix', 'discretion']) }),
  z.object({
    type: z.literal('ops.policy'),
    policy: z.object({
      maxDelayMin: int(30, 720).optional(),
      callMe: z.enum(['never', 'major', 'always']).optional(),
      decisionWindowMin: int(2, 60).optional(),
      standbyPct: int(0, 30).optional(),
      allowSwap: z.boolean().optional(),
      allowPositioning: z.boolean().optional(),
      deferDefects: z.boolean().optional(),
      commanderDiscretion: z.boolean().optional(),
    }),
  }),
]);
