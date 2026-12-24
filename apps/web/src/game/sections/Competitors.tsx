import { useView } from '../../api';
import { money, num, pct, tone } from '../../format';
import { Card, PageHeader, Spinner, Badge, SimpleBars, ScoreBar } from '../../ui';

const PERSONALITY: Record<string, string> = {
  aggressive_lcc: 'Aggressive low-cost',
  premium_intl: 'Premium international',
  regional: 'Regional',
  conservative: 'Financially conservative',
  lcc: 'Low-cost',
  flag_carrier: 'Flag carrier',
  cargo: 'Cargo specialist',
};

export function Competitors() {
  const { data } = useView('competitors');
  if (!data) return <Spinner />;
  const rows = [...data].sort((a, b) => b.valuation - a.valuation);
  const chart = rows.filter((r) => r.status === 'active').map((r) => ({ label: r.code, revenue: r.revenue30, profit: r.profit30 }));
  return (
    <div className="space-y-2">
      <PageHeader title="Competitors" subtitle="AI airlines follow the same economic rules: they buy, lease, borrow, price and can go bankrupt." />
      <Card bodyClass="overflow-x-auto">
        <table className="tbl">
          <thead>
            <tr>
              <th>#</th>
              <th>Airline</th>
              <th>Strategy</th>
              <th>Hubs</th>
              <th className="num">Fleet</th>
              <th className="num">Routes</th>
              <th className="num">Pax 30d</th>
              <th className="num">Revenue 30d</th>
              <th className="num">Profit 30d</th>
              <th className="num">LF</th>
              <th className="num">Share</th>
              <th>Reputation</th>
              <th className="num">Rating</th>
              <th className="num">Valuation</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((c, i) => (
              <tr key={c.id} className={c.isYou ? 'bg-sel' : ''}>
                <td className="muted">{i + 1}</td>
                <td>
                  <span className="inline-block h-2.5 w-2.5 mr-2" style={{ background: c.color }} />
                  <span className="font-medium">{c.name}</span> <span className="font-mono text-xs muted">{c.code}</span> {c.isYou && <Badge tone="blue">You</Badge>} {c.status === 'bankrupt' && <Badge tone="red">Bankrupt</Badge>}
                </td>
                <td className="muted text-xs">
                  {c.personality ? PERSONALITY[c.personality] ?? c.personality : 'Player'} · {c.positioning}
                </td>
                <td className="font-mono text-xs">{c.hubs.join(' ')}</td>
                <td className="num">{c.fleet}</td>
                <td className="num">{c.routes}</td>
                <td className="num">{num(c.pax30)}</td>
                <td className="num">{money(c.revenue30)}</td>
                <td className={`num ${tone(c.profit30)}`}>{money(c.profit30, { sign: true })}</td>
                <td className="num">{pct(c.loadFactor)}</td>
                <td className="num">{pct(c.marketShare, 1)}</td>
                <td>
                  <ScoreBar value={c.reputation} />
                </td>
                <td className="num">{c.creditRating}</td>
                <td className="num">{money(c.valuation)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <Card title="Revenue and profit, last 30 days">
        <SimpleBars
          data={chart}
          format={(v) => money(v)}
          series={[
            { key: 'revenue', label: 'Revenue', color: '#2c5d93' },
            { key: 'profit', label: 'Profit', color: '#3a7d3d' },
          ]}
        />
      </Card>
    </div>
  );
}
