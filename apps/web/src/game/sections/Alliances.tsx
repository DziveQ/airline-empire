import { useCommand, useGame, useView } from '../../api';
import { money, num } from '../../format';
import { Badge, Card, ConfirmButton, KV, PageHeader, Spinner } from '../../ui';
import type { ViewData } from '../../api';
import { MapCanvas } from '../MapCanvas';
import { AirlineLogo } from '../../art/AirlineLogo';

/** Every alliance's combined route network, each drawn in its alliance color. */
function AllianceMap({ alliances }: { alliances: ViewData['alliances']['alliances'] }) {
  const airports = useView('airports');
  const map = useView('map');
  const colorOf = new Map<string, string>();
  for (const a of alliances) for (const m of a.members) colorOf.set(m.id, a.color);
  const m = map.data;
  const filtered = m
    ? {
        routes: m.routes.filter((r) => colorOf.has(r.companyId)).map((r) => ({ ...r, own: false, color: colorOf.get(r.companyId)! })),
        flights: [],
        bases: m.bases.filter((b) => colorOf.has(b.companyId)).map((b) => ({ ...b, own: false, color: colorOf.get(b.companyId)! })),
      }
    : undefined;
  return (
    <Card
      title="Alliance networks"
      actions={
        <span className="flex items-center gap-3 text-xs text-ink-3">
          {alliances.map((a) => (
            <span key={a.id} className="inline-flex items-center gap-1.5">
              <span className="w-3 h-[3px] rounded-full" style={{ background: a.color }} />
              {a.name}
            </span>
          ))}
        </span>
      }
    >
      {airports.data && <MapCanvas airports={airports.data} map={filtered} layers={{ competitorRoutes: true, allAirports: false, flights: false, congestion: false, demand: false }} tintCompetitors legend={false} height="h-[300px]" overlay={filtered && filtered.routes.length === 0 ? <div className="absolute inset-0 grid place-items-center pointer-events-none"><span className="rounded-[6px] bg-navy/90 border border-navy-line px-3 py-1.5 text-sm text-navy-text">No alliance has members with routes yet.</span></div> : undefined} />}
    </Card>
  );
}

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

      <AllianceMap alliances={data.alliances} />
      <div className="grid gap-2 xl:grid-cols-3">
        {data.alliances.map((a) => {
          const isMine = a.id === data.mine;
          return (
            <Card
              key={a.id}
              className="alliance"
              title={
                <span className="flex items-center gap-2">
                  <span className="inline-block w-2.5 h-2.5 rounded-[2px]" style={{ background: a.color }} aria-hidden />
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
                          <span className="inline-flex items-center gap-1.5">
                            <AirlineLogo code={m.code} color={m.color} size={18} />
                            <span className="font-medium">{m.name}</span> <span className="text-ink-4 text-xs">{m.code}</span>
                          </span>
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
