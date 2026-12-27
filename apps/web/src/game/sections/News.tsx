import { useState } from 'react';
import { useGameState, useView, type ViewData } from '../../api';
import { pct } from '../../format';
import { Card, Spinner, Empty, Badge, SectionLabel } from '../../ui';
import { Photo, newsPhotoKey } from '../../art/Photo';

const CATS = ['all', 'mine', 'economy', 'event', 'airport', 'industry', 'competitor', 'company', 'achievement', 'warning'] as const;
const CAT_LABEL: Record<string, string> = { all: 'Front page', mine: 'My airline', economy: 'Economy', event: 'World events', airport: 'Airports', industry: 'Industry', competitor: 'Competitors', company: 'Company', achievement: 'Achievements', warning: 'Warnings' };
const TONE: Record<string, 'slate' | 'green' | 'red' | 'amber' | 'blue' | 'violet'> = { economy: 'blue', event: 'amber', airport: 'slate', industry: 'violet', competitor: 'slate', company: 'green', achievement: 'amber', warning: 'red' };
const SERIF = { fontFamily: 'Georgia, "Times New Roman", serif' };

type Item = ViewData['news'][number];

function Kicker({ n }: { n: Item }) {
  return (
    <div className="flex items-center gap-1.5 mb-1">
      <span className="micro" style={{ color: 'var(--color-accent)' }}>
        {CAT_LABEL[n.category] ?? n.category}
      </span>
      {n.own && <Badge tone="blue">Your airline</Badge>}
      {n.private && <Badge tone="slate">Private</Badge>}
    </div>
  );
}

function Article({ n, photo, avoid }: { n: Item; photo?: boolean; avoid?: string }) {
  const k = newsPhotoKey(n.category, n.headline);
  return (
    <article className="break-inside-avoid pb-3 mb-3 border-b border-line-2">
      {photo && <Photo k={k === avoid ? 'apron2' : k} small className="mb-2 h-[120px] rounded-[3px]" />}
      <Kicker n={n} />
      <h3 className="text-[15px] leading-snug font-bold text-ink" style={SERIF}>
        {n.headline}
      </h3>
      <p className="text-[13px] leading-relaxed text-ink-2 mt-1" style={SERIF}>
        {n.body}
      </p>
      <div className="text-[11px] text-ink-4 mt-1 tabular-nums">{n.date}</div>
    </article>
  );
}

