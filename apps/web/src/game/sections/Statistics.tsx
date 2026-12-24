import { useView } from '../../api';
import { money, num, pct, compactNum } from '../../format';
import { Card, PageHeader, Spinner, Stat, NumberLine, MoneyArea, SimpleBars, Empty } from '../../ui';

export function Statistics() {
  const { data } = useView('statistics');
  if (!data) return <Spinner />;
  const t = data.totals;
  const colorOf = Object.fromEntries(data.companies.map((c) => [c.code, c.color]));
  const codes = [...new Set(data.marketShare.flatMap((m) => Object.keys(m).filter((k) => k !== 'label')))];
  return (
    <div className="space-y-2">
      <PageHeader title="Statistics" subtitle="Long-term operating and financial performance." />
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Stat label="Passengers carried" value={compactNum(t.totalPax)} />
        <Stat label="Flights operated" value={num(t.totalFlights)} />
        <Stat label="Cargo carried" value={`${num(t.totalCargoKg / 1000)} t`} />
        <Stat label="Lifetime revenue" value={money(t.totalRevenue)} />
        <Stat label="On-time rate" value={pct(data.onTimeRate, 1)} sub={`${num(t.delayed)} delayed · ${num(t.cancelled)} cancelled`} />
        <Stat label="Peak fleet" value={t.peakFleet} sub={`${t.incidents} incidents`} />
      </div>
      {data.daily.length < 2 ? (
        <Card>
          <Empty>Statistics build up as days pass.</Empty>
        </Card>
      ) : (
        <>
          <div className="grid gap-2 xl:grid-cols-2">
            <Card title="Passengers per day">
              <NumberLine data={data.daily} series={[{ key: 'pax', label: 'Passengers', color: '#2c5d93' }]} />
            </Card>
            <Card title="Load factor">
              <NumberLine data={data.daily} series={[{ key: 'loadFactor', label: 'Load factor', color: '#b07d12' }]} format={(v) => pct(v)} />
            </Card>
            <Card title="Company valuation">
              <MoneyArea data={data.daily} series={[{ key: 'valuation', label: 'Valuation', color: '#6a4fa0' }]} />
            </Card>
            <Card title="Fleet size & flights per day">
              <NumberLine
                data={data.daily}
                legend
                series={[
                  { key: 'fleet', label: 'Fleet', color: '#3a7d3d' },
                  { key: 'flights', label: 'Flights', color: '#a33b6b' },
                ]}
              />
            </Card>
          </div>
          {data.months.length > 0 && (
            <Card title="Monthly results">
              <SimpleBars
                data={data.months}
                format={(v) => money(v)}
                series={[
                  { key: 'revenue', label: 'Revenue', color: '#2c5d93' },
                  { key: 'operatingProfit', label: 'Operating profit', color: '#3a7d3d' },
                  { key: 'netProfit', label: 'Net profit', color: '#6a4fa0' },
                ]}
              />
            </Card>
          )}
          {data.marketShare.length > 1 && (
            <Card title="Market share of simulated passengers (%)">
              <NumberLine data={data.marketShare} legend height={260} series={codes.map((c) => ({ key: c, label: c, color: colorOf[c] }))} format={(v) => `${v.toFixed(1)}%`} />
            </Card>
          )}
        </>
      )}
    </div>
  );
}
