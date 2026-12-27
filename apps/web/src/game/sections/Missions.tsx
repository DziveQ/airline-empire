import { Check, X as XIcon } from 'lucide-react';
import { useCommand, useView, type ViewData } from '../../api';
import { money, num } from '../../format';
import { Badge, Bar2, Card, ConfirmButton, Empty, PageHeader, Spinner, Stat } from '../../ui';

type Mission = ViewData['missions']['active'][number];

function fmtValue(m: Mission, v: number): string {
  if (m.kind === 'revenue') return money(v);
  if (m.kind === 'cargo') return `${num(v / 1000)} t`;
  if (m.kind === 'awareness') return `${num(v)}%`;
  if (m.kind === 'destination') return v >= 1 ? 'Open' : 'Not yet';
  return num(v);
}

function kindLabel(kind: string): string {
  const s = kind.replace(/([A-Z])/g, ' $1').replace(/_/g, ' ').trim();
  return `${s.charAt(0).toUpperCase()}${s.slice(1)} target`;
}

function Reward({ m }: { m: Mission }) {
  return (
    <span className="tabular-nums text-sm">
      <span className="font-semibold text-good">{money(m.rewardCash)}</span>
      <span className="text-ink-3"> + {num(m.rewardXp)} XP</span>
    </span>
  );
}

export function Missions() {
  const { data } = useView('missions');
  const cmd = useCommand();
  if (!data) return <Spinner />;
  const full = data.active.length >= data.maxActive;
  return (
    <div className="space-y-2">
      <PageHeader title="Missions" subtitle="Optional objectives from partners, governments and investors. Complete them before the deadline for cash and XP." />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Active" value={`${data.active.length} / ${data.maxActive}`} />
        <Stat label="Completed" value={num(data.completed)} tone="text-good" />
        <Stat label="Failed or abandoned" value={num(data.failed)} tone={data.failed ? 'text-bad' : undefined} />
        <Stat label="New offers in" value={`${data.nextRefreshIn} days`} />
      </div>

      <Card title="Active missions" bodyClass={data.active.length ? 'card-b' : ''}>
        {data.active.length === 0 ? (
          <Empty>No active missions. Accept an offer below.</Empty>
        ) : (
          <div className="grid gap-2 lg:grid-cols-3">
            {data.active.map((m) => (
              <div key={m.id} className="tile">
                <div className="micro mb-0.5">{kindLabel(m.kind)}</div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{m.title}</span>
                  <Badge tone={m.daysLeft <= 7 ? 'red' : m.daysLeft <= 20 ? 'amber' : 'slate'}>{m.daysLeft} days left</Badge>
                </div>
                <p className="text-xs text-ink-3 mt-1 min-h-[32px]">{m.description}</p>
                <div className="flex items-center gap-2 mt-2">
                  <Bar2 value={m.ratio} tone={m.ratio >= 1 ? 'bg-good' : 'bg-accent'} />
                  <span className="text-xs tabular-nums whitespace-nowrap text-ink-2">
                    {fmtValue(m, m.progress)} / {fmtValue(m, m.target)}
                  </span>
                </div>
                <div className="flex items-center justify-between mt-2">
                  <Reward m={m} />
                  <ConfirmButton className="btn-sm btn-ghost" confirmText="Abandon?" onConfirm={() => cmd.run({ type: 'mission.abandon', missionId: m.id })}>
                    Abandon
                  </ConfirmButton>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="Offers" actions={full ? <span className="text-xs text-ink-3">Finish an active mission to take another</span> : undefined} bodyClass={data.offers.length ? 'card-b' : ''}>
        {data.offers.length === 0 ? (
          <Empty>No offers right now. Partners send new proposals every month once your airline is flying.</Empty>
        ) : (
          <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-4">
            {data.offers.map((m) => (
              <div key={m.id} className="tile">
                <div className="micro mb-0.5">{kindLabel(m.kind)}</div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{m.title}</span>
                  <span className="text-xs text-ink-4">{m.durationDays} days</span>
                </div>
                <p className="text-xs text-ink-3 mt-1 min-h-[44px]">{m.description}</p>
                <div className="flex items-center justify-between mt-2">
                  <Reward m={m} />
                  <button className="btn-primary btn-sm" disabled={full || cmd.pending} onClick={() => cmd.run({ type: 'mission.accept', missionId: m.id })}>
                    Accept
                  </button>
                </div>
                <div className="text-[11px] text-ink-4 mt-1">Offer expires in {m.daysLeft} days</div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card title="History" bodyClass="">
        {data.log.length === 0 ? (
          <Empty>No missions finished yet.</Empty>
        ) : (
          <table className="tbl">
            <thead>
              <tr>
                <th className="w-8" />
                <th>Mission</th>
                <th>Date</th>
                <th className="text-right">Reward</th>
              </tr>
            </thead>
            <tbody>
              {data.log.map((l, i) => (
                <tr key={i}>
                  <td>{l.success ? <Check size={13} className="text-good" aria-label="Completed" /> : <XIcon size={13} className="text-bad" aria-label="Failed" />}</td>
                  <td>{l.title}</td>
                  <td className="text-ink-3">{l.date}</td>
                  <td className="text-right tabular-nums">{l.success ? money(l.rewardCash) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
