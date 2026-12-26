import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard, Globe2, Route as RouteIcon, Plane, Building2, Network, Users, Landmark, FlaskConical, Rocket, ShoppingCart, Swords, Package, Newspaper, BarChart3, Settings, Megaphone, Target, Handshake, Pause, Play, SkipForward, Menu, ChevronLeft, ChevronDown, RadioTower, Armchair, Bell,
} from 'lucide-react';
import { AirlineLogo } from '../art/AirlineLogo';
import { api, GameContext, useGame, useGameState, useView, useWorldEvents, invalidateGame, type GameCtx } from '../api';
import { money, pct } from '../format';
import { Spinner, AlertList } from '../ui';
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
import { Marketing, PassengerExperience } from './sections/Marketing';
import { Operations } from './sections/Operations';
import { Missions } from './sections/Missions';
import { Alliances } from './sections/Alliances';

export interface SectionProps {
  param?: string;
}

type Group = 'General' | 'Operations' | 'Commercial' | 'Corporate';
const GROUPS: Group[] = ['General', 'Operations', 'Commercial', 'Corporate'];

const SECTIONS: { id: string; label: string; group: Group; icon: ComponentType<{ size?: number; strokeWidth?: number }>; component: ComponentType<SectionProps> }[] = [
  { id: 'overview', label: 'Overview', group: 'General', icon: LayoutDashboard, component: Overview },
  { id: 'map', label: 'World Map', group: 'General', icon: Globe2, component: WorldMap },
  { id: 'missions', label: 'Missions', group: 'General', icon: Target, component: Missions },
  { id: 'news', label: 'News', group: 'General', icon: Newspaper, component: News },
  { id: 'statistics', label: 'Statistics', group: 'General', icon: BarChart3, component: Statistics },
  { id: 'routes', label: 'Routes', group: 'Operations', icon: RouteIcon, component: Routes },
  { id: 'fleet', label: 'Fleet', group: 'Operations', icon: Plane, component: Fleet },
  { id: 'airports', label: 'Airports', group: 'Operations', icon: Building2, component: Airports },
  { id: 'hubs', label: 'Hubs', group: 'Operations', icon: Network, component: Hubs },
  { id: 'cargo', label: 'Cargo', group: 'Operations', icon: Package, component: Cargo },
  { id: 'operations', label: 'Flight Operations', group: 'Operations', icon: RadioTower, component: Operations },
  { id: 'market', label: 'Market', group: 'Commercial', icon: ShoppingCart, component: Market },
  { id: 'marketing', label: 'Marketing', group: 'Commercial', icon: Megaphone, component: Marketing },
  { id: 'experience', label: 'Passenger Experience', group: 'Commercial', icon: Armchair, component: PassengerExperience },
  { id: 'competitors', label: 'Competitors', group: 'Commercial', icon: Swords, component: Competitors },
  { id: 'alliances', label: 'Alliances', group: 'Commercial', icon: Handshake, component: Alliances },
  { id: 'employees', label: 'Employees', group: 'Corporate', icon: Users, component: Employees },
  { id: 'finance', label: 'Finance', group: 'Corporate', icon: Landmark, component: Finance },
  { id: 'research', label: 'Research & Development', group: 'Corporate', icon: FlaskConical, component: Research },
  { id: 'upgrades', label: 'Upgrades', group: 'Corporate', icon: Rocket, component: Upgrades },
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
        <aside className={`fixed inset-y-0 left-0 z-40 w-[224px] shrink-0 bg-side flex flex-col text-side-text transition-transform lg:static lg:translate-x-0 ${navOpen ? 'translate-x-0' : '-translate-x-full'}`}>
          <div className="px-3.5 pt-3.5 pb-3 border-b border-side-line">
            <div className="flex items-center gap-2.5">
              <AirlineLogo code={h.code} color={h.color} size={36} />
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">{h.name}</div>
                <div className="text-xs text-side-dim truncate">
                  <span className="font-mono text-side-text">{h.code}</span> · {h.positioningLabel} · HQ {h.hq}
                </div>
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2 text-xs text-side-dim" title={`${Math.floor(h.xp)} / ${Math.floor(h.xpNext)} XP`}>
              <span className="whitespace-nowrap font-medium text-side-text">Level {h.level}</span>
              <div className="h-[4px] flex-1 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full rounded-full bg-gold transition-[width] duration-500" style={{ width: `${Math.min(100, (h.xp / h.xpNext) * 100)}%` }} />
              </div>
            </div>
          </div>
          <SideNav active={section.id} skillPoints={h.skillPoints} />
          <button className="flex items-center gap-1.5 h-[40px] px-4 text-xs text-side-text border-t border-side-line hover:bg-side-hover hover:text-white cursor-pointer" onClick={ctx.exit}>
            <ChevronLeft size={14} /> All airlines
          </button>
        </aside>
        {navOpen && <div className="fixed inset-0 z-30 bg-black/40 lg:hidden" onClick={() => setNavOpen(false)} />}

        {/* Main */}
        <div className="flex-1 min-w-0 flex flex-col">
          <TopBar onMenu={() => setNavOpen(true)} />
          {h.status === 'bankrupt' && <div className="bg-bad-bg border-b border-bad-line px-5 py-2 text-sm text-bad">Your airline has been declared bankrupt. Operations have ceased. You can review the history or start a new airline.</div>}
          {h.status !== 'bankrupt' && h.cash < 0 && (
            <div className="bg-warn-bg border-b border-warn-line px-5 py-2 text-sm text-warn">
              Cash is negative ({money(h.cash)}) for {h.negativeCashDays} day(s). Raise cash (loans, sale-leaseback, cut costs) or the airline will be declared bankrupt.
            </div>
          )}
          <main className="flex-1 overflow-y-auto">
            <div className="mx-auto max-w-[1680px] px-5 py-4">
              <Comp key={section.id + (route.param ?? '')} param={route.param} />
            </div>
          </main>
        </div>
      </div>
      <StatusBar />
    </div>
  );
}

