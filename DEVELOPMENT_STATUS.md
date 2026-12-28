# Airline Empire - Development Status

Last updated: 28 Dec 2026. Version 0.6 phase 4 (crew, maintenance, disruption and staff automation) is done and waits for the owner's test; phases 5-7 are not started. Phase 4 is not committed yet.

## How to run

```powershell
npm install
copy apps\server\.env.example apps\server\.env
npm run db:push
npm run dev
```

- Web UI: http://localhost:5173 (Vite). API: http://127.0.0.1:3001 (Fastify). Vite proxies `/api` to the API.
- `npm test` runs 89 automated tests (engine and server, about 30 s).
- `npm run typecheck` type-checks the engine, server and web app.
- `npm run build` builds the web bundle to `apps/web/dist`.
- The dev database is SQLite at `apps/server/prisma/data/airline.db`. The Prisma schema is written to stay Postgres-compatible (see "Switching to PostgreSQL").

## Completed features

### Engine (`packages/engine`, pure TypeScript, no I/O)
- Real-time world (v0.6): 1 game second = 1 real second, UTC, real calendar. An event queue (`advanceTo(state, nowMs)`) processes timed events in order; the hourly step is a self-rescheduling event. One tick is one UTC hour.
- All durations are in `data/timing.ts`, in real hours: the first research takes about 1.5 h, level-1 upgrades 1 h, the first facility level 2 h, used aircraft arrive in 6 h. These are game-pacing values, labelled as such.
- Save format v3: v2 worlds are mapped onto real time on load (the latest Monday epoch that keeps weekdays; the world then catches up less than 7 days).
- "While you were away" report (`markSeen` in `systems/presence.ts`): flights, passengers, delays, cancellations, revenue, cash change and your airline's news since you were last seen.
- Deterministic world simulation. A seeded RNG lives in the state, so the same seed and commands always give the same world, and a saved game continues exactly as the unsaved one would (covered by tests).
- Money is stored as integer cents everywhere.
- 665 real airports in 164 countries with IATA code, coordinates, country, region, size, runway, population, economy, tourism and business indices. Live state per airport: slots, congestion, fees, weather risk, strikes and closures.
- 62 aircraft models (utility turboprops, regional jets, narrowbodies including C919 and MC-21, widebodies, jumbos and freighters up to the 777-8F) with range, speed, fuel burn, MTOW, runway, price, maintenance, reliability, cargo and lead times. There are 5 cabin presets and custom F/J/Y layouts.
- Fleet:
  - Buy new with cash or a loan.
  - Buy used from a rotating market, with cash, a loan or a lease.
  - Operating and finance leases. Early lease return with penalties.
  - Sell, sale-and-leaseback, refit, transfer between bases, rename.
  - Delivery delays, aging, condition, A and C checks, breakdowns, and model groundings from events.
- Routes and scheduling:
  - Open and close routes, and set prices per class, with optional automatic pricing.
  - Weekly rotation schedule per aircraft. Overlaps are checked on a circular week.
  - The weekly utilization cap, gate capacity per base, airport slots, range and runway limits are all enforced.
- Demand:
  - A gravity model per O&D pair, split into 6 passenger segments, plus cargo.
  - Multinomial logit choice across all airlines on the pair, background incumbent carriers and an outside "don't fly" option.
  - Seasonality, weekday effects, economic cycle, events and tourism.
  - Connecting passengers through hubs, using minimum connection times.
- Costs:
  - Per flight: fuel (hedging), carbon pricing by region, airport fees, navigation, handling, catering, maintenance, distribution and passenger compensation.
  - Periodic: salaries, training, insurance, administration, base upkeep, marketing, research, depreciation, lease payments, loan interest and tax with loss carry-forward.
- Finance:
  - Term loans with a credit limit and a rating-based rate, early repayment and overdraft interest.
  - Credit rating from AAA to D. Balance sheet, valuation, daily history and monthly P&L by category.
  - Bankruptcy after 60 days overdrawn, or 30 days with negative equity. Bankrupt airlines are liquidated to the used market.
- Workforce:
  - 8 staff categories with headcount, salary level, training level, skill, morale, fatigue and a training pipeline.
  - Requirements are derived from the schedule. Crew coverage gates flights: under 92% coverage, flights are cancelled.
  - Strikes, promotion and executives (COO, CFO, CMO, CTO, hub managers).
- Progression:
  - A research tree (techs in several categories), skill trees with executive skill points and company upgrades.
  - Hub facilities (lounges, maintenance hangars and more), XP and company levels, and achievements.
