import { useView } from '../../api';
import { money, num, pct, compactNum } from '../../format';
import { Card, PageHeader, Spinner, Stat, NumberLine, MoneyArea, SimpleBars, Empty, Kpi, C } from '../../ui';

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
        <Kpi label="Passengers carried" value={compactNum(t.totalPax)} trend={data.daily.slice(-60).map((d) => d.pax)} trendColor={C.pax} />
        <Kpi label="Flights operated" value={num(t.totalFlights)} trend={data.daily.slice(-60).map((d) => d.flights)} trendColor={C.fleet} />
        <Kpi label="Cargo carried" value={`${num(t.totalCargoKg / 1000)} t`} trend={data.daily.slice(-60).map((d) => d.cargoKg)} trendColor={C.lf} />
        <Kpi label="Lifetime revenue" value={money(t.totalRevenue)} trend={data.daily.slice(-60).map((d) => d.revenue)} trendColor={C.revenue} />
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
              <NumberLine data={data.daily} series={[{ key: 'pax', label: 'Passengers', color: C.pax }]} />
            </Card>
            <Card title="Load factor">
              <NumberLine data={data.daily} series={[{ key: 'loadFactor', label: 'Load factor', color: C.lf }]} format={(v) => pct(v)} />
            </Card>
            <Card title="Company valuation">
              <MoneyArea data={data.daily} series={[{ key: 'valuation', label: 'Valuation', color: C.valuation }]} />
            </Card>
            <Card title="Fleet size & flights per day">
              <NumberLine
                data={data.daily}
                legend
                series={[
                  { key: 'fleet', label: 'Fleet', color: C.fleet },
                  { key: 'flights', label: 'Flights', color: C.pax },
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
                  { key: 'revenue', label: 'Revenue', color: C.revenue },
                  { key: 'operatingProfit', label: 'Operating profit', color: C.profit },
                  { key: 'netProfit', label: 'Net profit', color: C.valuation },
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
