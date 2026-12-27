# Airline Empire - Development Status

Last updated: 27 Dec 2026. Version 0.2 (content expansion, modern UI, some 3D).

## How to run

```powershell
npm install
copy apps\server\.env.example apps\server\.env
npm run db:push
npm run dev
```

- Web UI: http://localhost:5173 (Vite). API: http://127.0.0.1:3001 (Fastify). Vite proxies `/api` to the API.
- `npm test` runs 65 automated tests (engine and server, about 30 s).
- `npm run typecheck` type-checks the engine, server and web app.
- `npm run build` builds the web bundle to `apps/web/dist`.
- The dev database is SQLite at `apps/server/prisma/data/airline.db`. The Prisma schema is written to stay Postgres-compatible (see "Switching to PostgreSQL").

## Completed features

### Engine (`packages/engine`, pure TypeScript, no I/O)
- Deterministic world simulation. One tick is one game hour. A seeded RNG lives in the state, so the same seed and commands always give the same world, and a saved game continues exactly as the unsaved one would (covered by tests).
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
- Progression: 62 research techs (new Human resources branch), 38 skills, 21 upgrades and 55 achievements.
- Save upgrades: `STATE_VERSION` is 2 and `upgradeState()` fills new fields, so v1 saves keep loading.
- AI competitors (8 airlines per world, 7 personalities) follow exactly the same commands and rules as the player:
  - They plan routes with the same estimator, buy or lease aircraft and hire staff.
  - They adjust prices, invest within budgets, shrink when in trouble, and can go bankrupt.

### Server (`apps/server`, Fastify 5 + Prisma 6)
- Accounts: register, login and logout with scrypt password hashes and 30-day bearer sessions.
- Multiple worlds per user. The data model is multiplayer-ready: several human companies can share one world. World creation runs the setup wizard (name, code, color, HQ, strategy, difficulty).
- The server-authoritative clock runs at 1x/2x/5x/10x (game hours per real second), with pause and "advance one day". Only the world creator controls time.
- The clock never depends on the browser. It pauses automatically 10 s after the last client leaves, and the world unloads after 10 minutes idle.
- Commands are validated with zod (all 46 command types) and logged to a CommandLog table.
- Persistence:
  - A gzip JSON snapshot of the whole state. The 3 newest are kept.
  - Mirror tables (Company, DailyFinancial, NewsItem) are written in the same transaction.
  - Autosave runs every 60 s, on pause and on shutdown.
- A live event stream (SSE) sends tick, day and changed events.
- Read endpoints expose 21 view models (dashboard, fleet, routes, map, finance and others).

### Web (`apps/web`, React 19 + Vite + Tailwind v4 + TanStack Query + Recharts + d3-geo)
- Sign-in, world lobby and new-airline wizard with an HQ airport search.
- Airline-operations console (v0.3 UI overhaul, phase 1): a charcoal sidebar with collapsible groups (state in localStorage `ae.navCollapsed`), a navy top bar, warm-white cards and IBM Plex type. Theme tokens are in `apps/web/src/index.css`. All 21 sections:
  - General: Overview, World Map, Missions, News, Statistics.
  - Operations: Routes, Fleet, Airports, Hubs, Cargo, Flight Operations.
  - Commercial: Market, Marketing, Passenger Experience, Competitors, Alliances.
  - Corporate: Employees, Finance, Research & Development, Upgrades, Company Settings.
- Top bar: time controls (Space toggles pause), date, cash, yesterday's P/L, reputation, aircraft airborne, and an alerts popover. Alerts come from `companyAlerts()` in `views.ts` and cover overdraft, low cash, understaffing, cancellations, idle or worn aircraft, losing routes, expiring leases, full base slots and low satisfaction. Bottom status bar: simulation state and the economy ticker.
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
- `apps/server/test`: snapshot round trip, newer-format guard, DB save and load with mirrors, command schema validation, password hashing.

## Current implementation state

All 8 planned phases have a working first version. The game is playable end to end in the browser:

1. Create an airline.
2. Open routes and schedule aircraft.
3. Hire crew.
4. Run time and watch flights, revenue and charts update live.
5. Buy or lease aircraft, take loans, research and expand.

Verified manually in the browser this session:
- Login, continuing a saved world and every section.
- Assigning an aircraft to a route, auto-hiring staff and running at 10x.
- Leasing an aircraft from the market.

## Known bugs and limitations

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
2. Multiplayer UX: join a world by invite code, a player list and a creator-only time-control indicator.
3. Trim the snapshot: cap or compact old daily history (monthly aggregates are already kept) and per-aircraft performance arrays.
4. Code-split the web bundle: lazy-load the map, the 3D components and the chart-heavy sections.
5. UI overhaul phases 2 to 4 (owner spec "Major UI/UX Overhaul & Content Expansion"):
   - Phase 2, visual content: done. Upgrades kept its existing card layout.
   - Phase 3, gameplay: union demands, passenger feedback, route overlap, two new events, AI fare wars, cargo contract types and AI takeovers are done. Candidates next: crew qualifications by aircraft type (type ratings, cost of fleet diversity), frequent flyer miles as a liability, the player buying a failing AI airline, research specialisations.
   - Phase 4, polish: motion, empty states, keyboard shortcuts.
6. UI polish:
   - Onboarding tooltips and empty states on every section.
   - Keyboard shortcuts for the speeds.
   - Confirm dialogs for big purchases.
   - A responsive layout below 1280 px.
7. More tests: hub connections, cargo contracts, events, research and skills, and API route tests with `fastify.inject`.
8. A PostgreSQL deployment profile and a production build that serves the web bundle from Fastify.

## Exact next development steps

1. Balance: run `npx tsx <scratchpad>/smoke.ts`, a one-year simulation that prints per-airline RASK/CASK and a monthly category breakdown. Recreate it from `packages/engine/test/helpers.ts` if the scratchpad is gone. Then adjust:
   - `INCUMBENT_SHARE` and the incumbent utility in `packages/engine/src/systems/demand.ts`.
   - AI price bounds and expansion thresholds in `systems/ai.ts`.
   - Cost factors in `systems/flights.ts` (`MAINT_COST_FACTOR`, `DISTRIBUTION_RATE`).
   - Rerun `npm test` after every change.
2. Estimator: in `systems/estimate.ts`, apply `forecastNoise` before capping passengers at capacity. Add a test that the estimated load factor is never above 1.
3. Snapshot size: in `systems/finance.ts` `closeDay`, keep at most 400 daily history entries per company and 60 `perf` entries per aircraft. Check that the views still have enough data.
4. Multiplayer: add `POST /api/worlds/:id/join` (an invite code stored on World), a join form in the lobby, and the company setup step for the joining player.
5. Code splitting: wrap `WorldMap`, `Statistics` and `Finance` in `React.lazy` in `apps/web/src/game/Shell.tsx`.
6. UI overhaul phase 3 (gameplay): agree the scope with the owner first. Add only systems the engine really runs, and show each new system in the UI only once it works. Reuse `Kpi`, `Donut`, `Meter` and the `.hero` band. Screenshot each section at 1440x900 with a seeded world before you finish.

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
