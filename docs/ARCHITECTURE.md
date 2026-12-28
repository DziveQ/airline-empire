# Airline Empire - Architecture

## 1. Stack

| Layer | Technology | Why |
|---|---|---|
| Simulation | `packages/engine` - pure TypeScript, zero dependencies | Deterministic, testable, runs anywhere (server, tests, future workers) |
| Server | Node.js + Fastify + Prisma | Authoritative game clock, command validation, persistence, REST + Server-Sent Events |
| Database | SQLite in development, PostgreSQL-ready Prisma schema | Zero-install local play; switch `provider` to `postgresql` for production |
| Web | React 19 + Vite + Tailwind v4 + TanStack Query + Recharts + d3-geo | Desktop-class UI; custom vector world map (no tile server) |
| Tests | Vitest | Engine unit and integration tests |

```
airline-empire/
  packages/engine/      simulation (no I/O)
    src/data/           static world data: airports, countries, aircraft, tech, skills, upgrades, AI profiles, events
    src/core/           money, rng, time, ids
    src/systems/        demand, flights, finance, fleet, workforce, research, economy, events, ai, progression
    src/commands.ts     every state change a company can make (human or AI)
    src/simulation.ts   tick loop (hourly / daily / monthly)
    src/views.ts        read models for the UI
    test/               vitest suites
  apps/server/          Fastify API, auth, world runtime (clock), Prisma persistence
  apps/web/             React client
  docs/                 this file
```

## 2. Core principles

1. **Engine is the only place game rules live.** React never computes economics; it renders view models from the server.
2. **Server-authoritative.** Clients send *commands* (`{type, payload}`) for a company they own; the server validates ownership, the engine validates game rules. A failed command changes nothing and returns an error message.
3. **AI uses the same commands.** `AIManager` calls the exact `executeCommand()` path the player uses. No free money, no special rules.
4. **Players are separate from companies.** `User` owns `Company` rows; a world holds any number of human and AI companies. Nothing assumes a single human.
5. **Deterministic.** All randomness comes from a seeded PRNG stored inside the world state. Same snapshot + same command sequence = same result.
6. **Money is integer cents.** All balances, prices and ledger entries are integers in minor units (`Cents`). Formulas may use floats internally but every amount is rounded to whole cents before it touches a balance (`money.ts`). JS integers are exact up to 9e15 cents ($90 trillion).
7. **Real time, independent of rendering.** Game time is real UTC time (1 game second = 1 real second) and never stops. The engine keeps an event queue of timestamped events and `advanceTo(now)` processes them in order; the hourly step is one of them (1 tick = 1 UTC hour). The server advances loaded worlds every second and catches up any other world when it is loaded, so a world closed for eight hours ends in the same state as one left open.

## 3. Persistence model

The simulation state is one aggregate (`WorldState`), serialized as gzip JSON into `WorldSnapshot`.
Snapshots are written every 60 s while a world has changes, and on shutdown.
Each snapshot write is one DB transaction that also:

- upserts the `Company` mirror rows (cash, valuation, fleet size... for leaderboards and account pages),
- appends closed `DailyFinancial` ledger rows,
- appends `NewsItem` rows,
- updates `World.tick`.

Every command is appended to `CommandLog` (accepted or rejected) for audit and replay.

Why a snapshot aggregate instead of one table per aircraft/flight: a busy world executes thousands of flights per game day.
Writing each through an ORM would make the simulation I/O-bound. The aggregate is saved atomically, so the world can never be persisted in a half-updated financial state.
For multiplayer, the same runtime runs on a server process per world; companies are addressed by id, and per-user authorization already exists.

### Schema (see `apps/server/prisma/schema.prisma`)

- `User(id, username, passwordHash)`; `Session(token, userId, expiresAt)`
- `World(id, name, seed, creatorId, tick, status)`
- `Company(id, worldId, userId?, isAI, name, code, status, cashCents, valuationCents, fleetSize, routeCount, reputation, level)`
- `WorldSnapshot(worldId, tick, data: gzip JSON)`
- `CommandLog(worldId, companyId, userId?, tick, type, payload, ok, error)`
- `DailyFinancial(companyId, day, category, amountCents)`
- `NewsItem(id, worldId, tick, category, headline, body, companyId?)`

