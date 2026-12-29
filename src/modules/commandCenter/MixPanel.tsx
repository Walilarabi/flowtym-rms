import React, { useState } from 'react';
import { cx, EmptyState, Panel } from '../../components/ui/primitives';
import { capital, deltaTone, money, num, pct, points } from './format';
import { chartVars, Choice, Legend, ScrollTable, table as t } from './kit';
import type { Detail } from './types';

/** Répartition : la barre et le tableau ne font qu'un, chaque part est écrite. */
export const MixPanel: React.FC<{ data: Detail; stale: boolean }> = ({ data, stale }) => {
  const [by, setBy] = useState<'channels' | 'segments'>('channels'), rows = data.mix[by], cur = data.currency, lyWhy = data.mix.lastYearReason;
  const top = Math.max(1, ...rows.map((r) => Math.max(r.sharePct ?? 0, r.lastYearSharePct ?? 0))), at = (v: number) => `${(v / top) * 100}%`;
  const missing = [...new Set(rows.filter((r) => r.netAdr === null && r.netReason).map((r) => r.netReason as string))], total = rows.reduce((a, r) => a + r.rooms, 0);
  return (
    <Panel title="D’où viennent les ventes" subtitle="Part des nuitées de la période, prix moyen avant et après commission. Montants hors taxes." bodyClassName="p-0"
      actions={<Choice label="Répartition" value={by} onChange={setBy} options={[{ id: 'channels', label: 'Canaux' }, { id: 'segments', label: 'Segments' }]} />}>
      <div className={cx(chartVars, 'transition-opacity', stale && 'opacity-50')} aria-busy={stale}>
        {!rows.length || total === 0 ? <EmptyState compact title="Aucune nuitée à répartir" description={data.mix.reason ?? 'Aucune réservation sur la période pour ce périmètre.'} /> : <>
          <div className="px-5 pt-3"><Legend items={[{ label: 'Part actuelle', mark: 'h-2.5 w-2.5 rounded-sm bg-(--cc-sold)' }, ...(lyWhy ? [] : [{ label: 'Part N-1, même date de réservation', mark: 'h-3 w-0.5 bg-(--cc-ref)' }])]} /></div>
          <ScrollTable label={by === 'channels' ? 'Répartition par canal' : 'Répartition par segment'} className="mt-1">
            <thead><tr><th scope="col" className={t.th}>{by === 'channels' ? 'Canal' : 'Segment'}</th><th scope="col" className={cx(t.th, '!text-left')}>Part des nuitées</th>{['Évolution', 'Nuitées', 'CA hébergement', 'ADR', 'ADR net'].map((h) => <th key={h} scope="col" className={t.th}>{h}</th>)}</tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.key}>
                <th scope="row" className={cx(t.row, '!py-2.5')}>{capital(r.key)}</th>
                <td className={cx(t.td, 'w-[38%] min-w-52')}><span className="flex items-center gap-3"><span aria-hidden className="relative h-4 flex-1"><span className="absolute inset-y-0.5 left-0 rounded-r bg-(--cc-sold)" style={{ width: at(r.sharePct ?? 0) }} />{r.lastYearSharePct !== null && <span className="absolute inset-y-0 w-0.5 bg-(--cc-ref) ring-1 ring-(--cc-surface)" style={{ left: `min(calc(100% - 2px), ${at(r.lastYearSharePct)})` }} />}</span><span className="w-14 text-right font-semibold">{pct(r.sharePct)}</span></span></td>
                <td className={cx(t.td, 'font-medium', deltaTone(r.sharePoints, null))}>{points(r.sharePoints)}</td><td className={t.td}>{num(r.rooms)}</td><td className={t.td}>{money(r.revenue, cur)}</td><td className={t.td}>{money(r.adr, cur, 2)}</td>
                <td className={cx(t.td, 'font-semibold')} title={r.netReason ?? undefined}>{r.netAdr === null ? <span className="font-normal text-slate-500 dark:text-slate-400">n. d.</span> : money(r.netAdr, cur, 2)}</td>
              </tr>))}</tbody>
          </ScrollTable>
          <div className="space-y-1 px-5 py-3 text-xs leading-relaxed text-slate-500 dark:text-slate-400">
            {missing.length > 0 && <p>ADR net non calculé : {missing.join(' ; ')}. Les commissions se saisissent dans le calendrier tarifaire, onglet des plans.</p>}
            {lyWhy ? <p>Évolution indisponible : {lyWhy}</p> : <p>Évolution en points de part face à N-1, reconstitué depuis les dates de réservation et d’annulation.</p>}
          </div></>}
      </div>
    </Panel>
  );
};
