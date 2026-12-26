import { useEffect, useState, type ReactNode } from 'react';
import { X, Loader2, AlertTriangle, AlertOctagon, Info, ChevronRight } from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, LineChart, Line, Legend, PieChart, Pie, Cell } from 'recharts';
import { compactNum, money } from './format';

export function Card({ title, actions, children, className = '', bodyClass = 'card-b' }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string }) {
  return (
    <section className={`card ${className}`}>
      {(title || actions) && (
        <header className="card-h">
          <span>{title}</span>
          {actions && <div className="flex items-center gap-1 font-normal">{actions}</div>}
        </header>
      )}
      <div className={bodyClass}>{children}</div>
    </section>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string }) {
  return (
    <div className="card px-3 py-2.5 min-w-0">
      <div className="micro truncate">{label}</div>
      <div className={`text-xl font-semibold tabular-nums truncate mt-1 ${tone ?? 'text-ink'}`}>{value}</div>
      {sub && <div className="text-xs text-ink-4 truncate">{sub}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2 pb-1 mb-1">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-[-0.01em] text-ink">{title}</h1>
        {subtitle && <p className="text-sm text-ink-3 mt-0.5 max-w-[860px]">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-1">{actions}</div>}
    </div>
  );
}

export function Modal({ title, onClose, children, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[#0b1220]/45 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`w-full bg-panel border border-line rounded-[10px] shadow-[0_16px_48px_rgb(11_18_32/0.22)] ${wide ? 'max-w-4xl' : 'max-w-lg'}`}>
        <div className="flex items-center justify-between h-[46px] pl-4 pr-2 border-b border-line-2">
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          <button className="grid place-items-center h-[30px] w-[30px] rounded-[6px] text-ink-3 hover:bg-head hover:text-ink" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-4 border-b border-line mb-3">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`h-[34px] px-0.5 text-sm font-medium border-b-2 -mb-px cursor-pointer transition-colors ${value === t.id ? 'border-accent text-ink' : 'border-transparent text-ink-3 hover:text-ink hover:border-line-3'}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Bar2({ value, max = 1, tone = 'bg-accent', className = '' }: { value: number; max?: number; tone?: string; className?: string }) {
  const w = Math.max(0, Math.min(100, (value / (max || 1)) * 100));
  return (
    <div className={`h-[6px] w-full bg-line-2 rounded-full overflow-hidden ${className}`}>
      <div className={`h-full rounded-full ${tone}`} style={{ width: `${w}%` }} />
    </div>
  );
}

/** Colored bar for 0..100 scores. */
export function ScoreBar({ value }: { value: number }) {
  const tone = value >= 70 ? 'bg-good' : value >= 45 ? 'bg-warn' : 'bg-bad';
  return (
    <div className="flex items-center gap-1.5 min-w-[100px]">
      <Bar2 value={value} max={100} tone={tone} />
      <span className="tabular-nums text-xs w-8 text-right">{Math.round(value)}</span>
    </div>
  );
}

export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'violet' }) {
  const t = {
    slate: 'bg-line-2 text-ink-2',
    green: 'bg-good-bg text-good',
    red: 'bg-bad-bg text-bad',
    amber: 'bg-warn-bg text-warn',
    blue: 'bg-sel text-accent',
    violet: 'bg-[#efe9fb] text-[#5b3fa0]',
  }[tone];
  return <span className={`pill ${t}`}>{children}</span>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="text-center text-sm text-ink-3 py-6">{children}</div>;
}

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 text-ink-3 text-sm py-10">
      <Loader2 className="animate-spin" size={14} /> {label ?? 'Loading...'}
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="block text-xs text-ink-4 mt-0.5">{hint}</span>}
    </label>
  );
}

/** Two-step button for destructive actions. */
export function ConfirmButton({ children, onConfirm, className = 'btn-danger btn-sm', confirmText = 'Confirm?' }: { children: ReactNode; onConfirm: () => void; className?: string; confirmText?: string }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const t = setTimeout(() => setArmed(false), 3000);
    return () => clearTimeout(t);
  }, [armed]);
  return (
    <button
      className={className}
      onClick={(e) => {
        e.stopPropagation();
        if (armed) {
          setArmed(false);
          onConfirm();
        } else setArmed(true);
      }}
    >
      {armed ? confirmText : children}
    </button>
  );
}

export function KV({ k, v }: { k: ReactNode; v: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 min-h-[27px] border-b border-line-2 last:border-0 text-sm">
      <span className="text-ink-3">{k}</span>
      <span className="text-ink tabular-nums text-right">{v}</span>
    </div>
  );
}

// ------------------------------------------------------------------ Charts

