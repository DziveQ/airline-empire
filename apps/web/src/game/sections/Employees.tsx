import { useState } from 'react';
import { UserPlus, Wand2, AlertOctagon } from 'lucide-react';
import { useCommand, useView, type ViewData } from '../../api';
import { money, num, pct } from '../../format';
import { Card, PageHeader, Spinner, ScoreBar, Badge, ConfirmButton, Stat, Tabs } from '../../ui';

export function Employees() {
  const { data } = useView('employees');
  const cmd = useCommand();
  const [tab, setTab] = useState<'staff' | 'executives'>('staff');
  if (!data) return <Spinner />;
  const total = data.categories.reduce((s, c) => s + c.headcount, 0);
  const payroll = data.categories.reduce((s, c) => s + c.headcount * c.annualSalary, 0);
  const short = data.categories.filter((c) => c.headcount + c.pipeline < c.required);
  return (
    <div className="space-y-2">
      <PageHeader
        title="Employees"
        subtitle="Crew availability gates flights: understaffed categories cause cancellations and fatigue."
        actions={
          <>
            <button className="btn-ghost" disabled={cmd.pending} onClick={() => cmd.run({ type: 'staff.promote', count: 2 })}>
              Promote 2 first officers
            </button>
            <button className="btn-primary" disabled={cmd.pending} onClick={() => cmd.run({ type: 'staff.autoHire' })}>
              <Wand2 size={16} /> Hire to requirements
            </button>
          </>
        }
      />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Headcount" value={num(total)} />
        <Stat label="Annual payroll" value={money(payroll)} />
        <Stat label="Crew cancellation rate" value={pct(data.ops.crewCancelRate, 1)} tone={data.ops.crewCancelRate > 0.01 ? 'text-bad' : 'text-good'} />
        <Stat label="Understaffed categories" value={short.length} tone={short.length ? 'text-warn' : 'text-good'} sub={short.map((s) => s.label).join(', ') || 'none'} />
      </div>
      {data.labor && (
        <div className="rounded-[8px] border border-bad-line bg-bad-bg px-4 py-3 flex flex-wrap items-center gap-3">
          <AlertOctagon size={18} className="text-bad shrink-0" />
          <div className="flex-1 min-w-[260px]">
            <div className="font-semibold text-bad">Unions demand a {Math.round(data.labor.pct * 100)}% pay rise for pilots and cabin crew</div>
            <div className="text-sm text-ink-2">
              Without an agreement, crews strike on {data.labor.deadline} ({data.labor.daysLeft} day{data.labor.daysLeft === 1 ? '' : 's'} left). If you refuse, the unions may back down, but they may also strike at once.
            </div>
          </div>
          <ConfirmButton className="btn-ghost btn-sm" confirmText="Refuse and risk a strike?" onConfirm={() => cmd.run({ type: 'labor.respond', accept: false })}>
            Refuse
          </ConfirmButton>
          <button className="btn-primary btn-sm" disabled={cmd.pending} onClick={() => cmd.run({ type: 'labor.respond', accept: true })}>
            Accept +{Math.round(data.labor.pct * 100)}% pay
          </button>
        </div>
      )}
      {data.strikeUntil && (
        <div className="rounded-[8px] border border-bad-line bg-bad-bg px-4 py-3 flex items-center gap-3">
          <AlertOctagon size={18} className="text-bad shrink-0" />
          <div className="text-sm">
            <span className="font-semibold text-bad">Crew strike in progress</span>
            <span className="text-ink-2"> until {data.strikeUntil}. Most flights are cancelled. Better pay and conditions prevent future disputes.</span>
          </div>
        </div>
      )}
      <StaffingBoard cats={data.categories} />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'staff', label: 'Workforce' },
          { id: 'executives', label: `Executives (${data.executives.length})` },
        ]}
      />
      {tab === 'staff' ? (
        <Card bodyClass="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Category</th>
                <th className="num">Staff / needed</th>
                <th className="num">Hiring</th>
                <th>Skill</th>
                <th>Morale</th>
                <th>Fatigue</th>
                <th className="num">Salary /yr</th>
                <th>Pay level</th>
                <th>Training</th>
                <th>Hire / fire</th>
              </tr>
            </thead>
            <tbody>
              {data.categories.map((c) => (
                <StaffRow key={c.id} c={c} />
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <Executives data={data} />
      )}
    </div>
  );
}

type Cat = ViewData['employees']['categories'][number];

function StaffRow({ c }: { c: Cat }) {
  const cmd = useCommand();
  const [n, setN] = useState(Math.max(1, c.required - c.headcount - c.pipeline));
  const gap = c.required - c.headcount - c.pipeline;
  return (
    <tr>
      <td className="font-medium">
        {c.label}
        {c.promotions > 0 && <span className="ml-2 text-[11px] text-accent">{c.promotions} in upgrade training</span>}
      </td>
      <td className={`num ${c.headcount < c.required ? 'text-bad' : ''}`}>
        {num(c.headcount)} / {num(c.required)}
      </td>
      <td className="num muted">{c.pipeline ? `+${c.pipeline}` : '-'}</td>
      <td>
        <ScoreBar value={c.skill} />
      </td>
      <td>
        <ScoreBar value={c.morale} />
      </td>
      <td>
        <ScoreBar value={100 - c.fatigue} />
      </td>
      <td className="num">{money(c.annualSalary)}</td>
      <td>
        <select className="input py-1 w-24" value={c.salaryLevel} onChange={(e) => cmd.run({ type: 'staff.setSalary', category: c.id, level: Number(e.target.value) })}>
          {[0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5].map((v) => (
            <option key={v} value={v}>
              {Math.round(v * 100)}%
            </option>
          ))}
          {![0.8, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5].includes(c.salaryLevel) && <option value={c.salaryLevel}>{Math.round(c.salaryLevel * 100)}%</option>}
        </select>
      </td>
      <td>
        <select className="input py-1 w-28" value={c.trainingLevel} onChange={(e) => cmd.run({ type: 'staff.setTraining', category: c.id, level: Number(e.target.value) })}>
          <option value={0}>None</option>
          <option value={1}>Basic</option>
          <option value={2}>Advanced</option>
          <option value={3}>Elite</option>
        </select>
      </td>
      <td>
        <div className="flex items-center gap-1">
          <input className="input py-1 w-16" type="number" min={1} value={n} onChange={(e) => setN(Math.max(1, Number(e.target.value) || 1))} />
          <button className="btn-ghost btn-sm" title={`Fee ${money(c.hireFee)} each, ${c.hireDays} days to join`} disabled={cmd.pending} onClick={() => cmd.run({ type: 'staff.hire', category: c.id, count: n })}>
            <UserPlus size={13} />
          </button>
          <ConfirmButton className="btn-ghost btn-sm text-bad" confirmText="Lay off?" onConfirm={() => cmd.run({ type: 'staff.fire', category: c.id, count: n })}>
            −
          </ConfirmButton>
          {gap > 0 && <Badge tone="amber">need {gap}</Badge>}
        </div>
      </td>
    </tr>
  );
}

function Executives({ data }: { data: ViewData['employees'] }) {
  const cmd = useCommand();
  const [base, setBase] = useState(data.bases[0] ?? '');
  return (
    <div className="grid gap-2 xl:grid-cols-2">
      <Card title="Executive team">
        {data.executives.length === 0 ? (
          <div className="text-sm text-ink-3">No executives yet. Good leaders improve operations, finance, marketing and engineering company-wide.</div>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Name</th>
                <th>Role</th>
                <th>Skill</th>
                <th className="num">Salary</th>
                <th>Contract</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.executives.map((e) => (
                <tr key={e.id}>
                  <td>{e.name}</td>
                  <td>
                    {e.title}
                    {e.base ? ` (${e.base})` : ''}
                  </td>
                  <td>
                    <ScoreBar value={e.skill} />
                  </td>
                  <td className="num">{money(e.salary)}</td>
                  <td className="muted text-xs">{e.contractEnd}</td>
                  <td>
                    <ConfirmButton className="btn-ghost btn-sm text-bad" confirmText="Fire (severance)?" onConfirm={() => cmd.run({ type: 'exec.fire', executiveId: e.id })}>
                      Fire
                    </ConfirmButton>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
      <Card
        title="Candidates"
        actions={
          <label className="flex items-center gap-2 text-xs text-ink-3">
            Hub manager base
            <select className="input py-1 w-24" value={base} onChange={(e) => setBase(e.target.value)}>
              {data.bases.map((b) => (
                <option key={b}>{b}</option>
              ))}
            </select>
          </label>
        }
      >
        <table className="tbl">
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Skill</th>
              <th className="num">Exp.</th>
              <th className="num">Salary /yr</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.candidates.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>{c.title}</td>
                <td>
                  <ScoreBar value={c.skill} />
                </td>
                <td className="num">{num(c.experience)} y</td>
                <td className="num">{money(c.salary)}</td>
                <td>
                  <button className="btn-primary btn-sm" disabled={cmd.pending} onClick={() => cmd.run({ type: 'exec.hire', candidateId: c.id, base: c.role === 'HubManager' ? base : undefined })}>
                    Hire
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}

/** Coverage per staff category: staff on the roster, trainees in the pipeline, and the requirement line. */
function StaffingBoard({ cats }: { cats: ViewData['employees']['categories'] }) {
  return (
    <Card title="Staffing coverage" actions={<span className="text-xs text-ink-3">Bar: on roster, in training. Line: required by schedule.</span>}>
      <div className="grid gap-x-6 gap-y-2.5 md:grid-cols-2 xl:grid-cols-3">
        {cats.map((c) => {
          const max = Math.max(1, c.required, c.headcount + c.pipeline) * 1.1;
          const ok = c.headcount >= c.required;
          const covered = c.headcount + c.pipeline >= c.required;
          return (
            <div key={c.id}>
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-medium">{c.label}</span>
                <span className={`tabular-nums text-xs ${ok ? 'text-ink-3' : covered ? 'text-warn' : 'text-bad'}`}>
                  {num(c.headcount)}
                  {c.pipeline ? ` + ${num(c.pipeline)}` : ''} / {num(c.required)}
                </span>
              </div>
              <div className="relative h-[10px] mt-1 rounded-[3px] bg-head overflow-hidden">
                <div className="absolute inset-y-0 left-0" style={{ width: `${(c.headcount / max) * 100}%`, background: ok ? 'var(--color-good)' : covered ? 'var(--color-warn)' : 'var(--color-bad)' }} />
                <div className="absolute inset-y-0 opacity-40" style={{ left: `${(c.headcount / max) * 100}%`, width: `${(c.pipeline / max) * 100}%`, background: 'var(--color-accent)' }} />
                <div className="absolute inset-y-[-2px] w-[2px] bg-ink" style={{ left: `${(c.required / max) * 100}%` }} />
              </div>
              <div className="flex justify-between text-[11px] text-ink-4 mt-0.5">
                <span>Morale {num(c.morale)}</span>
                <span>Skill {num(c.skill)}</span>
                <span>Fatigue {num(c.fatigue)}</span>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
