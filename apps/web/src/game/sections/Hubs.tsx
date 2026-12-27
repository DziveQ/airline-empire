import { Building, Hammer } from 'lucide-react';
import { useCommand, useGame, useView } from '../../api';
import { money, num, pct, hours } from '../../format';
import { Card, PageHeader, Spinner, Badge, Bar2, ConfirmButton, KV, Stat } from '../../ui';
import { AirportArt } from '../../art/AirportArt';

export function Hubs() {
  const { goto } = useGame();
  const { data } = useView('hubs');
  const airports = useView('airports');
  const cmd = useCommand();
  if (!data) return <Spinner />;
  const ap = new Map((airports.data ?? []).map((a) => [a.code, a]));
  const facilityLevels = data.bases.reduce((s, b) => s + b.facilities.reduce((t, f) => t + f.level, 0), 0);
  const facilityMax = data.bases.reduce((s, b) => s + b.facilities.reduce((t, f) => t + f.maxLevel, 0), 0);
  return (
    <div className="space-y-2">
      <PageHeader
        title="Hubs & bases"
        subtitle={`${data.bases.length} of ${data.maxBases} bases used (more unlock with company level). Facilities speed up turnarounds, cut costs and lift satisfaction.`}
        actions={
          <button className="btn-primary" onClick={() => goto('airports')}>
            <Building size={16} /> Find a new base
          </button>
        }
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Bases" value={`${data.bases.length} / ${data.maxBases}`} sub={`${data.bases.filter((b) => b.isHub).length} hubs`} />
        <Stat label="Based aircraft" value={data.bases.reduce((s, b) => s + b.basedAircraft, 0)} />
        <Stat label="Departures / week" value={num(data.bases.reduce((s, b) => s + b.departuresWeek, 0))} />
        <Stat label="Facility levels" value={`${facilityLevels} / ${facilityMax}`} sub="built across all bases" />
      </div>
      {data.bases.map((b) => (
        <Card
          key={b.airport}
          title={
            <span className="normal-case tracking-normal text-base text-ink">
              <span className="font-mono">{b.airport}</span> · {b.city} <span className="text-sm text-ink-3 font-normal">{b.name}</span>{' '}
              {b.isHub ? <Badge tone="blue">Hub</Badge> : <Badge>Outstation</Badge>}
            </span>
          }
          actions={
            <>
              {!b.isHub && (
                <button className="btn-ghost btn-sm" disabled={cmd.pending} onClick={() => cmd.run({ type: 'base.setHub', airport: b.airport })}>
                  Upgrade to hub ({money(b.hubUpgradeCost)})
                </button>
              )}
              {data.bases.length > 1 && (
                <ConfirmButton className="btn-ghost btn-sm text-bad" confirmText="Close base?" onConfirm={() => cmd.run({ type: 'base.close', airport: b.airport })}>
                  Close
                </ConfirmButton>
              )}
            </>
          }
        >
          <div className="grid gap-2 xl:grid-cols-[260px_1fr]">
            <div>
              {ap.get(b.airport) && (
                <div className="relative h-[120px] mb-2 rounded-[6px] overflow-hidden border border-navy-line">
                  <AirportArt code={b.airport} size={ap.get(b.airport)!.size} runwayM={ap.get(b.airport)!.runwayM} dark className="absolute inset-0 w-full h-full" />
                  <span className="absolute right-1.5 bottom-1 rounded-[4px] bg-navy/80 px-1.5 text-[10px] text-navy-text">Schematic</span>
                </div>
              )}
              <KV k="Based aircraft" v={b.basedAircraft} />
              <KV k="Departures / week" v={num(b.departuresWeek)} />
              <KV k="Peak day departures" v={`${b.departuresPeak} / ${b.gateCapacity} gate capacity`} />
              <div className="my-2">
                <Bar2 value={b.departuresPeak} max={b.gateCapacity} tone={b.departuresPeak / b.gateCapacity > 0.9 ? 'bg-bad' : 'bg-accent'} />
              </div>
              <KV k="Airport slot use" v={pct(b.slotUtilization)} />
              <KV k="Hub manager" v={b.manager ? `${b.manager.name} (skill ${num(b.manager.skill)})` : <button className="text-accent cursor-pointer" onClick={() => goto('employees')}>Hire</button>} />
            </div>
            <div className="grid gap-2 sm:grid-cols-2 2xl:grid-cols-3">
              {b.facilities.map((f) => (
                <div key={f.id} className={`border rounded-[6px] p-2 ${f.building ? 'border-warn-line bg-warn-bg' : f.level > 0 ? 'border-line bg-field' : 'border-dashed border-line-3 bg-field'}`}>
                  <div className="flex items-center justify-between">
                    <div className="font-medium text-sm text-ink">{f.name}</div>
                    <span className="text-xs tabular-nums text-ink-3">
                      Lv {f.level}/{f.maxLevel}
                    </span>
                  </div>
                  <div className="flex gap-0.5 my-1.5">
                    {Array.from({ length: f.maxLevel }).map((_, i) => (
                      <div key={i} className={`h-1.5 flex-1 rounded-[1px] ${i < f.level ? 'bg-accent' : 'bg-line-2'}`} />
                    ))}
                  </div>
                  <div className="text-xs text-ink-3 min-h-[32px]">{f.description}</div>
                  <div className="flex items-center justify-between mt-2">
                    <span className="text-[11px] text-ink-4">{f.level > 0 ? `Upkeep $${num(f.upkeepK)}K/mo` : ''}</span>
                    {f.building ? (
                      <Badge tone="amber">
                        <Hammer size={10} /> Ready {f.building}
                      </Badge>
                    ) : f.nextCost !== null && f.level < f.maxLevel ? (
                      <button className="btn-ghost btn-sm" disabled={cmd.pending} onClick={() => cmd.run({ type: 'base.upgrade', airport: b.airport, facility: f.id })}>
                        Build {money(f.nextCost)} · {hours(f.nextHours)}
                      </button>
                    ) : (
                      <span className="text-[11px] text-ink-4">{f.level >= f.maxLevel ? (b.isHub ? 'Max level' : 'Hub required') : ''}</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>
      ))}
    </div>
  );
}
