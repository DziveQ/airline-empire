import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard, Globe2, Route as RouteIcon, Plane, Building2, Network, Users, Landmark, FlaskConical, Rocket, ShoppingCart, Swords, Package, Newspaper, BarChart3, Settings, Pause, Play, SkipForward, Menu, ChevronLeft,
} from 'lucide-react';
import { api, GameContext, useGame, useGameState, useWorldEvents, invalidateGame, type GameCtx } from '../api';
import { money, pct } from '../format';
import { Spinner } from '../ui';
import { toast } from '../toast';
import { Overview } from './sections/Overview';
import { WorldMap } from './sections/WorldMap';
import { Routes } from './sections/Routes';
import { Fleet } from './sections/Fleet';
import { Airports } from './sections/Airports';
import { Hubs } from './sections/Hubs';
import { Employees } from './sections/Employees';
import { Finance } from './sections/Finance';
import { Research } from './sections/Research';
import { Upgrades } from './sections/Upgrades';
import { Market } from './sections/Market';
import { Competitors } from './sections/Competitors';
import { Cargo } from './sections/Cargo';
import { News } from './sections/News';
import { Statistics } from './sections/Statistics';
import { CompanySettings } from './sections/CompanySettings';

export interface SectionProps {
  param?: string;
}

type Group = 'General' | 'Operations' | 'Commercial' | 'Corporate';
const GROUPS: Group[] = ['General', 'Operations', 'Commercial', 'Corporate'];

const SECTIONS: { id: string; label: string; group: Group; icon: ComponentType<{ size?: number; strokeWidth?: number }>; component: ComponentType<SectionProps> }[] = [
  { id: 'overview', label: 'Overview', group: 'General', icon: LayoutDashboard, component: Overview },
  { id: 'map', label: 'World Map', group: 'General', icon: Globe2, component: WorldMap },
  { id: 'routes', label: 'Routes', group: 'Operations', icon: RouteIcon, component: Routes },
  { id: 'fleet', label: 'Fleet', group: 'Operations', icon: Plane, component: Fleet },
  { id: 'airports', label: 'Airports', group: 'Operations', icon: Building2, component: Airports },
  { id: 'hubs', label: 'Hubs', group: 'Operations', icon: Network, component: Hubs },
  { id: 'employees', label: 'Employees', group: 'Corporate', icon: Users, component: Employees },
  { id: 'finance', label: 'Finance', group: 'Corporate', icon: Landmark, component: Finance },
  { id: 'research', label: 'Research', group: 'Corporate', icon: FlaskConical, component: Research },
  { id: 'upgrades', label: 'Upgrades', group: 'Corporate', icon: Rocket, component: Upgrades },
  { id: 'market', label: 'Market', group: 'Commercial', icon: ShoppingCart, component: Market },
  { id: 'competitors', label: 'Competitors', group: 'Commercial', icon: Swords, component: Competitors },
  { id: 'cargo', label: 'Cargo', group: 'Operations', icon: Package, component: Cargo },
  { id: 'news', label: 'News', group: 'General', icon: Newspaper, component: News },
  { id: 'statistics', label: 'Statistics', group: 'General', icon: BarChart3, component: Statistics },
  { id: 'settings', label: 'Company Settings', group: 'Corporate', icon: Settings, component: CompanySettings },
];