## 4. Simulation architecture

```
WorldRuntime (server)          setInterval -> engine.advance(state, n ticks)
  |                            commands    -> engine.executeCommand(state, companyId, cmd)
  v
engine.advanceTo(nowMs)          processes state.queue (binary heap ordered by at, seq)
  flight events (UTC minute): plan -> release -> board -> offblock -> taxi -> airborne
                -> landed -> onblock (revenue, costs, wear booked) -> done (turnaround over)
  every hour  : hourly step (queue event that reschedules itself)
  every day   : economy step, events, demand+bookings for tomorrow's flights, workforce
                (fatigue/morale/training/hiring pipeline), maintenance, research, skills,
                upgrades, reputation, daily fixed costs, overdraft, bankruptcy check,
                achievements, AI decisions
  every month : loan and lease payments, tax, credit rating, staff market, used-aircraft
                market refresh, monthly statements
```

Engine modules map to the requested managers:

| Requested module | Engine file |
|---|---|
| TimeManager | `core/time.ts` |
| SimulationEngine | `simulation.ts` |
| EconomyEngine | `systems/economy.ts` |
| EventManager | `systems/events.ts` |
| AirportManager | `systems/airports.ts` |
| FleetManager, LeaseManager | `systems/fleet.ts` |
| RouteManager | `systems/routes.ts`, `systems/schedule.ts` |
| PassengerEngine | `systems/demand.ts` |
| LoanManager | `systems/finance.ts` |
| EmployeeManager | `systems/workforce.ts` |
| ResearchManager, TechnologyManager | `systems/progression.ts` |
| AIManager | `systems/ai.ts` |
| AirlineManager | `commands.ts` + `systems/company.ts` |

### Flight dispatch (v0.6 phase 2)

`systems/dispatch.ts` `planFlight` builds a release for one flight without using the RNG:
- Cruise level: optimum by sector length, capped by the type's ceiling, then the semicircular rule (eastbound odd, westbound even thousands). Off-optimum levels cost fuel (`levelPenaltyBelow/Above`).
- Winds: jet-stream model by latitude, level and season; ground speed = TAS + component.
- Fuel: taxi + trip + contingency (max of 5% trip and 5 min hold) + alternate (nearest adequate airport within 700 km with usable weather) + final reserve (30 min hold; 120 min cruise when no alternate) + extra (policy, weather, manual). Trip burn rises with weight (`weightSensitivity`).
- Weights: OEW + passengers (84 kg) + bags (15 kg, 0.6 or 1.0 per passenger) + cargo = ZFW; TOW = ZFW + block - taxi; LW = TOW - trip. Limits: MZFW, runway-limited TOW (MTOW x sqrt(runway / required), required runway +1%/degree C above 15 C), runway-limited LW, tank capacity. Payload is offloaded (extra fuel, cargo, then Y, J, F) by binary search until legal; nothing legal means blocked.
- ETOPS: largest over-water gap to an adequate airport (1-degree land mask), flown at 75% of cruise speed; twins need approval beyond 60 min, and both the type's approval and the operator's long-haul capability must cover it.

Scheduled block = cruise time + airport taxi times (average of both directions) + 12 min airborne allowance + 5 min schedule buffer. Taxi times grow 30% with full congestion. Turnaround tasks are shares of `turnaroundMinutes`; a late inbound aircraft turns in down to 80% of it. Primary delays use IATA codes (81 ATC, 71 departure weather, 89 congestion, 72 destination weather); late aircraft give code 93.

### Aircraft upgrades and part wear (v0.6 phase 3)

`systems/mods.ts` `aircraftPerformance(ac)` starts from `PERFORMANCE[modelId]` and applies installed options from `data/aircraftMods.ts`: OEW, usable fuel and cargo hold changes are added; burn, required runway, engine wear and brake cooling factors multiply; maintenance cost adds a share. Engine deterioration grows linearly to 3% extra burn over the first 5,000 hours since the last shop visit (`PART_LIFE`). Brake cooling after landing = 12 min plus 12 min per tenth of landing weight above 50% of MLW, times 1.3 on runways under 2,500 m and 1.2 above 25 C, times the brake factor; it is a turnaround task before the doors close.