- Reputation and brand: punctuality, safety, service, value, cabin, employees, awareness, satisfaction and loyalty.
- Economy: fuel price, economic cycle, base rate, inflation, FX, regional demand and carbon prices. Random events and a news feed.
- Cargo: belly cargo, freighters, and cargo contracts with penalties.
- Onboard product (`systems/commercial.ts`, `data/commercial.ts`): catering, IFE, wifi, seats, baggage and amenities. Each option changes satisfaction, demand appeal, ancillary revenue and running cost relative to the positioning default. Seat, screen and wifi changes charge a fleet refit.
- Marketing campaigns: 8 campaign types (digital, route launch, seat sale, destination, corporate, double miles, TV, sponsorship). They raise demand on a route, airport or segment, awareness and loyalty while they run.
- Missions (`systems/missions.ts`): a board of 4 contract offers refreshed every 30 days, up to 3 active. Targets scale with the airline's recent results. Rewards are cash and XP; failing at the deadline costs nothing but the chance.
- Alliances: Polaris, Equinox and Zenith (max 6 members). Joining needs level 3, 3 aircraft and reputation 45, plus a fee and monthly dues. Members get demand and handling bonuses at partner bases and faster loyalty growth. AI airlines join and leave by the same rules.
- More world events: volcanic ash closures, major events, oil glut, pilot poaching, cyber attacks (mitigated by research), bird strikes, ATC strikes and regional business booms. Annual industry awards.
- v0.3 gameplay (UI overhaul phase 3, first part):
  - Union pay demands: very low crew morale now leads to a union demand (4-10% pay rise, 5-day deadline) instead of a sudden strike. The `labor.respond` command accepts (crew salary levels rise, morale +12) or refuses (40% chance the unions back down with lower morale, otherwise an immediate strike). An unanswered demand becomes a strike at the deadline. AI airlines answer through the same command. Shown as a critical alert and a banner on Employees.
  - Passenger feedback: every flight records which factors cost satisfaction (delays, cancellations, ageing cabins, worn aircraft, below-standard onboard service), using the same terms as the satisfaction formula. Daily average satisfaction and the causes are kept in `DayFinance.sat` and `DayFinance.feedback`. Passenger Experience shows a 30-day breakdown and a 90-day satisfaction trend.
  - Competitor route overlap: the competitors view lists the airport pairs each airline shares with you, with weekly frequencies and economy fares.
  - New events: government subsidies that halve an airport's charges for 3-6 months, and travel advisories that cut leisure demand to a country by about 45% for 1.5-5 months. Both revert when they expire.
- v0.3 gameplay (phase 3, second part):
  - AI fare wars: in its weekly price review, an AI airline checks the cheapest rival on the same airport pair (either direction). If the rival is more than 8% cheaper and the AI's flights are below 85% load factor, it cuts its economy fare towards a personality-based target (aggressive low-cost 97% of the rival's fare, flag carrier 110%, premium 115%, and so on), by at most 15% per review. Premium cabins follow by the square root of the cut. Financially conservative airlines only answer below 70% load factor. Pricing at or below the rival produces a "fare war" news item, at most every 60 days per pair (`AIProfile.fareWars`). In practice this mostly reacts to the player undercutting an AI route, because AI flights are usually full and AI airlines share few routes with each other. Logic: `fareResponse()` in `systems/ai.ts`.
  - Cargo contract types (`CargoContract.kind`): general freight (as before), express parcels (1.6x rate, high penalties, small volumes, needs Express Logistics Network research), special freight such as pharma (1.9x rate, needs Cold Chain Certification) and e-commerce volume (0.95x rate, large volumes, long terms, low penalties, needs a Cargo Terminal at the origin base). `cargoKindBlocker()` in `systems/economy.ts` gives the reason a company cannot accept one; the Cargo page shows it. Older saves treat contracts without a kind as general freight.
  - Takeovers (`systems/corporate.ts`): an AI airline that has been overdrawn for 3 days with no bank willing to lend, or that would otherwise be liquidated, can be bought by a healthy AI rival (not a cargo specialist) that can pay 30% of the target's book equity, absorb its cash position and keep a 60-day cash reserve, has at least 1.5 times the target's valuation, and stays at or below 80 aircraft combined. The buyer takes over aircraft, routes (duplicate airport pairs fold into its own route), bases, staff (weighted averages of skill, morale and pay), loans and cargo contracts. The target is marked `status: 'bankrupt'` with `acquiredBy`. Player airlines are never taken over. With the current balance AI airlines rarely run short of cash, so takeovers are rare until AI margins come down.
  - Fix: expired cargo offers could be shown and accepted. The cargo view now hides them and `cargo.accept` rejects them.
  - Fix: cancelled passengers were added to the satisfaction sum but not to the passenger count, so the daily average could exceed 100 and inflate satisfaction and service reputation. The count now includes them (`todayStats.cancelledPax`).
