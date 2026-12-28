/**
 * Flight release: the dispatch plan of one flight (flight level, winds,
 * alternate, fuel, weights against limits, ETOPS), its phase timeline,
 * turnaround tasks and money. Before release the plan is a live preview and
 * can be edited; after release it is the plan the flight operated on.
 */
import { useEffect, useState } from 'react';
import { useCommand, useView, type ViewData } from '../api';
import { money, num } from '../format';
import { Modal, Spinner } from '../ui';

type Detail = ViewData['flight'];
type Release = NonNullable<Detail['release']>;

const hhmm = (ms: number | null | undefined) => (ms == null ? '--:--' : new Date(ms).toISOString().slice(11, 16));
const kg = (v: number) => `${num(Math.round(v))} kg`;
const t = (v: number) => `${(v / 1000).toFixed(1)} t`;

function Row({ k, v, tone }: { k: string; v: React.ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-[3px] border-b border-line-2 last:border-b-0 text-[12px]">
      <span className="text-ink-3">{k}</span>
      <span className={`font-mono tabular-nums text-right ${tone ?? 'text-ink'}`}>{v}</span>
    </div>
  );
}

function Box({ title, right, children, className = '' }: { title: string; right?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section className={`border border-line bg-field ${className}`}>
      <header className="flex items-center justify-between h-[28px] px-2.5 border-b border-line-2">
        <span className="micro">{title}</span>
        {right}
      </header>
      <div className="p-2.5">{children}</div>
    </section>
  );
}

/** A weight against its limit: bar, value and limit, red when over. */
function Limit({ label, value, limit, structural, note }: { label: string; value: number; limit: number; structural?: number; note?: string }) {
  const f = Math.min(1, value / limit);
  const over = value > limit;
  const tone = over ? 'bg-bad' : f > 0.97 ? 'bg-warn' : 'bg-good';
  return (
    <div className="mb-2 last:mb-0">
      <div className="flex justify-between text-[11.5px] mb-1">
        <span className="text-ink-2 font-semibold">{label}</span>
        <span className="font-mono tabular-nums">
          <span className={over ? 'text-bad' : 'text-ink'}>{t(value)}</span>
          <span className="text-ink-4"> / {t(limit)}</span>
        </span>
      </div>
      <div className="h-[6px] bg-line-2 overflow-hidden">
        <div className={`h-full ${tone}`} style={{ width: `${f * 100}%` }} />
      </div>
      {(note || (structural && structural > limit)) && <div className="text-[10.5px] text-ink-4 mt-0.5">{note ?? `Structural ${t(structural!)}; reduced by runway and temperature`}</div>}
    </div>
  );
}

function PhaseStrip({ d }: { d: Detail }) {
  return (
    <div className="grid grid-cols-10 gap-px bg-line-2 border border-line">
      {d.phases.map((p) => (
        <div key={p.key} className={`px-1.5 py-1.5 ${p.state === 'current' ? 'bg-sel' : 'bg-field'}`}>
          <div className={`text-[10px] uppercase tracking-[0.06em] font-semibold truncate ${p.state === 'done' ? 'text-good' : p.state === 'current' ? 'text-accent' : 'text-ink-4'}`}>{p.label}</div>
          <div className={`font-mono text-[12px] tabular-nums ${p.actual ? 'text-ink' : 'text-ink-4'}`}>
            {p.key === 'scheduled' ? hhmm(d.std) : hhmm(p.at)}
            {!p.actual && p.key !== 'scheduled' && p.at != null && <span className="text-[9.5px] ml-0.5">est</span>}
          </div>
        </div>
      ))}
    </div>
  );
}

