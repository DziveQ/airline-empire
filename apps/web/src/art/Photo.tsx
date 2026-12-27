/**
 * Aviation photography from Wikimedia Commons, stored locally in public/img.
 * Every photo has a credit line (author and licence) that the UI shows on
 * hover and on the Photo credits page. If a file fails to load, a navy
 * panel with the optional fallback art is shown instead of a broken image.
 */
import { useState, type ReactNode } from 'react';
import manifest from './photos.json';

export interface PhotoInfo {
  file: string;
  title: string;
  artist: string;
  license: string;
  page: string;
  /** Short caption describing what the photo shows. */
  caption: string;
}

export const PHOTOS = manifest as Record<string, PhotoInfo>;

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Stable pick from a list of photo keys, so the same seed always shows the same photo. */
export function pickPhoto(keys: string[], seed: string): string {
  const ok = keys.filter((k) => PHOTOS[k]);
  return ok.length ? ok[hash(seed) % ok.length] : '';
}

/** Representative type photo for an aircraft model (manufacturer or airline livery, not yours). */
export function aircraftPhotoKey(modelName: string, category?: string): string {
  const n = modelName.toLowerCase();
  const rules: [RegExp, string][] = [
    [/a380/, 'a380'],
    [/a350/, 'a350'],
    [/a33|a340/, 'a330'],
    [/a32[01]|a319|a318/, n.includes('321') ? 'a321' : 'a320'],
    [/a220|cs[13]00/, 'a220'],
    [/747/, 'b747'],
    [/777/, 'b777'],
    [/787/, 'b787'],
    [/767/, 'b767'],
    [/757|737/, 'b737'],
    [/e1[79]5|e-?jet|e17|e19|erj|embraer/, 'ejet'],
    [/crj|mrj|spacejet|arj|sukhoi|superjet/, 'crj'],
    [/atr/, 'atr'],
    [/dash|q400|dhc|saab|turboprop|beech|cessna|twin otter/, 'dash8'],
    [/comac|c919|mc-?21/, 'a320'],
  ];
  let key = rules.find(([re]) => re.test(n))?.[1];
  if (category === 'freighter' || /f$|freighter|bcf|cargo/.test(n)) key = PHOTOS.freighter ? 'freighter' : key;
  if (!key || !PHOTOS[key]) key = category === 'widebody' ? 'b787' : category === 'regional' ? 'ejet' : category === 'turboprop' ? 'atr' : 'a320';
  return PHOTOS[key] ? key : '';
}

/** Representative airport photo: large hubs get aerial or terminal views, small fields regional ones. */
export function airportPhotoKey(code: string, size: number): string {
  return pickPhoto(size >= 4 ? ['airport_aerial', 'terminal', 'apron', 'tower', 'gate'] : size >= 3 ? ['apron', 'terminal', 'tower', 'runway_night'] : ['regional_airport', 'apron', 'tower'], code);
}

export function photoSrc(key: string, small = false): string {
  const p = PHOTOS[key];
  return p ? `/img/${small ? p.file.replace('.jpg', '-s.jpg') : p.file}` : '';
}

export function Photo({
  k,
  small = false,
  className = '',
  imgClassName = '',
  fallback,
  credit = true,
  children,
  position,
}: {
  k: string;
  small?: boolean;
  className?: string;
  imgClassName?: string;
  fallback?: ReactNode;
  /** Show the credit line on hover (bottom right). */
  credit?: boolean;
  children?: ReactNode;
  position?: string;
}) {
  const [failed, setFailed] = useState(false);
  const p = PHOTOS[k];
  return (
    <div className={`group/photo relative overflow-hidden bg-navy ${className}`}>
      {p && !failed ? (
        <img src={photoSrc(k, small)} alt={p.caption} loading="eager" draggable={false} onError={() => setFailed(true)} className={`absolute inset-0 h-full w-full object-cover ${imgClassName}`} style={position ? { objectPosition: position } : undefined} />
      ) : (
        <div className="absolute inset-0 grid place-items-center">{fallback}</div>
      )}
      {children}
      {credit && p && !failed && (
        <a
          href={p.page}
          target="_blank"
          rel="noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="absolute right-1 bottom-1 z-[2] max-w-[70%] truncate rounded-[4px] bg-black/55 px-1.5 py-px text-[10px] text-white/85 opacity-0 transition-opacity group-hover/photo:opacity-100"
          title={`${p.caption}. Photo: ${p.artist}, ${p.license}, via Wikimedia Commons`}
        >
          {p.artist} · {p.license}
        </a>
      )}
    </div>
  );
}

/** Thumbnail for a news item, chosen from its category and headline. */
export function newsPhotoKey(category: string, headline: string): string {
  const h = headline.toLowerCase();
  const rules: [RegExp, string][] = [
    [/\b(storms?|weather|snow|volcan\w*|ash cloud|typhoon|hurricane|fog|flood\w*)\b/, 'storm'],
    [/strike|union|walkout|pay rise/, 'terminal'],
    [/cargo|freight/, 'cargo'],
    [/fuel|oil|carbon/, 'engine_wing'],
    [/launches|new route|to its network/, 'landing'],
    [/deliver|order|production|backlog|unveil|certif/, 'assembly'],
    [/ground|recall|inspection|engine|safety|bird/, 'engine'],
    [/acquires|takeover|bankrupt|collapse|merger|restructur|cash crunch|shrink/, 'fleet_line'],
    [/fare war|fares|price/, 'gate'],
    [/airport|slot|runway|terminal|fee|subsid|congest|closure|closed|atc|air traffic/, 'tower'],
    [/tourism|festival|games|expo|event|travel advisory|holiday|wedding|summit|tournament/, 'wing_clouds'],
    [/award|record|achievement|level|milestone/, 'runway_night'],
    [/cyber|it outage|systems/, 'cockpit'],
    [/hire|crew|pilot|training/, 'simulator'],
    [/lounge|cabin|service|satisfaction/, 'cabin_business'],
  ];
  const key = rules.find(([re]) => re.test(h))?.[1];
  const byCategory: Record<string, string> = { economy: 'engine_wing', company: 'gate', competitor: 'apron', event: 'storm', airport: 'tower', industry: 'factory', achievement: 'runway_night', warning: 'apron2' };
  const k = key ?? byCategory[category] ?? 'apron';
  return PHOTOS[k] ? k : 'apron';
}