export const CHART_COLORS = ['#2a66ad', '#12a4b6', '#c98a12', '#1c7c4a', '#6a52b8', '#c0392b', '#b8457a', '#d0681e', '#6b7685', '#0e2643', '#6b8a1f', '#4f86c0'];
/** Semantic chart colors shared by every page. */
export const C = { revenue: '#2a66ad', expenses: '#c0392b', profit: '#1c7c4a', pax: '#12a4b6', fleet: '#0e2643', lf: '#c98a12', cash: '#2a66ad', valuation: '#6a52b8' };

const axis = { stroke: '#5d6672', fontSize: 11, tickLine: false, axisLine: { stroke: '#dcd9d1' } } as const;
const tooltipStyle = { contentStyle: { background: '#ffffff', border: '1px solid #dcd9d1', borderRadius: 6, fontSize: 12, padding: '6px 9px', boxShadow: '0 4px 14px rgb(16 24 40 / 0.08)' }, labelStyle: { color: '#121820', fontWeight: 600 } } as const;

type Series = { key: string; label: string; color?: string };

export function MoneyArea({ data, series, height = 220, xKey = 'label', stacked }: { data: object[]; series: Series[]; height?: number; xKey?: string; stacked?: boolean }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
        <defs>
          {series.map((s, i) => (
            <linearGradient key={s.key} id={`g-${s.key}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={s.color ?? CHART_COLORS[i]} stopOpacity={0.16} />
              <stop offset="100%" stopColor={s.color ?? CHART_COLORS[i]} stopOpacity={0.16} />
            </linearGradient>
          ))}
        </defs>
        <CartesianGrid stroke="#e9e7e1" vertical={false} />
        <XAxis dataKey={xKey} {...axis} minTickGap={30} />
        <YAxis {...axis} width={62} tickFormatter={(v) => money(v)} />
        <Tooltip {...tooltipStyle} formatter={(v) => money(Number(v))} />
        {series.map((s, i) => (
          <Area key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={s.color ?? CHART_COLORS[i]} fill={`url(#g-${s.key})`} strokeWidth={1.5} stackId={stacked ? '1' : undefined} isAnimationActive={false} />
        ))}
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function NumberLine({ data, series, height = 220, xKey = 'label', format = compactNum, legend }: { data: object[]; series: Series[]; height?: number; xKey?: string; format?: (v: number) => string; legend?: boolean }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e9e7e1" vertical={false} />
        <XAxis dataKey={xKey} {...axis} minTickGap={30} />
        <YAxis {...axis} width={56} tickFormatter={(v) => format(Number(v))} />
        <Tooltip {...tooltipStyle} formatter={(v) => format(Number(v))} />
        {legend && <Legend wrapperStyle={{ fontSize: 11 }} iconType="square" iconSize={8} />}
        {series.map((s, i) => (
          <Line key={s.key} type="linear" dataKey={s.key} name={s.label} stroke={s.color ?? CHART_COLORS[i % CHART_COLORS.length]} strokeWidth={1.5} dot={false} isAnimationActive={false} />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

export function SimpleBars({ data, series, height = 220, xKey = 'label', format = compactNum, stacked }: { data: object[]; series: Series[]; height?: number; xKey?: string; format?: (v: number) => string; stacked?: boolean }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 6, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid stroke="#e9e7e1" vertical={false} />
        <XAxis dataKey={xKey} {...axis} minTickGap={10} />
        <YAxis {...axis} width={62} tickFormatter={(v) => format(Number(v))} />
        <Tooltip {...tooltipStyle} formatter={(v) => format(Number(v))} cursor={{ fill: '#f2f6fc' }} />
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color ?? CHART_COLORS[i]} radius={0} stackId={stacked ? '1' : undefined} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}

// ------------------------------------------------------------------ Dashboard pieces

/** Tiny trend line for KPI tiles. */
export function Sparkline({ values, color = C.revenue, height = 28, area = true }: { values: number[]; color?: string; height?: number; area?: boolean }) {
  if (values.length < 2) return <div style={{ height }} />;
  const W = 120;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pts = values.map((v, i) => [(i / (values.length - 1)) * W, height - 2 - ((v - min) / span) * (height - 4)] as const);
  const d = pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${height}`} preserveAspectRatio="none" className="w-full block" style={{ height }} aria-hidden>
      {area && <path d={`${d} L${W} ${height} L0 ${height} Z`} fill={color} opacity={0.1} />}
      <path d={d} fill="none" stroke={color} strokeWidth={1.4} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** KPI tile: micro label, big figure, optional delta and sparkline. */
export function Kpi({ label, value, sub, tone, trend, trendColor, onClick }: { label: string; value: ReactNode; sub?: ReactNode; tone?: string; trend?: number[]; trendColor?: string; onClick?: () => void }) {
  return (
    <div className={`card px-3 pt-2.5 pb-2 min-w-0 flex flex-col ${onClick ? 'cursor-pointer hover:border-line-3' : ''}`} onClick={onClick}>
      <div className="micro truncate">{label}</div>
      <div className={`num-lg truncate mt-1 ${tone ?? 'text-ink'}`}>{value}</div>
      {sub && <div className="text-xs text-ink-3 truncate mt-0.5">{sub}</div>}
      {trend && (
        <div className="mt-auto pt-1.5">
          <Sparkline values={trend} color={trendColor} />
        </div>
      )}
    </div>
  );
}

/** Section label used inside cards. */
export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 mb-1.5">
      <span className="micro">{children}</span>
      {right}
    </div>
  );
}

export function Donut({ data, height = 180, format = (v: number) => money(v), centerLabel, centerValue }: { data: { label: string; value: number; color?: string }[]; height?: number; format?: (v: number) => string; centerLabel?: string; centerValue?: string }) {
  const total = data.reduce((s, d) => s + d.value, 0);
  return (
    <div className="flex items-center gap-4">
      <div className="relative shrink-0" style={{ width: height, height }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="label" innerRadius="64%" outerRadius="100%" paddingAngle={1} stroke="none" isAnimationActive={false}>
              {data.map((d, i) => (
                <Cell key={d.label} fill={d.color ?? CHART_COLORS[i % CHART_COLORS.length]} />
              ))}
            </Pie>
            <Tooltip {...tooltipStyle} formatter={(v) => format(Number(v))} />
          </PieChart>
        </ResponsiveContainer>
        {centerValue && (
          <div className="absolute inset-0 grid place-items-center pointer-events-none text-center">
            <div>
              <div className="text-base font-semibold tabular-nums">{centerValue}</div>
              {centerLabel && <div className="micro">{centerLabel}</div>}
            </div>
          </div>
        )}
      </div>
      <div className="flex-1 min-w-0 space-y-1">
        {data.slice(0, 8).map((d, i) => (
          <div key={d.label} className="flex items-center gap-2 text-sm">
            <span className="h-2.5 w-2.5 rounded-[2px] shrink-0" style={{ background: d.color ?? CHART_COLORS[i % CHART_COLORS.length] }} />
            <span className="truncate text-ink-2">{d.label}</span>
            <span className="ml-auto tabular-nums text-ink">{format(d.value)}</span>
            <span className="w-10 text-right tabular-nums text-ink-4 text-xs">{total ? Math.round((d.value / total) * 100) : 0}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export type AlertItem = { level: 'critical' | 'warning' | 'info'; text: string; section: string; param?: string };

export function AlertList({ alerts, onOpen, empty = 'No operational alerts.' }: { alerts: AlertItem[]; onOpen?: (a: AlertItem) => void; empty?: string }) {
  if (!alerts.length) return <div className="text-sm text-ink-3 py-2">{empty}</div>;
  return (
    <ul className="divide-y divide-line-2">
      {alerts.map((a, i) => {
        const Icon = a.level === 'critical' ? AlertOctagon : a.level === 'warning' ? AlertTriangle : Info;
        const tone = a.level === 'critical' ? 'text-bad' : a.level === 'warning' ? 'text-warn' : 'text-accent';
        return (
          <li key={i}>
            <button className="w-full flex items-start gap-2 py-1.5 text-left text-sm hover:bg-hover -mx-1 px-1 rounded-[4px] cursor-pointer" onClick={() => onOpen?.(a)}>
              <Icon size={14} className={`mt-0.5 shrink-0 ${tone}`} />
              <span className="flex-1 text-ink-2">{a.text}</span>
              <ChevronRight size={14} className="mt-0.5 text-ink-4 shrink-0" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Horizontal meter with label and value, for 0..1 or 0..100 figures. */
export function Meter({ label, value, max = 1, display, tone }: { label: ReactNode; value: number; max?: number; display?: ReactNode; tone?: string }) {
  const f = Math.max(0, Math.min(1, value / (max || 1)));
  const t = tone ?? (f >= 0.7 ? 'bg-good' : f >= 0.45 ? 'bg-warn' : 'bg-bad');
  return (
    <div>
      <div className="flex justify-between text-xs mb-1">
        <span className="text-ink-3">{label}</span>
        <span className="tabular-nums text-ink">{display ?? Math.round(f * 100) + '%'}</span>
      </div>
      <Bar2 value={f} max={1} tone={t} />
    </div>
  );
}
