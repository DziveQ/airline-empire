import { useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { FlightReleaseHost } from './FlightRelease';
import { AircraftViewerHost } from './AircraftViewer';
import {
  LayoutDashboard, Globe2, Route as RouteIcon, Plane, Building2, Network, Users, Landmark, FlaskConical, Rocket, ShoppingCart, Swords, Package, Newspaper, BarChart3, Settings, Megaphone, Target, Handshake, ChevronLeft, ChevronDown, RadioTower, Armchair, Bell, Wallet, TrendingUp, TrendingDown, Star, LogOut, PanelLeftOpen, PanelLeftClose, Clock3, MoonStar, Siren,
} from 'lucide-react';
import { AirlineLogo } from '../art/AirlineLogo';
import { api, GameContext, useGame, useGameState, useView, useWorldEvents, invalidateGame, useNow, type GameCtx, type AwayReport } from '../api';
import { money, pct, num, localTime, localHour, utcOffsetLabel } from '../format';
import { Spinner, AlertList, Modal } from '../ui';
import { toast } from '../toast';
import { Overview } from './sections/Overview';
import { MapStage } from './sections/WorldMap';
import { GameWindow, StatChip } from './GameUI';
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
import { OpsControl } from './sections/OpsControl';
import { Missions } from './sections/Missions';
import { Alliances } from './sections/Alliances';

export interface SectionProps {
  param?: string;
}

type Group = 'General' | 'Operations' | 'Commercial' | 'Corporate';
const GROUPS: Group[] = ['General', 'Operations', 'Commercial', 'Corporate'];

const SECTIONS: { id: string; label: string; group: Group; icon: ComponentType<{ size?: number; strokeWidth?: number }>; component: ComponentType<SectionProps> }[] = [
  { id: 'overview', label: 'Overview', group: 'General', icon: LayoutDashboard, component: Overview },
  { id: 'map', label: 'World Map', group: 'General', icon: Globe2, component: () => null },
  { id: 'missions', label: 'Missions', group: 'General', icon: Target, component: Missions },
  { id: 'news', label: 'News', group: 'General', icon: Newspaper, component: News },
  { id: 'statistics', label: 'Statistics', group: 'General', icon: BarChart3, component: Statistics },
  { id: 'routes', label: 'Routes', group: 'Operations', icon: RouteIcon, component: Routes },
  { id: 'fleet', label: 'Fleet', group: 'Operations', icon: Plane, component: Fleet },
  { id: 'airports', label: 'Airports', group: 'Operations', icon: Building2, component: Airports },
  { id: 'hubs', label: 'Hubs', group: 'Operations', icon: Network, component: Hubs },
  { id: 'cargo', label: 'Cargo', group: 'Operations', icon: Package, component: Cargo },
  { id: 'operations', label: 'Flight Operations', group: 'Operations', icon: RadioTower, component: Operations },
  { id: 'opscontrol', label: 'Operations Control', group: 'Operations', icon: Siren, component: OpsControl },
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
  return { section: SECTIONS.some((s) => s.id === section) ? section : 'map', param: rest.length ? decodeURIComponent(rest.join('/')) : undefined };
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

const GAP = 10;
const HUD_H = 52;
const TICKER_H = 28;

function Frame({ route }: { route: { section: string; param?: string }; navOpen: boolean; setNavOpen: (v: boolean) => void }) {
  const ctx = useGame();
  useWorldEvents(ctx.worldId);
  useEventToasts();
  const state = useGameState().data!;
  const section = SECTIONS.find((s) => s.id === route.section) ?? SECTIONS[1];
  const onMap = section.id === 'map';
  const Comp = section.component;
  const h = state.header;
  const [slim, setSlim] = useState(() => localStorage.getItem('ae.navSlim') === '1' || window.innerWidth < 1500);
  const toggleSlim = () => {
    setSlim(!slim);
    localStorage.setItem('ae.navSlim', slim ? '0' : '1');
  };
  const navW = slim ? 60 : 216;
  const left = navW + GAP;

  // Keyboard: M map, Esc close window. Ignored while typing.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.code === 'KeyM') {
        ctx.goto('map');
      } else if (e.code === 'Escape' && !onMap && !document.querySelector('[role="dialog"]')) {
        ctx.goto('map');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const area = { top: GAP + HUD_H + GAP, left, right: GAP, bottom: GAP + TICKER_H + 8 };
  const banner =
    h.status === 'bankrupt' ? (
      <div className="glass pointer-events-auto mb-2 shrink-0 !border-bad-line !bg-[rgb(60_16_18/0.92)] px-4 py-2 text-sm text-[#ffb3b1]">Your airline has been declared bankrupt. Operations have ceased. You can review the history or start a new airline.</div>
    ) : state.broken ? (
      <div className="glass pointer-events-auto mb-2 shrink-0 !border-bad-line !bg-[rgb(60_16_18/0.92)] px-4 py-2 text-sm text-[#ffb3b1]">The simulation of this world stopped with an error and the world is read-only: {state.broken}</div>
    ) : h.cash < 0 ? (
      <div className="glass pointer-events-auto mb-2 shrink-0 !border-warn-line !bg-[rgb(56_40_10/0.92)] px-4 py-2 text-sm text-[#ffd98f]">
        Cash is negative ({money(h.cash)}) for {h.negativeCashDays} day(s). Raise cash (loans, sale-leaseback, cut costs) or the airline will be declared bankrupt.
      </div>
    ) : null;

  return (
    <div className="fixed inset-0 overflow-hidden bg-ws text-ink">
      {/* Persistent world map: stays mounted across screens, keeping zoom and position */}
      <MapStage active={onMap} area={area} />
      {/* Ambient purple glow for depth */}
      <div aria-hidden className="pointer-events-none absolute inset-0" style={{ background: 'radial-gradient(60% 50% at 70% -10%, rgb(91 43 217 / 0.16), transparent 70%), radial-gradient(40% 40% at 0% 100%, rgb(91 43 217 / 0.08), transparent 70%)' }} />

      <Sidebar active={section.id} slim={slim} onToggle={toggleSlim} style={{ top: 0, bottom: 0, left: 0, width: navW }} />
      <HudBar style={{ top: GAP, left, right: GAP, height: HUD_H }} />
      <AwayReportDialog />
      <FlightReleaseHost />
      <AircraftViewerHost />

      {!onMap && (
        <div className="pointer-events-none absolute z-20 flex flex-col" style={area}>
          {banner}
          <GameWindow key={section.id} title={section.label} icon={section.icon} onClose={() => ctx.goto('map')}>
            <Comp key={section.id + (route.param ?? '')} param={route.param} />
          </GameWindow>
        </div>
      )}
      {onMap && banner && (
        <div className="pointer-events-none absolute z-20 left-1/2 w-[min(720px,50vw)] -translate-x-1/2" style={{ top: area.top }}>
          {banner}
        </div>
      )}

      <Ticker style={{ left, right: GAP, bottom: GAP, height: TICKER_H }} />
    </div>
  );
}

/** Toasts for achievements, level-ups and important events, from the news feed. */
function useEventToasts() {
  const { data } = useView('dashboard');
  const seen = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!data) return;
    const items = data.newsFeed;
    if (!seen.current) {
      seen.current = new Set(items.map((n) => n.id));
      return;
    }
    for (const n of [...items].reverse()) {
      if (seen.current.has(n.id)) continue;
      seen.current.add(n.id);
      if (n.own && n.category === 'achievement') toast(n.headline, 'good');
      else if (n.own && n.category === 'warning') toast(n.headline, 'bad');
      else if (n.category === 'event') toast(`World event: ${n.headline}`, 'info');
    }
  }, [data]);
}

