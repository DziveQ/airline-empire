import { useState } from 'react';
import { useView } from '../../api';
import { Card, PageHeader, Spinner, Badge, Empty } from '../../ui';

const CATS = ['all', 'mine', 'economy', 'event', 'airport', 'industry', 'competitor', 'company', 'achievement', 'warning'] as const;
const TONE: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'violet'> = { economy: 'blue', event: 'amber', airport: 'slate', industry: 'violet', competitor: 'slate', company: 'green', achievement: 'amber', warning: 'red' };

export function News() {
  const { data } = useView('news', 400);
  const [cat, setCat] = useState<(typeof CATS)[number]>('all');
  if (!data) return <Spinner />;
  const rows = data.filter((n) => cat === 'all' || (cat === 'mine' ? n.own : n.category === cat));
  return (
    <div className="space-y-2">
      <PageHeader title="News" subtitle="World events, market moves, competitor activity and notifications about your airline." />
      <div className="flex flex-wrap gap-1.5">
        {CATS.map((c) => (
          <button key={c} onClick={() => setCat(c)} className={`pill cursor-pointer capitalize ${cat === c ? 'bg-accent-strong text-white' : 'bg-head text-ink-2 hover:bg-line-2'}`}>
            {c === 'mine' ? 'My airline' : c}
          </button>
        ))}
      </div>
      <Card>
        {rows.length === 0 ? (
          <Empty>No news in this category.</Empty>
        ) : (
          <ul className="divide-y divide-line-2">
            {rows.map((n) => (
              <li key={n.id} className="py-2 flex gap-2">
                <div className="w-32 shrink-0 text-xs text-ink-4 tabular-nums pt-0.5">{n.date}</div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <Badge tone={TONE[n.category] ?? 'slate'}>{n.category}</Badge>
                    {n.own && <Badge tone="blue">You</Badge>}
                    <span className="text-sm font-medium text-ink">{n.headline}</span>
                  </div>
                  <div className="text-sm text-ink-3 mt-0.5">{n.body}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
