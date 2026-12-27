import { useMemo, useState } from 'react';
import { Check, Lock } from 'lucide-react';
import { useCommand, useView, type ViewData } from '../../api';
import { money, num, pct, hours } from '../../format';
import { Card, PageHeader, Spinner, Tabs, Bar2, Badge, Stat } from '../../ui';

type P = ViewData['progression'];

export function Research() {
  const { data } = useView('progression');
  const [tab, setTab] = useState<'tech' | 'skills' | 'achievements'>('tech');
  if (!data) return <Spinner />;
  return (
    <div className="space-y-2">
      <PageHeader title="Research & skills" subtitle="Research unlocks capabilities and permanent bonuses; skill points from levelling up buy management expertise." />
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <Stat label="Company level" value={data.level} sub={`${num(data.xp)} / ${num(data.xpNext)} XP`} />
        <Stat label="Skill points" value={data.skillPoints} tone={data.skillPoints > 0 ? 'text-warn' : undefined} />
        <Stat label="Research points / hour" value={num(data.rpPerHour, 0)} sub={`Budget ${money(data.researchBudget)}/day`} />
        <Stat label="Parallel projects" value={`${data.researchSlots} research · ${data.skillSlots} training`} />
      </div>
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'tech', label: 'Technology' },
          { id: 'skills', label: 'Skill trees' },
          { id: 'achievements', label: 'Achievements' },
        ]}
      />
      {tab === 'tech' && <TechTab d={data} />}
      {tab === 'skills' && <SkillsTab d={data} />}
      {tab === 'achievements' && <AchievementsTab d={data} />}
    </div>
  );
}

function effectText(effects: Record<string, number> | null | undefined): string {
  if (!effects) return '';
  return Object.entries(effects)
    .map(([k, v]) => `${k.replace(/([A-Z])/g, ' $1').toLowerCase()} ${v < 1 && v > -1 ? `${v > 0 ? '+' : ''}${(v * 100).toFixed(1)}%` : `+${v}`}`)
    .join(', ');
}

type Tech = P['techs'][number];

