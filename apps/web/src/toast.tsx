import { useEffect, useState } from 'react';

type Tone = 'good' | 'bad' | 'info';
interface Toast {
  id: number;
  text: string;
  tone: Tone;
}

let next = 1;
const listeners = new Set<(t: Toast[]) => void>();
let toasts: Toast[] = [];

function publish() {
  for (const l of listeners) l(toasts);
}

export function toast(text: string, tone: Tone = 'info'): void {
  const t = { id: next++, text, tone };
  toasts = [...toasts.slice(-4), t];
  publish();
  setTimeout(() => {
    toasts = toasts.filter((x) => x.id !== t.id);
    publish();
  }, tone === 'bad' ? 6000 : 3500);
}

export function Toaster() {
  const [list, setList] = useState<Toast[]>(toasts);
  useEffect(() => {
    listeners.add(setList);
    return () => {
      listeners.delete(setList);
    };
  }, []);
  return (
    <div className="fixed bottom-[46px] right-3 z-[100] flex flex-col gap-1.5 max-w-sm">
      {list.map((t) => (
        <div
          key={t.id}
          className={`glass window-in !rounded-[10px] border-l-4 px-3 py-2 text-sm text-ink ${
            t.tone === 'good' ? 'border-good-line border-l-good' : t.tone === 'bad' ? 'border-bad-line border-l-bad' : 'border-line-3 border-l-accent'
          }`}
        >
          {t.text}
        </div>
      ))}
    </div>
  );
}
