import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Badge, EmptyState, Panel, Skeleton, buttonClass, cx } from '../../components/ui/primitives';
import { hotelGet, useLoad, type Loadable } from '../api';
import type { IssueDetail, IssueHeader } from './types';
import { DASH, dateTime, day, pct, rooms, rooms1, signed } from './format';
import { RowHead, Td, Th, tableClass, tbodyClass, theadClass } from './Tables';

const Detail: React.FC<{ supabase: SupabaseClient; hotelId: string; id: string }> = ({ supabase, hotelId, id }) => {
  const d = useLoad(() => hotelGet<IssueDetail>(supabase, hotelId, `forecasting/issues/${id}`), [supabase, hotelId, id]);
  const [all, setAll] = useState(false);
  if (d.error) return <EmptyState compact title="Lecture impossible" description={d.error} action={<button type="button" className={buttonClass.secondary} onClick={d.reload}>Réessayer</button>} />;
  if (!d.data || d.loading) return <div className="space-y-2 p-5"><Skeleton className="h-6" /><Skeleton className="h-40" /></div>;
  const { comparison: c, issue } = d.data, judged = d.data.nights.filter((n) => n.error !== null), shown = all || !judged.length ? d.data.nights : judged;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-slate-100 px-5 py-3 text-xs text-slate-600 dark:border-slate-800 dark:text-slate-300">
        <p className="font-semibold text-slate-900 dark:text-white">Prévision du {day(issue.originDate)}</p>
        <p>{issue.reservationsAsOf ? `Carnet du ${dateTime(issue.reservationsAsOf)}` : 'Date du carnet inconnue'}</p>
        {c.nights === 0 ? <p>Aucune nuit réalisée pour l’instant.</p> : <p>{c.nights} nuit(s) réalisée(s), erreur {pct(c.wape)}, biais {signed(c.biasPct, '%')}{!c.conclusive && ' (non concluant sous 30 nuits)'}</p>}
        {judged.length > 0 && <button type="button" className={buttonClass.link} onClick={() => setAll(!all)}>{all ? 'Nuits réalisées seulement' : 'Toutes les nuits'}</button>}
      </div>
      <div className="max-h-80 overflow-auto" tabIndex={0} role="region" aria-label="Nuits de la prévision émise, tableau défilant">
        <table className={tableClass}>
          <thead className={theadClass}><tr><Th left>Nuit</Th><Th>Délai</Th><Th>Carnet alors</Th><Th>P10</Th><Th>P50</Th><Th>P90</Th><Th>Réalisé</Th><Th title="Positif : prévision trop haute">Écart</Th></tr></thead>
          <tbody className={tbodyClass}>{shown.map((n) => <tr key={n.date}><RowHead>{day(n.date)}</RowHead><Td>J-{n.leadDays}</Td><Td>{rooms(n.onTheBooks)}</Td><Td>{rooms1(n.p10)}</Td><Td strong title={n.reason ?? undefined}>{n.p50 === null ? 'indisponible' : rooms1(n.p50)}</Td><Td>{rooms1(n.p90)}</Td><Td strong>{rooms(n.actualRooms)}</Td><Td>{n.error === null ? DASH : signed(n.error, 'ch.')}</Td></tr>)}</tbody>
        </table>
      </div>
    </div>
  );
};

export const IssuedPanel: React.FC<{ supabase: SupabaseClient; hotelId: string; issues: Loadable<{ issues: IssueHeader[]; nextBefore: string | null }> }> = ({ supabase, hotelId, issues }) => {
  const [selected, setSelected] = useState<string | null>(null);
  const [older, setOlder] = useState<{ base: unknown; list: IssueHeader[]; next: string | null } | null>(null);
  const [more, setMore] = useState<{ busy: boolean; error: string | null }>({ busy: false, error: null });
  const extra = older && older.base === issues.data ? older : null;
  const list = [...(issues.data?.issues ?? []), ...(extra?.list ?? [])], next = extra ? extra.next : issues.data?.nextBefore ?? null;
  const current = list.find((i) => i.id === selected)?.id ?? list[0]?.id;
  const loadMore = async () => {
    setMore({ busy: true, error: null });
    try {
      const r = await hotelGet<{ issues: IssueHeader[]; nextBefore: string | null }>(supabase, hotelId, 'forecasting/issues', { before: next });
      setOlder({ base: issues.data, list: [...(extra?.list ?? []), ...r.issues], next: r.nextBefore }); setMore({ busy: false, error: null });
    } catch (e) { setMore({ busy: false, error: e instanceof Error ? e.message : 'Chargement impossible' }); }
  };
  return (
    <Panel title="Prévisions émises" subtitle="Une par jour et par version de modèle, conservée telle quelle : ni modifiable, ni supprimable. C’est elle qui juge la prévision, pas un recalcul." bodyClassName="p-0">
      {issues.error ? <EmptyState compact title="Lecture impossible" description={issues.error} action={<button type="button" className={buttonClass.secondary} onClick={issues.reload}>Réessayer</button>} />
        : !issues.data ? <div className="p-5"><Skeleton className="h-24" /></div>
        : !list.length ? <EmptyState compact title="Aucune prévision émise" description="« Émettre la prévision » fige les 366 prochaines nuits pour les comparer plus tard au réalisé." />
        : (
          <div className="grid min-w-0 md:grid-cols-[15rem_minmax(0,1fr)]">
            <div className="max-h-96 overflow-y-auto border-b border-slate-100 p-2 md:border-b-0 md:border-r dark:border-slate-800">
              <ul>{list.map((i) => (
                <li key={i.id}><button type="button" aria-pressed={i.id === current} onClick={() => setSelected(i.id)} className={cx('flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-violet-500', i.id === current ? 'bg-violet-50 font-semibold text-violet-900 dark:bg-violet-950/60 dark:text-violet-100' : 'text-slate-700 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800')}>
                  {day(i.originDate)}<Badge title={i.modelVersion}>{rooms(i.nightsForecast)} nuits</Badge></button></li>
              ))}</ul>
              {next && <button type="button" disabled={more.busy} onClick={() => void loadMore()} className={cx(buttonClass.link, 'px-3 py-2')}>{more.busy ? 'Chargement…' : 'Plus anciennes'}</button>}
              {more.error && <p role="alert" className="px-3 text-xs text-rose-700 dark:text-rose-300">{more.error}</p>}
            </div>
            <div className="min-w-0">{current && <Detail key={current} supabase={supabase} hotelId={hotelId} id={current} />}</div>
          </div>
        )}
    </Panel>
  );
};
