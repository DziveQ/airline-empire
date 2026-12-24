import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Plane, LogOut, Plus, Trash2, Play } from 'lucide-react';
import { api, ApiError, getToken, setToken, STATIC, type SetupOptions } from './api';
import { money } from './format';
import { Card, Field, Spinner, Empty, ConfirmButton } from './ui';
import { toast } from './toast';
import { Shell } from './game/Shell';

interface Me {
  id: string;
  username: string;
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(getToken() ? undefined : null);
  const [worldId, setWorldId] = useState<string | null>(() => localStorage.getItem('ae.world'));

  useEffect(() => {
    if (me !== undefined) return;
    api<{ user: Me }>('/auth/me')
      .then((r) => setMe(r.user))
      .catch(() => {
        setToken(null);
        setMe(null);
      });
  }, [me]);

  const openWorld = (id: string | null) => {
    if (id) localStorage.setItem('ae.world', id);
    else localStorage.removeItem('ae.world');
    setWorldId(id);
  };

  if (me === undefined) return <Spinner label="Connecting..." />;
  if (!me) return <AuthScreen onAuth={setMe} />;
  if (worldId) return <Shell key={worldId} worldId={worldId} onExit={() => openWorld(null)} />;
  return (
    <Lobby
      me={me}
      onOpen={openWorld}
      onLogout={async () => {
        await api('/auth/logout', { method: 'POST', body: {} }).catch(() => undefined);
        setToken(null);
        setMe(null);
      }}
    />
  );
}

/** Application title bar used outside a game. */
function AppBar({ children }: { children?: React.ReactNode }) {
  return (
    <div className="h-[32px] shrink-0 bg-side border-b border-black flex items-center gap-2 px-2 text-side-text">
      <div className="grid h-[20px] w-[20px] place-items-center bg-accent border border-black/40">
        <Plane className="text-white -rotate-45" size={12} />
      </div>
      <span className="text-sm font-semibold text-white">Airline Empire</span>
      <span className="text-xs text-side-dim">Commercial airline management</span>
      <div className="ml-auto flex items-center gap-2 text-xs">{children}</div>
    </div>
  );
}

