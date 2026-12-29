import React from 'react';
import { Legend } from './kit';
import { num, pct } from './format';

export type GaugeProps = { capacity: number; sold: number; expected: number | null; low: number | null; high: number | null; reference: { rooms: number; label: string } | null };
/**
 * La période vue comme un hôtel qui se remplit : vendu en plein, prévision en hachures,
 * fourchette P10 à P90 en crochet, référence en repère. Une seule échelle : la capacité.
 */
export const CapacityGauge: React.FC<GaugeProps> = ({ capacity, sold, expected, low, high, reference }) => {
  const at = (v: number) => `${Math.max(0, Math.min(100, (v / capacity) * 100))}%`;
  const more = expected !== null && expected > sold + 0.5, less = expected !== null && expected < sold - 0.5;
  // Moins d'un point d'écart : la fourchette ne dit plus rien.
  const band = low !== null && high !== null && ((high - low) / capacity) * 100 >= 1 ? { low, high } : null;
  const text = [`${num(sold)} vendues sur ${num(capacity)}`, expected !== null && `prévision ${num(expected)}`, band && `entre ${num(band.low)} et ${num(band.high)}`, reference && `${reference.label} ${num(reference.rooms)}`].filter(Boolean).join(', ');
  return (
    <div>
      <div role="img" aria-label={text} className="relative h-14">
        <div className="absolute inset-x-0 top-3 h-7 overflow-hidden rounded-md bg-slate-100 dark:bg-slate-800">
          <div className="absolute inset-y-0 left-0 bg-(--cc-sold)" style={{ width: at(sold) }} />
          {more && <div className="absolute inset-y-0 border-l-2 border-(--cc-surface) bg-[repeating-linear-gradient(135deg,var(--cc-fc)_0_3px,transparent_3px_7px)]" style={{ left: at(sold), width: `calc(${at(expected)} - ${at(sold)})` }} />}
          {less && <div className="absolute inset-y-0 border-l-2 border-(--cc-surface) bg-[repeating-linear-gradient(135deg,var(--cc-surface)_0_2px,transparent_2px_6px)]" style={{ left: at(expected), width: `calc(${at(sold)} - ${at(expected)})` }} />}
        </div>
        {band && <div className="absolute top-[43px] h-2 border-x-2 border-b-2 border-(--cc-fc)" style={{ left: at(band.low), width: `calc(${at(band.high)} - ${at(band.low)})` }} />}
        {reference && <div className="absolute top-0.5 h-10 w-0.5 bg-(--cc-ref)" style={{ left: `min(calc(100% - 2px), ${at(reference.rooms)})` }}><span className="absolute -left-[3px] -top-0.5 h-2 w-2 rounded-full bg-(--cc-ref)" /></div>}
      </div>
      <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <Legend items={[
          { label: 'Vendu', mark: 'h-2.5 w-2.5 rounded-sm bg-(--cc-sold)' },
          ...(more ? [{ label: `Attendu en plus, ${num(expected - sold)}`, mark: 'h-2.5 w-3.5 rounded-sm bg-[repeating-linear-gradient(135deg,var(--cc-fc)_0_2px,transparent_2px_4px)]' }] : []),
          ...(less ? [{ label: `Annulations attendues, ${num(sold - expected)}`, mark: 'h-2.5 w-3.5 rounded-sm bg-[repeating-linear-gradient(135deg,var(--cc-sold)_0_2px,transparent_2px_4px)]' }] : []),
          ...(band ? [{ label: `Fourchette probable, ${pct((band.low / capacity) * 100, 0)} à ${pct((band.high / capacity) * 100, 0)}`, mark: 'h-1.5 w-3.5 border-x-2 border-b-2 border-(--cc-fc)' }] : []),
          ...(reference ? [{ label: reference.label, mark: 'h-3 w-0.5 bg-(--cc-ref)' }] : []),
        ]} />
      </div>
    </div>
  );
};