- v0.6 phase 4, crew, maintenance, disruption and staff automation (save format v6):
  - Crew (`systems/crew.ts`, data `data/crew.ts`): pilots fly as pairs (captain + first officer) with a home base, a type rating (A320 family, 737, E-Jet, A330 and so on), a location and a duty and rest clock. Pairs = 80% of the smaller of captains and first officers. Daily crew planning (`syncCrew`) spreads pairs over the fleet's bases and ratings, sends spare pairs on a type rating course (48 h, 30,000 USD a pilot, estimate) and keeps a policy share on standby. Slip crews are positioned at outstations at day start for return sectors the outbound crew cannot fly (tickets booked as 'crewTravel').
  - Duty limits follow EASA ORO.FTL in simplified form: basic FDP table by local report time, minus 30 min per sector from the third, minimum 9 h; augmented crews (3 or 4 pilots) for long sectors with the class 1 (widebody) or class 3 limits, ULR to 20 h; rest at least the duty, 12 h at home, 10 h away; 60 duty hours in 7 days; report 60 min before departure, 30 min post-flight. Positioning as a passenger counts as duty. A pair stays with its aircraft while legal; crew control prefers pairs that can also fly the return from an outstation.
  - At turnaround planning a legal pair is assigned. Sickness is rolled at report (1.2% a duty, estimate). No legal crew, a sick pilot or a delay that takes the crew over its limit raises a crew decision: commander's discretion (up to 2 h, 3 h augmented, once a duty), a rested or standby pair, a delay until a pair has rested (that pair is reserved), positioning a pair from a base, or cancel.
  - Cabin crew are still a pool: the old crew-coverage cancel rate now uses cabin crew only.
  - Maintenance (`systems/maintenance.ts`, data `data/maintenance.ts`): A and C checks by flight hours, cycles and calendar, whichever is first (A320 family A 750 FH / 750 FC / 120 days, C 7,500 FH / 5,000 FC / 2 years, rounded public figures; others estimates). Checks use the hangar slots and the `'work'` queue event from phase 3; with no own slot free a third-party MRO at airports of size 3 and up does it at 1.4x cost and 1.25x time. Maintenance controllers plan checks into ground time from 85% of the interval; without them a check starts only when due; at 110% the aircraft is grounded. A 60 min daily check is done in overnight ground time (or a short turn when it must, at 44 h).
  - Tech-log defects (13 types, estimates) are rolled at on-block. Deferrable items (APU, one pack, weather radar, reverser, one brake, lavatory, IFE, oven) can be deferred under the MEL (category B 3 days, C 10, D 120) with real restrictions merged in `aircraftPerformance`: maximum level, landing and take-off distance, brake cooling, extra turnaround time, ground cost, no dispatch into thunderstorms, passenger satisfaction. No-go items (tyre, hydraulic leak, flight control computer, flap actuator, engine damage) ground the aircraft (AOG): parts are shipped (8 h) unless the airport is an own maintenance base or the part is cheap and stocked at a size 3+ airport; contract engineers arrive after a 2 h call-out when own engineers are short. An expired MEL item grounds the aircraft.
  - Disruption (`data/disruption.ts`): night curfews at 14 airports (local time through Intl, `core/localtime.ts`) are enforced in schedule validation and live (curfew decision: delay past the curfew, operate to a curfew-free alternate, or cancel). Closed destinations at release raise a decision (delay until reopening, operate to an alternate, cancel). In-flight diversions to the dispatch alternate when the destination closes, or by chance in thunderstorms (12%) and low visibility at smaller airports (25%); passengers continue by bus or rebooked flights. Missed connections (by arrival delay; all when diverted) cost rebooking and satisfaction. Missed departure slots at congested airports add 10-45 min. EU261-style compensation and care as before, constants now in data. Delays carry to the aircraft's next flights (reactionary 93) and to its crew's duty.
  - Operations control (`systems/ops.ts`): every disruption becomes an issue with options, each with an estimated cost and delay; the cheapest option allowed by the policy is the staff pick. The policy (`ops.policy`): maximum delay before cancelling, when to call the player (never, major, always), decision window, standby share, and switches for swaps, positioning, MEL deferral and commander's discretion. Three new staff categories run the desks: dispatchers, crew planners and maintenance controllers. Desk quality = skill x coverage; it sets response time (2-20 min) and the chance staff pick a worse option. If the player is asked and does not answer, staff decide; with nobody on the desk a cautious rule decides (standby, a delay within the limit, else cancel; defects are repaired). A queue event at the decision time guarantees that flights never stall offline. AI airlines decide through staff at once.
  - Swap: staff can move a flight to an idle airworthy aircraft at the same airport with enough seats and a legal plan.
  - The 6 h late-cancel stand-in from phase 2 is gone; the release breakdown roll is replaced by defects.
- Progression: 62 research techs (new Human resources branch), 38 skills, 21 upgrades and 55 achievements.
- Save upgrades: `STATE_VERSION` is 2 and `upgradeState()` fills new fields, so v1 saves keep loading.
- AI competitors (8 airlines per world, 7 personalities) follow exactly the same commands and rules as the player:
  - They plan routes with the same estimator, buy or lease aircraft and hire staff.
  - They adjust prices, invest within budgets, shrink when in trouble, and can go bankrupt.

### Server (`apps/server`, Fastify 5 + Prisma 6)
- Accounts: register, login and logout with scrypt password hashes and 30-day bearer sessions.
- Multiple worlds per user. The data model is multiplayer-ready: several human companies can share one world. World creation runs the setup wizard (name, code, color, HQ, strategy, difficulty).
- Worlds run in real time and never pause. Loaded worlds advance to the wall clock every second; a world that is not loaded catches up when it is next opened. Worlds unload after 10 minutes without clients.
- On start-up the server copies the database once per save format (`prisma/data/backups/airline.pre-v3.db`) before worlds are migrated.
- Commands are validated with zod (all 46 command types) and logged to a CommandLog table.
- Persistence:
  - A gzip JSON snapshot of the whole state. The 3 newest are kept.
  - Mirror tables (Company, DailyFinancial, NewsItem) are written in the same transaction.
  - Autosave runs every 60 s and on shutdown.
- A live event stream (SSE) sends tick, day and changed events.
- Read endpoints expose 21 view models (dashboard, fleet, routes, map, finance and others).