function AuthScreen({ onAuth }: { onAuth: (u: Me) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ token: string; user: Me }>(`/auth/${mode}`, { body: { username, password } });
      setToken(r.token);
      onAuth(r.user);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not reach the server.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="min-h-full flex flex-col">
      <AppBar />
      <div className="flex-1 grid place-items-center p-4">
        <form onSubmit={submit} className="w-full max-w-[340px] bg-panel border border-side">
          <div className="h-[26px] flex items-center px-2 bg-side text-white text-sm font-semibold">{mode === 'login' ? 'Sign in' : 'Create account'}</div>
          <div className="flex items-end gap-px px-3 pt-3 border-b border-line">
            {(['login', 'register'] as const).map((m) => (
              <button type="button" key={m} onClick={() => setMode(m)} className={`h-[24px] px-3 text-sm border border-line -mb-px cursor-default ${mode === m ? 'bg-panel border-b-panel font-semibold border-t-2 border-t-accent' : 'bg-head text-ink-2'}`}>
                {m === 'login' ? 'Sign in' : 'New account'}
              </button>
            ))}
          </div>
          <div className="p-3 space-y-2.5">
            <Field label="Username">
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" autoFocus />
            </Field>
            <Field label="Password" hint={mode === 'register' ? 'At least 6 characters.' : undefined}>
              <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            </Field>
            {error && <div className="px-1.5 py-1 text-sm text-bad bg-bad-bg border border-bad-line">{error}</div>}
          </div>
          <div className="flex justify-end gap-1 px-3 py-2 bg-head border-t border-line">
            <button className="btn-primary min-w-[90px]" disabled={busy || !username || !password}>
              {busy ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface WorldRow {
  worldId: string;
  worldName: string;
  tick: number;
  companyName: string;
  code: string;
  status: string;
  cash: number;
  valuation: number;
  fleetSize: number;
  routeCount: number;
  level: number;
  updatedAt: string;
}

function Lobby({ me, onOpen, onLogout }: { me: Me; onOpen: (id: string) => void; onLogout: () => void }) {
  const qc = useQueryClient();
  const worlds = useQuery({ queryKey: ['worlds'], queryFn: () => api<{ worlds: WorldRow[] }>('/worlds') });
  const [creating, setCreating] = useState(false);
  const list = worlds.data?.worlds ?? [];
  return (
    <div className="h-full flex flex-col">
      <AppBar>
        {STATIC ? (
          <span title="This version runs entirely in your browser. Clearing site data deletes your airlines.">Saved in this browser</span>
        ) : (
          <>
            Signed in as <span className="text-white">{me.username}</span>
            <button className="flex items-center gap-1 h-[20px] px-1.5 border border-side-line hover:bg-side-hover hover:text-white cursor-default" onClick={onLogout}>
              <LogOut size={12} /> Sign out
            </button>
          </>
        )}
      </AppBar>
      <div className="flex-1 overflow-y-auto p-2">
        {creating ? (
          <NewGame
            onCancel={() => setCreating(false)}
            onCreated={(id) => {
              void qc.invalidateQueries({ queryKey: ['worlds'] });
              onOpen(id);
            }}
          />
        ) : (
          <Card
            className="max-w-[1100px]"
            bodyClass=""
            title="Your airlines"
            actions={
              <button className="btn-primary btn-sm" onClick={() => setCreating(true)}>
                <Plus size={12} /> New airline
              </button>
            }
          >
            {worlds.isLoading ? (
              <Spinner />
            ) : list.length === 0 ? (
              <Empty>
                No airlines yet.{' '}
                <button className="text-accent underline cursor-pointer" onClick={() => setCreating(true)}>
                  Found your first airline
                </button>
                .
              </Empty>
            ) : (
              <table className="tbl">
                <thead>
                  <tr>
                    <th>Airline</th>
                    <th>Code</th>
                    <th>World</th>
                    <th className="num">Day</th>
                    <th className="num">Level</th>
                    <th className="num">Cash</th>
                    <th className="num">Fleet</th>
                    <th className="num">Routes</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {list.map((w) => (
                    <tr key={w.worldId} className="clickable" onDoubleClick={() => onOpen(w.worldId)}>
                      <td className="font-semibold">{w.companyName}</td>
                      <td className="font-mono">{w.code}</td>
                      <td className="muted">{w.worldName}</td>
                      <td className="num">{Math.floor(w.tick / 24) + 1}</td>
                      <td className="num">{w.level}</td>
                      <td className={`num ${w.cash < 0 ? 'text-bad' : ''}`}>{money(w.cash)}</td>
                      <td className="num">{w.fleetSize}</td>
                      <td className="num">{w.routeCount}</td>
                      <td>{w.status === 'bankrupt' ? <span className="pill bg-bad-bg text-bad">Bankrupt</span> : <span className="text-ink-3">Operating</span>}</td>
                      <td className="text-right">
                        <div className="inline-flex gap-1">
                          <button className="btn-primary btn-sm" onClick={() => onOpen(w.worldId)}>
                            <Play size={11} /> Continue
                          </button>
                          <ConfirmButton
                            className="btn-danger btn-sm"
                            confirmText="Delete forever?"
                            onConfirm={async () => {
                              try {
                                await api(`/worlds/${w.worldId}`, { method: 'DELETE' });
                                void qc.invalidateQueries({ queryKey: ['worlds'] });
                              } catch (err) {
                                toast(err instanceof Error ? err.message : 'Delete failed', 'bad');
                              }
                            }}
                          >
                            <Trash2 size={11} /> Delete
                          </ConfirmButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        )}
      </div>
    </div>
  );
}

const COLORS = ['#38bdf8', '#22c55e', '#f43f5e', '#f59e0b', '#a855f7', '#14b8a6', '#ec4899', '#eab308', '#6366f1', '#ef4444'];

function NewGame({ onCancel, onCreated }: { onCancel: () => void; onCreated: (id: string) => void }) {
  const opts = useQuery({ queryKey: ['setup'], queryFn: () => api<SetupOptions>('/setup-options') });
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [color, setColor] = useState(COLORS[0]);
  const [hq, setHq] = useState('AMS');
  const [pkg, setPkg] = useState('full_service');
  const [difficulty, setDifficulty] = useState<'easy' | 'normal' | 'hard'>('normal');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  if (!opts.data) return <Spinner />;
  const airports = opts.data.airports
    .filter((a) => !search || `${a.code} ${a.city} ${a.name} ${a.countryName}`.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => b.size - a.size || a.city.localeCompare(b.city))
    .slice(0, 60);
  const hqInfo = opts.data.airports.find((a) => a.code === hq);
  const submit = async () => {
    setBusy(true);
    try {
      const r = await api<{ worldId: string }>('/worlds', { body: { difficulty, company: { name: name.trim(), code: code.toUpperCase(), color, hqAirport: hq, startingPackage: pkg } } });
      toast('Welcome aboard! Your airline is ready.', 'good');
      onCreated(r.worldId);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Could not create the airline', 'bad');
      setBusy(false);
    }
  };
  return (
    <div className="grid gap-2 max-w-[1100px] lg:grid-cols-[1fr_1.2fr]">
      <Card title="Found your airline">
        <div className="space-y-2.5">
          <Field label="Airline name">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Northwind Airways" maxLength={40} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Airline code (2-3 chars)">
              <input className="input font-mono uppercase" value={code} onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3))} placeholder="NWA" />
            </Field>
            <Field label="Brand color">
              <div className="flex flex-wrap gap-1.5 pt-1">
                {COLORS.map((c) => (
                  <button key={c} onClick={() => setColor(c)} className={`h-[18px] w-[18px] cursor-default border ${color === c ? 'border-ink outline-1 outline-offset-1 outline-ink' : 'border-black/20'}`} style={{ background: c }} aria-label={c} />
                ))}
              </div>
            </Field>
          </div>
          <Field label="Difficulty">
            <div className="grid grid-cols-3 gap-1">
              {(
                [
                  ['easy', 'Easy', '$60M start'],
                  ['normal', 'Normal', '$35M start'],
                  ['hard', 'Hard', '$20M start'],
                ] as const
              ).map(([id, label, sub]) => (
                <button key={id} onClick={() => setDifficulty(id)} className={`border px-2 py-1 text-left cursor-default ${difficulty === id ? 'border-accent bg-sel' : 'border-line bg-field hover:border-line-3'}`}>
                  <div className="text-sm font-medium">{label}</div>
                  <div className="text-xs text-ink-3">{sub}</div>
                </button>
              ))}
            </div>
          </Field>
          <Field label="Business strategy">
            <div className="space-y-1">
              {opts.data.packages.map((p) => (
                <button key={p.id} onClick={() => setPkg(p.id)} className={`w-full border px-2 py-1.5 text-left cursor-default ${pkg === p.id ? 'border-accent bg-sel' : 'border-line bg-field hover:border-line-3'}`}>
                  <div className="flex items-center justify-between text-sm font-medium">
                    {p.label}
                    <span className="text-xs text-ink-3">{p.positioning}</span>
                  </div>
                  <div className="text-xs text-ink-3 mt-0.5">{p.description}</div>
                </button>
              ))}
            </div>
          </Field>
        </div>
      </Card>
      <Card title="Headquarters">
        <div className="space-y-2">
          <input className="input" placeholder="Search airports, cities, countries..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="h-[420px] overflow-y-auto border border-line bg-field">
            <table className="tbl">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>City</th>
                  <th>Country</th>
                  <th className="num">Size</th>
                </tr>
              </thead>
              <tbody>
                {airports.map((a) => (
                  <tr key={a.code} className={`clickable ${hq === a.code ? 'bg-sel' : ''}`} onClick={() => setHq(a.code)}>
                    <td className="font-mono">{a.code}</td>
                    <td>{a.city}</td>
                    <td className="muted">{a.countryName}</td>
                    <td className="num">{'●'.repeat(a.size)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {hqInfo && (
            <div className="text-sm text-ink-2">
              HQ: <span className="font-semibold text-ink">{hqInfo.name}</span> ({hqInfo.code}), {hqInfo.countryName}
            </div>
          )}
          <div className="flex justify-end gap-1 -mx-2 -mb-2 px-2 py-1.5 bg-head border-t border-line">
            <button className="btn-ghost" onClick={onCancel}>
              Cancel
            </button>
            <button className="btn-primary" disabled={busy || name.trim().length < 2 || code.length < 2} onClick={submit}>
              {busy ? 'Building your world...' : 'Launch airline'}
            </button>
          </div>
        </div>
      </Card>
    </div>
  );
}
