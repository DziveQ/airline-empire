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

## Where we are (24 Dec 2026)

- **v0.1 is playable end to end.** Roadmap phases 1 to 6 are done. Phase 7 (balance, polish, multiplayer UX) is in progress.
- **UI redesign is done.** The UI was redesigned from a dark "SaaS" look into a traditional desktop enterprise style:
  - A charcoal sidebar with grouped navigation, and a light grey workspace.
  - Square corners, thin borders and dense 12px type.
  - Toolbar time controls and a bottom status bar.
  - The owner explicitly rejected the generic modern AI or SaaS look (see "UI rules").
- **Checks pass:** `npm test` (55 tests), `npm run typecheck` (0 errors) and `npm run build`. The build shows a chunk-size warning, which is expected.
- **Playable online** at https://dziveq.github.io/airline-empire/ (GitHub Pages, auto-deployed from `master` by `.github/workflows/pages.yml`). That build has no server: the engine runs in a Web Worker and saves to IndexedDB.
- **Biggest open problem is balance.** The player's starter network loses money. AI margins are too high, and the cargo AI is not viable.
- **Next work:** `DEVELOPMENT_STATUS.md` → "Exact next development steps".

## Layout

npm workspaces monorepo:
- `packages/engine`: the pure TypeScript simulation, with no I/O. It holds the world state, 38 command types, the hourly and daily loop, systems (demand, flights, finance, fleet, schedule, workforce, ai, economy, progression and more), view models and data (399 airports, 33 aircraft models).
- `apps/server`:
  - Fastify 5 and Prisma 6. Dev uses SQLite at `apps/server/prisma/data/airline.db`, and the schema is Postgres-compatible.
  - Auth, world runtime and clock, SSE events, and snapshot persistence.
- `apps/web`: React 19, Vite, Tailwind v4, TanStack Query, Recharts and d3-geo. There are 16 game sections in `src/game/sections`.

## Running

```powershell
npm install
copy apps\server\.env.example apps\server\.env
npm run db:push
npm run dev
```

The web app is at http://localhost:5173. The API is at http://127.0.0.1:3001, and Vite proxies `/api` to it. `.claude/launch.json` has preview configs named `api` and `web`.

## Two backends, one UI

- **Server mode** (`npm run dev`): `apps/web/src/api.ts` calls the Fastify API under `/api`.
- **Static mode** (`npm run build:pages -w @ae/web`): `VITE_STATIC=1` comes from `apps/web/.env.pages`. `api()` and `useWorldEvents` then talk to `apps/web/src/local/worker.ts`, which answers the same paths in the browser.
- When you add or change a server route, update `local/worker.ts` too.
- The Vite `base` is `/airline-empire/` in `pages` mode.

## Engine rules (do not break)

- **Money is integer cents** everywhere in state. Round before you touch a balance.
- **Determinism.** The seeded RNG (mulberry32) lives in the state, and 1 tick is 1 game hour. Never use `Math.random`, `Date.now` or iteration order that depends on insertion history inside the engine. A saved and reloaded world must continue identically, and tests check this.
- **Caches must not change results.** Example: the modifier cache in `systems/modifiers.ts` keys on the rounded skill and the completed-research list, so its output never depends on cache history.
- **All state changes go through `executeCommand(state, companyId, cmd)`.** It returns `{ok, message, data}` or `{ok: false, error}`. AI airlines use the same commands as the player, with no shortcuts.
- **Views are pure read models** in `views.ts`. The web imports their types only.
- **New commands** need a zod schema in `apps/server/src/commandSchema.ts`.

## UI rules (owner requirements)

Theme tokens are in `apps/web/src/index.css`:
- Colors: `ws`, `panel`, `field`, `head`, `line*`, `ink*`, `side*`, `accent`, `good/bad/warn` plus `-bg` and `-line` variants.
- `--spacing: 3px` and a smaller text scale make every Tailwind utility denser.
- Component classes: `.card`, `.card-h`, `.btn-*`, `.input`, `.tbl`, `.pill`.

Shared components are in `apps/web/src/ui.tsx`: Card, Stat, PageHeader, Modal, Tabs, Badge, and the chart helpers.

Follow these rules:
- Square corners. No `rounded-*`, shadows, gradients, glass or blur, and no pill-shaped buttons.
- Use dense layouts, thin borders, small type and compact tables.
- Use traditional buttons, tabs and toolbars.
- Do not add decorative icons. Icons are allowed only when they carry meaning, such as status or warnings, or in the navigation.
- Use the theme tokens, not raw Tailwind palette colors such as `slate-*`, `sky-*` or `navy-*`.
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
