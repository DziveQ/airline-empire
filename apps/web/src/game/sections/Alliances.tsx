import { useCommand, useGame, useView } from '../../api';
import { money, num } from '../../format';
import { Badge, Card, ConfirmButton, KV, PageHeader, Spinner } from '../../ui';

export function Alliances() {
  const { data } = useView('alliances');
  const cmd = useCommand();
  const { goto } = useGame();
  if (!data) return <Spinner />;
  const mine = data.alliances.find((a) => a.id === data.mine);
  return (
    <div className="space-y-2">
      <PageHeader title="Alliances" subtitle="Partner with other airlines for network reach, shared lounges and frequent-flyer reciprocity." />
      <div className="grid gap-2 lg:grid-cols-[1fr_320px]">
        <Card title={mine ? `Member of ${mine.name}` : 'Your status'}>
          {mine ? (
            <div className="space-y-1">
              <p className="text-sm text-ink-2">
                Partners have bases at <span className="font-semibold">{data.partnerBases.length}</span> airports. Your routes touching those airports are more attractive and you pay less for handling there.
              </p>
              {data.partnerBases.length > 0 && <p className="text-xs text-ink-3 font-mono break-words">{data.partnerBases.join(' ')}</p>}
              <KV k="Monthly dues" v={money(data.myDues * 100)} />
            </div>
          ) : data.eligible ? (
            <p className="text-sm text-ink-2">You meet every requirement. Choose an alliance below.</p>
          ) : (
            <div>
              <p className="text-sm text-ink-2 mb-1">You cannot join an alliance yet:</p>
              <ul className="list-disc pl-5 text-sm text-ink-3 space-y-0.5">
                {data.reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </div>
          )}
        </Card>
        <Card title="Membership terms">
          <KV k="Joining fee" v={money(data.rules.joinFee * 100)} />
          <KV k="Monthly dues" v={`$${num(data.rules.duesBase / 1000)}K + $${num(data.rules.duesPerAircraft / 1000)}K per aircraft`} />
          <KV k="Demand bonus at partner bases" v={`+${Math.round(data.rules.partnerUtility * 100)} pts`} />
          <KV k="Handling at partner bases" v={`-${Math.round(data.rules.partnerHandling * 100)}%`} />
          <KV k="Loyalty growth" v={`+${Math.round(data.rules.loyaltyBonus * 100)}%`} />
          <KV k="Requirements" v={`Lv ${data.rules.minLevel}, ${data.rules.minFleet} aircraft, rep ${data.rules.minReputation}`} />
        </Card>
      </div>

      <div className="grid gap-2 xl:grid-cols-3">
        {data.alliances.map((a) => {
          const isMine = a.id === data.mine;
          return (
            <Card
              key={a.id}
              className="alliance"
              title={
                <span className="flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5" style={{ background: a.color }} aria-hidden />
                  {a.name}
                </span>
              }
              actions={isMine ? <Badge tone="blue">Your alliance</Badge> : a.full ? <Badge>Full</Badge> : undefined}
            >
              <p className="text-xs italic text-ink-3 mb-2">{a.motto}</p>
              <div className="grid grid-cols-4 gap-1 mb-2 text-center">
                {[
                  ['Members', a.members.length],
                  ['Aircraft', a.fleet],
                  ['Routes', a.routes],
                  ['Airports', a.destinations],
                ].map(([k, v]) => (
                  <div key={k} className="tile py-1">
                    <div className="text-[11px] text-ink-3">{k}</div>
                    <div className="text-base font-semibold tabular-nums">{num(v as number)}</div>
                  </div>
                ))}
              </div>
              {a.members.length === 0 ? (
                <p className="text-sm text-ink-3 py-3 text-center">No members yet. Founding members shape the network.</p>
              ) : (
                <table className="tbl">
                  <thead>
                    <tr>
                      <th>Airline</th>
                      <th className="text-right">Fleet</th>
                      <th className="text-right">Routes</th>
                      <th className="text-right">Rep.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.members.map((m) => (
                      <tr key={m.id} className={m.isAI ? 'cursor-pointer' : ''} onClick={() => m.isAI && goto('competitors')}>
                        <td>
                          <span className="inline-block w-2 h-2 mr-1.5 align-middle" style={{ background: m.color }} aria-hidden />
                          <span className="font-medium">{m.name}</span> <span className="text-ink-4 text-xs">{m.code}</span>
                        </td>
                        <td className="text-right tabular-nums">{m.fleet}</td>
                        <td className="text-right tabular-nums">{m.routes}</td>
                        <td className="text-right tabular-nums">{Math.round(m.reputation)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              <div className="mt-2 flex justify-end">
                {isMine ? (
                  <ConfirmButton confirmText="Leave? Reputation -2" onConfirm={() => cmd.run({ type: 'alliance.leave' })}>
                    Leave alliance
                  </ConfirmButton>
                ) : (
                  <button className="btn-primary btn-sm" disabled={!!data.mine || !data.eligible || a.full || cmd.pending} onClick={() => cmd.run({ type: 'alliance.join', allianceId: a.id })}>
                    Join for {money(data.rules.joinFee * 100)}
                  </button>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
