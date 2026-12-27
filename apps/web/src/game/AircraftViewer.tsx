/**
 * 3D aircraft view with the part panel: condition, level, stats, upgrades
 * with before/after values, cost, downtime and requirements, and a live
 * countdown while the aircraft is in the hangar. Opened from Fleet and the map.
 */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Check, Lock, X as XIcon } from 'lucide-react';
import { useCommand, useGame, useNow, useView, type ViewData } from '../api';
import { money, num } from '../format';
import { ConfirmButton, Spinner } from '../ui';
import { specFor, type PartGroupId, type PartVolume } from '../three/specs';
import type { PartInfo, ViewMode } from '../three/AircraftScene';

const AircraftScene = lazy(() => import('../three/AircraftScene'));

type Parts = ViewData['aircraftParts'];
type Part = Parts['parts'][number];
type Option = Part['options'][number];

const listeners = new Set<(id: string | null) => void>();
export function openAircraft3D(aircraftId: string): void {
  for (const l of listeners) l(aircraftId);
}

export function AircraftViewerHost() {
  const [id, setId] = useState<string | null>(null);
  useEffect(() => {
    listeners.add(setId);
    return () => {
      listeners.delete(setId);
    };
  }, []);
  return id ? <AircraftViewer aircraftId={id} onClose={() => setId(null)} /> : null;
}

const devMode = () => new URLSearchParams(window.location.search).has('dev') || localStorage.getItem('ae.dev') === '1';

function countdown(ms: number): string {
  if (ms <= 0) return 'finishing';
  const h = Math.floor(ms / 3_600_000);
  const m = Math.floor((ms % 3_600_000) / 60_000);
  const s = Math.floor((ms % 60_000) / 1000);
  return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
}

function condTone(c: number | null): string {
  return c === null ? 'text-ink-3' : c >= 0.6 ? 'text-good' : c >= 0.3 ? 'text-warn' : 'text-bad';
}