### Web (`apps/web`, React 19 + Vite + Tailwind v4 + TanStack Query + Recharts + d3-geo)
- Sign-in, world lobby and new-airline wizard with an HQ airport search.
- Airline-operations console (v0.3 UI overhaul, phase 1): a charcoal sidebar with collapsible groups (state in localStorage `ae.navCollapsed`), a navy top bar, warm-white cards and IBM Plex type. Theme tokens are in `apps/web/src/index.css`. All 21 sections:
  - General: Overview, World Map, Missions, News, Statistics.
  - Operations: Routes, Fleet, Airports, Hubs, Cargo, Flight Operations.
  - Commercial: Market, Marketing, Passenger Experience, Competitors, Alliances.
  - Corporate: Employees, Finance, Research & Development, Upgrades, Company Settings.
- Top bar (now the HUD): live UTC clock and hub local time, cash, yesterday's P/L, reputation, aircraft airborne, and an alerts popover. Alerts come from `companyAlerts()` in `views.ts` and cover overdraft, low cash, understaffing, cancellations, idle or worn aircraft, losing routes, expiring leases, full base slots and low satisfaction. Bottom status bar: simulation state and the economy ticker.
- Overview is the airline HQ: a navy hero with logo, HQ, positioning, reputation, level, market rank and credit rating, plus the most common aircraft type in livery. Below it are 10 KPI tiles with sparklines, tabbed performance charts, an operations snapshot, an operating-expense donut, alerts and news.
- Flight Operations (new `operations` view): departure and arrival boards in a FIDS style and a per-aircraft day timeline. Flight numbers are derived from the route for display only.
- Interactive world map: a dark navy theme. Own routes are colored by 7-day profit, competitors are grey and planned routes are dashed. Live aircraft show their heading and flown track. Layers: competitors, all airports, live flights, congestion and demand. Clicking a route or airport opens a detail panel. The map frames your own network on load. A "Globe" toggle shows the same data on a three.js globe (`game/Globe3D.tsx`).
- Fleet: livery cards (SVG `AircraftArt`) with live position, specs, condition and utilization. Filters cover manufacturer, category, status, ownership and search, with sorting and a table toggle. The aircraft detail page has a hero with large livery art.
- Airport detail: a hero with a schematic aerial layout (`AirportArt`, labeled schematic), airline share bars and demand bars.
- UI overhaul phase 2 (visual content, done):
  - News is a newspaper ("The Air Transport Gazette"): masthead, lead story, dated sections in columns, a Markets box from the live economy and a "Your airline" column of private notices.
  - Competitors: profile cards with logos, a selected-airline hero with key figures, industry comparisons and its network on the map (`MapCanvas tintCompetitors`), plus a league table.
  - Finance: KPI tiles with sparklines, this month's revenue mix and cost structure donuts, and a capital-structure bar.
  - Employees: a staffing coverage board (roster, trainees, required line, morale, skill, fatigue).
  - Cargo: a contract-lane map and belly cargo by route.
  - Market: new aircraft as livery cards with manufacturer filter and sorting (size, price, range, fuel per seat), a table toggle, and side-by-side comparison of up to four models (best value per row in green).
  - Hubs: summary KPIs, a schematic airport layout per base, and facility cards that show built, empty and under-construction states.
  - Statistics: KPI tiles with 60-day trend lines and the shared chart colors.
  - Missions: a kicker label with the mission type.
  - Alliances: member logos and one map of every alliance's combined network in its alliance color.
  - Research: a technology tree (lanes by category, columns by prerequisite depth, connector lines, selection highlights the chain) beside a detail card. The old list stays as "By category".
- Route detail: a hero with a framed route map and block time, a direct-cost breakdown for the last 30 days (fuel and carbon, airport and navigation fees, maintenance, catering), and a demand-by-segment chart. The breakdown uses new optional `RouteDayStat` fields (`fuel`, `fees`, `service`, `maint`). They are empty for days before v0.3, and no save version bump was needed.
- The acquire dialog shows a small procedural 3D model of the aircraft in the airline's color (`game/Aircraft3D.tsx`).
- v0.5 game shell (Dec 2026): full-screen dark UI that reads as a PC strategy game.
  - `game/Shell.tsx` (Frame, HudBar, Sidebar, Ticker, shortcuts, event toasts) and `game/GameUI.tsx` (GamePanel, GameWindow, StatChip).
  - `MapStage` in `sections/WorldMap.tsx`: the persistent map with floating panels (financial overview chart with 30-day totals, recent flights, approximate local-time world clocks, inbox of alerts and messages, world news), a toolbar, a collapsible legend, an empty state with "Open your first route", and an inspector for airports, routes and aircraft.
  - Map: glowing routes, dimmed competitors, clickable aircraft that move in real time. The radar was removed in v0.6.
  - Every section opens as a window over the dimmed map; the dark tokens restyle all of them.
  - World clocks use real IANA time zones (v0.6, `data/timezones.ts`).
- v0.6 phase 1 UI corrections: border-radius 0 everywhere except map dots and clock faces; no pause, speed or skip controls and no Space or 1-4 shortcuts; panels size to their content; the sidebar sits flush on the left edge; airport dots thin out by zoom; labels have a halo and are drawn on top; the route planner lists short sectors first.
- v0.4 redesign ("transform into a real game", Dec 2026):
  - 39 Wikimedia Commons photos in `apps/web/public/img` with `CREDITS.md`, the `Photo` component and photo pickers in `src/art/Photo.tsx`, and a credits card in Company Settings.
  - Route planner (`sections/RoutePlanner.tsx`): the map fills the screen; a left panel walks through origin, destination search, aircraft (type photo, specs, registration) and weekly frequency; the right panel shows unserved opportunities from the origin, or the destination card and the live forecast. The map frames the route in the gap between the panels.
  - Overview: photo HQ hero with finance chips and the flagship in livery, a live network map, dark departure and arrival boards, a fleet gallery, and news with thumbnails.
  - Fleet cards with large type photos plus a livery band, and a side column (fleet mix, maintenance watch, market). Aircraft detail hero uses the type photo.
  - Photo heroes on Airports (plus network airport cards), Routes (plus a network map), Operations (plus flight tracking map, airborne list, maintenance and station conditions) and Finance.
  - News: photo thumbnails, a top-story photo and a "Breaking" strip for events. World Map panel and airport panel have photos. Market cards have type photos.
  - Footer news ticker with the latest headlines.