function FuelTable({ r }: { r: Release }) {
  const rows: [string, number, string][] = [
    ['Taxi', r.fuel.taxi, `${r.taxiOutMin} min taxi out`],
    ['Trip', r.fuel.trip, `${r.airMin} min airborne`],
    ['Contingency', r.fuel.contingency, '5% of trip, min 5 min hold'],
    ['Alternate', r.fuel.alternate, r.alternate ? `to ${r.alternate} (${num(r.alternateKm)} km)` : 'no alternate'],
    ['Final reserve', r.fuel.finalReserve, r.isolated ? 'isolated aerodrome: 2 h cruise' : '30 min hold at 1,500 ft'],
    ['Extra', r.fuel.extra, 'policy, weather, manual'],
  ];
  return (
    <div>
      {rows.map(([k, v, note]) => (
        <div key={k} className="grid grid-cols-[92px_80px_minmax(0,1fr)] items-baseline gap-2 py-[3px] border-b border-line-2 text-[12px]">
          <span className="text-ink-3">{k}</span>
          <span className="font-mono tabular-nums text-right text-ink">{num(v)}</span>
          <span className="text-[10.5px] text-ink-4 truncate">{note}</span>
        </div>
      ))}
      <div className="grid grid-cols-[92px_80px_minmax(0,1fr)] items-baseline gap-2 pt-1.5 text-[12px]">
        <span className="font-semibold text-ink">Block fuel</span>
        <span className="font-mono tabular-nums text-right font-semibold text-ink">{num(r.fuel.block)}</span>
        <span className="text-[10.5px] text-ink-4">kg · burn {num(r.fuel.burn)} kg</span>
      </div>
      <div className="mt-2">
        <Limit label="Tanks" value={r.fuel.block} limit={r.weights.fuelCapacity} note={`Usable capacity ${kg(r.weights.fuelCapacity)}`} />
      </div>
    </div>
  );
}

function Weights({ r, d }: { r: Release; d: Detail }) {
  const w = r.weights;
  const offPax = r.offload.pax.F + r.offload.pax.J + r.offload.pax.Y;
  return (
    <div>
      <Limit label="Zero-fuel weight" value={w.zfw} limit={w.mzfw} note="Limit: MZFW" />
      <Limit label="Take-off weight" value={w.tow} limit={w.rtow} structural={w.mtow} note={w.rtow < w.mtow ? undefined : 'Limit: MTOW'} />
      <Limit label="Landing weight" value={w.lw} limit={w.rlw} structural={w.mlw} note={w.rlw < w.mlw ? undefined : 'Limit: MLW'} />
      <div className="mt-2 pt-1.5 border-t border-line-2">
        <Row k="Operating empty weight" v={t(w.oew)} />
        <Row k={`Passengers (${d.rules.paxMassKg} kg std)`} v={kg(w.paxKg)} />
        <Row k={`Bags (${d.rules.bagMassKg} kg std)`} v={kg(w.bagKg)} />
        <Row k="Cargo and mail" v={kg(w.cargoKg)} />
        <Row k="Payload" v={kg(w.payload)} />
        {w.limiting && <Row k="Limiting factor" v={w.limiting} tone="text-warn" />}
        {(offPax > 0 || r.offload.cargoKg > 0) && <Row k="Offloaded" v={`${offPax} pax · ${kg(r.offload.cargoKg)}`} tone="text-bad" />}
      </div>
    </div>
  );
}

function Wx({ code, w }: { code: string; w: Release['depWx'] }) {
  const tone = w.category === 'VMC' ? 'text-good' : w.category === 'MVMC' ? 'text-ink-2' : w.category === 'IMC' ? 'text-warn' : 'text-bad';
  return (
    <div className="py-[3px] border-b border-line-2 last:border-b-0">
      <div className="flex justify-between text-[12px]">
        <span className="font-mono font-semibold text-ink">{code}</span>
        <span className={`font-mono text-[11px] ${tone}`}>{w.category}</span>
      </div>
      <div className="font-mono text-[11px] text-ink-3">{w.summary}</div>
    </div>
  );
}

