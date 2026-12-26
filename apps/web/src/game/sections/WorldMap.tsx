import { useState } from 'react';
import { useGame, useView } from '../../api';
import { money, num, pct } from '../../format';
import { Card, PageHeader, Spinner, KV, Badge } from '../../ui';
import { MapCanvas } from '../MapCanvas';
import { Globe3D } from '../Globe3D';

export function WorldMap() {
  const { goto } = useGame();
  const airports = useView('airports');
  const map = useView('map');
  const [selected, setSelected] = useState<string | null>(null);
  const [competitors, setCompetitors] = useState(true);
  const [allAirports, setAllAirports] = useState(true);
  const [mode, setMode] = useState<'2d' | '3d'>(() => (localStorage.getItem('ae.mapMode') === '3d' ? '3d' : '2d'));
  const pickMode = (m: '2d' | '3d') => {
    setMode(m);
    localStorage.setItem('ae.mapMode', m);
  };
  const detail = useView('airport', selected ?? undefined, !!selected);
  if (!airports.data) return <Spinner />;
  const m = map.data;
  const ownFlights = m?.flights.filter((f) => f.own).length ?? 0;
  const a = detail.data;
  return (
    <div className="space-y-2">
      <PageHeader
        title="World Map"
        subtitle={`${ownFlights} of your aircraft airborne · ${m?.flights.length ?? 0} flights worldwide`}
        actions={
          <>
            <div className="flex items-center gap-0.5 p-[3px] rounded-[7px] bg-panel border border-line">
              {(['2d', '3d'] as const).map((m) => (
                <button key={m} onClick={() => pickMode(m)} className={`h-[24px] px-2.5 rounded-[5px] text-xs font-medium cursor-pointer ${mode === m ? 'bg-sel text-accent' : 'text-ink-3 hover:text-ink'}`}>
                  {m === '2d' ? 'Flat map' : 'Globe'}
                </button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-sm text-ink-2">
              <input type="checkbox" checked={competitors} onChange={(e) => setCompetitors(e.target.checked)} /> Competitors
            </label>
            <label className="flex items-center gap-2 text-sm text-ink-2">
              <input type="checkbox" checked={allAirports} onChange={(e) => setAllAirports(e.target.checked)} /> All airports
            </label>
          </>
        }
      />
      <div className="grid gap-2 xl:grid-cols-[1fr_340px]">
        {mode === '2d' ? (
          <MapCanvas airports={airports.data} map={m} showCompetitors={competitors} showAllAirports={allAirports} selected={selected} onSelect={setSelected} height="h-[calc(100vh-190px)] min-h-[420px]" />
        ) : (
          <Globe3D airports={airports.data} map={m} showCompetitors={competitors} showAllAirports={allAirports} selected={selected} onSelect={setSelected} focus={m?.bases.find((b) => b.own)?.airport} height="h-[calc(100vh-190px)] min-h-[420px]" />
        )}
        <Card title={a ? `${a.code} · ${a.city}` : 'Airport'}>
          {!selected ? (
            <div className="text-sm text-ink-3 space-y-2">
              <p>Click an airport to inspect it. Scroll to zoom, drag to {mode === '2d' ? 'pan' : 'rotate the globe'}.</p>
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-accent" /> Your bases
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#6f9cc9]" /> Airports you serve
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-[#e0a526]" /> Your flights in the air
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-[2px] w-4 bg-bad" /> Your loss-making routes
                </div>
              </div>
            </div>
          ) : !a ? (
            <Spinner />
          ) : (
            <div className="space-y-2">
              <div className="text-sm text-ink-2">{a.name}</div>
              <div className="flex flex-wrap gap-1.5">
                <Badge tone="blue">Size {a.size}</Badge>
                {a.isBase && <Badge tone="green">Your base</Badge>}
                {!a.open && <Badge tone="red">Closed</Badge>}
                {a.closed && <Badge tone="amber">Weather closure</Badge>}
                {a.strike && <Badge tone="amber">Strike</Badge>}
              </div>
              <div>
                <KV k="Country" v={a.countryName} />
                <KV k="Catchment" v={`${num(a.pop, 1)}M people`} />
                <KV k="Runway" v={`${num(a.runwayM)} m`} />
                <KV k="Slot utilization" v={pct(a.slotUtilization)} />
                <KV k="Passenger fee" v={money(a.paxFee * 100)} />
                <KV k="Your routes / others" v={`${a.ownRoutes} / ${a.competitorRoutes}`} />
              </div>
              <div>
                <div className="label">Top unserved demand</div>
                {a.opportunities.slice(0, 6).map((o) => (
                  <div key={o.code} className="flex justify-between text-sm py-0.5">
                    <span>
                      {o.code} <span className="muted">{o.city}</span>
                    </span>
                    <span className="tabular-nums muted">{num(o.dailyDemand)}/day</span>
                  </div>
                ))}
              </div>
              <div className="flex gap-2">
                <button className="btn-ghost btn-sm flex-1" onClick={() => goto('airports', a.code)}>
                  Details
                </button>
                <button className="btn-primary btn-sm flex-1" onClick={() => goto('routes', `new:${a.code}`)}>
                  Plan route here
                </button>
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
