import { useEffect, useMemo, useState } from 'react';
import { useCommand, useView, type ViewData } from '../../api';
import { money, num, pct } from '../../format';
import { Badge, Bar2, Card, ConfirmButton, Empty, KV, PageHeader, Spinner, Stat, Donut, NumberLine, SectionLabel, C } from '../../ui';

type Data = ViewData['commercial'];
type Product = Data['product'];

function signed(v: number, digits = 1): string {
  const s = v.toFixed(digits);
  return v > 0 ? `+${s}` : s;
}

export function Marketing() {
  const { data } = useView('commercial');
  if (!data) return <Spinner />;
  return (
    <div className="space-y-2">
      <PageHeader title="Marketing" subtitle="Campaigns raise awareness and demand on chosen routes, airports or traveller segments while they run." />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Brand awareness" value={pct(data.awareness / 100)} sub="Share of travellers who know you" />
        <Stat label="Loyalty" value={num(data.loyalty, 1)} sub="Repeat-booking strength" />
        <Stat label="Running campaigns" value={String(data.active.length)} sub="Up to 5 at a time" />
        <Stat label="Campaigns launched" value={num(data.campaignsLaunched)} sub="Since the airline was founded" />
      </div>
      <CampaignsTab data={data} />
    </div>
  );
}

export function PassengerExperience() {
  const { data } = useView('commercial');
  if (!data) return <Spinner />;
  return (
    <div className="space-y-2">
      <PageHeader title="Passenger experience" subtitle={`Onboard product for all passenger aircraft. ${data.positioningLabel} positioning: effects are shown against its default product.`} />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Satisfaction" value={num(data.satisfaction, 1)} sub="30-day passenger average" tone={data.satisfaction >= 70 ? 'text-good' : data.satisfaction < 60 ? 'text-bad' : undefined} />
        <Stat label="Loyalty" value={num(data.loyalty, 1)} sub="Repeat-booking strength" />
        <Stat label="Brand awareness" value={pct(data.awareness / 100)} sub="Share of travellers who know you" />
        <Stat label="Product running cost" value={money(data.effects.dailyCost * 100, { sign: true })} sub={`per day vs default, ${data.paxFleet} passenger aircraft`} tone={data.effects.dailyCost > 0 ? 'text-bad' : 'text-good'} />
      </div>
      <FeedbackPanel data={data} />
      <ProductTab data={data} />
    </div>
  );
}

const FEEDBACK_COLOR: Record<string, string> = { delay: '#c98a12', cancellation: '#c0392b', cabin: '#6b7685', condition: '#6a52b8', service: '#12a4b6' };
const FEEDBACK_HINT: Record<string, string> = {
  delay: 'Improve punctuality: ground handling, check-in capacity, spare aircraft time.',
  cancellation: 'Keep crews fully staffed and aircraft maintained.',
  cabin: 'Older aircraft feel dated. Renew the fleet or refit cabins.',
  condition: 'Aircraft below 50% condition upset passengers. Schedule checks.',
  service: 'Your onboard product or positioning is below standard.',
};

/** Where satisfaction is lost, from the same factors the simulation uses to score each flight. */
function FeedbackPanel({ data }: { data: Data }) {
  const fb = data.feedback30.filter((f) => f.points > 0);
  const total = fb.reduce((s, f) => s + f.perPax, 0);
  return (
    <div className="grid gap-2 xl:grid-cols-[1fr_1.3fr]">
      <Card title="Passenger feedback · last 30 days">
        {fb.length === 0 ? (
          <Empty>No passenger feedback yet. It builds up as you fly.</Empty>
        ) : (
          <>
            <Donut data={fb.map((f) => ({ label: f.label, value: f.perPax, color: FEEDBACK_COLOR[f.id] }))} height={130} format={(v) => `${v.toFixed(1)} pts`} centerValue={total.toFixed(1)} centerLabel="pts lost" />
            <div className="mt-2 pt-2 border-t border-line-2 space-y-1">
              <SectionLabel>Top complaint</SectionLabel>
              <div className="text-sm">
                <span className="font-semibold">{fb[0].label}</span>
                <span className="text-ink-3"> · {FEEDBACK_HINT[fb[0].id]}</span>
              </div>
            </div>
            <p className="text-xs text-ink-4 mt-2">Satisfaction points lost per passenger, by cause, against a fully satisfied flight.</p>
          </>
        )}
      </Card>
      <Card title="Satisfaction trend (90 days)">
        {data.satHistory.length < 2 ? <Empty>Not enough history yet.</Empty> : <NumberLine data={data.satHistory} series={[{ key: 'satisfaction', label: 'Satisfaction', color: C.pax }]} format={(v) => v.toFixed(0)} />}
      </Card>
    </div>
  );
}