function DispatchEditor({ d, r }: { d: Detail; r: Release }) {
  const cmd = useCommand();
  const [ci, setCi] = useState<number>(d.dispatch.costIndex ?? r.costIndex);
  const [fl, setFl] = useState<string>(d.dispatch.cruiseFL ? String(d.dispatch.cruiseFL) : '');
  const [extra, setExtra] = useState<string>(String(d.dispatch.extraFuelKg ?? 0));
  const east = r.track < 180;
  const levels: number[] = [];
  for (let k = Math.floor(d.maxFL / 10); k >= 10; k--) if ((k % 2 === 1) === east) levels.push(k * 10);
  const apply = () =>
    cmd.run({ type: 'flight.dispatch', flightId: d.id, costIndex: ci, cruiseFL: fl ? Number(fl) : null, extraFuelKg: Math.max(0, Number(extra) || 0) });
  return (
    <div className="mt-2 pt-2 border-t border-line-2 space-y-2">
      <div className="micro">Edit before release ({hhmm(d.phases.find((p) => p.key === 'released')?.at)} UTC)</div>
      <label className="block text-[11.5px] text-ink-3">
        Cost index <span className="font-mono text-ink">{ci}</span>
        <input type="range" min={0} max={100} value={ci} onChange={(e) => setCi(Number(e.target.value))} className="w-full" />
        <span className="flex justify-between text-[10px] text-ink-4">
          <span>0 · slower, less fuel</span>
          <span>100 · faster, more fuel</span>
        </span>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="text-[11.5px] text-ink-3">
          Cruise level
          <select className="input mt-0.5" value={fl} onChange={(e) => setFl(e.target.value)}>
            <option value="">Optimum (FL{r.optimumFL})</option>
            {levels.map((l) => (
              <option key={l} value={l}>
                FL{l}
              </option>
            ))}
          </select>
        </label>
        <label className="text-[11.5px] text-ink-3">
          Extra fuel (kg)
          <input className="input mt-0.5" inputMode="numeric" value={extra} onChange={(e) => setExtra(e.target.value.replace(/[^0-9]/g, ''))} />
        </label>
      </div>
      <button className="btn btn-primary btn-sm w-full" disabled={cmd.pending} onClick={apply}>
        Update flight plan
      </button>
    </div>
  );
}

function Turnaround({ tasks, ready }: { tasks: NonNullable<Detail['turn']>; ready: number | null }) {
  if (!tasks.length) return <div className="text-xs text-ink-3">No turnaround planned yet.</div>;
  const t0 = Math.min(...tasks.map((x) => x.start));
  const t1 = Math.max(...tasks.map((x) => x.end));
  const span = Math.max(1, t1 - t0);
  const label = (k: string) => tasks.find((x) => x.key === k)?.label ?? k;
  return (
    <div>
      {tasks.map((x) => (
        <div key={x.key} className="grid grid-cols-[150px_minmax(0,1fr)_92px] items-center gap-2 h-[22px] text-[11.5px]">
          <span className="text-ink-2 truncate" title={x.after.length ? `After: ${x.after.map(label).join(', ')}` : 'Starts on arrival'}>
            {x.label}
          </span>
          <div className="relative h-[12px] bg-line-2">
            <div className={`absolute top-0 bottom-0 ${x.key === 'board' ? 'bg-accent' : x.key === 'deice' ? 'bg-flight' : 'bg-ink-4'}`} style={{ left: `${((x.start - t0) / span) * 100}%`, width: `${Math.max(1, ((x.end - x.start) / span) * 100)}%` }} />
          </div>
          <span className="font-mono tabular-nums text-ink-3 text-right">
            {hhmm(x.start)}-{hhmm(x.end)}
          </span>
        </div>
      ))}
      <div className="mt-1 text-[11px] text-ink-3">
        Ready for pushback <span className="font-mono text-ink">{hhmm(ready ?? t1)}</span> UTC · bars follow task dependencies (hover a task)
      </div>
    </div>
  );
}

const COST_LABEL: Record<string, string> = { fuel: 'Fuel', carbon: 'Carbon', airportFees: 'Airport fees', navigation: 'Navigation', handling: 'Handling', catering: 'Catering', maintenance: 'Maintenance', distribution: 'Distribution' };

function Money({ m }: { m: NonNullable<Detail['money']> }) {
  return (
    <div>
      <Row k="Revenue" v={money(m.revenue)} tone="text-good" />
      {Object.entries(m.costs).map(([k, v]) => (
        <Row key={k} k={COST_LABEL[k] ?? k} v={money(-v)} tone="text-ink-2" />
      ))}
      <div className="flex justify-between pt-1.5 text-[12.5px] font-semibold">
        <span className="text-ink">{m.final ? 'Flight result' : 'Expected result'}</span>
        <span className={`font-mono tabular-nums ${m.profit >= 0 ? 'text-good' : 'text-bad'}`}>{money(m.profit)}</span>
      </div>
    </div>
  );
}

export function FlightReleaseDialog({ flightId, onClose }: { flightId: string; onClose: () => void }) {
  const { data: d, error } = useView('flight', flightId);
  return (
    <Modal wide="x" title={d ? `${d.flightNo} · ${d.from}-${d.to} · flight release` : 'Flight release'} onClose={onClose}>
      {error ? <div className="text-sm text-bad">{(error as Error).message}</div> : !d ? <Spinner /> : <Body d={d} />}
    </Modal>
  );
}

