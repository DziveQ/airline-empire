# Airline Empire: handoff for AI assistants

Read this first, then `DEVELOPMENT_STATUS.md` (features, known bugs, exact next steps) and `docs/ARCHITECTURE.md` (design, formulas, calibration).

## What this project is

A deep, grindy commercial airline tycoon game that runs in a desktop browser. The owner gave one long spec ("PROJECT: AIRLINE EMPIRE"). It asks for:
- Hundreds of real airports, a world map, and fleet, routes, hubs, finance, staff, research and upgrades.
- AI competitors that follow the same rules as the player.
- A dynamic economy with events, cargo, reputation and achievements.
- A server-authoritative clock with pause, 1x, 2x, 5x, 10x and advance-one-day.
- An architecture ready for multiplayer.

The owner wants a real game, not a prototype. They expect you to write, run, test and fix the code yourself, and to make normal engineering decisions without asking for approval each time.

## Where we are (27 Dec 2026)

- **v0.2 is playable end to end.** Roadmap phases 1 to 6 are done. Phase 7 (balance, polish, multiplayer UX) is in progress.
- **Server only.** The game always runs against the Fastify server. A client-only GitHub Pages build existed briefly and was removed at the owner's request; do not bring it back.
- **Content expansion (v0.2):** 665 airports in 164 countries, 62 aircraft models, 62 research techs, 38 skills, 21 upgrades, 55 achievements, more world events, plus three new systems: onboard product and marketing campaigns, missions (contracts), and alliances.
- **UI is a premium airline-operations console** (v0.3 UI overhaul, phase 1 done, Dec 2026). The owner found the first redesign too "old boxy", rejects the generic AI or SaaS look, and then asked for a polished, realistic management game. See "UI rules".
- **Some 3D:** a three.js globe toggle on the World Map and a small procedural 3D aircraft in the acquire dialog. The owner wants a little 3D, not a 3D game.
- **Checks pass:** `npm test` (82 tests), `npm run typecheck` (0 errors) and `npm run build`. The build shows a chunk-size warning, which is expected.
- **Biggest open problem is balance.** The player's starter network loses money. AI margins are too high, and the cargo AI is not viable.
- **Next work:** `DEVELOPMENT_STATUS.md` → "Exact next development steps".

## Layout

npm workspaces monorepo:
- `packages/engine`: the pure TypeScript simulation, with no I/O. It holds the world state, 46 command types, the hourly and daily loop, systems (demand, flights, finance, fleet, schedule, workforce, ai, economy, progression and more), view models and data (665 airports, 62 aircraft models).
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
- **All state changes go through `executeCommand(state, companyId, cmd)`.** It returns `{ok, message, data}` or `{ok: false, error}`. AI airlines use the same commands as the player, with no shortcuts.
- **Views are pure read models** in `views.ts`. The web imports their types only.
- **New commands** need a zod schema in `apps/server/src/commandSchema.ts`.
- **New views** go in `views.ts`, the `VIEWS` map in `apps/server/src/routes.ts` and the `ViewData` type in `apps/web/src/api.ts`.
- **Save format.** `STATE_VERSION` is in `world.ts`. When you add state, bump it and fill the new fields in `upgradeState()`, which the server runs on every load. Older saves must keep loading.
- **Product effects** are measured against `DEFAULT_PRODUCT[positioning]`, so AI airlines and untouched players are unaffected by the product system.

## UI rules (owner requirements)

Theme tokens are in `apps/web/src/index.css`:
- Colors: warm-white surfaces `ws`, `panel`, `field`, `head`, `hover`, `sel`, `line*`, `ink*`; charcoal sidebar `side*`; deep navy `navy*` (top bar and hero bands); aviation-blue `accent`; `flight` cyan (live flights and flight paths); `good/bad/warn` plus `-bg` and `-line` variants.
- Type is IBM Plex Sans and Mono (`@fontsource`). `--spacing: 3.5px` and a compact text scale (body 12.5px).
- Component classes: `.card`, `.card-h`, `.card-b`, `.tile`, `.btn`, `.btn-primary`, `.btn-ghost`, `.btn-danger`, `.btn-sm`, `.input`, `.label`, `.opt`/`.opt-on` (selectable option rows), `.tbl`, `.pill`, `.micro` (uppercase micro-label), `.hero` (navy detail-page band), `.live-dot`, `.fade-in`.

Shared components are in `apps/web/src/ui.tsx`: Card, Stat, Kpi (with sparkline), PageHeader, Modal, Tabs, Badge, Meter, Donut, AlertList, SectionLabel, and the chart helpers. Chart colors come from `C` (revenue, expenses, profit, pax, fleet, lf, cash, valuation).

SVG art lives in `apps/web/src/art/`, with no external images:
- `AircraftArt`: side-view aircraft in the airline's livery. The shape comes from category and model name.
- `AirlineLogo`: a tail-badge logo picked from the airline code.
- `AirportArt`: a schematic aerial layout seeded by the airport code. It is illustrative, so label it as such.

The world map (`game/MapCanvas.tsx`) uses a dark navy theme. Own routes are green when profitable, red when losing money and blue when new. Competitor routes are grey and planned routes are dashed amber. Live aircraft are drawn with their heading and a cyan flown track. Congestion and demand are optional layers.

Follow these rules:
- Premium but restrained: charcoal sidebar with collapsible groups, navy top bar, warm-white cards, one aviation-blue accent, cyan only for live flights, signal colors only for status.
- Never show fake data. Visuals must reflect real simulation state. Label illustrative art (for example the airport layout) as schematic.
- Modest radii (8px cards, 6px buttons and inputs, 10px modals) and at most a hairline shadow. No gradients, glass, blur, glow or pill-shaped buttons.
- Keep layouts reasonably dense: thin borders, small type, compact tables with uppercase headers. Underline tabs, segmented time controls.
- Do not add decorative icons. Icons are allowed only when they carry meaning, such as status or warnings, or in the navigation.
- Use the theme tokens, not raw Tailwind palette colors such as `slate-*` or `sky-*`.
- The owner mentioned a reference screenshot, but it never reached us. If they supply it, match it.

## Gotchas

- The DB mirror tables key companies as `<worldId>:<engineCompanyId>`, because engine ids such as `co1` repeat in every world. `repairCompanyMirrors()` fixes legacy rows when the server starts.
- Tailwind v4 cannot `@apply` a component class such as `btn`. Repeat the utilities instead.
- In the SSE handler, listen on `res.on('close')`, not `req.raw.on('close')`. The request-close event fires immediately in modern Node, which made the world auto-pause.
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