- Route planner with live estimates (demand by segment, expected load factor, break-even, weekly P&L, competition). Route detail with pricing, aircraft assignment and history charts.
- Aircraft detail with a weekly schedule strip, rotations, specs and every fleet action.
- Finance: KPIs, balance sheet, monthly income statement, loans and leases, budgets.

### Tests (Vitest, `npm test`)
- `packages/engine/test`:
  - Purchasing (cash, loan, used, insufficient funds), leasing, selling and lease return.
  - Loans: limit, terms, fees, repayment and monthly amortization.
  - Bankruptcy and overdraft reset.
  - Integer money and a balanced balance sheet over a full year with AI airlines.
  - Scheduling: no overlaps, wrap-around week, range, base, flight generation, route closing.
  - Demand: fare elasticity, frequency, gravity, segments. Fuel price scaling and hedging.
  - Staff gating and AI behaviour (rule compliance, network change, cash limits, AI bankruptcy).
  - Time progression, determinism and save/load continuation.
  - Commercial (`commercial.test.ts`): product effects and refit cost, campaigns, missions, alliances, v1 save upgrade.
  - Flight operations (`flightops.test.ts`): fuel plan arithmetic and reserves, extra fuel adds burn, beyond-tank blocking, MZFW offload (cargo before passengers), take-off-weight limit, short runway, ETOPS (operator and type approval), full phase order and timestamps, cash moves by exactly the flight result at on-block, reactionary delay and task dependencies, ferry of a stranded aircraft, `flight.dispatch` validation and lock after release, v3 to v4 save migration.
  - Aircraft modifications (`mods.test.ts`): extra centre tanks add fuel and OEW and take hold space, two tanks make an out-of-range sector legal, the engine kit cuts burn, wear raises it and a shop visit restores it, the thrust rating shortens the take-off run and wears engines faster, brake fans and carbon brakes shorten brake cooling and the brakes task gates the doors, unmet requirements are listed and refused, install pays, grounds and completes on time, one hangar slot per aircraft, grounding cancels released flights, catch-up through a hangar job equals minute stepping, the parts view, v4 to v5 save upgrade.
  - Phase 4 (`phase4.test.ts`, 22 tests): FDP table, sector reduction and local time, augmented crews, rest at home and away, 60 h in 7 days, crew stays with its aircraft, type ratings enforced, sick pilot brings a standby option, delay over the duty limit offers commander's discretion, A-check planned by controllers in a gap versus only when due, overdue check grounds, MEL deferral restrictions and expiry, AOG parts and contractor timing, third-party MRO check, player decision versus timeout to staff, player decision continues the flight, empty desk falls back to the rule, AI decides through staff, curfews in schedules and live, missed connections, 8 h catch-up equals minute stepping with decisions pending, v5 to v6 save upgrade.
  - Run tests from the repo root (`npm test` or `npx vitest run <file>`). Inside `packages/engine` vitest uses its 5 s default timeout and the long simulations fail falsely.
- `apps/server/test`: snapshot round trip, newer-format guard, DB save and load with mirrors, command schema validation, password hashing.

## Current implementation state

All 8 planned phases have a working first version. The game is playable end to end in the browser:

1. Create an airline.
2. Open routes and schedule aircraft.
3. Hire crew.
4. Run time and watch flights, revenue and charts update live.
5. Buy or lease aircraft, take loans, research and expand.

v0.6 phase 4, checked in the browser at 1920x1080 and 1366x768 with a fresh airline: the new Operations Control section (Decisions, Crew, Maintenance, Desks & policy) renders from live state; the Flight Release dialog has a crew and restrictions box. Not checked visually: an open decision card with options (a fresh airline has no flights on its first day); the decision path is covered by tests. A 30-day AI simulation gives cancellation and delay rates close to phase 3 except long-haul airlines (see known bugs).

v0.6 phase 3, verified on a world seeded 2 days in the past (headless Edge, 1920x1080 and 1366x768):
- Fleet aircraft page has a "3D view and upgrades" button; the map flight inspector has one too.
- The 3D view loads the GLB, orbits and zooms; X-ray mode colours the part volumes by condition with a legend; clicking a part (or its row) flies the camera in and opens its panel.
- Part panel: current stats, each upgrade with before/after values, cost, downtime, engineers, data source and a requirement checklist; locked research links to R&D. Install asked for confirmation, paid, grounded the aircraft and showed the live countdown; the second hangar slot was then reported full.
- The part volume editor (`?dev` in the URL or `localStorage['ae.dev']='1'`) attaches a move/scale gizmo and shows the JSON to paste.
- With the model file missing, a clearly labelled placeholder and a note with the source link and the file name to save as are shown.
- Not checked by hand: hover tooltips and outlines (needs a real mouse; headless capture cannot hover in WebGL reliably).