An upgrade needs the right type, any prerequisite option, its research, the money, spare engineers (headcount minus fleet requirement minus engineers already on hangar jobs) and a hangar slot at the aircraft's airport (base maintenance facility level minus jobs there). It grounds the aircraft until a queue event of kind `'work'` completes it, so catching up offline gives the same result.

### Crew, maintenance and operations control (v0.6 phase 4)

Pilots are modelled as crew pairs (`CrewTeam`: base, type rating, location, duty start and end, sectors, pilots, recent duties). The number of pairs is 80% of the smaller of captains and first officers; `syncCrew` re-balances them over the fleet's bases and ratings each day and `planSlipCrews` places pairs at outstations for return sectors. Legality is checked by `checkTeam`: a pair whose rest is not complete continues its duty (the ground time counts), otherwise a new duty starts at the later of report time and rest end. The FDP limit is the EASA basic table by local report time at the duty's first airport (`core/localtime.ts`, Intl time zones cached per UTC day), reduced per sector, or the augmented limit for 3 and 4 pilots. Pilots needed for a sector come from its block time; 3 pilots take two pairs.

Maintenance due is the largest of hours, cycles and days used over the interval (`checkDueShare`). Planned checks need a ground gap at least the check time plus 30 min until the aircraft's next departure (`nextDepartureAt`, from today's flights or the weekly rotations). Checks, repairs and upgrades are all `ac.work` jobs of a `kind`, completed by the same `'work'` event. Deferred defects change `aircraftPerformance`, so dispatch, turnaround and costs see them without special cases.

Every disruption goes through `raiseIssue` (`systems/ops.ts`): the flight is paused (`f.issueId`, no pending event), options are built by `systems/flights.ts` with estimated costs (`delayCost`: care, missed connections and a value of passenger time; `cancelCost`: refunds and compensation when liable), and a queue event of kind `'issue'` fires at the decision time. The player is asked when the policy says so or when the desk is empty; staff answer after a response time set by desk quality (skill x coverage) and pick the cheapest allowed option, with a quality-dependent chance of the second best; the rule fallback is cautious. The chosen option is applied by `applyIssue`, which resumes the lifecycle at the stage that raised it (release, turnaround or boarding). All randomness uses the world RNG, so catch-up stays identical to minute stepping.

All gameplay bonuses flow through one **modifier** table per company (`systems/modifiers.ts`).
Skills, research, upgrades, hub facilities, key staff and workforce quality all contribute numbers such as `fuelEfficiency` or `turnaroundReduction`; formulas read only the combined value. This keeps every bonus measurable and testable.

## 5. Economic formulas (current calibration)

Distances are great-circle (haversine). Prices in USD before inflation index.

**Block time (min)** = 30 + distance / cruiseSpeed x 60.

**Turnaround (min)** = sizeBase (30/40/55/75 by seats) x (1 - turnaroundReduction) x groundStaffFactor.

**Unconstrained O&D demand (pax/day, one direction)**
`D = 260 x sqrt(popA x popB) x sqrt(econA x econB) x distFactor(d) x borderFactor x tourism x cycle x season x weekday`
- `distFactor`: 0.04 below 150 km, linear to 1.0 at 700 km, then `(2000/d)^0.6` beyond 2000 km.
- `borderFactor`: domestic 1.0, same region 0.75, intercontinental 0.5.

**Class split**: F 2-4%, J 8-22% (business index and distance), Y remainder (leisure + budget sub-segments).

**Reference fare** `refY = 30 + 0.16 x d^0.85`; with `long = min(1, d/6000)`: `refJ = refY x (1.8 + 1.2 long)`, `refF = refY x (4 + 1.5 long)`. Cargo `0.3 + 0.0003 x d` $/kg. Cargo demand `6000 x sqrt(popA x popB) x sqrt(econA x econB) x distance and border factors` kg/day.

