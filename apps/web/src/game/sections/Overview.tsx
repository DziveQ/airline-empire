import { AlertTriangle } from 'lucide-react';
import { useGame, useView } from '../../api';
import { money, num, pct, tone } from '../../format';
import { Card, Stat, Spinner, MoneyArea, NumberLine, ScoreBar, Bar2, PageHeader, Empty } from '../../ui';

export function Overview() {
  const { goto } = useGame();
  const { data: d } = useView('dashboard');
  if (!d) return <Spinner />;
  const l30 = d.last30;
  const empty = d.aircraftCount === 0 || d.routeCount === 0;
  return (
    <div className="space-y-2">
      <PageHeader title="Overview" subtitle={`${d.header.name} · ${d.header.positioningLabel} · Credit rating ${d.creditRating}`} />
      {empty && (
        <div className="card p-2 border-accent bg-sel">
          <div className="font-semibold text-ink mb-1">Getting started</div>
          <ol className="text-sm text-ink-2 list-decimal ml-5 space-y-1">
            <li>
              Open a route from your HQ in{' '}
              <button className="text-accent underline cursor-pointer" onClick={() => goto('routes', 'new')}>
                Routes → Plan new route
              </button>{' '}
              (the estimator shows expected demand and profit).
            </li>
            <li>Assign aircraft to the route (route page → Assign aircraft) to build weekly rotations.</li>
            <li>
              Hire crew in{' '}
              <button className="text-accent underline cursor-pointer" onClick={() => goto('employees')}>
                Employees
              </button>{' '}
              - flights without crew are cancelled.
            </li>
            <li>Press play (or Space) to start the clock and watch the money roll in - or out.</li>
          </ol>
        </div>
      )}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2">
        <Stat label="Cash" value={money(d.cash)} tone={d.cash < 0 ? 'text-bad' : undefined} sub={`Valuation ${money(d.valuation)}`} />
        <Stat label="Revenue (30d)" value={money(l30.revenue)} sub={`Yesterday ${money(d.yesterday?.revenue ?? 0)}`} />
        <Stat label="Profit (30d)" value={money(l30.profit, { sign: true })} tone={tone(l30.profit)} sub={`Yesterday ${money(d.yesterday?.profit ?? 0, { sign: true })}`} />
        <Stat label="Passengers (30d)" value={num(l30.pax)} sub={`Today ${num(d.today.pax)}`} />
        <Stat label="Load factor (30d)" value={pct(l30.loadFactor, 1)} sub={`${num(l30.flights)} flights`} />
        <Stat label="Fleet / routes" value={`${d.aircraftCount} / ${d.routeCount}`} sub={`${d.activeFlights} airborne · ${d.scheduledToday} today`} />
      </div>

      <div className="grid gap-2 xl:grid-cols-3">
        <Card title="Revenue & expenses (daily)" className="xl:col-span-2">
          {d.history.length < 2 ? (
            <Empty>Charts fill in as days pass.</Empty>
          ) : (
            <MoneyArea
              data={d.history}
              series={[
                { key: 'revenue', label: 'Revenue', color: '#2c5d93' },
                { key: 'expenses', label: 'Expenses', color: '#b02a20' },
              ]}
            />
          )}
        </Card>
        <Card title="Alerts" actions={<AlertTriangle size={14} className="text-warn" />}>
          {d.warnings.length === 0 ? (
            <div className="text-sm text-ink-3">No operational warnings.</div>
          ) : (
            <ul className="space-y-2">
              {d.warnings.map((w) => (
                <li key={w} className="text-sm text-warn flex gap-2">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warn" />
                  {w}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-2 pt-3 border-t border-line space-y-1.5 text-sm">
            <div className="flex justify-between">
              <span className="muted">Loan balance</span>
              <span className="tabular-nums">{money(d.loanOutstanding)}</span>
            </div>
            <div className="flex justify-between">
              <span className="muted">Monthly loan payments</span>
              <span className="tabular-nums">{money(d.loanMonthly)}</span>
            </div>
            <div className="flex justify-between">
              <span className="muted">Monthly lease payments</span>
              <span className="tabular-nums">{money(d.leaseMonthly)}</span>
            </div>
          </div>
        </Card>
      </div>

      <div className="grid gap-2 xl:grid-cols-3">
        <Card title="Cash & valuation">
          {d.history.length < 2 ? (
            <Empty>Waiting for data.</Empty>
          ) : (
            <MoneyArea
              data={d.history}
              height={200}
              series={[
                { key: 'cash', label: 'Cash', color: '#3a7d3d' },
                { key: 'valuation', label: 'Valuation', color: '#6a4fa0' },
              ]}
            />
          )}
        </Card>
        <Card title="Market share (passengers)">
          {d.share.length < 2 ? <Empty>Weekly market share appears after the first week.</Empty> : <NumberLine data={d.share} height={200} series={[{ key: 'share', label: 'Share %', color: '#b07d12' }]} format={(v) => `${v.toFixed(2)}%`} />}
        </Card>
        <Card title="Brand & reputation">
          <div className="space-y-2.5 text-sm">
            {(
              [
                ['Overall', d.reputation.overall],
                ['Punctuality', d.reputation.punctuality],
                ['Safety', d.reputation.safety],
                ['Service', d.reputation.service],
                ['Value', d.reputation.value],
                ['Cabin', d.reputation.cabin],
                ['Employees', d.reputation.employees],
                ['Awareness', d.awareness],
                ['Satisfaction', d.satisfaction],
              ] as const
            ).map(([k, v]) => (
              <div key={k} className="flex items-center justify-between gap-2">
                <span className="muted w-24">{k}</span>
                <ScoreBar value={v} />
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid gap-2 xl:grid-cols-2">
        <Card title="Notifications">
          {d.notifications.length === 0 ? (
            <div className="text-sm text-ink-3">Nothing new.</div>
          ) : (
            <ul className="divide-y divide-line-2">
              {d.notifications.map((n) => (
                <li key={n.id} className="py-2">
                  <div className="text-sm text-ink">{n.headline}</div>
                  <div className="text-xs text-ink-3">{n.body}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title="Research in progress" actions={<button className="btn-ghost btn-sm" onClick={() => goto('research')}>Open research</button>}>
          {d.research.length === 0 ? (
            <div className="text-sm text-ink-3">No active research. Start a project to unlock new capabilities.</div>
          ) : (
            <div className="space-y-2">
              {d.research.map((r) => (
                <div key={r.id}>
                  <div className="flex justify-between text-sm mb-1">
                    <span>{r.name}</span>
                    <span className="tabular-nums text-ink-3">{pct(r.progress)}</span>
                  </div>
                  <Bar2 value={r.progress} />
                </div>
              ))}
            </div>
          )}
          <div className="flex gap-1 mt-2 pt-2 border-t border-line-2">
            <button className="btn-ghost btn-sm" onClick={() => goto('routes', 'new')}>
              Plan route
            </button>
            <button className="btn-ghost btn-sm" onClick={() => goto('market')}>
              Buy aircraft
            </button>
            <button className="btn-ghost btn-sm" onClick={() => goto('map')}>
              Live map
            </button>
          </div>
        </Card>
      </div>
    </div>
  );
}
