/**
 * Game-shell building blocks: floating glass panels over the map, large
 * in-game windows, and compact HUD stat chips.
 */
import { useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { ChevronDown, X } from 'lucide-react';

type IconType = ComponentType<{ size?: number; strokeWidth?: number; className?: string }>;

/** Collapsible floating panel. Open state persists per id. */
/**
 * Collapsible floating panel. It is as tall as its content; with `grow` it may
 * also shrink (and scroll) when its column runs out of room.
 */
export function GamePanel({ id, title, icon: Icon, actions, children, className = '', bodyClass = 'p-3', grow = false, defaultOpen = true }: { id: string; title: ReactNode; icon?: IconType; actions?: ReactNode; children: ReactNode; className?: string; bodyClass?: string; grow?: boolean; defaultOpen?: boolean }) {
  const key = `ae.panel.${id}`;
  const [open, setOpen] = useState(() => {
    const v = localStorage.getItem(key);
    return v === null ? defaultOpen : v === '1';
  });
  const toggle = () => {
    setOpen(!open);
    localStorage.setItem(key, open ? '0' : '1');
  };
  return (
    <section className={`glass pointer-events-auto flex flex-col overflow-hidden fade-in ${grow && open ? 'min-h-0 shrink' : 'shrink-0'} ${className}`}>
      <header className="flex h-[38px] shrink-0 items-center gap-2 pl-3 pr-1.5">
        {Icon && <Icon size={15} strokeWidth={1.8} className="text-ink-3" />}
        <h2 className="min-w-0 flex-1 truncate text-[13px] font-semibold text-ink">{title}</h2>
        {open && actions}
        <button className="hud-btn !h-[26px] !min-w-[26px] !px-0" onClick={toggle} aria-expanded={open} aria-label={open ? 'Collapse panel' : 'Expand panel'} title={open ? 'Collapse' : 'Expand'}>
          <ChevronDown size={14} className={`transition-transform duration-150 ${open ? '' : '-rotate-90'}`} />
        </button>
      </header>
      {open && <div className={`min-h-0 flex-1 overflow-y-auto border-t border-line ${bodyClass}`}>{children}</div>}
    </section>
  );
}

/** Large in-game window over the dimmed map, with a title bar and close button. */
export function GameWindow({ title, icon: Icon, onClose, children, actions }: { title: ReactNode; icon?: IconType; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  return (
    <div role="region" aria-label={typeof title === 'string' ? title : 'Window'} className="glass window-in pointer-events-auto flex h-full min-h-0 flex-col overflow-hidden !bg-[rgb(12_14_19/0.94)]">
      <header className="flex h-[44px] shrink-0 items-center gap-2.5 border-b border-line pl-4 pr-2">
        {Icon && (
          <span className="grid h-[26px] w-[26px] place-items-center rounded-[7px] bg-accent/15 text-[#7aa8ff]">
            <Icon size={15} strokeWidth={1.8} />
          </span>
        )}
        <h1 className="min-w-0 flex-1 truncate text-[15px] font-semibold tracking-[-0.01em] text-ink">{title}</h1>
        {actions}
        <span className="hidden text-[11px] text-ink-4 md:inline">Esc to close</span>
        <button className="hud-btn" onClick={onClose} aria-label="Close window" title="Close (Esc)">
          <X size={16} />
        </button>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto p-3.5">{children}</div>
    </div>
  );
}

/** Compact HUD stat with an icon; the value flashes when it changes. */
export function StatChip({ icon: Icon, label, value, numeric, tone, onClick, title, alert = false }: { icon: IconType; label: string; value: ReactNode; numeric?: number | null; tone?: 'good' | 'bad' | 'warn' | 'flight'; onClick?: () => void; title?: string; alert?: boolean }) {
  const prev = useRef(numeric);
  const [flash, setFlash] = useState<{ dir: 'up' | 'down'; n: number } | null>(null);
  useEffect(() => {
    if (numeric !== undefined && numeric !== null && prev.current !== undefined && prev.current !== null && numeric !== prev.current) {
      setFlash((f) => ({ dir: numeric > (prev.current as number) ? 'up' : 'down', n: (f?.n ?? 0) + 1 }));
    }
    prev.current = numeric;
  }, [numeric]);
  const color = tone === 'good' ? 'text-good' : tone === 'bad' ? 'text-bad' : tone === 'warn' ? 'text-warn' : tone === 'flight' ? 'text-flight' : 'text-ink';
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      onClick={onClick}
      title={title}
      className={`flex h-[40px] items-center gap-2 rounded-[9px] px-2.5 text-left whitespace-nowrap ${onClick ? 'cursor-pointer transition-colors hover:bg-white/6 active:bg-white/10' : ''} ${alert ? 'bg-bad/15 ring-1 ring-bad/50' : ''}`}
    >
      <span className={`grid h-[24px] w-[24px] shrink-0 place-items-center rounded-[7px] ${alert ? 'bg-bad/25 text-bad' : 'bg-white/6 text-ink-3'}`}>
        <Icon size={14} strokeWidth={1.9} />
      </span>
      <span className="flex flex-col leading-tight">
        <span className="text-[9.5px] font-semibold uppercase tracking-[0.09em] text-ink-4">{label}</span>
        <span key={flash?.n ?? 0} className={`text-[14px] font-semibold tabular-nums ${color} ${flash ? (flash.dir === 'up' ? 'flash-up' : 'flash-down') : ''}`}>
          {value}
        </span>
      </span>
    </Tag>
  );
}
