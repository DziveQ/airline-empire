# Airline Empire: handoff for AI assistants

Read this first, then `DEVELOPMENT_STATUS.md` (features, known bugs, exact next steps) and `docs/ARCHITECTURE.md` (design, formulas, calibration).

## What this project is

A deep, grindy commercial airline tycoon game that runs in a desktop browser. The owner gave one long spec ("PROJECT: AIRLINE EMPIRE"). It asks for:
- Hundreds of real airports, a world map, and fleet, routes, hubs, finance, staff, research and upgrades.
- AI competitors that follow the same rules as the player.
- A dynamic economy with events, cargo, reputation and achievements.
- A server-authoritative clock. Since v0.6 the world runs in real time and never pauses (see below).
- An architecture ready for multiplayer.

The owner wants a real game, not a prototype. They expect you to write, run, test and fix the code yourself, and to make normal engineering decisions without asking for approval each time.

## Where we are (28 Dec 2026)

- **v0.2 is playable end to end.** Roadmap phases 1 to 6 are done. Phase 7 (balance, polish, multiplayer UX) is in progress.
- **Server only.** The game always runs against the Fastify server. A client-only GitHub Pages build existed briefly and was removed at the owner's request; do not bring it back.
- **Real-time rebuild in progress (v0.6, owner spec "realistic, real-time airline tycoon").** Seven phases: 1 UI corrections, real-time clock, offline progress (done); 2 one complete flight with dispatch, fuel and weight limits, release, turnaround and money; 3 an interactive 3D aircraft (React Three Fiber, GLB, clickable part volumes from JSON) with gear, engine and fuel-tank upgrades; 4 crew, maintenance, disruption and staff automation; 5 cabin editor and galley; 6 cockpit, hangar, terminal and operations centre scenes; 7 more aircraft, AI on the same rules, balancing. The owner tests after each phase, so stop at the end of one. Use real-world values as defaults in editable data files and label estimates; never present invented numbers as real. 3D models must be free-licensed (commercial use allowed), recorded in ASSETS.md, and downloaded only with the owner's permission.
- **v0.6 phase 2 done (one complete flight):** event-driven flight lifecycle, dispatch release (fuel, weights, runway, ETOPS), turnaround tasks, money per flight, Flight Release dialog.
- **v0.6 phase 3 done (interactive 3D aircraft):** one aircraft (A320neo) with three upgradable part groups: landing gear (carbon brakes, brake cooling fans), engines (fuel-burn kit, higher thrust rating, performance restoration shop visit) and fuel tanks (one or two additional centre tanks). Upgrades go through `aircraft.modify` and ground the aircraft in a hangar slot; part wear (engine hours, gear cycles) and brake cooling now feed dispatch and the turnaround. See DEVELOPMENT_STATUS.md "Exact next development steps" for where each part lives and for phase 4.
- **v0.6 phase 4 done (crew, maintenance, disruption, automation; not committed yet):** crew pairs with type ratings, bases, EASA-style duty and rest limits, standby, slip crews and positioning; A, C and daily checks by hours, cycles and calendar; MEL defects with restrictions and AOG repairs; curfews, diversions, missed connections and slot loss; an Operations Control screen where every disruption is a decision with costed options, decided by the player or by dispatchers, crew planners and maintenance controllers under the player's policy. Save format v6. See DEVELOPMENT_STATUS.md "Phase 4 summary".
- **Real time:** 1 game second = 1 real second, UTC. Time never stops, even with the game closed. There are no pause or speed controls.
- **Content expansion (v0.2):** 665 airports in 164 countries, 62 aircraft models, 62 research techs, 38 skills, 21 upgrades, 55 achievements, more world events, plus three new systems: onboard product and marketing campaigns, missions (contracts), and alliances.
- **UI is a full-screen dark game shell** (v0.5, Dec 2026). The owner wants it to look like a PC strategy game, not a website: the world map is a persistent full-bleed layer, and the sidebar, HUD, panels, windows and ticker float above it as dark glass. The visual reference was a dark airline-sim dashboard (deep charcoal, blue accent, faint purple glow). Earlier light and "admin dashboard" looks were rejected. See "UI rules".
- **3D:** a three.js globe toggle on the World Map, a small procedural 3D aircraft in the acquire dialog, and since phase 3 the interactive aircraft view (React Three Fiber, lazy-loaded; `apps/web/src/three`, `game/AircraftViewer.tsx`). 3D models and their licences are listed in `ASSETS.md`.
- **Checks pass:** `npm test` (136 tests), `npm run typecheck` (0 errors) and `npm run build`. The build shows a chunk-size warning, which is expected.
- **Biggest open problem is balance.** The player's starter network loses money. AI margins are too high, and the cargo AI is not viable.
- **Next work:** `DEVELOPMENT_STATUS.md` → "Exact next development steps".

