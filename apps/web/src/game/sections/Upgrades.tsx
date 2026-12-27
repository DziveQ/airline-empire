import { Check, Hammer } from 'lucide-react';
import { useCommand, useView } from '../../api';
import { money, num, hours } from '../../format';
import { Card, PageHeader, Spinner, Badge } from '../../ui';

function effectText(effects: Record<string, number> | null | undefined): string {
  if (!effects) return '';
  return Object.entries(effects)
    .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()} ${v < 1 && v > -1 ? `+${(v * 100).toFixed(1)}%` : `+${v}`}`)
    .join(', ');
}

export function Upgrades() {
  const { data } = useView('progression');
  const cmd = useCommand();
  if (!data) return <Spinner />;
  return (
    <div className="space-y-2">
      <PageHeader title="Company upgrades" subtitle="Multi-level investments in systems and programs. Each level takes time to install and carries monthly upkeep." />
      <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">
        {data.upgrades.map((u) => {
          const maxed = u.level >= u.maxLevel;
          return (
            <Card key={u.id} title={u.name} actions={<span className="text-xs tabular-nums text-ink-3">Lv {u.level}/{u.maxLevel}</span>}>
              <div className="flex gap-1 mb-2">
                {Array.from({ length: u.maxLevel }).map((_, i) => (
                  <div key={i} className={`h-1.5 flex-1 ${i < u.level ? 'bg-accent' : u.installing === i + 1 ? 'bg-warn' : 'bg-line-2'}`} />
                ))}
              </div>
              <p className="text-sm text-ink-3 min-h-[40px]">{u.description}</p>
              <div className="mt-2 space-y-1 text-xs">
                {u.levels.map((lv, i) => (
                  <div key={i} className={`flex justify-between gap-2 ${i < u.level ? 'text-ink-2' : 'text-ink-4'}`}>
                    <span>
                      {i < u.level ? <Check size={11} className="inline text-good mr-1" /> : `L${i + 1} `}
                      {effectText(lv.effects)}
                      {lv.unlocks?.length ? ` · unlocks ${lv.unlocks.join(', ')}` : ''}
                    </span>
                    <span className="tabular-nums whitespace-nowrap">${num(lv.costM, 1)}M</span>
                  </div>
                ))}
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[11px] text-ink-4">{u.requiresTech ? `Requires research ${u.requiresTech}` : u.requiresCapability ? `Requires ${u.requiresCapability}` : ''}</span>
                {u.installing ? (
                  <Badge tone="amber">
                    <Hammer size={10} /> Lv {u.installing} ready {u.doneDate}
                  </Badge>
                ) : maxed ? (
                  <Badge tone="green">Complete</Badge>
                ) : (
                  <button className="btn-primary btn-sm" disabled={cmd.pending} onClick={() => cmd.run({ type: 'upgrade.buy', upgradeId: u.id })}>
                    Buy Lv {u.level + 1} · {money(u.nextCost)} · {hours(u.nextHours)} · ${num(u.nextUpkeepK)}K/mo
                  </button>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