function SideNav({ active, skillPoints }: { active: string; skillPoints: number }) {
  const ctx = useGame();
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>(() => {
    try {
      return JSON.parse(localStorage.getItem('ae.navCollapsed') ?? '{}');
    } catch {
      return {};
    }
  });
  const toggle = (g: string) => {
    const next = { ...collapsed, [g]: !collapsed[g] };
    setCollapsed(next);
    localStorage.setItem('ae.navCollapsed', JSON.stringify(next));
  };
  return (
    <nav className="side-scroll flex-1 overflow-y-auto px-2 pb-3">
      {GROUPS.map((g) => {
        const items = SECTIONS.filter((s) => s.group === g);
        const hasActive = items.some((s) => s.id === active);
        const closed = collapsed[g] && !hasActive;
        return (
          <div key={g}>
            <button className="w-full flex items-center justify-between px-2.5 pt-4 pb-1.5 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-side-dim hover:text-side-text cursor-pointer" onClick={() => toggle(g)} aria-expanded={!closed}>
              {g}
              <ChevronDown size={12} className={`transition-transform ${closed ? '-rotate-90' : ''}`} />
            </button>
            {!closed &&
              items.map((s) => {
                const Icon = s.icon;
                const on = s.id === active;
                return (
                  <button
                    key={s.id}
                    onClick={() => ctx.goto(s.id)}
                    className={`relative w-full flex items-center gap-2.5 h-[31px] px-2.5 rounded-[6px] text-sm text-left cursor-pointer transition-colors ${on ? 'bg-side-active text-white font-medium' : 'hover:bg-side-hover hover:text-white'}`}
                  >
                    {on && <span className="absolute left-0 top-[7px] bottom-[7px] w-[3px] rounded-r-[2px] bg-flight" />}
                    <span className={on ? 'text-[#6fd0dc]' : 'text-side-dim'}>
                      <Icon size={15} strokeWidth={1.75} />
                    </span>
                    <span className="truncate">{s.label}</span>
                    {s.id === 'research' && skillPoints > 0 && <span className="ml-auto shrink-0 whitespace-nowrap px-1.5 rounded-[4px] text-[10px] font-semibold leading-[16px] bg-gold text-side-2">{skillPoints} SP</span>}
                  </button>
                );
              })}
          </div>
        );
      })}
    </nav>
  );
}

function Metric({ label, children, className = '' }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={`flex flex-col items-end leading-tight px-3 border-l border-navy-line first:border-l-0 ${className}`}>
      <span className="text-[10px] font-semibold uppercase tracking-[0.07em] text-navy-dim">{label}</span>
      <span className="text-[15px] font-semibold tabular-nums text-white">{children}</span>
    </div>
  );
}