v0.6 phase 2, verified on a world seeded 2 days in the past through the real server (headless Edge at 1920x1080):
- Operations boards show phase labels (Boarding, Taxi, Waiting for aircraft, Completed, Cancelled with reason) and open the flight release.
- The flight release dialog shows the 10-phase timeline with actual times, the release status with delay codes, dispatch (FL, cost index, track, wind, TAS/GS, alternate, ETOPS, METAR-style weather), fuel plan, weights against MZFW/RTOW/RLW and tanks, the turnaround Gantt and the flight economics.
- Not checked visually: the edit controls of a flight that is not yet released (all flights of the seeded day had finished at screenshot time). The command path is covered by tests.

Verified manually in the browser earlier:
- Login, continuing a saved world and every section.
- Assigning an aircraft to a route and auto-hiring staff.
- v0.6: a world seeded 3 days in the past was caught up by the real server on load and showed the away report; the owner's v2 world was migrated and caught up.
- Leasing an aircraft from the market.

## Known bugs and limitations

- **Crew, maintenance and disruption (v0.6 phase 4)**:
  - Simplified FTL: no split duty, no WOCL-specific rules, no extension planning, no 28-day or yearly limits, no days off pattern (an 80% availability factor stands in). A relief pilot takes a whole second pair.
  - Slip crews are positioned at day start and assumed rested on arrival; tickets are charged but the positioning flight is not modelled.
  - Long-haul AI airlines still cancel more than in phase 3 (about 15-25% in a 30-day run): scheduled blocks do not include winds, so westbound sectors often need an augmented crew that was not rostered. The slip-crew planner adds a 25% block margin (estimate) to soften this.
  - Cabin crew are a pool, not rostered.
  - Defect rates, repair times, part prices, MEL restrictions, desk salaries, desk requirements and response times are estimates ('e'). Curfew windows are rounded public figures.
  - Old saves keep their schedules even when a rotation falls inside a curfew; such flights raise a curfew decision every day until the player retimes them. AI airlines also keep such rotations from old saves.
  - No gear overhaul action yet; gear cycles still only show condition.
  - Diverted aircraft continue the rotation from the alternate (ferry when needed); passengers are bussed or rebooked as a cost, not as flights.

- **Aircraft upgrades (v0.6 phase 3)**:
  - Only the A320neo has a 3D model and upgrades. Other types show "No 3D model yet".
  - The model is a generic low-poly narrowbody ("Airplane" by Poly by Google, CC-BY 3.0), one level of detail, 193 KB. Its main gear is modelled slightly asymmetric; the volumes follow the model.
  - Upgrade costs, downtimes and most effects are estimates ('e'); the ACT size is a rounded public A321neo figure ('p').
  - Parts are part of the job's cost, not a separate stock. The hangar slot count is the base maintenance facility level at the airport.
  - AI airlines do not buy upgrades yet (phase 7).
  - The landing gear has no overhaul action yet; gear cycles only show condition (phase 4 maintenance).
  - Hover tooltips use drei `Html`. Putting `Html` inside a Suspense fallback in the Canvas crashed React (removeChild), so the scene has no in-canvas loading text.

- **Flight operations (v0.6 phase 2)**:
  - Performance data in `data/performance.ts` is rounded public figures from memory ('p') or estimates ('e'); none is verified against manufacturer documents yet.
  - Weather is a deterministic model (hash noise by airport and hour plus climate), not a real forecast. Winds use a simple jet-stream model.
  - The land mask (1 degree) and the 665-airport list decide ETOPS diversion gaps. Overland points are skipped because the airport list is incomplete there; some remote routes may be judged too leniently or too strictly. Example: A330neo JNB-SYD is blocked (ETOPS 180 approval, marked 'e').
  - No tankering, no cruise step climbs, no centre-of-gravity limits.
  - Scheduled block times now include airport taxi times and a 5 min schedule buffer. Saved schedules that were packed tightly at big hubs can overlap a little and produce reactionary delays.
  - Calibration: 14-day simulation with AI gives about 76% on-time departures (within 15 min) and 14 min average departure delay. Reactionary delay (IATA 93) is the largest cause, as in real operations.

- **Balance**:
  - The player's starting full-service setup (2 leased A320neo at AMS) loses about $0.5-0.9M/month until the network grows. Short routes such as AMS-LHR are weak.
  - AI net margins (11-29%) are still higher than real airlines.
  - The cargo AI (GFL) builds about 11 freighters but loses money.
- **Estimator vs actual**: the route estimate applies forecasting noise after the capacity cap, so a displayed estimate can slightly exceed capacity. Actual results can differ from estimates by more than the shown accuracy band on congested or hub-heavy routes.
- **Snapshot size**: about 4-5 MB of JSON before gzip after a year, because of history arrays. Saves are fast, but the size grows with time.
- **Web bundle**: about 1.6 MB minified (Recharts, d3, world-atlas and three.js). Vite warns about the chunk size. Not code-split yet; lazy-loading the globe and aircraft preview would remove three.js from the first load.
- **New systems balance**: product, campaign, mission and alliance numbers are first guesses and have not been tuned in a long simulation.
- **3D aircraft** shapes are generic per category (engine count from the model name), not per type.
- **npm audit**: 4 high-severity advisories in `effect` and `deepmerge-ts`. These are transitive dependencies of the Prisma CLI tooling, not used at runtime by the game.
- **Multiplayer**: the data model and API support several human companies in one world, but there is no UI yet to invite or join another player's world.
- **Mobile**: the UI is built for desktop widths (1280 px and up).
- **Hot reload noise**: after Vite hot-reloads `api.ts`, the console can show one stale "Cannot read properties of null (reading 'close')" error from the old module. A full reload clears it.