function refitCost(data: Data, next: Product): number {
  let c = 0;
  if (next.seats !== data.product.seats) c += data.refitPerItem.seats;
  if (next.ife > data.product.ife) c += data.refitPerItem.ifeStep * (next.ife - data.product.ife);
  if (next.wifi !== data.product.wifi && data.product.wifi === 0) c += data.refitPerItem.wifiInstall;
  return c;
}

function preview(data: Data, next: Product) {
  let sat = 0;
  let utility = 0;
  let premium = 0;
  let anc = 0;
  let perAircraft = 0;
  let catering = 1;
  for (const def of data.productDefs) {
    const cur = def.options[next[def.key]];
    const ref = def.options[data.defaults[def.key]];
    sat += cur.sat - ref.sat;
    utility += (cur.utility ?? 0) - (ref.utility ?? 0);
    premium += (cur.premiumUtility ?? 0) - (ref.premiumUtility ?? 0);
    anc += (cur.ancillary ?? 0) - (ref.ancillary ?? 0);
    perAircraft += (cur.perAircraftDay ?? 0) - (ref.perAircraftDay ?? 0);
    if (def.key === 'catering') catering = (cur.cateringMult ?? 1) / (ref.cateringMult ?? 1);
  }
  return { sat, utility, premium, ancillary: Math.max(0.2, 1 + anc), perAircraft, catering };
}