function parseHash(): { section: string; param?: string } {
  const [section, ...rest] = window.location.hash.replace(/^#\/?/, '').split('/');
  return { section: SECTIONS.some((s) => s.id === section) ? section : 'overview', param: rest.length ? decodeURIComponent(rest.join('/')) : undefined };
}

export function Shell({ worldId, onExit }: { worldId: string; onExit: () => void }) {
  const [route, setRoute] = useState(parseHash);
  const [navOpen, setNavOpen] = useState(false);
  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  const ctx = useMemo<GameCtx>(
    () => ({
      worldId,
      goto: (section, param) => {
        window.location.hash = `/${section}${param ? `/${encodeURIComponent(param)}` : ''}`;
        setNavOpen(false);
      },
      exit: () => {
        window.location.hash = '';
        onExit();
      },
    }),
    [worldId, onExit],
  );
  return (
    <GameContext.Provider value={ctx}>
      <GameFrame route={route} navOpen={navOpen} setNavOpen={setNavOpen} />
    </GameContext.Provider>
  );
}

function GameFrame({ route, navOpen, setNavOpen }: { route: { section: string; param?: string }; navOpen: boolean; setNavOpen: (v: boolean) => void }) {
  const { exit } = useGame();
  const state = useGameState();
  if (state.error) {
    return (
      <div className="min-h-full grid place-items-center p-6">
        <div className="card p-4 max-w-md text-center space-y-3">
          <div className="text-ink">{state.error.message}</div>
          <button className="btn-ghost" onClick={exit}>
            <ChevronLeft size={16} /> Back to airlines
          </button>
        </div>
      </div>
    );
  }
  if (!state.data) return <Spinner label="Loading your airline..." />;
  return <Frame route={route} navOpen={navOpen} setNavOpen={setNavOpen} />;
}

function Frame({ route, navOpen, setNavOpen }: { route: { section: string; param?: string }; navOpen: boolean; setNavOpen: (v: boolean) => void }) {
  const ctx = useGame();
  useWorldEvents(ctx.worldId);
  const state = useGameState().data!;
  const section = SECTIONS.find((s) => s.id === route.section) ?? SECTIONS[0];
  const Comp = section.component;
  const h = state.header;
  return (
    <div className="h-full flex flex-col">
      <div className="flex-1 min-h-0 flex">
        {/* Sidebar */}
        <aside className={`fixed inset-y-0 left-0 z-40 w-[186px] shrink-0 bg-side border-r border-black flex flex-col text-side-text lg:static lg:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="px-2 py-2 bg-side-2 border-b border-black">
            <div className="flex items-center gap-2">
              <div className="grid h-[28px] w-[28px] place-items-center text-[11px] font-bold text-white shrink-0 border border-black/40" style={{ background: h.color }}>
                {h.code}
              </div>
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">{h.name}</div>
                <div className="text-xs text-side-dim truncate">
                  {h.positioningLabel} · HQ {h.hq}
                </div>
              </div>
            </div>
            <div className="mt-1.5 flex items-center gap-1.5 text-xs text-side-dim" title={`${Math.floor(h.xp)} / ${Math.floor(h.xpNext)} XP`}>
              <span className="whitespace-nowrap">Level {h.level}</span>
              <div className="h-[5px] flex-1 bg-black/40 overflow-hidden">
                <div className="h-full bg-[#c9a24a]" style={{ width: `${Math.min(100, (h.xp / h.xpNext) * 100)}%` }} />
              </div>
            </div>
          </div>
          <nav className="side-scroll flex-1 overflow-y-auto pb-2">
            {GROUPS.map((g) => (
              <div key={g}>
                <div className="px-2 pt-2.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-side-dim">{g}</div>
                {SECTIONS.filter((s) => s.group === g).map((s) => {
                  const Icon = s.icon;
                  const active = s.id === section.id;
                  return (
                    <button
                      key={s.id}
                      onClick={() => ctx.goto(s.id)}
                      className={`w-full flex items-center gap-2 h-[24px] pl-2 pr-2 text-sm text-left border-l-[3px] cursor-default ${active ? 'bg-side-active text-white border-[#6b9bd2]' : 'border-transparent hover:bg-side-hover hover:text-white'}`}
                    >
                      <span className={active ? 'text-[#9cbfe6]' : 'text-side-dim'}>
                        <Icon size={14} strokeWidth={1.75} />
                      </span>
                      {s.label}
                      {s.id === 'research' && h.skillPoints > 0 && <span className="ml-auto px-1 text-[10px] font-semibold leading-[14px] bg-[#c9a24a] text-side-2">{h.skillPoints} SP</span>}
                    </button>
                  );
                })}
              </div>
            ))}
          </nav>
          <button className="flex items-center gap-1.5 h-[26px] px-2 text-xs text-side-text border-t border-side-line hover:bg-side-hover hover:text-white cursor-default" onClick={ctx.exit}>
            <ChevronLeft size={13} /> All airlines
          </button>
        </aside>
        {navOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setNavOpen(false)} />}

        {/* Main */}
        <div className="flex-1 min-w-0 flex flex-col">
          <TopBar onMenu={() => setNavOpen(true)} />
          {h.status === 'bankrupt' && <div className="bg-bad-bg border-b border-bad-line px-2 py-1 text-sm text-bad">Your airline has been declared bankrupt. Operations have ceased. You can review the history or start a new airline.</div>}
          {h.status !== 'bankrupt' && h.cash < 0 && (
            <div className="bg-warn-bg border-b border-warn-line px-2 py-1 text-sm text-warn">
              Cash is negative ({money(h.cash)}) for {h.negativeCashDays} day(s). Raise cash (loans, sale-leaseback, cut costs) or the airline will be declared bankrupt.
            </div>
          )}
          <main className="flex-1 overflow-y-auto">
            <div className="max-w-[1600px] p-2">
              <Comp key={section.id + (route.param ?? '')} param={route.param} />
            </div>
          </main>
        </div>
      </div>
      <StatusBar />
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { worldId } = useGame();
  const qc = useQueryClient();
  const s = useGameState().data!;
  const control = async (body: object) => {
    try {
      await api(`/worlds/${worldId}/control`, { body });
      if ((body as { action: string }).action === 'advanceDay') invalidateGame(qc, worldId);
      void qc.invalidateQueries({ queryKey: ['state', worldId] });
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed', 'bad');
    }
  };
  // Space toggles pause.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA') return;
      if (e.code === 'Space') {
        e.preventDefault();
        void control({ action: s.paused ? 'resume' : 'pause' });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const tb = 'grid place-items-center h-[22px] min-w-[28px] px-1.5 -ml-px first:ml-0 border text-sm cursor-default';
  const idle = 'bg-[#f3f3f1] border-line-3/70 text-ink-2 hover:bg-[#e8e8e5]';
  return (
    <header className="h-[34px] shrink-0 border-b border-line bg-panel flex items-center gap-2 px-2">
      <button className="lg:hidden btn-ghost btn-sm" onClick={onMenu} aria-label="Menu">
        <Menu size={14} />
      </button>
      <div className={`flex items-center ${s.isCreator ? '' : 'pointer-events-none opacity-50'}`} title={s.isCreator ? undefined : 'Only the world host controls time'}>
        <button className={`${tb} relative ${s.paused ? 'z-10 bg-warn-bg border-warn-line text-warn' : idle}`} onClick={() => control({ action: s.paused ? 'resume' : 'pause' })} title="Pause / resume (Space)">
          {s.paused ? <Play size={13} /> : <Pause size={13} />}
        </button>
        {[1, 2, 5, 10].map((sp) => (
          <button
            key={sp}
            className={`${tb} relative tabular-nums ${!s.paused && s.speed === sp ? 'z-10 bg-sel border-accent text-accent font-semibold' : s.speed === sp ? 'bg-head border-line-3/70 text-ink font-semibold' : idle}`}
            onClick={async () => {
              await control({ action: 'speed', speed: sp });
              if (s.paused) await control({ action: 'resume' });
            }}
          >
            {sp}x
          </button>
        ))}
        <button className={`${tb} ${idle}`} onClick={() => control({ action: 'advanceDay' })} title="Advance to next day">
          <SkipForward size={13} />
        </button>
      </div>
      <div className="h-[20px] w-px bg-line" />
      <div className="flex items-baseline gap-2 whitespace-nowrap">
        <span className="text-sm font-semibold tabular-nums">{s.clock.label}</span>
        <span className={`text-xs ${s.paused ? 'text-warn' : 'text-ink-3'}`}>{s.paused ? 'Paused' : `Running ${s.speed}x`}</span>
      </div>
      <div className="ml-auto flex items-center text-sm whitespace-nowrap">
        <div className="px-2.5 border-l border-line-2">
          <span className="text-ink-3 mr-1.5">Cash</span>
          <span className={`font-semibold tabular-nums ${s.header.cash < 0 ? 'text-bad' : ''}`}>{money(s.header.cash)}</span>
        </div>
        <div className="pl-2.5 border-l border-line-2 hidden sm:block">
          <span className="text-ink-3 mr-1.5">Reputation</span>
          <span className="font-semibold tabular-nums">{s.header.reputation.toFixed(0)}</span>
        </div>
      </div>
    </header>
  );
}

/** Bottom status bar with the market indicators. */
function StatusBar() {
  const s = useGameState().data!;
  const e = s.economy;
  const cell = 'px-2 border-r border-line h-full flex items-center gap-1 whitespace-nowrap';
  return (
    <footer className="h-[21px] shrink-0 bg-head border-t border-line flex items-center text-xs text-ink-3 overflow-hidden">
      <div className={cell}>
        <span className={`inline-block h-[7px] w-[7px] ${s.paused ? 'bg-warn' : 'bg-good'}`} />
        {s.paused ? 'Simulation paused' : `Simulation running at ${s.speed}x`}
      </div>
      <div className={cell}>
        Fuel <span className="text-ink tabular-nums">${(e.fuelPrice * 1000).toFixed(0)}/t</span>
      </div>
      <div className={cell}>
        Economy <span className="text-ink capitalize">{e.phase}</span>
      </div>
      <div className={cell}>
        Base rate <span className="text-ink tabular-nums">{pct(e.baseRate, 2)}</span>
      </div>
      <div className={cell}>
        Inflation <span className="text-ink tabular-nums">{pct(e.inflationRate, 1)}</span>
      </div>
      <div className="ml-auto px-2 border-l border-line h-full flex items-center">{s.header.name}</div>
    </footer>
  );
}
