import { useEffect, useState } from 'react';
import { useCommand, useGame, useNow, useView, type ViewData } from '../../api';
import { openFlightRelease } from '../FlightRelease';
import { money, num, pct } from '../../format';
import { Card, Spinner, Empty, Tabs, PageHero, HeroStat, Bar2, Badge, Meter } from '../../ui';

type Data = ViewData['opsControl'];
type Issue = Data['issues'][number];
type Policy = Data['policy'];
type Tab = 'decisions' | 'crew' | 'maintenance' | 'desks';

const hhmm = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString().slice(11, 16) : '-');
const dayHhmm = (ms: number | null | undefined, now: number) => {
  if (!ms) return '-';
  const d = Math.floor(ms / 86_400_000) - Math.floor(now / 86_400_000);
  return `${hhmm(ms)}${d > 0 ? ` +${d}d` : d < 0 ? ` ${d}d` : ''}`;
};
const fmtMin = (m: number) => (m <= 0 ? 'on time' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`);
const left = (ms: number, now: number) => {
  const s = Math.max(0, Math.round((ms - now) / 1000));
  return s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const KIND_LABEL: Record<string, string> = { crew: 'Crew', aircraft: 'Aircraft', defect: 'Defect', curfew: 'Curfew', destination: 'Destination', late: 'Delay' };
const BY_LABEL: Record<string, string> = { player: 'You', staff: 'Staff', rule: 'Duty officer' };

// ------------------------------------------------------------------ Decisions

function IssueCard({ issue, now }: { issue: Issue; now: number }) {
  const cmd = useCommand();
  const urgent = issue.waiting === 'player';
  return (
    <section className={`glass border ${urgent ? 'border-warn-line' : 'border-line'} p-3`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Badge tone={urgent ? 'amber' : 'slate'}>{KIND_LABEL[issue.kind] ?? issue.kind}</Badge>
            <span className="micro">{issue.deskLabel}</span>
          </div>
          <div className="mt-1 text-[13.5px] font-semibold text-ink">{issue.title}</div>
          <div className="text-xs text-ink-3">{issue.detail}</div>
        </div>
        <div className="text-right">
          <div className="micro">{urgent ? 'Your decision, staff act in' : 'Staff deciding, ready in'}</div>
          <div className={`font-mono text-[18px] tabular-nums ${urgent ? 'text-warn' : 'text-ink-2'}`}>{left(issue.decideBy, now)}</div>
          {issue.flight && (
            <button className="btn-ghost btn-sm mt-1" onClick={() => openFlightRelease(issue.flight!.flightId)}>
              Open {issue.flight.flightNo}
            </button>
          )}
        </div>
      </div>
      <div className="mt-2 grid gap-1.5">
        {issue.options.map((o) => (
          <button
            key={o.key}
            disabled={cmd.pending}
            onClick={() => cmd.run({ type: 'ops.decide', issueId: issue.id, option: o.key })}
            className={`opt grid grid-cols-[minmax(0,1fr)_110px_110px] items-center gap-3 text-left ${o.recommended ? 'opt-on' : ''}`}
          >
            <span className="min-w-0">
              <span className="block text-[12.5px] text-ink">
                {o.label} {o.recommended && <span className="ml-1 text-[10.5px] font-semibold uppercase tracking-wide text-accent">Staff pick</span>}
              </span>
              <span className="block text-[11px] text-ink-3">{o.detail}</span>
            </span>
            <span className="text-right">
              <span className="micro block">Delay</span>
              <span className="font-mono text-xs tabular-nums text-ink-2">{o.key === 'cancel' ? 'cancelled' : fmtMin(o.delayMin)}</span>
            </span>
            <span className="text-right">
              <span className="micro block">Est. cost</span>
              <span className={`font-mono text-xs tabular-nums ${o.cost > 0 ? 'text-bad' : 'text-ink-2'}`}>{money(o.cost)}</span>
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Decisions({ data, now }: { data: Data; now: number }) {
  const open = data.issues.filter((i) => !i.resolved);
  const done = data.issues.filter((i) => i.resolved);
  return (
    <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="space-y-2">
        {open.length === 0 ? (
          <Card title="Open decisions" bodyClass="p-3">
            <div className="text-sm text-ink-2">No open decisions.</div>
            <div className="mt-2 grid gap-2 md:grid-cols-3 text-xs text-ink-3">
              <div className="tile p-2.5">
                <div className="micro mb-1">What comes here</div>
                Crews out of duty time or sick, aircraft with defects or late checks, closed destinations, night curfews and delays beyond your limit. Each option shows its delay and estimated cost.
              </div>
              <div className="tile p-2.5">
                <div className="micro mb-1">Who decides</div>
                {data.desks.map((d) => (
                  <div key={d.desk} className="flex justify-between">
                    <span>{d.label}</span>
                    <span className={d.headcount ? 'text-good' : 'text-bad'}>{d.headcount ? `staffed, ${pct(d.quality)}` : 'nobody: asks you'}</span>
                  </div>
                ))}
              </div>
              <div className="tile p-2.5">
                <div className="micro mb-1">Your policy</div>
                <div>Call me: {CALL_ME.find((x) => x.id === data.policy.callMe)?.label}</div>
                <div>Decision window: {data.policy.decisionWindowMin} min</div>
                <div>Cancel beyond: {fmtMin(data.policy.maxDelayMin)} delay</div>
              </div>
            </div>
          </Card>
        ) : (
          open.map((i) => <IssueCard key={i.id} issue={i} now={now} />)
        )}
      </div>
      <Card title="Recent decisions" actions={<span className="text-xs text-ink-4">{done.length}</span>} bodyClass="p-0">
        {done.length === 0 ? (
          <Empty>Nothing decided yet.</Empty>
        ) : (
          <div className="max-h-[560px] overflow-y-auto">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Issue</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {done.map((i) => (
                  <tr key={i.id}>
                    <td className="font-mono tabular-nums">{dayHhmm(i.resolved!.at, now)}</td>
                    <td>
                      <div className="text-ink">{i.title}</div>
                      <div className="text-[11px] text-ink-3">{i.resolved!.text}</div>
                    </td>
                    <td className="text-ink-3">{BY_LABEL[i.resolved!.by]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ Crew

const STATE_TONE: Record<string, string> = { ready: 'text-good', standby: 'text-accent', duty: 'text-flight', rest: 'text-ink-3', training: 'text-warn', off: 'text-bad' };

function Crew({ data, now }: { data: Data; now: number }) {
  const { goto } = useGame();
  const [base, setBase] = useState('all');
  const cr = data.crew;
  const bases = [...new Set(cr.groups.map((g) => g.base))];
  const list = base === 'all' ? cr.list : cr.list.filter((p) => p.base === base);
  return (
    <div className="space-y-2.5">
      <div className="grid gap-2.5 xl:grid-cols-[360px_minmax(0,1fr)]">
        <Card title="Pilots and crew pairs" bodyClass="p-3 space-y-2 text-xs">
          <div className="grid grid-cols-2 gap-2">
            <div className="tile p-2">
              <div className="micro">Captains</div>
              <div className="font-mono text-[18px] text-ink">{num(cr.pilots)}</div>
            </div>
            <div className="tile p-2">
              <div className="micro">First officers</div>
              <div className="font-mono text-[18px] text-ink">{num(cr.firstOfficers)}</div>
            </div>
          </div>
          <Meter label="Crew pairs rostered" value={cr.pairs} max={Math.max(1, cr.pairsTarget)} display={`${cr.pairs} / ${cr.pairsTarget}`} />
          <p className="text-ink-3">
            A pair is one captain and one first officer. About 80% of pilots are available on a given day (leave, training, days off). Long sectors need augmented crews: a third or fourth pilot, which here takes a second pair.
          </p>
          <p className="text-ink-3">Duty limits follow EASA ORO.FTL: flight duty period by local report time and sectors, rest at least as long as the duty (12 h at home, 10 h away) and at most 60 duty hours in 7 days.</p>
          <button className="btn-ghost btn-sm" onClick={() => goto('employees')}>
            Hire pilots
          </button>
        </Card>
        <Card title="Pairs by base and type rating" bodyClass="p-0">
          {cr.groups.length === 0 ? (
            <Empty>No crew pairs yet. Hire captains and first officers in Employees.</Empty>
          ) : (
            <table className="tbl">
              <thead>
                <tr>
                  <th>Base</th>
                  <th>Rating</th>
                  <th className="text-right">Pairs</th>
                  <th className="text-right">Available</th>
                  <th className="text-right">Standby</th>
                  <th className="text-right">On duty</th>
                  <th className="text-right">Resting</th>
                  <th className="text-right">Training</th>
                  <th className="text-right">Sick/off</th>
                  <th className="text-right">Away</th>
                </tr>
              </thead>
              <tbody>
                {cr.groups.map((g) => (
                  <tr key={g.base + g.rating}>
                    <td className="font-mono">{g.base}</td>
                    <td>{g.rating}</td>
                    <td className="text-right tabular-nums">{g.total}</td>
                    <td className="text-right tabular-nums text-good">{g.ready}</td>
                    <td className="text-right tabular-nums text-accent">{g.standby}</td>
                    <td className="text-right tabular-nums text-flight">{g.duty}</td>
                    <td className="text-right tabular-nums">{g.rest}</td>
                    <td className="text-right tabular-nums text-warn">{g.training}</td>
                    <td className="text-right tabular-nums text-bad">{g.off}</td>
                    <td className="text-right tabular-nums" title="At an outstation (slip crew or after a flight)">{g.away}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
      <Card
        title={`Crew pairs · ${num(list.length)}`}
        actions={
          <select className="input w-auto" value={base} onChange={(e) => setBase(e.target.value)}>
            <option value="all">All bases</option>
            {bases.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        }
        bodyClass="p-0"
      >
        <div className="max-h-[420px] overflow-y-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Pair</th>
                <th>Base</th>
                <th>Rating</th>
                <th>At</th>
                <th>State</th>
                <th>Aircraft / flight</th>
                <th>Duty (UTC)</th>
                <th className="text-right">Sectors</th>
                <th>Rest until</th>
                <th className="text-right">Duty 7 d</th>
              </tr>
            </thead>
            <tbody>
              {list.map((p) => (
                <tr key={p.id}>
                  <td className="font-mono">{p.id}</td>
                  <td className="font-mono">{p.base}</td>
                  <td>{p.rating}</td>
                  <td className={`font-mono ${p.loc !== p.base ? 'text-warn' : ''}`}>{p.loc}</td>
                  <td className={STATE_TONE[p.state]}>
                    {p.stateLabel}
                    {p.freeAt && p.state !== 'rest' ? <span className="text-ink-4"> until {dayHhmm(p.freeAt, now)}</span> : null}
                  </td>
                  <td>
                    {p.flight ? (
                      <button className="text-accent hover:underline" onClick={() => openFlightRelease(p.flight!.flightId)}>
                        {p.flight.flightNo} {p.flight.route}
                      </button>
                    ) : (
                      <span className="font-mono text-ink-3">{p.registration || '-'}</span>
                    )}
                  </td>
                  <td className="font-mono tabular-nums text-ink-3">{p.dutyStart ? `${dayHhmm(p.dutyStart, now)} - ${dayHhmm(p.dutyEnd, now)}` : '-'}</td>
                  <td className="text-right tabular-nums">
                    {p.sectors || '-'}
                    {p.pilots > 2 ? <span className="text-ink-4"> ({p.pilots} pilots)</span> : null}
                    {p.discretionMin > 0 ? <span className="text-warn" title="Commander's discretion used"> +{p.discretionMin}m</span> : null}
                  </td>
                  <td className="font-mono tabular-nums text-ink-3">{dayHhmm(p.restUntil, now)}</td>
                  <td className={`text-right tabular-nums ${p.duty7h > 50 ? 'text-warn' : ''}`}>{p.duty7h} h</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ Maintenance

type Ac = Data['maintenance']['fleet'][number];

function CheckCell({ ac, type }: { ac: Ac; type: 'A' | 'C' }) {
  const cmd = useCommand();
  const ck = type === 'A' ? ac.a : ac.c;
  const tone = ck.share >= 1 ? 'bg-bad' : ck.share >= 0.85 ? 'bg-warn' : 'bg-good';
  const canStart = !ac.inFlight && !ac.work && ac.status === 'active' && ck.site;
  return (
    <div className="min-w-[150px]">
      <div className="flex justify-between text-[11px]">
        <span className={ck.share >= 1 ? 'text-bad' : ck.share >= 0.85 ? 'text-warn' : 'text-ink-3'}>{ck.share >= 1 ? 'Due' : ck.text}</span>
        <span className="tabular-nums text-ink-4">{pct(Math.min(ck.share, 9.99))}</span>
      </div>
      <Bar2 value={Math.min(1, ck.share)} tone={tone} className="mt-0.5" />
      {canStart && ck.share >= 0.5 && (
        <button
          className="btn-ghost btn-sm mt-1"
          disabled={cmd.pending}
          title={ck.site!.third ? 'No free own hangar slot here: a third-party MRO does it (dearer and slower).' : 'Own hangar slot and engineers.'}
          onClick={() => cmd.run({ type: 'maintenance.check', aircraftId: ac.id, check: type })}
        >
          Start {type}-check · {num(ck.site!.hours)} h · {money(ck.site!.cost, { compact: true })}
          {ck.site!.third ? ' (MRO)' : ''}
        </button>
      )}
    </div>
  );
}

function Maintenance({ data, now }: { data: Data; now: number }) {
  const cmd = useCommand();
  const m = data.maintenance;
  const defects = m.fleet.reduce((s, a) => s + a.defects.length, 0);
  return (
    <div className="space-y-2.5">
      <div className="grid gap-2 md:grid-cols-4">
        <div className="tile p-2.5">
          <div className="micro">Engineers</div>
          <div className="font-mono text-[18px] text-ink">
            {num(m.engineers.spare)} <span className="text-xs text-ink-3">spare of {num(m.engineers.headcount)}</span>
          </div>
        </div>
        <div className="tile p-2.5">
          <div className="micro">In work</div>
          <div className="font-mono text-[18px] text-ink">{m.fleet.filter((a) => a.work).length}</div>
        </div>
        <div className="tile p-2.5">
          <div className="micro">Open tech-log items</div>
          <div className={`font-mono text-[18px] ${defects ? 'text-warn' : 'text-ink'}`}>{defects}</div>
        </div>
        <div className="tile p-2.5">
          <div className="micro">Checks due</div>
          <div className={`font-mono text-[18px] ${m.fleet.some((a) => a.a.share >= 1 || a.c.share >= 1) ? 'text-bad' : 'text-ink'}`}>{m.fleet.filter((a) => a.a.share >= 1 || a.c.share >= 1).length}</div>
        </div>
      </div>
      <Card title="Fleet maintenance" actions={<span className="text-xs text-ink-4">A and C checks by flight hours, cycles or calendar, whichever comes first</span>} bodyClass="p-0">
        {m.fleet.length === 0 ? (
          <Empty>No aircraft.</Empty>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th>Aircraft</th>
                <th>At</th>
                <th>A-check</th>
                <th>C-check</th>
                <th>Daily check</th>
                <th>Hangar work</th>
                <th>Tech log (MEL)</th>
              </tr>
            </thead>
            <tbody>
              {m.fleet.map((ac) => (
                <tr key={ac.id} className="align-top">
                  <td>
                    <div className="font-mono text-ink">{ac.registration}</div>
                    <div className="text-[11px] text-ink-4">
                      {ac.model} · {num(ac.flightHours)} FH · {num(ac.cycles)} FC
                    </div>
                  </td>
                  <td className="font-mono">{ac.inFlight ? <span className="text-flight">in flight</span> : ac.location}</td>
                  <td>
                    <CheckCell ac={ac} type="A" />
                  </td>
                  <td>
                    <CheckCell ac={ac} type="C" />
                  </td>
                  <td className="font-mono tabular-nums text-ink-3">{dayHhmm(ac.lastDailyAt, now)}</td>
                  <td>
                    {ac.work ? (
                      <div className="text-xs">
                        <div className="text-warn">{ac.work.label}</div>
                        <div className="text-ink-4">
                          {ac.work.airport}
                          {ac.work.third ? ' (MRO)' : ''} · until {dayHhmm(ac.work.doneAt, now)}
                        </div>
                      </div>
                    ) : (
                      <span className="text-ink-4">-</span>
                    )}
                  </td>
                  <td>
                    {ac.defects.length === 0 ? (
                      <span className="text-ink-4">Clear</span>
                    ) : (
                      <div className="space-y-1">
                        {ac.defects.map((d) => (
                          <div key={d.id} className="text-xs">
                            <div className={d.mel ? 'text-warn' : 'text-bad'}>
                              {d.name} <span className="text-ink-4">ATA {d.ata}</span>
                            </div>
                            <div className="text-ink-4">
                              {d.pending ? 'Decision pending' : d.dueAt ? `MEL cat. ${d.mel}: fix by ${dayHhmm(d.dueAt, now)} (${left(d.dueAt, now)})` : 'No-go: repair needed'}
                            </div>
                            {d.repair && (
                              <button className="btn-ghost btn-sm mt-0.5" disabled={cmd.pending} onClick={() => cmd.run({ type: 'maintenance.repair', aircraftId: ac.id, defectId: d.id })}>
                                Repair now · ready {hhmm(d.repair.doneAt)} · {money(d.repair.cost, { compact: true })}
                                {d.repair.partsShipped ? ' · parts shipped' : ''}
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ Desks and policy

const CALL_ME: { id: Policy['callMe']; label: string; hint: string }[] = [
  { id: 'never', label: 'Never', hint: 'Staff decide everything.' },
  { id: 'major', label: 'Major', hint: 'Ask me about cancellations, delays of an hour or more and costs over 20,000 USD.' },
  { id: 'always', label: 'Always', hint: 'Ask me about every disruption.' },
];

function Toggle({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" onClick={() => onChange(!value)} className={`opt flex w-full items-start gap-2 text-left ${value ? 'opt-on' : ''}`} aria-pressed={value}>
      <span className={`mt-0.5 font-mono text-[11px] ${value ? 'text-good' : 'text-ink-4'}`}>{value ? 'ON' : 'OFF'}</span>
      <span>
        <span className="block text-[12.5px] text-ink">{label}</span>
        <span className="block text-[11px] text-ink-3">{hint}</span>
      </span>
    </button>
  );
}

function PolicyCard({ policy }: { policy: Policy }) {
  const cmd = useCommand();
  const [p, setP] = useState(policy);
  useEffect(() => setP(policy), [policy]);
  const changed = JSON.stringify(p) !== JSON.stringify(policy);
  const set = <K extends keyof Policy>(k: K, v: Policy[K]) => setP({ ...p, [k]: v });
  return (
    <Card title="Operations policy" actions={<span className="text-xs text-ink-4">your staff follow it</span>} bodyClass="p-3 space-y-3">
      <div>
        <div className="label mb-1">Call me</div>
        <div className="flex">
          {CALL_ME.map((x) => (
            <button key={x.id} onClick={() => set('callMe', x.id)} className={`hud-btn flex-1 ${p.callMe === x.id ? 'hud-btn-on' : ''}`}>
              {x.label}
            </button>
          ))}
        </div>
        <p className="mt-1 text-[11px] text-ink-3">{CALL_ME.find((x) => x.id === p.callMe)?.hint} Desks with nobody on them always ask you.</p>
      </div>
      <label className="block text-xs text-ink-3">
        Maximum delay before cancelling <span className="font-mono text-ink">{fmtMin(p.maxDelayMin)}</span>
        <input type="range" min={30} max={720} step={15} value={p.maxDelayMin} onChange={(e) => set('maxDelayMin', Number(e.target.value))} className="w-full" />
      </label>
      <label className="block text-xs text-ink-3">
        Time you have to decide <span className="font-mono text-ink">{p.decisionWindowMin} min</span>
        <input type="range" min={2} max={60} value={p.decisionWindowMin} onChange={(e) => set('decisionWindowMin', Number(e.target.value))} className="w-full" />
      </label>
      <label className="block text-xs text-ink-3">
        Crew pairs on standby at each base <span className="font-mono text-ink">{p.standbyPct}%</span>
        <input type="range" min={0} max={30} value={p.standbyPct} onChange={(e) => set('standbyPct', Number(e.target.value))} className="w-full" />
      </label>
      <div className="grid gap-1.5">
        <Toggle label="Aircraft swaps" hint="Staff may move a flight to an idle aircraft at the same airport." value={p.allowSwap} onChange={(v) => set('allowSwap', v)} />
        <Toggle label="Crew positioning" hint="Staff may fly rested crews in as passengers (tickets are charged)." value={p.allowPositioning} onChange={(v) => set('allowPositioning', v)} />
        <Toggle label="Defer defects under the MEL" hint="Off: every defect is repaired before the next flight." value={p.deferDefects} onChange={(v) => set('deferDefects', v)} />
        <Toggle label="Commander's discretion" hint="Allow captains to extend a duty by up to 2 h (3 h augmented) after an unforeseen delay." value={p.commanderDiscretion} onChange={(v) => set('commanderDiscretion', v)} />
      </div>
      <button className="btn btn-primary btn-sm w-full" disabled={!changed || cmd.pending} onClick={() => cmd.run({ type: 'ops.policy', policy: p })}>
        Save policy
      </button>
    </Card>
  );
}

function Desks({ data }: { data: Data }) {
  const { goto } = useGame();
  return (
    <div className="grid gap-2.5 xl:grid-cols-[minmax(0,1fr)_420px]">
      <div className="space-y-2">
        {data.desks.map((d) => (
          <Card key={d.desk} title={d.label} actions={<span className="text-xs text-ink-4">{d.staffLabel}</span>} bodyClass="p-3">
            <div className="grid gap-3 md:grid-cols-[1fr_1fr_1fr_auto] md:items-center">
              <Meter label="Staffed" value={d.headcount} max={Math.max(1, d.required)} display={`${d.headcount} / ${d.required}`} />
              <Meter label="Skill" value={d.skill} max={100} display={d.skill} />
              <Meter label="Quality" value={d.quality} display={pct(d.quality)} />
              <button className="btn-ghost btn-sm" onClick={() => goto('employees')}>
                Hire
              </button>
            </div>
            <p className="mt-2 text-[11px] text-ink-3">
              {d.headcount === 0
                ? 'Nobody on this desk: every decision comes to you, and if you do not answer the duty officer takes a cautious default (standby, a short delay, else cancel).'
                : `Decides in about ${d.responseMin} min. Low quality means slower decisions and more often a worse option than the cheapest.`}
            </p>
          </Card>
        ))}
      </div>
      <PolicyCard policy={data.policy} />
    </div>
  );
}

// ------------------------------------------------------------------ Section

export function OpsControl() {
  const now = useNow(1000);
  const { data } = useView('opsControl');
  const [tab, setTab] = useState<Tab>('decisions');
  if (!data) return <Spinner />;
  const open = data.issues.filter((i) => !i.resolved);
  const cr = data.crew;
  const m = data.maintenance;
  const ready = cr.groups.reduce((s, g) => s + g.ready + g.standby, 0);
  const due = m.fleet.filter((a) => a.a.share >= 0.85 || a.c.share >= 0.85).length;
  return (
    <div className="space-y-2.5">
      <PageHero photo="apron2" kicker="Operations control" title="Operations control" subtitle="Disruption decisions, crew rostering, maintenance and the staff who run them while you are away. Times in UTC.">
        <HeroStat label="Your decisions" value={data.waiting} sub="waiting for you" tone={data.waiting ? 'text-[#f2b54b]' : undefined} />
        <HeroStat label="Open issues" value={open.length} sub="being handled" />
        <HeroStat label="Crew pairs" value={`${ready} / ${cr.pairs}`} sub="available or standby" />
        <HeroStat label="Checks due soon" value={due} sub="85% of interval or more" tone={due ? 'text-[#f2b54b]' : undefined} />
        <HeroStat label="In the hangar" value={m.fleet.filter((a) => a.work).length} sub="checks, repairs, upgrades" />
      </PageHero>
      <Tabs
        tabs={[
          { id: 'decisions', label: `Decisions${data.waiting ? ` (${data.waiting})` : ''}` },
          { id: 'crew', label: 'Crew' },
          { id: 'maintenance', label: 'Maintenance' },
          { id: 'desks', label: 'Desks & policy' },
        ]}
        value={tab}
        onChange={setTab}
      />
      {tab === 'decisions' && <Decisions data={data} now={now} />}
      {tab === 'crew' && <Crew data={data} now={now} />}
      {tab === 'maintenance' && <Maintenance data={data} now={now} />}
      {tab === 'desks' && <Desks data={data} />}
    </div>
  );
}