function Body({ d }: { d: Detail }) {
  const r = d.release;
  const late = d.etd - d.std > d.rules.lateMin * 60_000;
  const status =
    d.phase === 'cancelled'
      ? { text: 'CANCELLED', cls: 'border-bad-line bg-bad-bg text-bad', sub: d.cancelReason ?? '' }
      : r && !r.legal
        ? { text: d.editable ? 'WOULD NOT BE RELEASED' : 'NOT RELEASED', cls: 'border-bad-line bg-bad-bg text-bad', sub: '' }
        : d.editable
          ? { text: 'PREVIEW', cls: 'border-line-3 bg-head text-ink-2', sub: `Dispatch releases the flight at ${hhmm(d.phases.find((p) => p.key === 'released')?.at)} UTC` }
          : { text: 'RELEASED', cls: 'border-good-line bg-good-bg text-good', sub: `Released ${hhmm(d.phases.find((p) => p.key === 'released')?.at)} UTC` };
  return (
    <div className="space-y-2.5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[13px] text-ink-2">
            {d.fromCity} <span className="font-mono text-ink-4">{d.from}</span> to {d.toCity} <span className="font-mono text-ink-4">{d.to}</span> · {num(d.distanceKm)} km
          </div>
          <div className="text-[12px] text-ink-3">
            {d.registration} · {d.model} · aircraft {d.aircraftAt === 'in flight' ? 'in flight' : `at ${d.aircraftAt}`} · {d.phaseLabel}
          </div>
        </div>
        <div className="grid grid-cols-4 gap-px bg-line-2 border border-line text-center">
          {[
            ['STD', d.std, false],
            ['ETD', d.etd, late],
            ['STA', d.sta, false],
            ['ETA', d.eta, d.eta - d.sta > d.rules.lateMin * 60_000],
          ].map(([k, v, warn]) => (
            <div key={k as string} className="bg-field px-3 py-1">
              <div className="micro">{k as string}</div>
              <div className={`font-mono text-[14px] tabular-nums ${warn ? 'text-warn' : 'text-ink'}`}>{hhmm(v as number)}</div>
            </div>
          ))}
        </div>
      </div>
      <PhaseStrip d={d} />
      {/* Release status */}
      <div className={`border px-3 py-2 ${status.cls}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-mono font-semibold tracking-[0.08em] text-[13px]">{status.text}</span>
          <span className="text-[11.5px]">{status.sub}</span>
        </div>
        {(d.blocks.length > 0 || (r && r.blocks.length > 0)) && (
          <ul className="mt-1 list-disc pl-4 text-[12px] text-ink">
            {(d.blocks.length ? d.blocks : r!.blocks).map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        )}
        {r && r.warnings.length > 0 && (
          <ul className="mt-1 list-disc pl-4 text-[11.5px] text-warn">
            {r.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        {d.issue && (
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11.5px] text-warn">
            <span>
              Operations decision open: {d.issue.title}. {d.issue.waiting === 'player' ? `Your call until ${hhmm(d.issue.decideBy)} UTC.` : `Staff decide by ${hhmm(d.issue.decideBy)} UTC.`}
            </span>
            <a className="btn-ghost btn-sm" href="#/opscontrol">
              Operations control
            </a>
          </div>
        )}
        {d.hold && d.hold.until > d.std && (
          <div className="mt-1 text-[11.5px] text-ink-2">
            Held until {hhmm(d.hold.until)} UTC: {d.hold.label}
            {d.hold.code ? ` (IATA ${d.hold.code})` : ''}.
          </div>
        )}
        {d.diverted && <div className="mt-1 text-[11.5px] text-warn">Operating to {d.diverted} instead of {d.to}.</div>}
        {d.delayCauses.length > 0 && (
          <div className="mt-1 text-[11.5px] text-ink-2">
            Delay: {d.delayCauses.map((c) => `${c.label} (IATA ${c.code}) ${c.min} min`).join(' · ')}
          </div>
        )}
      </div>
      {r && (
        <div className="grid gap-2.5 lg:grid-cols-3">
          <Box title="Dispatch" right={<span className="text-[10.5px] text-ink-4">simplified weather model</span>}>
            <Row k="Cruise level" v={`FL${r.cruiseFL}${r.cruiseFL !== r.optimumFL ? ` (opt FL${r.optimumFL})` : ' (optimum)'}`} />
            <Row k="Cost index" v={r.costIndex} />
            <Row k="Initial track" v={`${String(r.track).padStart(3, '0')}° ${r.track < 180 ? 'east' : 'west'}bound`} />
            <Row k="Wind component" v={`${r.windKt >= 0 ? 'tail' : 'head'} ${Math.abs(r.windKt)} kt`} tone={r.windKt < -30 ? 'text-warn' : undefined} />
            <Row k="TAS / ground speed" v={`${r.tasKt} / ${r.gsKt} kt`} />
            <Row k="Block (plan / schedule)" v={`${r.blockMin} / ${d.blockMin} min`} tone={r.blockMin > d.blockMin + 15 ? 'text-warn' : undefined} />
            <Row k="Alternate" v={r.alternate ? `${r.alternate} · ${num(r.alternateKm)} km` : 'none (isolated)'} />
            <Row k="ETOPS" v={r.etops.needed ? `${r.etops.requiredMin} min needed / ${r.etops.approvedMin || 'not'} approved` : `not required (${r.etops.requiredMin} min)`} tone={r.etops.needed && r.etops.approvedMin < r.etops.requiredMin ? 'text-bad' : undefined} />
            <div className="mt-1.5">
              <Wx code={d.from} w={r.depWx} />
              <Wx code={d.to} w={r.arrWx} />
            </div>
            {d.editable && <DispatchEditor d={d} r={r} />}
          </Box>
          <Box title="Fuel plan (kg)">
            <FuelTable r={r} />
          </Box>
          <Box title="Weight and balance" right={<span className="text-[10.5px] text-ink-4">{d.perfSource === 'p' ? 'public type figures, rounded' : 'estimated type figures'}</span>}>
            <Weights r={r} d={d} />
          </Box>
        </div>
      )}
      <div className="grid gap-2.5 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="space-y-2.5">
          <Box title="Turnaround before departure">{d.turn ? <Turnaround tasks={d.turn} ready={null} /> : <div className="text-xs text-ink-3">Planned when the aircraft is at {d.from} after release.</div>}</Box>
          <Box title="Flight crew and aircraft restrictions" right={<span className="text-[10.5px] text-ink-4">EASA ORO.FTL limits</span>}>
            {d.crew.pairs.length === 0 ? (
              <div className="text-xs text-ink-3">Crew control assigns a legal crew when the turnaround is planned.</div>
            ) : (
              <>
                <Row k="Pilots" v={`${d.crew.pilots ?? d.crew.pairs.length * 2}${(d.crew.pilots ?? 2) > 2 ? ' (augmented crew)' : ''}`} />
                {d.crew.pairs.map((p) => (
                  <Row key={p.id} k={`Pair ${p.id} · ${p.rating} · ${p.base}`} v={`duty from ${hhmm(p.dutyStart)} UTC, sector ${p.sectors}${p.discretionMin ? `, discretion +${p.discretionMin} min` : ''}`} tone={p.discretionMin ? 'text-warn' : undefined} />
                ))}
              </>
            )}
            {d.restrictions.length > 0 ? (
              <ul className="mt-1.5 list-disc pl-4 text-[11.5px] text-warn">
                {d.restrictions.map((x) => (
                  <li key={x}>{x}</li>
                ))}
              </ul>
            ) : (
              <div className="mt-1.5 text-[11.5px] text-ink-4">No deferred defects (MEL items) on this aircraft.</div>
            )}
          </Box>
        </div>
        <Box title={d.money?.final ? 'Flight economics' : 'Flight economics (estimate)'} right={<span className="text-[10.5px] text-ink-4 tabular-nums">{d.load.pax} / {d.load.seats} pax · {kg(d.load.cargoKg)}</span>}>
          {d.money ? <Money m={d.money} /> : <div className="text-xs text-ink-3">No figures.</div>}
        </Box>
      </div>
      {d.perfNote && <div className="text-[11px] text-ink-4">Aircraft data note: {d.perfNote}.</div>}
    </div>
  );
}

// One dialog for the whole game: any board, list or map inspector can open it.
const listeners = new Set<(id: string | null) => void>();
export function openFlightRelease(id: string): void {
  for (const l of listeners) l(id);
}

export function FlightReleaseHost() {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    listeners.add(setId);
    return () => {
      listeners.delete(setId);
    };
  }, []);
  return id ? <FlightReleaseDialog flightId={id} onClose={() => setId(null)} /> : null;
}