function TopBar({ onMenu }: { onMenu: () => void }) {
  const { worldId, goto } = useGame();
  const qc = useQueryClient();
  const s = useGameState().data!;
  const live = useView('header').data ?? s.header;
  const [alertsOpen, setAlertsOpen] = useState(false);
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
  const tb = 'grid place-items-center h-[26px] min-w-[34px] px-2 rounded-[5px] text-sm font-medium cursor-pointer transition-colors';
  const idle = 'text-navy-text hover:text-white hover:bg-white/10';
  const critical = live.alerts.filter((a) => a.level === 'critical').length;
  const warn = live.alerts.filter((a) => a.level === 'warning').length;
  return (
    <header className="h-[54px] shrink-0 bg-navy text-white flex items-center gap-3 px-4 border-b border-navy-line">
      <button className="lg:hidden grid place-items-center h-[30px] w-[30px] rounded-[6px] text-navy-text hover:bg-white/10" onClick={onMenu} aria-label="Menu">
        <Menu size={16} />
      </button>
      <div className={`flex items-center gap-0.5 p-[3px] rounded-[8px] bg-white/[0.06] border border-navy-line ${s.isCreator ? '' : 'pointer-events-none opacity-50'}`} title={s.isCreator ? undefined : 'Only the world host controls time'}>
        <button className={`${tb} ${s.paused ? 'bg-[#f2b54b] text-navy' : idle}`} onClick={() => control({ action: s.paused ? 'resume' : 'pause' })} title="Pause / resume (Space)" aria-label={s.paused ? 'Resume' : 'Pause'}>
          {s.paused ? <Play size={13} /> : <Pause size={13} />}
        </button>
        {[1, 2, 5, 10].map((sp) => (
          <button
            key={sp}
            className={`${tb} tabular-nums ${!s.paused && s.speed === sp ? 'bg-white text-navy font-semibold' : s.speed === sp ? 'bg-white/15 text-white' : idle}`}
            onClick={async () => {
              await control({ action: 'speed', speed: sp });
              if (s.paused) await control({ action: 'resume' });
            }}
          >
            {sp}x
          </button>
        ))}
        <button className={`${tb} ${idle}`} onClick={() => control({ action: 'advanceDay' })} title="Advance to next day" aria-label="Advance one day">
          <SkipForward size={13} />
        </button>
      </div>
      <div className="flex flex-col leading-tight whitespace-nowrap">
        <span className="text-[15px] font-semibold tabular-nums">{s.clock.label}</span>
        <span className={`text-xs ${s.paused ? 'text-[#f2b54b]' : 'text-navy-dim'}`}>{s.paused ? 'Paused' : `Running at ${s.speed}x`}</span>
      </div>
      <div className="ml-auto flex items-center whitespace-nowrap">
        <Metric label="Cash">
          <span className={live.cash < 0 ? 'text-[#ff8a7a]' : ''}>{money(live.cash)}</span>
        </Metric>
        <Metric label="Yesterday P/L" className="hidden md:flex">
          <span className={live.yesterdayProfit === null ? '' : live.yesterdayProfit >= 0 ? 'text-[#6fd39a]' : 'text-[#ff8a7a]'}>{live.yesterdayProfit === null ? '-' : money(live.yesterdayProfit, { sign: true })}</span>
        </Metric>
        <Metric label="Reputation" className="hidden sm:flex">
          {live.reputation.toFixed(0)}
        </Metric>
        <button className="flex flex-col items-end leading-tight px-3 border-l border-navy-line hover:bg-white/5 cursor-pointer" onClick={() => goto('operations')} title="Open flight operations">
          <span className="text-[10px] font-semibold uppercase tracking-[0.07em] text-navy-dim">Airborne</span>
          <span className="text-[15px] font-semibold tabular-nums text-[#4fd6e5] inline-flex items-center gap-1.5">
            {live.activeFlights > 0 && <span className="live-dot" />}
            {live.activeFlights}
          </span>
        </button>
        <div className="relative pl-2 border-l border-navy-line">
          <button className={`relative grid place-items-center h-[34px] w-[38px] rounded-[6px] cursor-pointer ${alertsOpen ? 'bg-white/15' : 'hover:bg-white/10'}`} onClick={() => setAlertsOpen((v) => !v)} aria-label={`${live.alerts.length} alerts`}>
            <Bell size={17} className={critical ? 'text-[#ff8a7a]' : warn ? 'text-[#f2b54b]' : 'text-navy-text'} />
            {live.alerts.length > 0 && <span className={`absolute top-[3px] right-[3px] min-w-[16px] h-[16px] px-1 rounded-[8px] text-[10px] font-semibold leading-[16px] text-center ${critical ? 'bg-bad text-white' : 'bg-[#f2b54b] text-navy'}`}>{live.alerts.length}</span>}
          </button>
          {alertsOpen && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setAlertsOpen(false)} />
              <div className="absolute right-0 top-[42px] z-50 w-[360px] card shadow-[0_12px_32px_rgb(11_18_32/0.18)] text-ink fade-in">
                <div className="card-h">Operational alerts</div>
                <div className="px-3 py-1.5 max-h-[360px] overflow-y-auto">
                  <AlertList
                    alerts={live.alerts}
                    onOpen={(a) => {
                      setAlertsOpen(false);
                      goto(a.section, a.param);
                    }}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

/** Bottom status bar with the market indicators. */
function StatusBar() {
  const s = useGameState().data!;
  const e = s.economy;
  const cell = 'px-3 h-full flex items-center gap-1.5 whitespace-nowrap border-r border-line-2 last:border-r-0';
  return (
    <footer className="h-[28px] shrink-0 bg-panel border-t border-line flex items-center text-xs text-ink-3 overflow-hidden px-2">
      <div className={cell}>
        <span className={`inline-block h-[7px] w-[7px] rounded-full ${s.paused ? 'bg-warn' : 'bg-good'}`} />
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