**Choice model (multinomial logit)** for each class and segment:
`U = -a_s x price/ref - b x (time/directTime - 1) + 0.35 x ln(1+dailyFreq) + 0.9 x (rep-50)/50 + 0.6 x (awareness-50)/50 + quality - 0.9 x [connecting]`
Outside option `U0` (calibrated so a single average airline at reference fare captures ~80% of the market).
Price sensitivity `a`: budget 3.6, leisure 2.4, business 1.1, premium 0.8. Share = exp(U)/(exp(U0)+sum exp(U)).
Higher prices therefore reduce both share and total market; adding competitors grows the market with diminishing returns.

**Incumbent carriers**: real-world airlines that are not simulated still serve every market. Each pair has a background frequency `bgFreq = 0.6 x totalDemand / 160`, and an incumbent alternative with utility `-a_s + 0.35 x ln(1 + bgFreq)` (minus penalties for long haul and short-haul First) is added to every logit denominator. A new entrant therefore never captures a whole market just by showing up.

**Connections**: a company with flights A-H and H-C at hub H offers A-C. Fare = (fare AH + fare HC) x 0.8. Connection quality uses scheduled minimum connection time and average wait; connections waiting over 10 h are not offered.

**Fuel (kg)** = burnKgPerKm x d x (1 + 0.005 x age) x (1 - fuelEfficiency) x (0.92 + 0.08 x LF) + 0.4 h of cruise burn. Fuel price ~ $0.75/kg, mean-reverting with shocks.

**Per-flight costs**: landing fee (airport rate x MTOW t), passenger fee per departing pax, navigation $0.07/km x sqrt(MTOW/50), handling, catering by class and positioning, maintenance per block hour x (1 + 0.035 x age) x condition factor x 0.4 (MAINT_COST_FACTOR). Distribution (GDS, card fees, commissions) costs 9% of ticket revenue.

**Periodic costs**: salaries (daily accrual), insurance 0.4%/yr of hull value, base facility upkeep, admin overhead (`2000 + 900 x aircraft + 1500 x bases` USD/day), marketing and R&D budgets, depreciation (straight-line to 15% residual over 25 years), loan interest, lease payments, corporate tax 21% on monthly profit with loss carry-forward.

**Reliability**: breakdown probability per flight = 0.0015 x modelReliability x (1 + ((100-condition)/25)^2) x (1 - reliabilityBonus). Condition falls ~0.025 per block hour (age-scaled); A-checks every 500 FH, C-checks every 6000 FH or 24 months restore it.

**Crew requirement**: crews per aircraft = weeklyBlockHours / 17; captains = FO = crews; cabin = crews x ceil(seats/50); engineers 0.6/aircraft; ground 0.35 per weekly departure; office 3 + 0.5/aircraft. Coverage < 1 raises fatigue; coverage < 0.9 cancels flights proportionally.

**Loans**: 1% arrangement fee, 2% early-repayment fee. Rate = baseRate + ratingSpread (AAA 0.8% ... CCC 9%) + term premium; monthly annuity. Credit limit from assets, EBITDA and rating. Overdraft interest = base + 12%. Bankruptcy after 60 consecutive days of negative cash, or 30 days with negative cash and negative equity.

**Leases**: operating lease 0.68%/month of market value (new), deposit 2 months, early return penalty 50% of remaining payments. Finance lease amortizes full value at loan rate and transfers ownership at term end.

**Valuation** = book equity + 3 x trailing-365-day operating profit (never below book equity, never below 0).

## 6. Roadmap

| Phase | Content | State |
|---|---|---|
| 1 Foundation | monorepo, DB, auth, company creation, clock, world, economy, save/load | done |
| 2 Core airline | airports, aircraft, fleet, routes, scheduling, demand, revenue/cost | done |
| 3 Business depth | loans, leasing, used market, hubs, employees, training, maintenance, upgrades | done |
| 4 Progression | skill trees, research, cargo, reputation, brand, segments | done |
| 5 AI world | AI competitors, planning, fleet, financing, expansion | done |
| 6 Advanced economy | cycles, events, fuel, seasons, news | done |
| 7 Polish | UI polish, map, charts, balancing, performance | in progress (see DEVELOPMENT_STATUS.md) |