## Layout

npm workspaces monorepo:
- `packages/engine`: the pure TypeScript simulation, with no I/O. It holds the world state, 49 command types, the event queue with hourly, daily, flight and hangar-work events, systems (demand, flights, finance, fleet, schedule, workforce, ai, economy, progression and more), view models and data (665 airports, 62 aircraft models).
- `apps/server`:
  - Fastify 5 and Prisma 6. Dev uses SQLite at `apps/server/prisma/data/airline.db`, and the schema is Postgres-compatible.
  - Auth, world runtime and clock, SSE events, and snapshot persistence.
- `apps/web`: React 19, Vite, Tailwind v4, TanStack Query, Recharts, d3-geo and three.js. There are 21 game sections in `src/game/sections` (Flight Operations and Passenger Experience were added in v0.3).

## Running

```powershell
npm install
copy apps\server\.env.example apps\server\.env
npm run db:push
npm run dev
```

The web app is at http://localhost:5173. The API is at http://127.0.0.1:3001, and Vite proxies `/api` to it. `.claude/launch.json` has preview configs named `api` and `web`.

## Engine rules (do not break)

- **Money is integer cents** everywhere in state. Round before you touch a balance.
- **Determinism.** The seeded RNG (mulberry32) lives in the state, and 1 tick is 1 game hour. Never use `Math.random`, `Date.now` or iteration order that depends on insertion history inside the engine. A saved and reloaded world must continue identically, and tests check this.
- **Caches must not change results.** Example: the modifier cache in `systems/modifiers.ts` keys on the rounded skill and the completed-research list, so its output never depends on cache history.
- **Real time and the event queue.** `WorldState.queue` holds timed events (UTC ms, ordered by `at` then `seq`); `advanceTo(state, nowMs)` processes everything due. The hourly step is a self-rescheduling queue event. A tick is still one UTC hour counted from `epochDay` (a Monday), so `dayOf(tick) % 7` is the weekday; calendar dates come from the real UTC calendar (`core/time.ts`). The engine never reads the wall clock: the server passes `Date.now()` in (`createWorld({ nowMs })`, `upgradeState(state, nowMs)`, `advanceTo`). Catching up 8 hours in one call must equal advancing minute by minute; `test/realtime.test.ts` checks this.
- **All durations live in `data/timing.ts`** (real hours). Early items are short on purpose; do not hard-code day counts in systems. Flight-level timing, dispatch rules and aircraft performance live in `data/performance.ts` (`FLIGHT_TIMING`, `DISPATCH`, `PERFORMANCE`; 'p' = rounded public figure, 'e' = estimate).
- **Aircraft performance goes through `aircraftPerformance(ac)`** in `systems/mods.ts`: it merges `PERFORMANCE` with installed mods and engine wear. Never read `PERFORMANCE[modelId]` directly in dispatch or flight code. Upgrade data lives in `data/aircraftMods.ts`.
- **Flights are queue events** (`kind: 'flight'`, `phase`, `flightId`), not part of the hourly step. Ops decisions are `kind: 'issue'` events at the decision time, so a flight waiting for a decision never stalls offline. `planFlight` in `systems/dispatch.ts` is pure and must never draw from the RNG (the UI calls it for previews). The queue is a binary heap in `core/queue.ts`; always add events with `schedule()`.
- **All state changes go through `executeCommand(state, companyId, cmd)`.** It returns `{ok, message, data}` or `{ok: false, error}`. AI airlines use the same commands as the player, with no shortcuts.
- **Views are pure read models** in `views.ts`. The web imports their types only.
- **New commands** need a zod schema in `apps/server/src/commandSchema.ts`.
- **New views** go in `views.ts`, the `VIEWS` map in `apps/server/src/routes.ts` and the `ViewData` type in `apps/web/src/api.ts`.
- **Save format.** `STATE_VERSION` is in `world.ts`. When you add state, bump it and fill the new fields in `upgradeState()`, which the server runs on every load. Older saves must keep loading.
- **Product effects** are measured against `DEFAULT_PRODUCT[positioning]`, so AI airlines and untouched players are unaffected by the product system.