## Remaining tasks

1. Balance pass:
   - Lower AI margins.
   - Make GFL cargo viable.
   - Make small starter networks break even after 6-12 months of good play.
   - Tune the estimator so actual results stay within its band.
2. Multiplayer UX: join a world by invite code and a player list.
3. Trim the snapshot: cap or compact old daily history (monthly aggregates are already kept) and per-aircraft performance arrays.
4. Code-split the web bundle: lazy-load the map, the 3D components and the chart-heavy sections.
5. UI overhaul phases 2 to 4 (owner spec "Major UI/UX Overhaul & Content Expansion"):
   - Phase 2, visual content: done. Upgrades kept its existing card layout.
   - Phase 3, gameplay: union demands, passenger feedback, route overlap, two new events, AI fare wars, cargo contract types and AI takeovers are done. Candidates next: crew qualifications by aircraft type (type ratings, cost of fleet diversity), frequent flyer miles as a liability, the player buying a failing AI airline, research specialisations.
   - Phase 4, polish: motion, empty states, keyboard shortcuts.
6. UI polish:
   - Onboarding tooltips and empty states on every section.
   - Confirm dialogs for big purchases.
   - A responsive layout below 1280 px.
7. More tests: hub connections, cargo contracts, events, research and skills, and API route tests with `fastify.inject`.
8. A PostgreSQL deployment profile and a production build that serves the web bundle from Fastify.

## Exact next development steps

The owner's real-time spec is the priority. Phases 1 to 3 are done; the owner tests phase 3 before phase 4 starts.

Phase 2 summary (where things live):
- Flight lifecycle: queue events of kind `'flight'` with a `phase` (plan at STD-120 min for human airlines, release at STD-60, board, offblock, taxi, airborne, landed, onblock, done) in `systems/flights.ts` (`runFlightEvent`). `f.next` guards stale events. Money, wear and stats are booked at on-block; `f.result` keeps the flight's revenue and costs for human airlines.
- Dispatch: `systems/dispatch.ts` (`planFlight`, pure, no RNG): cruise level (optimum plus semicircular rule), winds, alternate within 700 km, fuel components, weights (EASA standard masses), offload order (extra fuel, cargo, Y, J, F), runway and temperature limits, ETOPS. Data in `data/performance.ts` (`PERFORMANCE`, `DISPATCH`, `FLIGHT_TIMING`, `BOARDING_MIN`); weather in `systems/weather.ts`; land mask in `data/landmask.ts`.
- Turnaround: `turnaroundPlan` (deboard, unload, clean, cater, fuel, load, board, doors, de-icing); a late inbound aircraft compresses to 80% of the scheduled turn (`FLIGHT_TIMING.minTurnRatio`). Stranded aircraft are ferried empty when in range.
- Commands: `flight.dispatch` (cost index, cruise level, extra fuel; only before release) and `dispatch.policy` (company default cost index and extra fuel minutes).
- View: `flight` (`views.flightDetail`), shown by `apps/web/src/game/FlightRelease.tsx`; open it anywhere with `openFlightRelease(id)`.
- Event queue is a binary heap (`core/queue.ts`). Save format v4 (`migrateFlightLifecycle` in `world.ts`).

Phase 3 summary (where things live):
- Upgrade data: `data/aircraftMods.ts` (`MOD_OPTIONS`: id, part group, models, research, requires, cost, downtime, engineers, effects, source 'p'/'e'; `PART_LIFE`, `BRAKE_COOLING`). New research `mod1` (Engine Upgrade Kits) in `data/progression.ts`.
- System: `systems/mods.ts`: `aircraftPerformance` (used by `planFlight` and flight costs), part wear (`engineWearFH`, `gearCycles`), `brakeCoolingMin`, requirements (`checkMod`: type, configuration, research, cash, spare engineers, hangar slot, aircraft free), `startMod` and `completeMod`. The job is a queue event of kind `'work'`; the aircraft has `work` and status `maintenance` until it ends.
- Flights: brake cooling after landing is a turnaround task that gates the doors; `aircraft.modify` cancels flights already released (reason 'hangar', compensation due) and is refused while the aircraft is boarding or flying.
- Command `aircraft.modify`; view `aircraftParts`. Save format v5 (`mods` on every aircraft).
- Web: `apps/web/src/three/specs/<model>.json` (GLB path, real length, credit, part volumes in model units), `three/specs.ts`, `three/AircraftScene.tsx` (lazy chunk, about 325 KB), `game/AircraftViewer.tsx` (window, part panel, countdown, volume editor). Open it anywhere with `openAircraft3D(aircraftId)`.

