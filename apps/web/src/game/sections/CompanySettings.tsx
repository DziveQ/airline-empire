import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { MODEL_SPECS } from '../../three/specs';
import { Save } from 'lucide-react';
import { api, useCommand, useGame, useGameState } from '../../api';
import { Card, PageHeader, Spinner, Field, KV, ConfirmButton } from '../../ui';
import { toast } from '../../toast';
import { PHOTOS, Photo } from '../../art/Photo';

const POSITIONINGS = [
  ['ultra_low_cost', 'Ultra low-cost', 'Lowest fares, dense cabins, ancillary revenue, budget travellers.'],
  ['low_cost', 'Low-cost', 'Cheap fares and simple service.'],
  ['standard', 'Full service', 'Balanced product for all segments.'],
  ['premium', 'Premium', 'Superior service and cabins for business travellers.'],
  ['luxury', 'Luxury', 'Top-tier experience at top-tier fares.'],
] as const;

const COLORS = ['#38bdf8', '#22c55e', '#f43f5e', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#eab308', '#6366f1', '#ef4444'];

export function CompanySettings() {
  const { worldId, exit } = useGame();
  const qc = useQueryClient();
  const s = useGameState().data;
  const cmd = useCommand();
  const [name, setName] = useState(s?.header.name ?? '');
  const [color, setColor] = useState(s?.header.color ?? COLORS[0]);
  if (!s) return <Spinner />;
  const h = s.header;
  return (
    <div className="space-y-2">
      <PageHeader title="Company settings" subtitle={`${h.name} (${h.code})`} />
      <div className="grid gap-2 xl:grid-cols-3">
        <Card title="Branding">
          <div className="space-y-2">
            <Field label="Airline name">
              <input className="input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
            </Field>
            <Field label="Brand color">
              <div className="flex flex-wrap gap-2 pt-1">
                {COLORS.map((c) => (
                  <button key={c} onClick={() => setColor(c)} className={`h-7 w-7 cursor-pointer ring-offset-2 ring-offset-panel ${color === c ? 'ring-2 ring-ink' : ''}`} style={{ background: c }} aria-label={c} />
                ))}
              </div>
            </Field>
            <div className="flex items-center gap-2 bg-field p-2">
              <div className="grid h-10 w-10 place-items-center font-bold text-white" style={{ background: color }}>
                {h.code}
              </div>
              <div className="font-semibold">{name}</div>
            </div>
            <button className="btn-primary" disabled={cmd.pending} onClick={() => cmd.run({ type: 'company.settings', name, color })}>
              <Save size={14} /> Save branding
            </button>
          </div>
        </Card>
        <Card title="Brand positioning">
          <div className="space-y-2">
            {POSITIONINGS.map(([id, label, desc]) => (
              <button key={id} onClick={() => id !== h.positioning && cmd.run({ type: 'company.positioning', positioning: id })} className={`w-full border p-2 text-left cursor-pointer ${h.positioning === id ? 'border-accent bg-sel' : 'border-line hover:border-line-3'}`}>
                <div className="text-sm font-medium">{label}</div>
                <div className="text-xs text-ink-3">{desc}</div>
              </button>
            ))}
            <p className="text-[11px] text-ink-4">Repositioning costs money and temporarily confuses customers (awareness and loyalty drop).</p>
          </div>
        </Card>
        <Card title="Game">
          <KV k="Date" v={s.clock.label} />
          <KV k="World host" v={s.isCreator ? 'You' : 'Another player'} />
          <KV k="Company level" v={h.level} />
          <div className="space-y-2 mt-2">
            <button
              className="btn-ghost w-full"
              onClick={async () => {
                try {
                  await api(`/worlds/${worldId}/save`, { method: 'POST', body: {} });
                  toast('Game saved.', 'good');
                } catch (err) {
                  toast(err instanceof Error ? err.message : 'Save failed', 'bad');
                }
              }}
            >
              Save now
            </button>
            <button className="btn-ghost w-full" onClick={exit}>
              Back to airline list
            </button>
            {s.isCreator && (
              <ConfirmButton
                className="btn-danger w-full"
                confirmText="Delete this world permanently?"
                onConfirm={async () => {
                  try {
                    await api(`/worlds/${worldId}`, { method: 'DELETE' });
                    void qc.invalidateQueries({ queryKey: ['worlds'] });
                    exit();
                  } catch (err) {
                    toast(err instanceof Error ? err.message : 'Delete failed', 'bad');
                  }
                }}
              >
                Delete world
              </ConfirmButton>
            )}
          </div>
          <p className="text-[11px] text-ink-4 mt-2">The world runs in real time and never stops, even when the game is closed. The server saves it every minute.</p>
        </Card>
      </div>
      <Card title="Photo credits" actions={<span className="text-xs text-ink-3">Wikimedia Commons · representative photos</span>}>
        <p className="text-xs text-ink-3 mb-2">Photographs show aircraft types and kinds of places. They are not your aircraft or the specific airport. Each is used under the licence shown; follow a link for full details.</p>
        <div className="grid gap-1.5 md:grid-cols-2 xl:grid-cols-3">
          {Object.entries(PHOTOS).map(([k, p]) => (
            <a key={k} href={p.page} target="_blank" rel="noreferrer" className="flex items-center gap-2 rounded-[6px] border border-line-2 p-1 hover:bg-hover">
              <Photo k={k} small credit={false} className="h-[40px] w-[60px] shrink-0 rounded-[4px]" />
              <span className="min-w-0 text-xs leading-tight">
                <span className="block truncate text-ink-2">{p.caption}</span>
                <span className="block truncate text-ink-4">
                  {p.artist} · {p.license}
                </span>
              </span>
            </a>
          ))}
        </div>
      </Card>
      <Card title="3D model credits">
        <div className="grid gap-1.5 md:grid-cols-2 xl:grid-cols-3">
          {MODEL_SPECS.map((m) => (
            <a key={m.modelId} href={m.credit.url} target="_blank" rel="noreferrer" className="border border-line-2 p-2 text-xs leading-tight hover:bg-hover">
              <span className="block text-ink-2">
                "{m.credit.title}" by {m.credit.author} · {m.credit.licence}
              </span>
              <span className="block text-ink-4">Used for the {m.modelId} 3D view. {m.credit.note}.</span>
            </a>
          ))}
        </div>
      </Card>
    </div>
  );
}