## UI rules (owner requirements)

Theme tokens are in `apps/web/src/index.css`:
- Colors: CSS variables `--g-*` in `:root` (background #08090D, panel rgba(18,20,27,0.88), raised #1B1E27, border rgba(255,255,255,0.08), text #F2F4F8, muted #8D94A5, primary #1F6BFF, green #22C58B, amber #F5B63F, red #F0524F, glow #5B2BD9). The Tailwind tokens keep their old names but now hold dark values: surfaces `ws`, `panel`, `field`, `head`, `hover`, `sel`, `raised`, `line*`, `ink*`; `navy*` (heroes), `side*`, `accent`, `flight` cyan, `good/bad/warn` plus `-bg` and `-line`. Use the tokens; never add white or light grey surfaces.
- Type is IBM Plex Sans and Mono (`@fontsource`). `--spacing: 3.5px` and a compact text scale (body 12.5px).
- Component classes: `.card`, `.card-h`, `.card-b`, `.tile`, `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-danger`, `.btn-sm`, `.input`, `.label`, `.opt`/`.opt-on` (selectable option rows), `.tbl`, `.pill`, `.micro` (uppercase micro-label), `.hero` (navy detail-page band), `.panel-dark`, `.chip-dark`, `.scrim-l`, `.scrim-b`, `.live-dot`, `.fade-in`, `.dash-flow`, `.ping-ring`, `.ticker`.

Shared components are in `apps/web/src/ui.tsx`: Card, Stat, Kpi (with sparkline), PageHeader, Modal, Tabs, Badge, Meter, Donut, AlertList, SectionLabel, and the chart helpers. Chart colors come from `C` (revenue, expenses, profit, pax, fleet, lf, cash, valuation).

Photos (v0.4): 39 free-licensed Wikimedia Commons photos in `apps/web/public/img`, each as `<key>.jpg` (1280 px) and `<key>-s.jpg` (500 px), about 9 MB in total. Authors and licences are in `public/img/CREDITS.md`, `src/art/photos.json` and the "Photo credits" card in Company Settings. Never load images from external URLs.
- `art/Photo.tsx`: the `Photo` component (object-cover image on a navy fallback, never a broken image, credit link on hover), `aircraftPhotoKey(model, category)`, `airportPhotoKey(code, size)` and `newsPhotoKey(category, headline)`.
- Aircraft photos show the type, usually in a manufacturer or other airline's livery; pair them with `AircraftArt` for the player's livery and say "type photo". Airport photos are representative, so label them "Representative photo".
- `PageHero` and `HeroStat` in `ui.tsx`: a photo band with a navy scrim, title, actions and stat chips. Used on Fleet, Airports, Routes, Operations and Finance; Overview has its own HQ hero.
- `game/FlightBoard.tsx`: dark departures and arrivals board fed by the `operations` view.
- `RoutePlanner.tsx`: full-height map with an overlay configuration panel (left) and forecast panel (right). `MapCanvas` props `fill`, `frameClass` and `fitInset` support this layout.

SVG art lives in `apps/web/src/art/`:
- `AircraftArt`: side-view aircraft in the airline's livery. The shape comes from category and model name.
- `AirlineLogo`: a tail-badge logo picked from the airline code.
- `AirportArt`: a schematic aerial layout seeded by the airport code. It is illustrative, so label it as such.

Game shell (`game/Shell.tsx`, `game/GameUI.tsx`): `Frame` fills the viewport and the page never scrolls. `MapStage` (`sections/WorldMap.tsx`) is always mounted, so zoom and position survive screen changes. On `#/map` it shows floating `GamePanel`s (financial overview, recent flights, world clocks, inbox, world news), a bottom toolbar (Flat/Globe, layers, zoom, legend) and an inspector for a clicked airport, route or aircraft. Every other section renders inside a `GameWindow` over the dimmed map; Esc or the close button returns to `#/map`, which is also the default route. `HudBar` holds the time module and `StatChip`s; the `Ticker` strip holds the economy indicators and headlines; the `Sidebar` collapses to icons (`ae.navSlim`) with tooltips and alert-count badges. The HUD shows a live UTC clock and the hub's local time (IANA zones from `data/timezones.ts`, exposed as `tz` on the airports view; format with `localTime` and `utcOffsetLabel` in `format.ts`). `AwayReportDialog` shows the "While you were away" report from `/state`. Shortcuts: M map, Esc close (ignored while typing or when a Modal, which has role="dialog", is open). `useEventToasts` toasts achievements, level-ups, own warnings and world events.

The world map (`game/MapCanvas.tsx`): near-black ocean, charcoal land, no radar (the owner removed it), glowing own routes (green profitable, red losing, blue new), dimmed competitor routes, dashed amber planned routes, clickable aircraft (`onSelectFlight`) whose position comes from departure and arrival timestamps and the live clock (`useNow`). Airport dots thin out by zoom (`minSizeAt`: major airports first) and labels are drawn last with a dark halo. `controls={false}` plus `apiRef` lets a toolbar outside the map drive zoom.

Follow these rules:
- Dark game look everywhere: glass panels (`.glass`: 12px radius, thin light border, deep soft shadow, slight backdrop blur), blue for selected and primary, green profit, red loss or urgent, amber warnings, cyan live flights. Never rely on colour alone; pair it with a label or icon.
- Never show fake data. Visuals must reflect real simulation state. Label illustrative art (for example the airport layout) as schematic.
- **No rounded corners** (owner requirement): a global rule in `index.css` sets border-radius 0 on everything. Only map dots and clock faces are round (SVG circles). Do not add radius back. Every control needs clear hover, pressed (`active:scale`), selected and disabled states (`.hud-btn`, `.hud-btn-on`). Transitions stay within 150-250 ms and stop under prefers-reduced-motion.
- Design for 1920x1080 first and check 1366x768: the side columns narrow to 300 px under 1600 px wide, the sidebar starts slim under 1500 px, and panels must not overlap.
- Every main page needs its own visual identity and real imagery: a photo hero, live map or board. Avoid big empty areas, especially for a small early-game airline.
- Animations stay subtle (`.dash-flow`, `.ping-ring`, `.ticker`, `.live-dot`) and stop under prefers-reduced-motion.
- Keep layouts reasonably dense: thin borders, small type, compact tables with uppercase headers. Underline tabs, segmented time controls.
- Do not add decorative icons. Icons are allowed only when they carry meaning, such as status or warnings, or in the navigation.
- Use the theme tokens, not raw Tailwind palette colors such as `slate-*` or `sky-*`.
- The owner mentioned a reference screenshot, but it never reached us. If they supply it, match it.

## Gotchas

- The DB mirror tables key companies as `<worldId>:<engineCompanyId>`, because engine ids such as `co1` repeat in every world. `repairCompanyMirrors()` fixes legacy rows when the server starts.
- Tailwind v4 cannot `@apply` a component class such as `btn`. Repeat the utilities instead.
- In the SSE handler, listen on `res.on('close')`, not `req.raw.on('close')`. The request-close event fires immediately in modern Node.
- The server runtime catches a world up on load and on every request (`rt.catchUp()`), then once a second while loaded. Player presence (`markSeen`) drives the away report; it never affects the simulation.
- Before a save-format change the server copies the SQLite file once to `prisma/data/backups/airline.pre-v<N>.db` at start-up.
- There is no API to fast-forward time. To test with history, build a world in a script with `createWorld({ nowMs: Date.now() - N days })`, save it with `saveWorld`, and let the server catch it up.
- Run vitest from the repo root. Inside `packages/engine` the default 5 s timeout makes the long simulations fail falsely.
- Schedules added today start flying tomorrow (flights are built at day start). Test scripts must advance past midnight UTC.
- New aircraft over 5,500 km range need ETOPS research, and widebody and freighter models need their certifications. Tests must account for this.
- New hires go into a training pipeline before they count as headcount.
- The dev environment is Windows with Git Bash and PowerShell. It has no Python, so use Node for scripts.

## How to verify changes

1. Run `npm test`, `npm run typecheck` and `npm run build`.
2. For UI work, run the app and look at it:
   - The in-app browser pane may be too small for detail.
   - A headless Edge or Chrome script using the DevTools protocol at 1440×900 gave readable screenshots. Register a throwaway local account through the API, create a world and capture each `#/<section>`. Delete the world afterwards.
3. For balance work, run a one-year simulation that prints RASK and CASK per airline. Build it from `packages/engine/test/helpers.ts`.

## Conventions

- Code, comments, docs and commit messages use normal clear English.
- Make minimal, surgical changes, and match the existing style.
- Update `DEVELOPMENT_STATUS.md` when the state of the project changes, and especially before you run out of context.