Phase 4 summary (where things live):
- Data: `data/crew.ts` (`FTL`, `CREW_PLANNING`, `TYPE_RATING`), `data/maintenance.ts` (`CHECK_INTERVALS`, `CHECKS`, `MEL_DAYS`, `DEFECTS`, `REPAIRS`), `data/disruption.ts` (`CURFEWS`, `COMPENSATION`, `CONNECTIONS`, `SLOTS`, `DIVERSION`, `OPS_CONTROL`). Durations `aCheckHours` and `typeRatingHours` are in `data/timing.ts`.
- Systems: `systems/crew.ts` (`findCrew` is pure; `assignTeams`, `crewOnBlock`, `releaseCrew`, `syncCrew`, `planSlipCrews`, `crewDaily` at day start), `systems/maintenance.ts` (`planMaintenance`, `startCheck`, `repairPlan`/`startRepair`, `airworthinessProblem`, `completeWork` for the `'work'` event), `systems/ops.ts` (`raiseIssue`, `resolveIssue`, `runIssueEvent` for the new `'issue'` queue event, costs, policy). `systems/flights.ts` owns the lifecycle hooks: `releaseFlight` (aircraft and destination checks), `planTurnaround` and `boardFlight` (`confirmDeparture`: curfew, delay limit, crew), the issue builders and `applyIssue` (registered in `issueHandlers`). A flight with an open issue has `f.issueId` and no pending event; `f.hold` holds a departure with a delay code.
- Commands: `ops.decide`, `ops.policy`, `maintenance.check` (A or C, also behind `fleet.cCheck`), `maintenance.repair`. View: `opsControl`; `flightDetail` has `crew`, `hold`, `issue`, `diverted`, `restrictions`. Web: `game/sections/OpsControl.tsx` (`#/opscontrol`), alerts and a "Decision needed" toast through private warning news.
- Save format v6: `migrateCrewAndMaintenance` in `world.ts` estimates check clocks from hours, forms crews and places slip crews.

Phase 5, "cabin editor and galley" (owner spec): agree the detailed scope with the owner first. Open phase 4 follow-ups that may come first: winds in scheduled block times (long-haul crew cancellations), a gear overhaul action, rostered cabin crew.

Other limits to know about:
- Mission deadlines, campaign lengths, lease and loan terms and world events still count in real days or months.
- New-build aircraft lead times are scaled (`newDeliveryHoursPerLeadDay`), so a 360-day catalogue lead time is 7.5 days.

1. Balance: run `npx tsx <scratchpad>/smoke.ts`, a one-year simulation that prints per-airline RASK/CASK and a monthly category breakdown. Recreate it from `packages/engine/test/helpers.ts` if the scratchpad is gone. Then adjust:
   - `INCUMBENT_SHARE` and the incumbent utility in `packages/engine/src/systems/demand.ts`.
   - AI price bounds and expansion thresholds in `systems/ai.ts`.
   - Cost factors in `systems/flights.ts` (`MAINT_COST_FACTOR`, `DISTRIBUTION_RATE`).
   - Rerun `npm test` after every change.
2. Estimator: in `systems/estimate.ts`, apply `forecastNoise` before capping passengers at capacity. Add a test that the estimated load factor is never above 1.
3. Snapshot size: in `systems/finance.ts` `closeDay`, keep at most 400 daily history entries per company and 60 `perf` entries per aircraft. Check that the views still have enough data.
4. Multiplayer: add `POST /api/worlds/:id/join` (an invite code stored on World), a join form in the lobby, and the company setup step for the joining player.
5. Code splitting: wrap `WorldMap`, `Statistics` and `Finance` in `React.lazy` in `apps/web/src/game/Shell.tsx`.
6. Redesign follow-up: remaining sections without a photo hero (Hubs, Cargo, Employees, Marketing, Passenger Experience, Competitors, Alliances, Research, Missions, Statistics, Market header) can use `PageHero` with a fitting photo from `photos.json`. Check each at 1440x900 with a seeded world.
7. UI overhaul phase 3 (gameplay): agree the scope with the owner first. Add only systems the engine really runs, and show each new system in the UI only once it works. Reuse `Kpi`, `Donut`, `Meter` and the `.hero` band. Screenshot each section at 1440x900 with a seeded world before you finish.

## Switching to PostgreSQL

1. In `apps/server/prisma/schema.prisma`, set `provider = "postgresql"`.
2. Set `DATABASE_URL` in `apps/server/.env` to the Postgres connection string.
3. Run `npm run db:push`.

No raw SQL is used, and money columns are BigInt cents.

## Project map

- `packages/engine/src`:
  - `types.ts`: the world state.
  - `commands.ts`: every player and AI action.
  - `simulation.ts`: the hourly and daily loop.
  - `systems/*`: demand, flights, finance, fleet, schedule, workforce, ai, economy, progression and more.
  - `views.ts`: read models for the UI.
  - `data/*`: airports (`airports.ts` + `airports2.ts`), countries, aircraft, progression trees, commercial catalog (product, campaigns, alliances).
- `apps/server/src`:
  - `routes.ts`: the HTTP API and SSE.
  - `runtime.ts`: the world clock and registry.
  - `persistence.ts`: snapshots and mirror tables.
  - `auth.ts`, `commandSchema.ts`.
- `apps/web/src`:
  - `App.tsx`: auth, lobby and wizard.
  - `game/Shell.tsx`: the sidebar, toolbar, status bar and routing.
  - `game/sections/*`: the 19 sections.
  - `game/MapCanvas.tsx` (2D map), `game/Globe3D.tsx` (3D globe), `game/Aircraft3D.tsx` (aircraft preview), `api.ts`.
- `docs/ARCHITECTURE.md`: design, formulas and calibration.