function AircraftViewer({ aircraftId, onClose }: { aircraftId: string; onClose: () => void }) {
  const { data: d, error } = useView('aircraftParts', aircraftId);
  const spec = d ? specFor(d.modelId) : null;
  const [mode, setMode] = useState<ViewMode>('exterior');
  const [selected, setSelected] = useState<PartGroupId | null>(null);
  const [edit, setEdit] = useState(false);
  const [missing, setMissing] = useState(false);
  const [volumes, setVolumes] = useState<PartVolume[] | null>(null);
  const dev = useMemo(devMode, []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      if (selected) setSelected(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [selected, onClose]);
  const partInfo = useMemo(() => {
    const r = {} as Record<PartGroupId, PartInfo>;
    for (const p of d?.parts ?? []) r[p.id as PartGroupId] = { label: p.label, condition: p.condition, level: p.level, maxLevel: p.maxLevel };
    return r;
  }, [d]);
  const vols = volumes ?? spec?.parts ?? [];
  const part = d?.parts.find((p) => p.id === selected) ?? null;
  return (
    <div role="dialog" aria-modal="true" className="fixed inset-0 z-50 flex bg-black/70 backdrop-blur-[2px] p-3" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="window-in relative flex min-h-0 flex-1 overflow-hidden border border-line bg-ws shadow-[0_24px_64px_rgb(0_0_0/0.6)]">
        {/* Scene */}
        <div className="relative min-w-0 flex-1">
          {error ? (
            <div className="p-6 text-sm text-bad">{(error as Error).message}</div>
          ) : !d ? (
            <Spinner />
          ) : !spec ? (
            <div className="p-6 text-sm text-ink-3">No 3D model for the {d.model} yet. Phase 7 adds more aircraft types.</div>
          ) : (
            <Suspense fallback={<Spinner label="Loading 3D view..." />}>
              <AircraftScene spec={spec} mode={mode} parts={partInfo} selected={selected} onSelect={setSelected} edit={edit} volumes={vols} onVolumes={setVolumes} onMissing={() => setMissing(true)} />
            </Suspense>
          )}
          {d && (
            <div className="pointer-events-none absolute left-3 top-3 flex flex-col gap-2">
              <div className="glass pointer-events-auto px-3 py-2">
                <div className="font-mono text-lg font-semibold leading-tight text-ink">{d.registration}</div>
                <div className="text-xs text-ink-3">
                  {d.model} · {d.inFlight ? 'in flight' : d.work ? `in the hangar at ${d.work.airport}` : `on the ground at ${d.location}`} · {num(d.flightHours)} FH · {num(d.cycles)} cycles
                </div>
              </div>
              <div className="glass pointer-events-auto flex p-1">
                {(['exterior', 'xray'] as const).map((m) => (
                  <button key={m} className={`hud-btn !h-[28px] ${mode === m ? 'hud-btn-on' : ''}`} onClick={() => setMode(m)} aria-pressed={mode === m}>
                    {m === 'exterior' ? 'Exterior' : 'X-ray (condition)'}
                  </button>
                ))}
              </div>
              {mode === 'xray' && (
                <div className="glass pointer-events-auto flex flex-col gap-1 px-3 py-2 text-[11px] text-ink-2">
                  {[
                    ['#22c58b', 'Good (60% or more)'],
                    ['#f5b63f', 'Due soon (30-60%)'],
                    ['#f0524f', 'Overdue (under 30%)'],
                    ['#4a7dff', 'No wear tracking'],
                  ].map(([c, t]) => (
                    <span key={t} className="inline-flex items-center gap-2">
                      <span className="h-2.5 w-3.5" style={{ background: c }} /> {t}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
          {missing && spec && (
            <div className="absolute inset-x-3 top-[118px] max-w-[520px] border border-warn-line bg-warn-bg px-3 py-2 text-xs text-warn">
              The 3D model file {spec.file} could not be loaded, so a labelled placeholder is shown. Save the model from {spec.credit.url} as <span className="font-mono">{spec.saveAs}</span>.
            </div>
          )}
          {spec && (
            <div className="absolute bottom-2 left-3 right-3 flex flex-wrap items-end justify-between gap-2 text-[10.5px] text-ink-4">
              <span>
                Drag to orbit, scroll to zoom, click a part. Model: "{spec.credit.title}" by {spec.credit.author}, {spec.credit.licence} (
                <a className="underline hover:text-ink-2" href={spec.credit.url} target="_blank" rel="noreferrer">
                  source
                </a>
                ). {spec.credit.note}.
              </span>
              {dev && (
                <button className={`hud-btn !h-[26px] !text-xs ${edit ? 'hud-btn-on' : ''}`} onClick={() => setEdit((v) => !v)}>
                  {edit ? 'Close volume editor' : 'Edit part volumes'}
                </button>
              )}
            </div>
          )}
          {edit && spec && <VolumeEditor volumes={vols} spec={spec} onReset={() => setVolumes(null)} />}
        </div>
        {/* Panel */}
        <aside className="flex w-[400px] shrink-0 flex-col border-l border-line bg-panel">
          <div className="flex h-[46px] items-center justify-between border-b border-line-2 pl-4 pr-2">
            <h2 className="text-base font-semibold text-ink">{part ? part.label : 'Aircraft parts'}</h2>
            <button className="grid h-[30px] w-[30px] place-items-center text-ink-3 hover:bg-head hover:text-ink" onClick={onClose} aria-label="Close">
              <XIcon size={16} />
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-3">
            {!d ? null : (
              <>
                {d.work && <WorkBanner work={d.work} />}
                {part ? <PartDetail d={d} part={part} onBack={() => setSelected(null)} onClose={onClose} /> : <PartList d={d} onPick={(id) => setSelected(id as PartGroupId)} />}
              </>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

function WorkBanner({ work }: { work: NonNullable<Parts['work']> }) {
  const now = useNow(1000);
  const total = work.doneAt - work.startAt;
  const f = Math.min(1, Math.max(0, (now - work.startAt) / total));
  return (
    <div className="mb-3 border border-warn-line bg-warn-bg p-2.5">
      <div className="flex justify-between text-xs">
        <span className="font-semibold text-warn">In the hangar: {work.name}</span>
        <span className="font-mono tabular-nums text-ink">{countdown(work.doneAt - now)}</span>
      </div>
      <div className="mt-1.5 h-[5px] bg-line-2">
        <div className="h-full bg-warn" style={{ width: `${f * 100}%` }} />
      </div>
      <div className="mt-1 text-[11px] text-ink-3">Grounded at {work.airport}; back in service {new Date(work.doneAt).toISOString().slice(11, 16)} UTC.</div>
    </div>
  );
}

function PartList({ d, onPick }: { d: Parts; onPick: (id: string) => void }) {
  return (
    <div className="space-y-2">
      <p className="text-xs text-ink-3">Click a part on the aircraft or below. Upgrades need research, money, spare engineers and a free hangar slot where the aircraft is parked, and ground it for the work.</p>
      {d.parts.map((p) => (
        <button key={p.id} onClick={() => onPick(p.id)} className="opt w-full cursor-pointer p-2.5 text-left transition-colors hover:bg-hover active:scale-[0.99]">
          <div className="flex items-baseline justify-between">
            <span className="text-sm font-semibold text-ink">{p.label}</span>
            <span className="font-mono text-xs text-ink-3">
              Level {p.level}/{p.maxLevel}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-2 text-xs">
            {p.condition === null ? (
              <span className="text-ink-3">No wear tracking</span>
            ) : (
              <>
                <div className="h-[5px] flex-1 bg-line-2">
                  <div className={`h-full ${p.condition >= 0.6 ? 'bg-good' : p.condition >= 0.3 ? 'bg-warn' : 'bg-bad'}`} style={{ width: `${p.condition * 100}%` }} />
                </div>
                <span className={`tabular-nums ${condTone(p.condition)}`}>Condition {Math.round(p.condition * 100)}%</span>
              </>
            )}
          </div>
          <div className="mt-1 text-[11px] text-ink-4">{p.installed.length ? `Installed: ${p.installed.join(', ')}` : 'Standard configuration'}</div>
        </button>
      ))}
      <div className="pt-1 text-[11px] text-ink-4">
        Engineers: {d.engineers.spare} spare of {d.engineers.headcount} (fleet needs come first; hire more in Employees).
      </div>
    </div>
  );
}

function fmtVal(v: number, unit: string): string {
  return `${num(v, Math.abs(v) < 10 && v % 1 !== 0 ? 1 : 0)} ${unit}`.trim();
}

function PartDetail({ d, part, onBack, onClose }: { d: Parts; part: Part; onBack: () => void; onClose: () => void }) {
  return (
    <div className="space-y-3">
      <button className="text-xs text-ink-3 hover:text-ink cursor-pointer" onClick={onBack}>
        All parts
      </button>
      <div className="border border-line bg-field">
        <div className="flex items-center justify-between border-b border-line-2 px-2.5 py-1.5">
          <span className="micro">Current</span>
          <span className={`text-xs ${condTone(part.condition)}`}>{part.condition === null ? 'No wear tracking' : `Condition ${Math.round(part.condition * 100)}%`} · Level {part.level}/{part.maxLevel}</span>
        </div>
        <div className="p-2.5">
          {part.stats.map((s) => (
            <div key={s.key} className="flex justify-between gap-2 border-b border-line-2 py-[3px] text-[12px] last:border-b-0">
              <span className="text-ink-3">{s.label}</span>
              <span className="font-mono tabular-nums text-ink">{fmtVal(s.value, s.unit)}</span>
            </div>
          ))}
          {part.installed.length > 0 && <div className="mt-1.5 text-[11px] text-ink-3">Installed: {part.installed.join(', ')}</div>}
        </div>
      </div>
      <div className="micro">Upgrades and services</div>
      {part.options.map((o) => (
        <OptionCard key={o.id} d={d} o={o} onClose={onClose} />
      ))}
    </div>
  );
}

function OptionCard({ d, o, onClose }: { d: Parts; o: Option; onClose: () => void }) {
  const cmd = useCommand();
  const { goto } = useGame();
  const state = o.installed ? 'Installed' : o.inProgress ? 'In progress' : null;
  return (
    <div className={`border p-2.5 ${o.installed ? 'border-good-line bg-good-bg' : 'border-line bg-field'}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-sm font-semibold text-ink">{o.name}</span>
        <span className="shrink-0 text-[10.5px] text-ink-4">{o.src === 'p' ? 'public figure + estimates' : 'estimate'}</span>
      </div>
      <p className="mt-0.5 text-[11.5px] text-ink-3">{o.description}</p>
      {o.changes.length > 0 && (
        <div className="mt-2">
          {o.changes.map((c) => {
            const good = c.better === 'none' ? null : c.better === 'lower' ? c.after < c.before : c.after > c.before;
            return (
              <div key={c.label} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 py-[2px] text-[11.5px]">
                <span className="truncate text-ink-3">{c.label}</span>
                <span className="font-mono tabular-nums">
                  <span className="text-ink-3">{fmtVal(c.before, '')}</span>
                  <span className="text-ink-4"> to </span>
                  <span className={good === null ? 'text-ink' : good ? 'text-good' : 'text-bad'}>{fmtVal(c.after, c.unit)}</span>
                </span>
              </div>
            );
          })}
        </div>
      )}
      <div className="mt-2 grid grid-cols-3 gap-px border border-line-2 bg-line-2 text-center">
        {[
          ['Cost', money(o.cost, { compact: true })],
          ['Grounded', `${o.downtimeHours} h`],
          ['Engineers', String(o.engineers)],
        ].map(([k, v]) => (
          <div key={k} className="bg-panel px-1 py-1">
            <div className="micro">{k}</div>
            <div className="font-mono text-[12px] text-ink">{v}</div>
          </div>
        ))}
      </div>
      {state ? (
        <div className={`mt-2 text-xs font-semibold ${o.installed ? 'text-good' : 'text-warn'}`}>{state}</div>
      ) : (
        <>
          <ul className="mt-2 space-y-0.5">
            {o.requirements
              .filter((r) => r.key !== 'type')
              .map((r) => (
                <li key={r.key} className={`flex items-start gap-1.5 text-[11.5px] ${r.met ? 'text-ink-3' : 'text-bad'}`}>
                  <span className="mt-[2px] shrink-0">{r.met ? <Check size={12} className="text-good" /> : r.key === 'research' ? <Lock size={12} /> : <XIcon size={12} />}</span>
                  <span>
                    <span className="font-semibold">{r.label}:</span> {r.key === 'research' && o.research ? o.research.name : null}
                    {r.key === 'research' && o.research ? (r.met ? ' (completed)' : ' (not researched) ') : r.detail}
                    {r.key === 'research' && o.research && !r.met && (
                      <button
                        className="cursor-pointer text-accent underline"
                        onClick={() => {
                          onClose();
                          goto('research');
                        }}
                      >
                        Open R&amp;D
                      </button>
                    )}
                  </span>
                </li>
              ))}
          </ul>
          <ConfirmButton
            className={`btn btn-sm mt-2 w-full ${o.canInstall ? 'btn-primary' : ''}`}
            confirmText={`Ground ${d.registration} for ${o.downtimeHours} h and pay ${money(o.cost, { compact: true })}?`}
            onConfirm={() => o.canInstall && !cmd.pending && cmd.run({ type: 'aircraft.modify', aircraftId: d.id, optionId: o.id })}
          >
            {o.canInstall ? (o.service ? 'Book shop visit' : 'Install') : 'Requirements not met'}
          </ConfirmButton>
        </>
      )}
      <div className="mt-1.5 text-[10.5px] text-ink-4">Data: {o.note}.</div>
    </div>
  );
}

/** Development tool: shows the volumes as JSON to paste into the aircraft spec. */
function VolumeEditor({ volumes, spec, onReset }: { volumes: PartVolume[]; spec: NonNullable<ReturnType<typeof specFor>>; onReset: () => void }) {
  const json = JSON.stringify({ ...spec, parts: volumes }, null, 2);
  return (
    <div className="glass absolute right-3 top-3 w-[340px] p-2.5 text-xs">
      <div className="mb-1 font-semibold text-ink">Part volume editor</div>
      <p className="mb-1.5 text-ink-3">Click a box, drag the gizmo. Keys: G move, S scale. Paste the JSON into apps/web/src/three/specs/{spec.modelId}.json.</p>
      <textarea readOnly className="input h-[220px] w-full font-mono text-[10.5px]" value={json} />
      <div className="mt-1.5 flex gap-1.5">
        <button className="btn btn-sm btn-primary flex-1" onClick={() => void navigator.clipboard.writeText(json)}>
          Copy JSON
        </button>
        <button className="btn btn-sm btn-ghost" onClick={onReset}>
          Reset
        </button>
      </div>
    </div>
  );
}