function MarketsBox() {
  const e = useGameState().data?.economy;
  if (!e) return null;
  return (
    <div className="border border-ink/80 p-3">
      <div className="text-[13px] font-bold uppercase tracking-[0.12em] border-b border-ink/80 pb-1 mb-2" style={SERIF}>
        Markets
      </div>
      <div className="space-y-1 text-[13px]">
        {[
          ['Jet fuel', `$${(e.fuelPrice * 1000).toFixed(0)}/t`],
          ['Central bank rate', pct(e.baseRate, 2)],
          ['Inflation', pct(e.inflationRate, 1)],
          ['Economic cycle', <span className="capitalize">{e.phase}</span>],
        ].map(([k, v]) => (
          <div key={k as string} className="flex justify-between gap-2">
            <span className="text-ink-3">{k}</span>
            <span className="font-semibold tabular-nums">{v}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function News() {
  const { data } = useView('news', 400);
  const clock = useGameState().data?.clock;
  const [cat, setCat] = useState<(typeof CATS)[number]>('all');
  if (!data) return <Spinner />;
  const rows = data.filter((n) => cat === 'all' || (cat === 'mine' ? n.own : n.category === cat));
  // Public stories make the paper; private notices go to the "your airline" column.
  const publicRows = cat === 'all' ? rows.filter((n) => !n.private) : rows;
  const notices = data.filter((n) => n.own).slice(0, 8);
  const lead = publicRows[0];
  const seconds = publicRows.slice(1, 3);
  const days = new Map<number, Item[]>();
  for (const n of publicRows.slice(3)) {
    const d = Math.floor(n.tick / 24);
    days.set(d, [...(days.get(d) ?? []), n]);
  }
  return (
    <div className="space-y-2">
      <Card bodyClass="px-6 py-5">
        <header className="text-center border-b-[3px] border-double border-ink pb-2">
          <div className="flex justify-between text-[11px] text-ink-3 uppercase tracking-[0.08em]">
            <span>{clock?.label.replace(/\s\d\d:\d\d$/, '') ?? ''}</span>
            <span>Industry edition · {data.length} reports</span>
          </div>
          <h1 className="text-[38px] leading-none font-bold tracking-[-0.01em] text-ink mt-1" style={SERIF}>
            The Air Transport Gazette
          </h1>
          <div className="text-[11px] text-ink-3 mt-1 italic" style={SERIF}>
            Markets, airports and airlines of the simulated world
          </div>
        </header>
        <nav className="flex flex-wrap justify-center gap-x-4 gap-y-1 border-b border-ink/70 py-1.5 mb-4">
          {CATS.map((c) => (
            <button key={c} onClick={() => setCat(c)} className={`text-[12px] uppercase tracking-[0.08em] cursor-pointer ${cat === c ? 'text-ink font-bold underline underline-offset-4' : 'text-ink-3 hover:text-ink'}`}>
              {CAT_LABEL[c]}
            </button>
          ))}
        </nav>
        {lead && (lead.category === 'event' || lead.category === 'warning') && (
          <div className="-mt-2 mb-4 flex items-center gap-2 bg-bad px-3 py-1.5 text-white">
            <span className="text-[11px] font-bold uppercase tracking-[0.12em]">Breaking</span>
            <span className="text-sm" style={SERIF}>{lead.headline}</span>
          </div>
        )}
        {!lead ? (
          <Empty>No news in this section.</Empty>
        ) : (
          <div className="grid gap-6 xl:grid-cols-[1fr_260px]">
            <div className="min-w-0">
              <section className="grid gap-5 lg:grid-cols-[1.6fr_1fr] pb-4 mb-4 border-b border-ink/70">
                <article>
                  <Photo k={newsPhotoKey(lead.category, lead.headline)} className="mb-3 h-[260px] rounded-[3px]">
                    <span className="absolute left-2 top-2 z-[1] rounded-[2px] bg-bad px-1.5 py-0.5 text-[10.5px] font-bold uppercase tracking-[0.1em] text-white">Top story</span>
                  </Photo>
                  <Kicker n={lead} />
                  <h2 className="text-[28px] leading-[1.15] font-bold text-ink" style={SERIF}>
                    {lead.headline}
                  </h2>
                  <p className="text-[15px] leading-relaxed text-ink-2 mt-2 first-letter:text-[42px] first-letter:font-bold first-letter:float-left first-letter:leading-[0.9] first-letter:mr-1.5 first-letter:mt-1" style={SERIF}>
                    {lead.body}
                  </p>
                  <div className="text-[11px] text-ink-4 mt-2 tabular-nums">{lead.date}</div>
                </article>
                <div className="lg:border-l lg:border-line lg:pl-5">
                  {seconds.map((n, i) => (
                    <Article key={n.id} n={n} photo={i === 0} avoid={newsPhotoKey(lead.category, lead.headline)} />
                  ))}
                </div>
              </section>
              {[...days.entries()].map(([d, items]) => (
                <section key={d} className="mb-2">
                  <div className="flex items-center gap-2 mb-2">
                    <span className="text-[12px] font-bold uppercase tracking-[0.1em] text-ink" style={SERIF}>
                      {items[0].date.replace(/\s\d\d:\d\d$/, '')}
                    </span>
                    <span className="flex-1 border-t border-line" />
                  </div>
                  <div className="columns-1 md:columns-2 2xl:columns-3 gap-6 [column-rule:1px_solid_var(--color-line-2)]">
                    {items.map((n, i) => (
                      <Article key={n.id} n={n} photo={i === 0 || n.category === 'event'} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
            <aside className="space-y-4">
              <MarketsBox />
              <div>
                <div className="text-[13px] font-bold uppercase tracking-[0.12em] border-b border-ink/80 pb-1 mb-2" style={SERIF}>
                  Your airline
                </div>
                {notices.length === 0 ? (
                  <p className="text-xs text-ink-3">Nothing about your airline yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {notices.map((n) => (
                      <li key={n.id} className="text-[13px] leading-snug">
                        <div className="flex items-center gap-1.5">
                          <Badge tone={TONE[n.category] ?? 'slate'}>{CAT_LABEL[n.category] ?? n.category}</Badge>
                          <span className="text-[11px] text-ink-4 tabular-nums">{n.date}</span>
                        </div>
                        <div className="font-semibold text-ink mt-0.5" style={SERIF}>
                          {n.headline}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div>
                <SectionLabel>About this paper</SectionLabel>
                <p className="text-xs text-ink-3">Every story is generated by the simulation: economic shifts, world events, airport changes and moves by rival airlines.</p>
              </div>
            </aside>
          </div>
        )}
      </Card>
    </div>
  );
}
