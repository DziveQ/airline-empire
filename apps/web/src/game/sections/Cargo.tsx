import { useCommand, useGame, useView } from '../../api';
import { money, num } from '../../format';
import { Card, PageHeader, Spinner, Badge, Stat, SimpleBars, C } from '../../ui';
import { MapCanvas } from '../MapCanvas';

export function Cargo() {
  const { goto } = useGame();
  const { data } = useView('cargo');
  const airports = useView('airports');
  const map = useView('map');
  const cmd = useCommand();
  if (!data) return <Spinner />;
  const offers = data.contracts.filter((c) => !c.mine);
  const mine = data.contracts.filter((c) => c.mine);
  return (
    <div className="space-y-2">
      <PageHeader title="Cargo" subtitle="Belly cargo on passenger flights, dedicated freighters, and guaranteed-volume contracts with penalties for shortfalls." />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Cargo certification" value={data.certified ? 'Certified' : 'Not certified'} tone={data.certified ? 'text-good' : 'text-warn'} sub={data.certified ? 'Freighters & contracts available' : 'Research Cargo Operations'} />
        <Stat label="Freighters" value={data.freighters} />
        <Stat label="Cargo carried (all time)" value={`${num(data.totalCargoKg / 1000)} t`} />
        <Stat label="Active contracts" value={mine.length} />
      </div>
      <div className="grid gap-2 xl:grid-cols-[1.3fr_1fr]">
        <Card title="Contract lanes" actions={<span className="text-xs text-ink-3">Dashed: offered and active contract lanes</span>}>
          {airports.data && <MapCanvas airports={airports.data} map={map.data ? { ...map.data, routes: map.data.routes.filter((r) => r.own), flights: [], bases: map.data.bases.filter((b) => b.own) } : undefined} showCompetitors={false} showAllAirports={false} highlight={data.contracts.map((c) => [c.origin, c.destination] as [string, string])} legend={false} height="h-[260px]" fitTo={map.data ? [...new Set(data.contracts.flatMap((c) => [c.origin, c.destination]))] : undefined} />}
        </Card>
        <Card title="Belly cargo by route (7 days)">
          {data.routes.length === 0 ? (
            <div className="text-sm text-ink-3">No routes yet.</div>
          ) : (
            <SimpleBars data={[...data.routes].sort((a, b) => b.cargoKg7 - a.cargoKg7).slice(0, 10).map((r) => ({ label: `${r.origin}-${r.destination}`, tonnes: Math.round(r.cargoKg7 / 100) / 10 }))} series={[{ key: 'tonnes', label: 'Tonnes', color: C.lf }]} height={230} format={(v) => `${v} t`} />
          )}
        </Card>
      </div>
      <Card title="Your contracts" bodyClass="card-b overflow-x-auto">
        {mine.length === 0 ? (
          <div className="text-sm text-ink-3">No active contracts.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Lane</th>
                <th>Type</th>
                <th className="num">kg/week</th>
                <th className="num">Rate</th>
                <th className="num">Progress</th>
                <th className="num">This week</th>
                <th className="num">Shortfall</th>
              </tr>
            </thead>
            <tbody>
              {mine.map((c) => (
                <tr key={c.id}>
                  <td className="font-mono">
                    {c.origin}-{c.destination} {!c.routeOpen && <Badge tone="red">No route!</Badge>}
                  </td>
                  <td><KindBadge kind={c.kind} label={c.kindLabel} /></td>
                  <td className="num">{num(c.kgPerWeek)}</td>
                  <td className="num">{money(c.ratePerKg)}/kg</td>
                  <td className="num">
                    {c.weeksDone ?? 0}/{c.weeks} wks
                  </td>
                  <td className="num">{num(c.deliveredThisWeek ?? 0)} kg</td>
                  <td className="num">{num(c.shortfallKg ?? 0)} kg</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card title="Contract offers" bodyClass="card-b overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>Lane</th>
              <th>Type</th>
              <th className="num">Distance</th>
              <th className="num">kg/week</th>
              <th className="num">Rate</th>
              <th className="num">Weeks</th>
              <th className="num">Value</th>
              <th className="num">Penalty</th>
              <th>Expires</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {offers.map((c) => (
              <tr key={c.id}>
                <td className="font-mono">
                  {c.origin}-{c.destination} {c.routeOpen && <Badge tone="green">You fly this</Badge>}
                </td>
                <td><KindBadge kind={c.kind} label={c.kindLabel} /></td>
                <td className="num">{num(c.distanceKm)} km</td>
                <td className="num">{num(c.kgPerWeek)}</td>
                <td className="num">{money(c.ratePerKg)}/kg</td>
                <td className="num">{c.weeks}</td>
                <td className="num">{money(c.kgPerWeek * c.ratePerKg * c.weeks)}</td>
                <td className="num">{money(c.penaltyPerKg)}/kg</td>
                <td className="muted text-xs">{c.expires}</td>
                <td className="text-right">
                  {c.blocker ? (
                    <span className="inline-block max-w-[220px] whitespace-normal text-left text-xs text-ink-3">{c.blocker}</span>
                  ) : c.routeOpen ? (
                    <button className="btn-primary btn-sm" disabled={cmd.pending || !data.certified} onClick={() => cmd.run({ type: 'cargo.accept', contractId: c.id })}>
                      Accept
                    </button>
                  ) : (
                    <button className="btn-ghost btn-sm" onClick={() => goto('routes', `new:${c.destination}`)}>
                      Plan route
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Cargo by route (7 days)" bodyClass="card-b overflow-x-auto">
        {data.routes.length === 0 ? (
          <div className="text-sm text-ink-3">No routes yet.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Route</th>
                <th className="num">Cargo 7d</th>
                <th className="num">Rate</th>
              </tr>
            </thead>
            <tbody>
              {data.routes.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => goto('routes', r.id)}>
                  <td className="font-mono">
                    {r.origin}-{r.destination}
                  </td>
                  <td className="num">{num(r.cargoKg7)} kg</td>
                  <td className="num">{money(r.rate)}/kg</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

const KIND_TONE: Record<string, 'slate' | 'blue' | 'amber' | 'green'> = { general: 'slate', express: 'amber', special: 'blue', ecommerce: 'green' };
const KIND_SHORT: Record<string, string> = { general: 'General', express: 'Express', special: 'Special', ecommerce: 'E-commerce' };

function KindBadge({ kind, label }: { kind: string; label: string }) {
  return (
    <span title={label}>
      <Badge tone={KIND_TONE[kind] ?? 'slate'}>{KIND_SHORT[kind] ?? kind}</Badge>
    </span>
  );
}
