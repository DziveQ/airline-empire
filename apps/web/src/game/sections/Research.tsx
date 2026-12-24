import { useState } from 'react';
import { Check, Lock } from 'lucide-react';
import { useCommand, useView, type ViewData } from '../../api';
import { money, num, pct } from '../../format';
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
        <Stat label="Research points / day" value={num(data.rpPerDay, 1)} sub={`Budget ${money(data.researchBudget)}/day`} />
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

function TechTab({ d }: { d: P }) {
  const cmd = useCommand();
  const cats = [...new Set(d.techs.map((t) => t.category))];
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
      <div className="grid gap-2 lg:grid-cols-2 2xl:grid-cols-3">
        {cats.map((cat) => (
          <Card key={cat} title={cat}>
            <div className="space-y-2">
              {d.techs
                .filter((t) => t.category === cat)
                .map((t) => (
                  <div key={t.id} className={`border p-2 ${t.status === 'done' ? 'border-good-line bg-good-bg' : t.status === 'active' ? 'border-accent bg-sel' : 'border-line bg-navy-900/40'}`}>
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
                    {t.status === 'locked' && t.requires.length > 0 && <div className="mt-1 text-[11px] text-ink-4">Requires: {t.requires.map((r) => d.techs.find((x) => x.id === r)?.name ?? r).join(', ')}</div>}
                  </div>
                ))}
            </div>
          </Card>
        ))}
      </div>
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
                        {s.nextPoints} SP · {money(s.nextCost)} · {s.nextDays}d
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
