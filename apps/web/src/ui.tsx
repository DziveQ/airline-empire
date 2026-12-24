import { useEffect, useState, type ReactNode } from 'react';
import { X, Loader2 } from 'lucide-react';
import { ResponsiveContainer, AreaChart, Area, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar, LineChart, Line, Legend } from 'recharts';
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
    <div className="card px-2 py-1 min-w-0">
      <div className="text-xs text-ink-3 truncate">{label}</div>
      <div className={`text-lg font-semibold tabular-nums truncate ${tone ?? 'text-ink'}`}>{value}</div>
      {sub && <div className="text-xs text-ink-3 truncate">{sub}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 min-h-[29px] -mx-2 -mt-2 mb-2 px-2 py-1 bg-panel border-b border-line">
      <div className="flex items-baseline gap-2 min-w-0">
        <h1 className="text-base font-semibold text-ink whitespace-nowrap">{title}</h1>
        {subtitle && <p className="text-xs text-ink-3 truncate">{subtitle}</p>}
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
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/30 p-4 pt-[8vh]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`w-full bg-panel border border-side ${wide ? 'max-w-4xl' : 'max-w-lg'}`}>
        <div className="flex items-center justify-between h-[26px] pl-2 bg-side text-white">
          <h2 className="text-sm font-semibold">{title}</h2>
          <button className="grid place-items-center h-full w-[30px] text-side-text hover:bg-bad hover:text-white cursor-default" onClick={onClose} aria-label="Close">
            <X size={14} />
          </button>
        </div>
        <div className="p-3">{children}</div>
      </div>
    </div>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-px border-b border-line mb-2">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`h-[24px] px-3 text-sm border border-line -mb-px cursor-default ${value === t.id ? 'bg-panel border-b-panel text-ink font-semibold border-t-2 border-t-accent' : 'bg-head text-ink-2 hover:bg-[#f0f0ee]'}`}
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
    <div className={`h-[7px] w-full bg-field border border-line overflow-hidden ${className}`}>
      <div className={`h-full ${tone}`} style={{ width: `${w}%` }} />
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
    violet: 'bg-violet-100 text-violet-800',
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
    <div className="flex items-center justify-between gap-3 h-[21px] border-b border-line-2 last:border-0 text-sm">
      <span className="text-ink-3">{k}</span>
      <span className="text-ink tabular-nums text-right">{v}</span>
    </div>
  );
}

// ------------------------------------------------------------------ Charts

export const CHART_COLORS = ['#2c5d93', '#3a7d3d', '#b07d12', '#a33b6b', '#6a4fa0', '#b02a20', '#2a8580', '#c0611c', '#6f757c', '#8e4a9e', '#6b8a1f', '#4f86c0'];

const axis = { stroke: '#5f646a', fontSize: 10, tickLine: false, axisLine: { stroke: '#bcbcb7' } } as const;
const tooltipStyle = { contentStyle: { background: '#ffffff', border: '1px solid #949490', borderRadius: 0, fontSize: 11, padding: '3px 6px' }, labelStyle: { color: '#1e2023', fontWeight: 600 } } as const;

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
        <CartesianGrid stroke="#dcdcd8" vertical={false} />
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
        <CartesianGrid stroke="#dcdcd8" vertical={false} />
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
        <CartesianGrid stroke="#dcdcd8" vertical={false} />
        <XAxis dataKey={xKey} {...axis} minTickGap={10} />
        <YAxis {...axis} width={62} tickFormatter={(v) => format(Number(v))} />
        <Tooltip {...tooltipStyle} formatter={(v) => format(Number(v))} cursor={{ fill: '#e9e9e6' }} />
        {series.map((s, i) => (
          <Bar key={s.key} dataKey={s.key} name={s.label} fill={s.color ?? CHART_COLORS[i]} radius={0} stackId={stacked ? '1' : undefined} isAnimationActive={false} />
        ))}
      </BarChart>
    </ResponsiveContainer>
  );
}