function TechCard({ t, d }: { t: Tech; d: P }) {
  const cmd = useCommand();
  return (
    <div className={`border rounded-[6px] p-2 ${t.status === 'done' ? 'border-good-line bg-good-bg' : t.status === 'active' ? 'border-accent bg-sel' : 'border-line bg-field'}`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-medium text-ink flex items-center gap-1.5">
            {t.status === 'done' ? <Check size={14} className="text-good" /> : t.status === 'locked' ? <Lock size={13} className="text-ink-4" /> : null}
            {t.name}
          </div>
          <div className="text-xs text-ink-3 mt-0.5">{t.description}</div>
          <div className="text-[11px] text-accent mt-1">
            {effectText(t.effects)}
            {t.unlocks?.length ? ` Unlocks: ${t.unlocks.join(', ')}` : ''}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-xs tabular-nums text-ink-2">{num(t.rp)} RP</div>
          <div className="text-[11px] tabular-nums text-ink-4">{money(t.cost)}</div>
        </div>
      </div>
      {t.status === 'active' && (
        <div className="mt-2 flex items-center gap-2">
          <Bar2 value={t.progress} />
          <span className="text-xs tabular-nums">{pct(t.progress)}</span>
          <button className="btn-ghost btn-sm" onClick={() => cmd.run({ type: 'research.cancel', techId: t.id })}>
            Cancel
          </button>
        </div>
      )}
      {t.status === 'available' && (
        <div className="mt-2 flex justify-end">
          <button className="btn-primary btn-sm" disabled={cmd.pending} onClick={() => cmd.run({ type: 'research.start', techId: t.id })}>
            Start research
          </button>
        </div>
      )}
      {t.requires.length > 0 && <div className="mt-1 text-[11px] text-ink-4">Requires: {t.requires.map((r) => d.techs.find((x) => x.id === r)?.name ?? r).join(', ')}</div>}
    </div>
  );
}

const NODE_W = 172;
const NODE_H = 44;
const GAP_X = 36;
const GAP_Y = 6;
const LANE_HEAD = 20;
const LANE_PAD = 8;

/** Technology tree: one lane per category, one column per prerequisite depth. */
function TechTree({ d, selected, onSelect }: { d: P; selected: string | null; onSelect: (id: string) => void }) {
  const layout = useMemo(() => {
    const byId = new Map(d.techs.map((t) => [t.id, t]));
    const depth = new Map<string, number>();
    const tier = (id: string, seen = new Set<string>()): number => {
      if (depth.has(id)) return depth.get(id)!;
      const t = byId.get(id);
      if (!t || seen.has(id)) return 0;
      seen.add(id);
      const v = t.requires.length ? 1 + Math.max(...t.requires.map((r) => tier(r, seen))) : 0;
      depth.set(id, v);
      return v;
    };
    d.techs.forEach((t) => tier(t.id));
    const cats = [...new Set(d.techs.map((t) => t.category))];
    const pos = new Map<string, { x: number; y: number }>();
    const lanes: { cat: string; y: number; h: number }[] = [];
    let y = 0;
    for (const cat of cats) {
      const cols = new Map<number, Tech[]>();
      for (const t of d.techs.filter((x) => x.category === cat)) cols.set(depth.get(t.id)!, [...(cols.get(depth.get(t.id)!) ?? []), t]);
      const rows = Math.max(...[...cols.values()].map((c) => c.length));
      for (const [tierN, list] of cols) list.forEach((t, i) => pos.set(t.id, { x: tierN * (NODE_W + GAP_X), y: y + LANE_HEAD + LANE_PAD + i * (NODE_H + GAP_Y) }));
      const h = LANE_HEAD + LANE_PAD * 2 + rows * (NODE_H + GAP_Y) - GAP_Y;
      lanes.push({ cat, y, h });
      y += h + 6;
    }
    const tiers = Math.max(...depth.values()) + 1;
    return { pos, lanes, width: tiers * (NODE_W + GAP_X) - GAP_X, height: y };
  }, [d.techs]);
  const sel = d.techs.find((t) => t.id === selected);
  const related = new Set(sel ? [sel.id, ...sel.requires, ...d.techs.filter((t) => t.requires.includes(sel.id)).map((t) => t.id)] : []);
  return (
    <div className="overflow-auto">
      <div className="relative" style={{ width: layout.width + 16, height: layout.height }}>
        {layout.lanes.map((l, i) => (
          <div key={l.cat} className={`absolute left-0 right-0 rounded-[6px] ${i % 2 ? 'bg-head' : 'bg-ws/60'}`} style={{ top: l.y, height: l.h }}>
            <div className="micro px-2 pt-1">{l.cat}</div>
          </div>
        ))}
        <svg className="absolute inset-0 pointer-events-none" width={layout.width + 16} height={layout.height}>
          {d.techs.flatMap((t) =>
            t.requires.map((r) => {
              const a = layout.pos.get(r);
              const b = layout.pos.get(t.id);
              if (!a || !b) return null;
              const x1 = a.x + NODE_W + 8;
              const y1 = a.y + NODE_H / 2;
              const x2 = b.x + 8;
              const y2 = b.y + NODE_H / 2;
              const hot = sel && (t.id === sel.id || r === sel.id);
              const done = d.techs.find((x) => x.id === r)?.status === 'done';
              return <path key={`${r}-${t.id}`} d={`M ${x1} ${y1} C ${x1 + GAP_X * 0.6} ${y1}, ${x2 - GAP_X * 0.6} ${y2}, ${x2} ${y2}`} fill="none" stroke={hot ? 'var(--color-accent)' : done ? 'var(--color-good)' : 'var(--color-line-3)'} strokeWidth={hot ? 2 : 1.2} strokeOpacity={sel && !hot ? 0.35 : 1} />;
            }),
          )}
        </svg>
        {d.techs.map((t) => {
          const p = layout.pos.get(t.id)!;
          const dim = sel && !related.has(t.id);
          return (
            <button
              key={t.id}
              onClick={() => onSelect(t.id)}
              className={`absolute text-left rounded-[5px] border px-2 py-1 cursor-pointer transition-opacity ${t.id === selected ? 'ring-2 ring-accent' : ''} ${t.status === 'done' ? 'border-good-line bg-good-bg' : t.status === 'active' ? 'border-accent bg-sel' : t.status === 'available' ? 'border-line-3 bg-field hover:border-accent' : 'border-line bg-field/70'} ${dim ? 'opacity-40' : ''}`}
              style={{ left: p.x + 8, top: p.y, width: NODE_W, height: NODE_H }}
            >
              <div className="flex items-center gap-1 text-[12px] font-medium leading-tight text-ink truncate">
                {t.status === 'done' ? <Check size={12} className="text-good shrink-0" /> : t.status === 'locked' ? <Lock size={11} className="text-ink-4 shrink-0" /> : null}
                <span className="truncate">{t.name}</span>
              </div>
              {t.status === 'active' ? (
                <div className="mt-1 flex items-center gap-1.5">
                  <Bar2 value={t.progress} />
                  <span className="text-[10px] tabular-nums text-ink-3">{pct(t.progress)}</span>
                </div>
              ) : (
                <div className="text-[10px] text-ink-4 tabular-nums mt-0.5">
                  {t.status === 'available' ? 'Available · ' : t.status === 'done' ? 'Researched · ' : ''}
                  {num(t.rp)} RP
                </div>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function TechTab({ d }: { d: P }) {
  const [mode, setMode] = useState<'tree' | 'list'>('tree');
  const [selected, setSelected] = useState<string | null>(null);
  const cats = [...new Set(d.techs.map((t) => t.category))];
  const sel = d.techs.find((t) => t.id === selected) ?? d.techs.find((t) => t.status === 'active') ?? d.techs.find((t) => t.status === 'available');
  return (
    <div className="space-y-2">
      <Card title="Capabilities">
        <div className="flex flex-wrap gap-2">
          {d.capabilities.map((c) => (
            <Badge key={c.id} tone={c.unlocked ? 'green' : 'slate'}>
              {c.unlocked ? <Check size={11} /> : <Lock size={11} />} {c.label}
            </Badge>
          ))}
        </div>
      </Card>
      <div className="flex items-center gap-0.5 p-[3px] rounded-[7px] bg-panel border border-line w-fit">
        {(['tree', 'list'] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)} className={`h-[24px] px-2.5 rounded-[5px] text-xs font-medium cursor-pointer ${mode === m ? 'bg-sel text-accent' : 'text-ink-3 hover:text-ink'}`}>
            {m === 'tree' ? 'Tree' : 'By category'}
          </button>
        ))}
      </div>
      {mode === 'tree' ? (
        <div className="grid gap-2 xl:grid-cols-[minmax(0,1fr)_320px] items-start">
          <Card bodyClass="card-b" className="min-w-0">
            <TechTree d={d} selected={selected} onSelect={(id) => setSelected(id === selected ? null : id)} />
          </Card>
          <div className="xl:sticky xl:top-2">{sel ? <TechCard t={sel} d={d} /> : <Card>Select a technology.</Card>}</div>
        </div>
      ) : (
        <div className="grid gap-2 lg:grid-cols-2 2xl:grid-cols-3">
          {cats.map((cat) => (
            <Card key={cat} title={cat}>
              <div className="space-y-2">
                {d.techs
                  .filter((t) => t.category === cat)
                  .map((t) => (
                    <TechCard key={t.id} t={t} d={d} />
                  ))}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function SkillsTab({ d }: { d: P }) {
  const cmd = useCommand();
  const trees = [...new Set(d.skills.map((s) => s.tree))];
  return (
    <div className="grid gap-2 lg:grid-cols-2 2xl:grid-cols-3">
      {trees.map((tree) => {
        const skills = d.skills.filter((s) => s.tree === tree);
        const rows = Math.max(...skills.map((s) => s.row)) + 1;
        const cols = Math.max(...skills.map((s) => s.col)) + 1;
        return (
          <Card key={tree} title={tree}>
            <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {Array.from({ length: rows * cols }).map((_, i) => {
                const s = skills.find((x) => x.row === Math.floor(i / cols) && x.col === i % cols);
                if (!s) return <div key={i} />;
                const maxed = s.level >= s.maxLevel;
                return (
                  <div key={s.id} className={`border p-2.5 ${s.level > 0 ? 'border-warn-line bg-warn-bg' : s.available ? 'border-line' : 'border-line-2 opacity-60'}`}>
                    <div className="text-sm font-medium text-ink">{s.name}</div>
                    <div className="flex gap-0.5 my-1">
                      {Array.from({ length: s.maxLevel }).map((__, j) => (
                        <div key={j} className={`h-1 flex-1 ${j < s.level ? 'bg-warn' : 'bg-line-2'}`} />
                      ))}
                    </div>
                    <div className="text-[11px] text-ink-3">{s.description}</div>
                    <div className="text-[11px] text-warn mt-1">{effectText(s.effects)} per level</div>
                    {s.pending ? (
                      <div className="text-[11px] text-accent mt-1.5">Training to Lv {s.pending} · {s.trainingUntil}</div>
                    ) : maxed ? (
                      <div className="text-[11px] text-good mt-1.5">Mastered</div>
                    ) : s.available ? (
                      <button className="btn-ghost btn-sm w-full mt-1.5" disabled={cmd.pending} onClick={() => cmd.run({ type: 'skill.learn', skillId: s.id })}>
                        {s.nextPoints} SP · {money(s.nextCost)} · {hours(s.nextHours)}
                      </button>
                    ) : (
                      <div className="text-[11px] text-ink-4 mt-1.5">Requires {s.requires.map((r) => `${d.skills.find((x) => x.id === r.id)?.name} ${r.level}`).join(', ')}</div>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>
        );
      })}
    </div>
  );
}

function AchievementsTab({ d }: { d: P }) {
  const done = d.achievements.filter((a) => a.unlocked).length;
  return (
    <Card title={`${done} / ${d.achievements.length} unlocked`}>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {d.achievements.map((a) => (
          <div key={a.id} className={`border p-2 ${a.unlocked ? 'border-warn-line bg-warn-bg' : 'border-line opacity-60'}`}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium">{a.name}</span>
              <span className="text-[11px] text-warn">+{a.xp} XP</span>
            </div>
            <div className="text-xs text-ink-3">{a.description}</div>
            {a.unlocked && <div className="text-[11px] text-good mt-1">Unlocked {a.unlocked}</div>}
          </div>
        ))}
      </div>
    </Card>
  );
}
