import { useState } from 'react';
import { useCommand, useView, type ViewData } from '../../api';
import { money, pct, tone, CATEGORY_LABEL } from '../../format';
import { Card, PageHeader, Spinner, Stat, KV, Tabs, MoneyArea, Field, ConfirmButton, Empty } from '../../ui';

const REVENUE = ['ticketRevenue', 'cargoRevenue', 'ancillaryRevenue', 'otherIncome'];

export function Finance() {
  const { data } = useView('finance');
  const [tab, setTab] = useState<'overview' | 'pl' | 'debt' | 'budgets'>('overview');
  if (!data) return <Spinner />;
  const k = data.kpis;
  return (
    <div className="space-y-2">
      <PageHeader title="Finance" subtitle={`Credit rating ${data.creditRating} · all figures in USD`} />
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2">
        <Stat label="Cash" value={money(data.cash)} tone={data.cash < 0 ? 'text-bad' : undefined} />
        <Stat label="Equity" value={money(data.balance.equity)} tone={tone(data.balance.equity)} />
        <Stat label="Revenue 30d" value={money(k.revenue30)} />
        <Stat label="EBITDA 30d" value={money(k.ebitda30, { sign: true })} tone={tone(k.ebitda30)} />
        <Stat label="Operating margin" value={pct(k.operatingMargin, 1)} tone={tone(k.operatingMargin)} />
        <Stat label="RASK / CASK" value={`${k.rask.toFixed(2)}¢ / ${k.cask.toFixed(2)}¢`} tone={k.rask >= k.cask ? 'text-good' : 'text-bad'} sub="per seat-km" />
        <Stat label="Yield" value={`${k.yield.toFixed(2)}¢`} sub="revenue per RPK" />
        <Stat label="Load factor 30d" value={pct(k.loadFactor, 1)} />
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'overview', label: 'Overview' },
          { id: 'pl', label: 'Income statement' },
          { id: 'debt', label: 'Loans & leases' },
          { id: 'budgets', label: 'Budgets' },
        ]}
      />
      {tab === 'overview' && <OverviewTab d={data} />}
      {tab === 'pl' && <PLTab d={data} />}
      {tab === 'debt' && <DebtTab d={data} />}
      {tab === 'budgets' && <BudgetsTab d={data} />}
    </div>
  );
}

type F = ViewData['finance'];

function OverviewTab({ d }: { d: F }) {
  const b = d.balance;
  return (
    <div className="grid gap-2 xl:grid-cols-3">
      <Card title="Daily profit & operating result (90 days)" className="xl:col-span-2">
        {d.daily.length < 2 ? (
          <Empty>Not enough history yet.</Empty>
        ) : (
          <MoneyArea
            data={d.daily}
            series={[
              { key: 'profit', label: 'Net', color: '#3a7d3d' },
              { key: 'operating', label: 'Operating', color: '#2c5d93' },
            ]}
          />
        )}
      </Card>
      <Card title="Balance sheet">
        <div className="label">Assets</div>
        <KV k="Cash" v={money(b.cash)} />
        <KV k="Aircraft (book value)" v={money(b.aircraftBook)} />
        <KV k="Infrastructure" v={money(b.infrastructure)} />
        <KV k="Lease deposits" v={money(b.deposits)} />
        <KV k={<b className="text-ink">Total assets</b>} v={<b>{money(b.totalAssets)}</b>} />
        <div className="label mt-2">Liabilities</div>
        <KV k="Loans" v={money(b.loans)} />
        <KV k="Finance leases" v={money(b.financeLeases)} />
        <KV k="Overdraft" v={money(b.overdraft)} />
        <KV k={<b className="text-ink">Total liabilities</b>} v={<b>{money(b.totalLiabilities)}</b>} />
        <KV k={<b className="text-ink">Equity</b>} v={<b className={tone(b.equity)}>{money(b.equity)}</b>} />
        <div className="mt-2 text-xs text-ink-3">
          Aircraft market value {money(b.aircraftMarket)} · Company valuation {money(d.valuation)} · Debt/equity {d.kpis.debtToEquity === null ? 'n/a' : d.kpis.debtToEquity.toFixed(2)} · Net 365d {money(d.kpis.netAnnual, { sign: true })} · Tax loss carry-forward {money(d.kpis.taxLossCarry)}
        </div>
      </Card>
      <Card title="Cash (90 days)" className="xl:col-span-3">
        {d.daily.length < 2 ? <Empty>Not enough history yet.</Empty> : <MoneyArea data={d.daily} height={180} series={[{ key: 'cash', label: 'Cash', color: '#6a4fa0' }]} />}
      </Card>
    </div>
  );
}