function Sidebar({ active, slim, onToggle, style }: { active: string; slim: boolean; onToggle: () => void; style: CSSProperties }) {
  const ctx = useGame();
  const s = useGameState().data!;
  const h = useView('header').data ?? s.header;
  const [tip, setTip] = useState<{ label: string; y: number } | null>(null);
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
  // Count badges come from the live alerts, grouped by the section they open.
  const badges = new Map<string, { n: number; critical: boolean }>();
  for (const a of h.alerts) {
    const b = badges.get(a.section) ?? { n: 0, critical: false };
    badges.set(a.section, { n: b.n + 1, critical: b.critical || a.level === 'critical' });
  }
  const showTip = (e: React.MouseEvent, label: string) => {
    if (!slim) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setTip({ label, y: r.top + r.height / 2 });
  };
  return (
    <aside className="glass absolute z-30 flex flex-col overflow-hidden !border-y-0 !border-l-0 !bg-[rgb(11_12_17/0.97)] !backdrop-blur-none transition-[width] duration-200" style={style}>
      <div className={`border-b border-line ${slim ? 'px-2 py-3' : 'px-3 pt-3 pb-2.5'}`}>
        <div className={`flex items-center ${slim ? 'flex-col gap-2' : 'gap-2.5'}`}>
          <AirlineLogo code={h.code} color={h.color} size={slim ? 34 : 36} />
          {!slim && (
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-semibold text-white">{h.name}</div>
              <div className="truncate text-[11px] text-ink-4">
                <span className="font-mono text-ink-3">{h.code}</span> · HQ {h.hq}
              </div>
            </div>
          )}
        </div>
        <div className={`mt-2.5 ${slim ? 'text-center' : ''}`} title={`Level ${h.level} · ${Math.floor(h.xp)} / ${Math.floor(h.xpNext)} XP`}>
          {!slim && (
            <div className="mb-1 flex justify-between text-[10.5px]">
              <span className="font-semibold text-ink-2">Level {h.level}</span>
              <span className="tabular-nums text-ink-4">
                {Math.floor(h.xp)} / {Math.floor(h.xpNext)} XP
              </span>
            </div>
          )}
          {slim && <div className="mb-1 text-[10px] font-semibold text-ink-3">L{h.level}</div>}
          <div className="h-[4px] overflow-hidden rounded-full bg-white/8">
            <div className="h-full rounded-full bg-[linear-gradient(90deg,#1f6bff,#5b2bd9)] transition-[width] duration-500" style={{ width: `${Math.min(100, (h.xp / h.xpNext) * 100)}%` }} />
          </div>
        </div>
      </div>
      <nav className="side-scroll flex-1 overflow-y-auto overflow-x-hidden px-2 pb-2" onMouseLeave={() => setTip(null)}>
        {GROUPS.map((g) => {
          const items = SECTIONS.filter((x) => x.group === g);
          const hasActive = items.some((x) => x.id === active);
          const closed = !slim && collapsed[g] && !hasActive;
          return (
            <div key={g}>
              {slim ? (
                <div className="mx-2 mt-2.5 mb-1.5 border-t border-line" />
              ) : (
                <button className="flex w-full cursor-pointer items-center justify-between px-2 pt-3.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-ink-4 hover:text-ink-2" onClick={() => toggle(g)} aria-expanded={!closed}>
                  {g}
                  <ChevronDown size={12} className={`transition-transform ${closed ? '-rotate-90' : ''}`} />
                </button>
              )}
              {!closed &&
                items.map((x) => {
                  const Icon = x.icon;
                  const on = x.id === active;
                  const badge = badges.get(x.id);
                  const sp = x.id === 'research' && h.skillPoints > 0 ? h.skillPoints : 0;
                  return (
                    <button
                      key={x.id}
                      onClick={() => ctx.goto(x.id)}
                      onMouseEnter={(e) => showTip(e, x.label)}
                      aria-label={x.label}
                      aria-current={on ? 'page' : undefined}
                      className={`relative mb-px flex h-[32px] w-full cursor-pointer items-center gap-2.5 rounded-[8px] text-left text-[13px] transition-colors duration-100 active:scale-[0.98] ${slim ? 'justify-center px-0' : 'px-2.5'} ${on ? 'bg-accent font-medium text-white shadow-[0_4px_14px_-4px_rgb(31_107_255/0.7)]' : 'text-ink-2 hover:bg-white/6 hover:text-white'}`}
                    >
                      <Icon size={16} strokeWidth={on ? 2 : 1.75} />
                      {!slim && <span className="truncate">{x.label}</span>}
                      {!slim && sp > 0 && <span className="ml-auto shrink-0 rounded-[4px] bg-gold px-1.5 text-[10px] leading-[16px] font-semibold text-black">{sp} SP</span>}
                      {!slim && !sp && badge && <span className={`ml-auto shrink-0 min-w-[18px] rounded-[9px] px-1.5 text-center text-[10px] leading-[16px] font-semibold ${badge.critical ? 'bg-bad text-white' : 'bg-warn text-black'}`}>{badge.n}</span>}
                      {slim && (sp > 0 || badge) && <span className={`absolute top-[4px] right-[8px] h-[7px] w-[7px] rounded-full ${sp ? 'bg-gold' : badge!.critical ? 'bg-bad' : 'bg-warn'}`} />}
                    </button>
                  );
                })}
            </div>
          );
        })}
      </nav>
      <div className={`flex border-t border-line ${slim ? 'flex-col items-center gap-0.5 py-1.5' : 'items-center justify-between px-2 py-1.5'}`}>
        <button className="hud-btn !text-xs" onClick={ctx.exit} title="Back to all airlines" aria-label="All airlines">
          <LogOut size={14} /> {!slim && 'All airlines'}
        </button>
        <button className="hud-btn" onClick={onToggle} title={slim ? 'Expand sidebar' : 'Collapse sidebar'} aria-label={slim ? 'Expand sidebar' : 'Collapse sidebar'}>
          {slim ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>
      </div>
      {slim && tip && (
        <div className="pointer-events-none fixed z-[60] -translate-y-1/2 rounded-[7px] border border-line-3 bg-raised px-2 py-1 text-xs font-medium whitespace-nowrap text-ink shadow-[0_8px_24px_rgb(0_0_0/0.5)]" style={{ left: 80, top: tip.y }}>
          {tip.label}
        </div>
      )}
    </aside>
  );
}

function HudBar({ style }: { style: CSSProperties }) {
  const { goto } = useGame();
  const s = useGameState().data!;
  const live = useView('header').data ?? s.header;
  const [alertsOpen, setAlertsOpen] = useState(false);
  const critical = live.alerts.filter((a) => a.level === 'critical').length;
  const warn = live.alerts.filter((a) => a.level === 'warning').length;
  return (
    <div className="pointer-events-none absolute z-30 flex items-stretch gap-2.5" style={style}>
      <HudClock hq={live.hq} />
      <div className="flex-1" />

      {/* Status chips */}
      <div className="glass pointer-events-auto flex items-center gap-0.5 px-1.5">
        <StatChip icon={Wallet} label="Cash" value={money(live.cash)} numeric={live.cash} tone={live.cash < 0 ? 'bad' : undefined} onClick={() => goto('finance')} title="Open finance" />
        <span className="h-[26px] w-px bg-line" />
        <StatChip
          icon={live.yesterdayProfit !== null && live.yesterdayProfit < 0 ? TrendingDown : TrendingUp}
          label="Yesterday P/L"
          value={live.yesterdayProfit === null ? '–' : money(live.yesterdayProfit, { sign: true })}
          numeric={live.yesterdayProfit}
          tone={live.yesterdayProfit === null ? undefined : live.yesterdayProfit >= 0 ? 'good' : 'bad'}
        />
        <span className="hidden h-[26px] w-px bg-line lg:block" />
        <span className="hidden lg:contents">
          <StatChip icon={Star} label="Reputation" value={live.reputation.toFixed(0)} numeric={Math.round(live.reputation)} />
        </span>
        <span className="h-[26px] w-px bg-line" />
        <StatChip icon={Plane} label="Airborne" value={live.activeFlights} numeric={live.activeFlights} tone="flight" onClick={() => goto('operations')} title="Open flight operations" />
      </div>
      <div className="relative pointer-events-auto">
        <button
          className={`glass flex h-full cursor-pointer items-center gap-2 px-3 transition-colors active:scale-[0.98] ${critical ? '!border-bad/60 !bg-[rgb(70_18_20/0.9)] text-[#ffb3b1] hover:!bg-[rgb(90_22_24/0.92)]' : alertsOpen ? '!bg-raised text-white' : 'text-ink-2 hover:text-white'}`}
          onClick={() => setAlertsOpen((v) => !v)}
          aria-label={`${live.alerts.length} alerts`}
          aria-expanded={alertsOpen}
        >
          <Bell size={17} className={critical ? 'text-bad' : warn ? 'text-warn' : ''} />
          <span className="flex flex-col items-start leading-tight">
            <span className="text-[9.5px] font-semibold uppercase tracking-[0.09em] text-ink-4">{critical ? 'Must respond' : 'Alerts'}</span>
            <span className={`text-[14px] font-semibold tabular-nums ${critical ? 'text-bad' : warn ? 'text-warn' : 'text-ink'}`}>{live.alerts.length}</span>
          </span>
        </button>
        {alertsOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setAlertsOpen(false)} />
            <div className="glass window-in absolute right-0 top-[60px] z-50 w-[380px] !bg-[rgb(18_20_27/0.97)]">
              <div className="flex h-[38px] items-center border-b border-line px-3 text-[13px] font-semibold">Operational alerts</div>
              <div className="max-h-[420px] overflow-y-auto px-3 py-1.5">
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
  );
}

/** Live UTC clock and the hub's local time: the world runs in real time. */
function HudClock({ hq }: { hq: string }) {
  const now = useNow(1000);
  const hub = useView('airports').data?.find((a) => a.code === hq);
  const utc = new Date(now);
  const date = utc.toLocaleDateString('en-GB', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  const night = hub ? localHour(hub.tz, now) < 6 || localHour(hub.tz, now) >= 20 : false;
  return (
    <div className="glass pointer-events-auto flex items-stretch">
      <div className="flex flex-col justify-center px-4 leading-tight whitespace-nowrap">
        <span className="flex items-baseline gap-1.5">
          <span className="text-[20px] font-semibold tracking-[-0.01em] tabular-nums text-white">{utc.toISOString().slice(11, 19)}</span>
          <span className="text-[11px] font-semibold tracking-[0.08em] text-ink-3">UTC</span>
        </span>
        <span className="text-[11px] tabular-nums text-ink-3">{date}</span>
      </div>
      {hub && (
        <div className="flex items-center gap-2.5 border-l border-line px-4 whitespace-nowrap" title={`Local time at your hub, ${hub.city} (${hub.tz})`}>
          {night ? <MoonStar size={16} className="text-ink-3" /> : <Clock3 size={16} className="text-ink-3" />}
          <span className="flex flex-col leading-tight">
            <span className="text-[16px] font-semibold tabular-nums text-ink">{localTime(hub.tz, now)}</span>
            <span className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-4">
              Hub {hub.code} · {utcOffsetLabel(hub.tz, now)}
            </span>
          </span>
        </div>
      )}
    </div>
  );
}

function awayLabel(ms: number): string {
  const h = Math.floor(ms / 3_600_000);
  const m = Math.round((ms % 3_600_000) / 60_000);
  if (h >= 48) return `${Math.floor(h / 24)} days ${h % 24} h`;
  return h ? `${h} h ${m} min` : `${m} min`;
}

/** Summary of what happened while the player had the game closed. */
function AwayReportDialog() {
  const s = useGameState().data!;
  const [report, setReport] = useState<AwayReport | null>(null);
  useEffect(() => {
    if (s.away) setReport(s.away);
  }, [s.away]);
  if (!report) return null;
  const cells: [string, string, string?][] = [
    ['Flights operated', num(report.flights)],
    ['Passengers', num(report.pax)],
    ['Delayed', num(report.delayed), report.delayed ? 'text-warn' : undefined],
    ['Cancelled', num(report.cancelled), report.cancelled ? 'text-bad' : undefined],
    ['Revenue', money(report.revenue)],
    ['Cash change', money(report.cashChange, { sign: true }), report.cashChange >= 0 ? 'text-good' : 'text-bad'],
  ];
  return (
    <Modal title={`While you were away · ${awayLabel(report.awayMs)}`} onClose={() => setReport(null)} wide>
      <p className="mb-3 text-[12.5px] text-ink-3">Your airline kept flying since {report.since} UTC. This is what happened.</p>
      <div className="mb-4 grid grid-cols-3 gap-2">
        {cells.map(([k, v, cls]) => (
          <div key={k} className="tile">
            <div className="micro">{k}</div>
            <div className={`text-[18px] font-semibold tabular-nums ${cls ?? 'text-ink'}`}>{v}</div>
          </div>
        ))}
      </div>
      <div className="micro mb-1.5">Events and decisions</div>
      {report.events.length === 0 ? (
        <div className="text-[12.5px] text-ink-3">Nothing needed your attention.</div>
      ) : (
        <ul className="max-h-[300px] divide-y divide-line-2 overflow-y-auto border border-line">
          {report.events.map((e, i) => (
            <li key={i} className="px-3 py-2">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[12.5px] font-semibold text-ink">{e.headline}</span>
                <span className="shrink-0 text-[11px] tabular-nums text-ink-4">{e.date}</span>
              </div>
              <div className="text-[12px] text-ink-3">{e.body}</div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex justify-end">
        <button className="btn-primary" onClick={() => setReport(null)}>
          Continue
        </button>
      </div>
    </Modal>
  );
}

/** Slim translucent HUD strip: market indicators and the latest headlines. */
function Ticker({ style }: { style: CSSProperties }) {
  const { goto } = useGame();
  const s = useGameState().data!;
  const e = s.economy;
  const { data } = useView('dashboard');
  const items = data?.newsFeed.slice(0, 8) ?? [];
  const cell = 'flex h-full items-center gap-1.5 whitespace-nowrap px-2.5 border-r border-line';
  const row = items.map((n) => (
    <button key={n.id} onClick={() => goto('news')} className="inline-flex cursor-pointer items-center gap-1.5 px-4 hover:text-white">
      <span className={`text-[9.5px] font-semibold uppercase tracking-[0.09em] ${n.own ? 'text-[#7aa8ff]' : n.category === 'event' || n.category === 'warning' ? 'text-bad' : 'text-ink-4'}`}>{n.own ? 'Your airline' : n.category}</span>
      <span className="text-ink-2">{n.headline}</span>
    </button>
  ));
  return (
    <div className="glass pointer-events-auto absolute z-30 flex items-center overflow-hidden !rounded-[9px] text-[11.5px] text-ink-3" style={style}>
      <div className={cell}>
        Fuel <span className="tabular-nums text-ink">${(e.fuelPrice * 1000).toFixed(0)}/t</span>
      </div>
      <div className={`${cell} hidden md:flex`}>
        Economy <span className="capitalize text-ink">{e.phase}</span>
      </div>
      <div className={`${cell} hidden lg:flex`}>
        Base rate <span className="tabular-nums text-ink">{pct(e.baseRate, 2)}</span>
      </div>
      <div className={`${cell} hidden xl:flex`}>
        Inflation <span className="tabular-nums text-ink">{pct(e.inflationRate, 1)}</span>
      </div>
      <span className="flex h-full shrink-0 items-center gap-1.5 px-2.5 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-white">
        <span className="h-[6px] w-[6px] rounded-full bg-bad" /> News
      </span>
      <div className="min-w-0 flex-1 overflow-hidden">
        {items.length > 0 && (
          <div className="ticker inline-flex whitespace-nowrap" style={{ ['--ticker-duration' as string]: `${items.length * 9}s` }}>
            {row}
            <span aria-hidden className="inline-flex">
              {row}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