function ProductTab({ data }: { data: Data }) {
  const cmd = useCommand();
  const [draft, setDraft] = useState<Product>(data.product);
  const key = JSON.stringify(data.product);
  useEffect(() => setDraft(data.product), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const dirty = JSON.stringify(draft) !== key;
  const p = useMemo(() => preview(data, draft), [data, draft]);
  const refit = refitCost(data, draft);
  return (
    <div className="grid gap-2 xl:grid-cols-[1fr_300px]">
      <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">
        {data.productDefs.map((def) => (
          <Card key={def.key} title={def.name}>
            <p className="text-xs text-ink-3 mb-2 min-h-[30px]">{def.description}</p>
            <div className="space-y-1">
              {def.options.map((o, i) => {
                const on = draft[def.key] === i;
                const std = data.defaults[def.key] === i;
                return (
                  <button key={i} className={`opt ${on ? 'opt-on' : ''}`} onClick={() => setDraft({ ...draft, [def.key]: i })}>
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink">{o.label}</span>
                      <span className="flex gap-1">
                        {std && <Badge>Default</Badge>}
                        {data.product[def.key] === i && <Badge tone="blue">Current</Badge>}
                      </span>
                    </span>
                    <span className="block text-xs text-ink-3">{o.description}</span>
                    <span className="block text-[11px] text-ink-4 tabular-nums mt-0.5">
                      Satisfaction {signed(o.sat)}
                      {o.ancillary ? ` · ancillary ${signed(o.ancillary * 100, 0)}%` : ''}
                      {o.perAircraftDay ? ` · $${num(o.perAircraftDay)}/aircraft/day` : ''}
                      {o.cateringMult && o.cateringMult !== 1 ? ` · catering x${o.cateringMult}` : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </Card>
        ))}
      </div>
      <div className="space-y-2">
        <Card title="Effect vs default product">
          <KV k="Satisfaction per flight" v={<span className={p.sat >= 0 ? 'text-good' : 'text-bad'}>{signed(p.sat)}</span>} />
          <KV k="Demand appeal (all cabins)" v={signed(p.utility * 100, 0) + ' pts'} />
          <KV k="Premium cabin appeal" v={signed(p.premium * 100, 0) + ' pts'} />
          <KV k="Ancillary revenue" v={`x${p.ancillary.toFixed(2)}`} />
          <KV k="Catering cost" v={`x${p.catering.toFixed(2)}`} />
          <KV k="Running cost per aircraft" v={`${p.perAircraft >= 0 ? '+' : '-'}$${num(Math.abs(p.perAircraft))}/day`} />
          <KV k="Fleet running cost" v={money(p.perAircraft * data.paxFleet * 100, { sign: true }) + '/day'} />
        </Card>
        <Card title="Apply">
          <p className="text-xs text-ink-3 mb-2">Seat, screen and antenna changes need a cabin refit across the passenger fleet. Service changes are free.</p>
          <KV k="One-off refit cost" v={money(refit * 100)} />
          <div className="flex gap-1 mt-2">
            <button className="btn-primary flex-1" disabled={!dirty || cmd.pending} onClick={() => cmd.run({ type: 'product.set', product: draft })}>
              Apply changes
            </button>
            <button className="btn" disabled={!dirty} onClick={() => setDraft(data.product)}>
              Reset
            </button>
          </div>
          <button className="btn-ghost btn-sm mt-1 w-full" onClick={() => setDraft(data.defaults)}>
            Load default product
          </button>
        </Card>
      </div>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = {
  brand: 'Whole network',
  airport: 'One airport',
  route: 'One route',
  corporate: 'Business travellers',
  leisure: 'Leisure travellers',
  loyalty: 'Loyalty members',
};

function CampaignsTab({ data }: { data: Data }) {
  const cmd = useCommand();
  const [targets, setTargets] = useState<Record<string, string>>({});
  return (
    <div className="space-y-2">
      <Card title="Running campaigns" bodyClass="">
        {data.active.length === 0 ? (
          <Empty>No campaigns are running. Launch one below.</Empty>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Campaign</th>
                <th>Target</th>
                <th className="w-[30%]">Progress</th>
                <th className="text-right">Days left</th>
                <th className="text-right">Cost / day</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.active.map((c) => (
                <tr key={c.id}>
                  <td className="font-medium">{c.name}</td>
                  <td>{c.targetLabel}</td>
                  <td>
                    <Bar2 value={c.progress} />
                  </td>
                  <td className="text-right tabular-nums">{c.daysLeft}</td>
                  <td className="text-right tabular-nums">{money(c.costPerDay)}</td>
                  <td className="text-right">
                    <ConfirmButton onConfirm={() => cmd.run({ type: 'marketing.cancel', id: c.id })}>Stop</ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-4">
        {data.catalog.map((c) => {
          const needsTarget = c.kind === 'route' || c.kind === 'airport';
          const options = c.kind === 'route' ? data.routes.map((r) => ({ v: r.id, l: r.label })) : data.airports.map((a) => ({ v: a.code, l: a.label }));
          const target = targets[c.id] ?? options[0]?.v ?? '';
          return (
            <Card key={c.id} title={c.name} actions={<Badge tone={c.locked ? 'slate' : 'blue'}>{c.locked ? `Level ${c.minLevel}` : KIND_LABEL[c.kind]}</Badge>}>
              <p className="text-xs text-ink-3 min-h-[32px]">{c.description}</p>
              <div className="mt-1.5">
                <KV k="Duration" v={`${c.days} days`} />
                <KV k="Cost per day" v={money(c.costPerDay)} />
                <KV k="Production (up front)" v={money(c.setupCost)} />
                <KV
                  k="Effect"
                  v={[c.awareness ? `awareness +${c.awareness}/day` : '', c.utility ? `appeal +${Math.round(c.utility * 100)} pts` : '', c.loyalty ? `loyalty +${c.loyalty}/day` : ''].filter(Boolean).join(', ')}
                />
              </div>
              <div className="flex gap-1 mt-2">
                {needsTarget && (
                  <select className="input flex-1 min-w-0" value={target} onChange={(e) => setTargets({ ...targets, [c.id]: e.target.value })} disabled={!options.length}>
                    {options.length === 0 && <option value="">{c.kind === 'route' ? 'No routes yet' : 'No airports served'}</option>}
                    {options.map((o) => (
                      <option key={o.v} value={o.v}>
                        {o.l}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  className="btn-primary"
                  disabled={c.locked || cmd.pending || (needsTarget && !target)}
                  onClick={() => cmd.run({ type: 'marketing.launch', campaignId: c.id, target: needsTarget ? target : undefined })}
                >
                  Launch
                </button>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