function PLTab({ d }: { d: F }) {
  const months = d.months.slice(-12);
  const cats = new Set<string>();
  for (const m of months) for (const k of Object.keys(m.byCategory)) cats.add(k);
  for (const k of Object.keys(d.currentMonth.byCategory)) cats.add(k);
  const revenueCats = REVENUE.filter((c) => cats.has(c));
  const costCats = [...cats].filter((c) => !REVENUE.includes(c) && c !== 'tax').sort((a, b) => (d.currentMonth.byCategory[a as keyof typeof d.currentMonth.byCategory] ?? 0) - (d.currentMonth.byCategory[b as keyof typeof d.currentMonth.byCategory] ?? 0));
  const cols = [...months.map((m) => ({ label: m.label, by: m.byCategory as Record<string, number> })), { label: 'This month', by: d.currentMonth.byCategory as Record<string, number> }];
  const sum = (by: Record<string, number>, list: string[]) => list.reduce((s, c) => s + (by[c] ?? 0), 0);
  return (
    <Card bodyClass="overflow-x-auto">
      <table className="tbl">
        <thead>
          <tr>
            <th>Line item</th>
            {cols.map((c) => (
              <th key={c.label} className="num">
                {c.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {revenueCats.map((cat) => (
            <tr key={cat}>
              <td>{CATEGORY_LABEL[cat] ?? cat}</td>
              {cols.map((c) => (
                <td key={c.label} className="num text-good">
                  {money(c.by[cat] ?? 0)}
                </td>
              ))}
            </tr>
          ))}
          <tr className="font-semibold">
            <td>Total revenue</td>
            {cols.map((c) => (
              <td key={c.label} className="num">
                {money(sum(c.by, revenueCats))}
              </td>
            ))}
          </tr>
          {costCats.map((cat) => (
            <tr key={cat}>
              <td className="muted">{CATEGORY_LABEL[cat] ?? cat}</td>
              {cols.map((c) => (
                <td key={c.label} className="num">
                  {money(c.by[cat] ?? 0)}
                </td>
              ))}
            </tr>
          ))}
          <tr className="font-semibold">
            <td>Profit before tax</td>
            {cols.map((c) => {
              const v = sum(c.by, revenueCats) + sum(c.by, costCats);
              return (
                <td key={c.label} className={`num ${tone(v)}`}>
                  {money(v, { sign: true })}
                </td>
              );
            })}
          </tr>
          <tr>
            <td className="muted">Tax</td>
            {cols.map((c) => (
              <td key={c.label} className="num">
                {money(c.by.tax ?? 0)}
              </td>
            ))}
          </tr>
          <tr className="font-semibold">
            <td>Net profit</td>
            {cols.map((c) => {
              const v = sum(c.by, revenueCats) + sum(c.by, costCats) + (c.by.tax ?? 0);
              return (
                <td key={c.label} className={`num ${tone(v)}`}>
                  {money(v, { sign: true })}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
    </Card>
  );
}

function DebtTab({ d }: { d: F }) {
  const cmd = useCommand();
  const [amount, setAmount] = useState(5_000_000);
  const [term, setTerm] = useState(60);
  const rate = d.loanOffer.rates.find((r) => r.termMonths >= term)?.annualRate ?? d.loanOffer.rates[d.loanOffer.rates.length - 1].annualRate;
  return (
    <div className="grid gap-2 xl:grid-cols-3">
      <Card title="Borrow">
        <div className="space-y-2">
          <KV k="Credit rating" v={d.loanOffer.rating} />
          <KV k="Banks will lend up to" v={money(d.loanOffer.maxAmount)} />
          {d.loanOffer.rates.map((r) => (
            <KV key={r.termMonths} k={`${r.termMonths} months`} v={pct(r.annualRate, 2)} />
          ))}
          <Field label="Amount (USD)">
            <input className="input" type="number" min={100000} step={100000} value={amount} onChange={(e) => setAmount(Number(e.target.value))} />
          </Field>
          <Field label="Term (months)">
            <select className="input" value={term} onChange={(e) => setTerm(Number(e.target.value))}>
              {[12, 24, 36, 60, 84, 120].map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </Field>
          <div className="text-xs text-ink-3">Approx. {pct(rate, 2)} per year, 1% arrangement fee.</div>
          <button className="btn-primary w-full" disabled={cmd.pending || amount <= 0} onClick={() => cmd.run({ type: 'finance.loan', amount: Math.round(amount * 100), termMonths: term })}>
            Take loan
          </button>
        </div>
      </Card>
      <Card title="Loans" className="xl:col-span-2" bodyClass="card-b overflow-x-auto">
        {d.loans.length === 0 ? (
          <div className="text-sm text-ink-3">No outstanding loans.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Type</th>
                <th className="num">Principal</th>
                <th className="num">Outstanding</th>
                <th className="num">Rate</th>
                <th className="num">Monthly</th>
                <th className="num">Months left</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {d.loans.map((l) => (
                <tr key={l.id}>
                  <td className="capitalize">
                    {l.kind} <span className="text-xs muted">since {l.startDate}</span>
                  </td>
                  <td className="num">{money(l.principal)}</td>
                  <td className="num">{money(l.outstanding)}</td>
                  <td className="num">{pct(l.annualRate, 2)}</td>
                  <td className="num">{money(l.monthlyPayment)}</td>
                  <td className="num">{l.remainingMonths}</td>
                  <td className="text-right">
                    <ConfirmButton className="btn-ghost btn-sm" confirmText={`Repay ${money(l.outstanding)} + 2%?`} onConfirm={() => cmd.run({ type: 'finance.repay', loanId: l.id })}>
                      Repay early
                    </ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="label mt-6">Aircraft leases</div>
        {d.leases.length === 0 ? (
          <div className="text-sm text-ink-3">No leased aircraft.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Aircraft</th>
                <th>Type</th>
                <th className="num">Monthly</th>
                <th className="num">Deposit</th>
                <th>Ends</th>
                <th className="num">Months left</th>
              </tr>
            </thead>
            <tbody>
              {d.leases.map((l) => (
                <tr key={l.aircraftId}>
                  <td>
                    <span className="font-mono">{l.registration}</span> <span className="muted text-xs">{l.model}</span>
                  </td>
                  <td className="capitalize">{l.type}</td>
                  <td className="num">{money(l.monthly)}</td>
                  <td className="num">{money(l.deposit)}</td>
                  <td>{l.endDate}</td>
                  <td className="num">{l.monthsLeft}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

function BudgetsTab({ d }: { d: F }) {
  const cmd = useCommand();
  const [marketing, setMarketing] = useState(d.budgets.marketingPerDay / 100);
  const [research, setResearch] = useState(d.budgets.researchPerDay / 100);
  return (
    <div className="grid gap-2 xl:grid-cols-2">
      <Card title="Daily budgets">
        <div className="space-y-2">
          <Field label={`Marketing per day (≈ ${money(marketing * 100 * 30)}/month)`} hint="Builds brand awareness, which lifts demand everywhere.">
            <input className="input" type="number" min={0} step={500} value={marketing} onChange={(e) => setMarketing(Number(e.target.value))} />
          </Field>
          <Field label={`Research per day (≈ ${money(research * 100 * 30)}/month)`} hint="Generates research points for the tech tree.">
            <input className="input" type="number" min={0} step={500} value={research} onChange={(e) => setResearch(Number(e.target.value))} />
          </Field>
          <button className="btn-primary" disabled={cmd.pending} onClick={() => cmd.run({ type: 'company.budgets', marketingPerDay: Math.round(marketing * 100), researchPerDay: Math.round(research * 100) })}>
            Save budgets
          </button>
        </div>
      </Card>
      <Card title="Maintenance policy">
        <div className="space-y-2">
          {(
            [
              ['minimal', 'Minimal', 'Lower cost, faster wear, more breakdowns and delays.'],
              ['standard', 'Standard', 'Balanced cost and reliability.'],
              ['intensive', 'Intensive', 'Higher cost, slower wear, best reliability and safety.'],
            ] as const
          ).map(([id, label, desc]) => (
            <button key={id} onClick={() => cmd.run({ type: 'company.budgets', maintenancePolicy: id })} className={`w-full border p-2 text-left cursor-pointer ${d.budgets.maintenancePolicy === id ? 'border-accent bg-sel' : 'border-line hover:border-line-3'}`}>
              <div className="text-sm font-medium">{label}</div>
              <div className="text-xs text-ink-3">{desc}</div>
            </button>
          ))}
        </div>
      </Card>
    </div>
  );
}
