import { useState } from 'react';
import { useCommand, useGame, useGameState, useView, type ViewData } from '../../api';
import { money, num, pct, hours } from '../../format';
import { Aircraft3D } from '../Aircraft3D';
import { AircraftArt } from '../../art/AircraftArt';
import { Photo, aircraftPhotoKey } from '../../art/Photo';
import { Card, PageHeader, Spinner, Tabs, Modal, Field, Badge, KV, NumberLine, Stat } from '../../ui';

type NewModel = ViewData['market']['newAircraft'][number];
type Used = ViewData['market']['used'][number];

const CATS = ['all', 'turboprop', 'regional', 'narrowbody', 'widebody', 'jumbo', 'freighter'] as const;

export function Market() {
  const { data } = useView('market');
  const [tab, setTab] = useState<'new' | 'used' | 'economy'>('new');
  const [cat, setCat] = useState<(typeof CATS)[number]>('all');
  const [buy, setBuy] = useState<{ kind: 'new'; m: NewModel } | { kind: 'used'; l: Used } | null>(null);
  const [view, setView] = useState<'cards' | 'table'>('cards');
  const [maker, setMaker] = useState('all');
  const [sort, setSort] = useState<'price' | 'capacity' | 'range' | 'efficiency'>('capacity');
  const [compare, setCompare] = useState<string[]>([]);
  const h = useGameState().data?.header;
  const livery = { color: h?.color ?? '#2a66ad', code: h?.code ?? '', name: h?.name ?? '' };
  if (!data) return <Spinner />;
  const makers = [...new Set(data.newAircraft.map((m) => m.manufacturer))].sort();
  const seats = (m: NewModel) => Math.max(1, m.freighter ? m.cargoKg / 100 : m.seatUnits);
  const newList = data.newAircraft
    .filter((m) => (cat === 'all' || m.category === cat) && (maker === 'all' || m.manufacturer === maker))
    .sort((a, b) => (sort === 'price' ? a.price - b.price : sort === 'range' ? b.rangeKm - a.rangeKm : sort === 'efficiency' ? a.fuelKgPerKm / seats(a) - b.fuelKgPerKm / seats(b) : Number(a.freighter) - Number(b.freighter) || seats(b) - seats(a)));
  const toggleCompare = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c.slice(-3), id]));
  const compared = compare.map((id) => data.newAircraft.find((m) => m.id === id)).filter((m): m is NewModel => !!m);
  return (
    <div className="space-y-2">
      <PageHeader title="Market" subtitle="Aircraft from manufacturers and lessors, the second-hand market, and the world economy." />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'new', label: 'New aircraft' },
          { id: 'used', label: `Used market (${data.used.length})` },
          { id: 'economy', label: 'Economy' },
        ]}
      />
      {tab !== 'economy' && (
        <div className="flex flex-wrap items-center gap-1.5">
          {CATS.map((c) => (
            <button key={c} onClick={() => setCat(c)} className={`pill cursor-pointer capitalize ${cat === c ? 'bg-accent-strong text-white' : 'bg-head text-ink-2 hover:bg-line-2'}`}>
              {c}
            </button>
          ))}
          {tab === 'new' && (
            <div className="ml-auto flex items-center gap-1.5">
              <select className="input w-auto" value={maker} onChange={(e) => setMaker(e.target.value)} aria-label="Manufacturer">
                <option value="all">All manufacturers</option>
                {makers.map((m) => (
                  <option key={m}>{m}</option>
                ))}
              </select>
              <select className="input w-auto" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label="Sort">
                <option value="capacity">Largest first</option>
                <option value="price">Cheapest first</option>
                <option value="range">Longest range first</option>
                <option value="efficiency">Most fuel-efficient per seat</option>
              </select>
              <div className="flex items-center gap-0.5 p-[3px] rounded-[7px] bg-panel border border-line">
                {(['cards', 'table'] as const).map((v) => (
                  <button key={v} onClick={() => setView(v)} className={`h-[24px] px-2.5 rounded-[5px] text-xs font-medium cursor-pointer ${view === v ? 'bg-sel text-accent' : 'text-ink-3 hover:text-ink'}`}>
                    {v === 'cards' ? 'Cards' : 'Table'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {tab === 'new' && compared.length > 0 && <Comparison models={compared} livery={livery} onRemove={toggleCompare} />}
      {tab === 'new' && view === 'cards' && (
        <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {newList.map((m) => (
            <NewAircraftCard key={m.id} m={m} livery={livery} compared={compare.includes(m.id)} onCompare={() => toggleCompare(m.id)} onBuy={() => setBuy({ kind: 'new', m })} />
          ))}
        </div>
      )}
      {tab === 'new' && view === 'table' && (
        <Card bodyClass="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Model</th>
                <th>Category</th>
                <th className="num">Capacity</th>
                <th className="num">Range</th>
                <th className="num">Fuel kg/km</th>
                <th className="num">Price</th>
                <th className="num">Op. lease /mo</th>
                <th className="num">Delivery</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {newList.map((m) => (
                  <tr key={m.id}>
                    <td>
                      <span className="font-medium">{m.name}</span> <span className="text-xs muted">{m.manufacturer}</span>
                    </td>
                    <td className="capitalize muted">{m.category}</td>
                    <td className="num">{m.freighter ? `${num(m.cargoKg / 1000)} t` : `${m.seatUnits} seats`}</td>
                    <td className="num">{num(m.rangeKm)} km</td>
                    <td className="num">{m.fuelKgPerKm.toFixed(1)}</td>
                    <td className="num">{money(m.price)}</td>
                    <td className="num">{money(m.leaseMonthly)}</td>
                    <td className="num">{hours(m.deliveryHours)}</td>
                    <td className="text-right">
                      {m.grounded ? (
                        <Badge tone="red">Grounded</Badge>
                      ) : !m.inProduction ? (
                        <Badge>Out of production</Badge>
                      ) : !m.allowed ? (
                        <Badge tone="amber">Needs {m.requires}</Badge>
                      ) : (
                        <button className="btn-primary btn-sm" onClick={() => setBuy({ kind: 'new', m })}>
                          Acquire
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      )}
      {tab === 'used' && (
        <Card bodyClass="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Model</th>
                <th className="num">Age</th>
                <th className="num">Condition</th>
                <th className="num">Flight hours</th>
                <th className="num">Asking price</th>
                <th className="num">Fair value</th>
                <th className="num">Lease /mo</th>
                <th>Seller</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.used
                .filter((l) => cat === 'all' || l.category === cat)
                .map((l) => (
                  <tr key={l.id}>
                    <td className="font-medium">{l.model}</td>
                    <td className="num">{l.ageYears.toFixed(1)} y</td>
                    <td className="num">{num(l.condition)}%</td>
                    <td className="num">{num(l.flightHours)}</td>
                    <td className="num">{money(l.price)}</td>
                    <td className={`num ${l.price < l.fairValue ? 'text-good' : 'muted'}`}>{money(l.fairValue)}</td>
                    <td className="num">{money(l.leaseMonthly)}</td>
                    <td className="muted text-xs">{l.seller}</td>
                    <td className="text-right">
                      {!l.allowed ? (
                        <Badge tone="amber">Locked</Badge>
                      ) : (
                        <button className="btn-primary btn-sm" onClick={() => setBuy({ kind: 'used', l })}>
                          Acquire
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>
      )}
      {tab === 'economy' && <EconomyPanel />}
      {buy && <AcquireModal target={buy} bases={data.bases} onClose={() => setBuy(null)} />}
    </div>
  );
}

function NewAircraftCard({ m, livery, compared, onCompare, onBuy }: { m: NewModel; livery: { color: string; code: string; name: string }; compared: boolean; onCompare: () => void; onBuy: () => void }) {
  return (
    <div className={`card overflow-hidden flex flex-col ${compared ? 'outline-2 outline-accent -outline-offset-1' : ''}`}>
      <Photo k={aircraftPhotoKey(m.name, m.category)} small className="h-[120px]">
        <div className="absolute inset-0 scrim-b" />
        <span className="absolute left-2 top-1.5 z-[1] rounded-[3px] bg-black/45 px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/90">{m.manufacturer}</span>
        <span className="absolute right-2 top-1.5 z-[1] rounded-[3px] bg-black/45 px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-[0.06em] text-white/90">{m.category}</span>
        <span className="absolute left-2 bottom-1 z-[1] text-[10px] text-white/60">{m.family ?? m.name} type photo</span>
      </Photo>
      <div className="flex items-center gap-2 border-b border-line-2 bg-head px-2 h-[44px]">
        <AircraftArt category={m.category} name={m.name} freighter={m.freighter} color={livery.color} code={livery.code} airline={livery.name} className="h-[38px] w-auto flex-1" />
        <span className="micro shrink-0">Your livery</span>
      </div>
      <div className="p-3 flex-1 flex flex-col gap-2">
        <div className="flex items-baseline justify-between gap-2">
          <div className="text-base font-semibold leading-tight">{m.name}</div>
          <div className="text-sm font-semibold tabular-nums">{money(m.price)}</div>
        </div>
        <div className="grid grid-cols-4 gap-1 text-center">
          {[
            [m.freighter ? `${num(m.cargoKg / 1000)} t` : num(m.seatUnits), m.freighter ? 'Payload' : 'Seats'],
            [`${num(m.rangeKm / 1000, 1)}k`, 'Range km'],
            [m.fuelKgPerKm.toFixed(1), 'Fuel kg/km'],
            [hours(m.deliveryHours), 'Delivery'],
          ].map(([v, k]) => (
            <div key={k} className="tile px-1 py-1">
              <div className="text-sm font-semibold tabular-nums">{v}</div>
              <div className="text-[10px] text-ink-4 leading-tight">{k}</div>
            </div>
          ))}
        </div>
        <div className="text-xs text-ink-3">
          Operating lease {money(m.leaseMonthly)}/mo · deposit {money(m.leaseDeposit)}
        </div>
        <div className="mt-auto flex items-center justify-between gap-2 pt-1">
          <label className="flex items-center gap-1.5 text-xs text-ink-2 cursor-pointer">
            <input type="checkbox" checked={compared} onChange={onCompare} /> Compare
          </label>
          {m.grounded ? (
            <Badge tone="red">Grounded</Badge>
          ) : !m.inProduction ? (
            <Badge>Out of production</Badge>
          ) : !m.allowed ? (
            <Badge tone="amber">Needs {m.requires}</Badge>
          ) : (
            <button className="btn-primary btn-sm" onClick={onBuy}>
              Acquire
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Side-by-side comparison of up to four models. Bars are relative to the best value in the set. */
function Comparison({ models, livery, onRemove }: { models: NewModel[]; livery: { color: string; code: string; name: string }; onRemove: (id: string) => void }) {
  const rows: { label: string; value: (m: NewModel) => number; fmt: (v: number) => string; better: 'high' | 'low' }[] = [
    { label: 'Capacity', value: (m) => (m.freighter ? m.cargoKg / 1000 : m.seatUnits), fmt: (v) => num(v), better: 'high' },
    { label: 'Range (km)', value: (m) => m.rangeKm, fmt: (v) => num(v), better: 'high' },
    { label: 'Cruise speed (km/h)', value: (m) => m.speedKmh, fmt: (v) => num(v), better: 'high' },
    { label: 'Fuel burn (kg/km)', value: (m) => m.fuelKgPerKm, fmt: (v) => v.toFixed(1), better: 'low' },
    { label: 'Fuel per seat (g/km)', value: (m) => (m.fuelKgPerKm * 1000) / Math.max(1, m.freighter ? m.cargoKg / 100 : m.seatUnits), fmt: (v) => num(v), better: 'low' },
    { label: 'List price', value: (m) => m.price, fmt: (v) => money(v), better: 'low' },
    { label: 'Price per seat', value: (m) => m.price / Math.max(1, m.freighter ? m.cargoKg / 100 : m.seatUnits), fmt: (v) => money(v), better: 'low' },
    { label: 'Operating lease / month', value: (m) => m.leaseMonthly, fmt: (v) => money(v), better: 'low' },
    { label: 'Delivery', value: (m) => m.deliveryHours, fmt: (v) => hours(v), better: 'low' },
  ];
  return (
    <Card title={`Comparing ${models.length} aircraft`} bodyClass="overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr>
            <th className="w-[180px]" />
            {models.map((m) => (
              <th key={m.id} className="normal-case tracking-normal">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm text-ink font-semibold">{m.name}</span>
                  <button className="text-ink-4 hover:text-ink cursor-pointer text-xs" onClick={() => onRemove(m.id)} aria-label={`Remove ${m.name}`}>
                    Remove
                  </button>
                </div>
                <AircraftArt category={m.category} name={m.name} freighter={m.freighter} color={livery.color} code={livery.code} airline={livery.name} className="w-full h-[54px] mt-1" />
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const vals = models.map(r.value);
            const best = r.better === 'high' ? Math.max(...vals) : Math.min(...vals);
            const max = Math.max(...vals, 1e-9);
            return (
              <tr key={r.label}>
                <td className="text-ink-3">{r.label}</td>
                {models.map((m, i) => (
                  <td key={m.id}>
                    <div className={`tabular-nums text-sm ${vals[i] === best && models.length > 1 ? 'font-semibold text-good' : ''}`}>{r.fmt(vals[i])}</div>
                    <div className="h-[4px] mt-1 rounded-full bg-head overflow-hidden">
                      <div className="h-full bg-accent/70" style={{ width: `${(vals[i] / max) * 100}%` }} />
                    </div>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="text-xs text-ink-4 mt-2">Green marks the best value in each row. Freighters are compared per 100 kg of payload.</p>
    </Card>
  );
}

function AcquireModal({ target, bases, onClose }: { target: { kind: 'new'; m: NewModel } | { kind: 'used'; l: Used }; bases: string[]; onClose: () => void }) {
  const cmd = useCommand();
  const fin = useView('finance');
  const livery = useGameState().data?.header.color ?? '#2160c4';
  const isNew = target.kind === 'new';
  const freighter = isNew ? target.m.freighter : target.l.category === 'freighter';
  const [mode, setMode] = useState<'cash' | 'loan' | 'lease' | 'financeLease'>('lease');
  const [base, setBase] = useState(bases[0] ?? '');
  const [preset, setPreset] = useState('economy');
  const [down, setDown] = useState(20);
  const [term, setTerm] = useState(isNew ? 96 : 60);
  const price = isNew ? target.m.price : target.l.price;
  const leaseMonthly = isNew ? target.m.leaseMonthly : target.l.leaseMonthly;
  const deposit = isNew ? target.m.leaseDeposit : target.l.leaseDeposit;
  const submit = async () => {
    const common = { base, ...(freighter ? {} : { preset: preset as 'economy' }) };
    let res;
    if (isNew) {
      if (mode === 'lease' || mode === 'financeLease') res = await cmd.run({ type: 'fleet.lease', modelId: target.m.id, leaseType: mode === 'lease' ? 'operating' : 'finance', termMonths: term, ...common });
      else res = await cmd.run({ type: 'fleet.buyNew', modelId: target.m.id, financing: mode, downPaymentPct: down / 100, loanTermMonths: term, ...common });
    } else {
      res = await cmd.run({ type: 'fleet.buyUsed', listingId: target.l.id, financing: mode === 'financeLease' ? 'lease' : mode, downPaymentPct: down / 100, loanTermMonths: term, leaseTermMonths: term, ...common });
    }
    if (res.ok) onClose();
  };
  const options: [typeof mode, string][] = isNew
    ? [
        ['lease', 'Operating lease'],
        ['financeLease', 'Finance lease'],
        ['loan', 'Buy with loan'],
        ['cash', 'Buy with cash'],
      ]
    : [
        ['lease', 'Operating lease'],
        ['loan', 'Buy with loan'],
        ['cash', 'Buy with cash'],
      ];
  return (
    <Modal title={`Acquire ${isNew ? target.m.name : `${target.l.model} (${target.l.ageYears.toFixed(1)} yrs)`}`} onClose={onClose}>
      <div className="space-y-2">
        <Aircraft3D
          color={livery}
          shape={isNew ? { category: target.m.category, freighter: target.m.freighter, size: target.m.freighter ? target.m.cargoKg / 1000 : target.m.seatUnits, name: target.m.name } : { category: target.l.category, freighter: target.l.category === 'freighter', size: target.l.category === 'freighter' ? target.l.cargoKg / 1000 : target.l.seatUnits, name: target.l.model }}
        />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
          {options.map(([id, label]) => (
            <button key={id} onClick={() => setMode(id)} className={`opt text-center text-xs font-medium ${mode === id ? 'opt-on text-accent' : 'text-ink-2'}`}>
              {label}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Home base">
            <select className="input" value={base} onChange={(e) => setBase(e.target.value)}>
              {bases.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </Field>
          {!freighter && (
            <Field label="Cabin configuration">
              <select className="input" value={preset} onChange={(e) => setPreset(e.target.value)}>
                <option value="high_density">High density</option>
                <option value="economy">Economy</option>
                <option value="balanced">Balanced</option>
                <option value="business">Business heavy</option>
                <option value="premium">Premium</option>
              </select>
            </Field>
          )}
          <Field label={mode === 'cash' ? 'Term (n/a)' : 'Term (months)'}>
            <input className="input" type="number" min={6} max={240} disabled={mode === 'cash'} value={term} onChange={(e) => setTerm(Number(e.target.value))} />
          </Field>
          {mode === 'loan' && (
            <Field label="Down payment %">
              <input className="input" type="number" min={0} max={100} value={down} onChange={(e) => setDown(Number(e.target.value))} />
            </Field>
          )}
        </div>
        <div className="bg-field border border-line p-2">
          {mode === 'cash' && <KV k="Pay now" v={money(price)} />}
          {mode === 'loan' && (
            <>
              <KV k="Down payment now" v={money((price * down) / 100)} />
              <KV k="Loan amount" v={money((price * (100 - down)) / 100)} />
              <KV k="Credit rating" v={fin.data?.creditRating ?? '-'} />
              <KV k="Indicative rate" v={fin.data ? pct(fin.data.loanOffer.rates.find((r) => r.termMonths >= term)?.annualRate ?? fin.data.loanOffer.rates[3].annualRate, 2) : '-'} />
            </>
          )}
          {mode === 'lease' && (
            <>
              <KV k="Monthly lease" v={money(leaseMonthly)} />
              <KV k="Security deposit" v={money(deposit)} />
              <KV k="Early return" v="Penalty on remaining payments" />
            </>
          )}
          {mode === 'financeLease' && (
            <>
              <KV k="Monthly payment" v={isNew ? money(target.m.financeLeaseMonthly) : '-'} />
              <KV k="Ownership" v="Transfers at end of term" />
            </>
          )}
          {isNew && <KV k="Delivery" v={`${mode === 'lease' || mode === 'financeLease' ? hours(target.m.leaseDeliveryHours) : hours(target.m.deliveryHours)}`} />}
          <KV k="Your cash" v={fin.data ? money(fin.data.cash) : '-'} />
        </div>
        <div className="flex justify-end gap-2">
          <button className="btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" disabled={cmd.pending || !base} onClick={submit}>
            Confirm
          </button>
        </div>
      </div>
    </Modal>
  );
}

function EconomyPanel() {
  const { goto } = useGame();
  const s = useGameState().data;
  if (!s) return <Spinner />;
  const e = s.economy;
  const hist = e.history.map((h) => ({ label: h.label, fuel: h.fuel * h.inflation * 1000, cycle: h.cycle * 100, baseRate: h.baseRate * 100 }));
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Stat label="Jet fuel" value={`$${num(e.fuelPrice * 1000)}/t`} />
        <Stat label="Business cycle" value={<span className="capitalize">{e.phase}</span>} sub={`Demand index ${e.cycleIndex.toFixed(2)}`} />
        <Stat label="Base rate" value={pct(e.baseRate, 2)} />
        <Stat label="Inflation" value={pct(e.inflationRate, 1)} sub={`Price level ${e.inflationIndex.toFixed(3)}`} />
        <Stat label="Carbon price (EU)" value={`$${num(e.carbonPrice.EU)}/t CO2`} sub={`${Object.values(e.carbonPrice).filter((v) => v > 0).length} regions price carbon`} />
        <Stat label="Lease market" value={e.leaseMarket.toFixed(2)} sub={`Maintenance index ${e.maintenanceCostIndex.toFixed(2)}`} />
      </div>
      <div className="grid gap-2 xl:grid-cols-2">
        <Card title="Fuel price ($/tonne)">{hist.length > 1 ? <NumberLine data={hist} series={[{ key: 'fuel', label: 'Fuel', color: '#b07d12' }]} /> : <div className="text-sm muted">History builds over time.</div>}</Card>
        <Card title="Demand cycle & base rate">
          {hist.length > 1 ? (
            <NumberLine
              data={hist}
              legend
              series={[
                { key: 'cycle', label: 'Demand index ×100', color: '#2c5d93' },
                { key: 'baseRate', label: 'Base rate %', color: '#a33b6b' },
              ]}
            />
          ) : (
            <div className="text-sm muted">History builds over time.</div>
          )}
        </Card>
      </div>
      <Card title="Active world events" actions={<button className="btn-ghost btn-sm" onClick={() => goto('news')}>News</button>}>
        {e.events.length === 0 ? (
          <div className="text-sm text-ink-3">No major events right now.</div>
        ) : (
          <ul className="divide-y divide-line-2">
            {e.events.map((ev) => (
              <li key={ev.id} className="py-2 text-sm flex justify-between gap-2">
                <span>{ev.headline}</span>
                <span className="muted text-xs whitespace-nowrap">until {ev.ends}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card title="Regions: demand, exchange rate, carbon price">
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-x-6 text-sm">
          {Object.entries(e.regionDemand).map(([r, v]) => (
            <KV key={r} k={r} v={`${(v * 100).toFixed(0)}% · FX ${e.fx[r as keyof typeof e.fx].toFixed(2)} · CO2 $${e.carbonPrice[r as keyof typeof e.carbonPrice]}`} />
          ))}
        </div>
      </Card>
    </div>
  );
}
