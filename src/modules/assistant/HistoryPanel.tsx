import React from 'react';
import { Trash2 } from 'lucide-react';
import { buttonClass, cx, Panel, Skeleton } from '../../components/ui/primitives';
import { dateTimeFr } from '../commercial/ui';
import type { Loadable } from '../api';
import type { Conversation } from './types';

export default function HistoryPanel({ list, currentId, busy, onOpen, onDelete, onDeleteAll }: {
  list: Loadable<{ conversations: Conversation[] }>; currentId: string | null; busy: boolean; onOpen: (id: string) => void; onDelete: (c: Conversation) => void; onDeleteAll: () => void;
}) {
  const items = list.data?.conversations ?? [];
  return (
    <Panel title="Votre historique" subtitle="Visible par vous seul" bodyClassName="p-2"
      actions={items.length > 0 && <button type="button" disabled={busy} onClick={onDeleteAll} className={cx(buttonClass.link, 'min-h-6 disabled:opacity-50')}>Tout effacer</button>}>
      {list.error ? <div className="p-3 text-sm text-slate-600 dark:text-slate-300"><p role="alert">{list.error}</p><button type="button" className={cx(buttonClass.link, 'mt-2 min-h-6')} onClick={list.reload}>Réessayer</button></div>
        : list.loading && !list.data ? <div role="status" className="space-y-2 p-2"><span className="sr-only">Chargement de l’historique</span><Skeleton className="h-9 w-full" /><Skeleton className="h-9 w-full" /></div>
        : !items.length ? <p className="p-3 text-sm text-slate-500 dark:text-slate-400">Aucune conversation enregistrée.</p>
        : <ul className="max-h-72 overflow-y-auto lg:max-h-[60vh]">{items.map((c) => (
          <li key={c.id} className="flex items-center gap-1">
            <button type="button" disabled={busy} aria-current={c.id === currentId ? 'true' : undefined} onClick={() => onOpen(c.id)}
              className={cx('min-w-0 flex-1 rounded-lg px-3 py-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-violet-500', c.id === currentId ? 'bg-violet-50 dark:bg-violet-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800')}>
              <span className="block truncate text-sm text-slate-800 dark:text-slate-100">{c.title}</span>
              <span className="block text-xs text-slate-500 dark:text-slate-400">{dateTimeFr(c.createdAt)}</span>
            </button>
            <button type="button" disabled={busy} aria-label={`Effacer la conversation « ${c.title} »`} onClick={() => onDelete(c)} className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-rose-700 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-50 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-rose-300"><Trash2 size={15} aria-hidden /></button>
          </li>
        ))}</ul>}
    </Panel>
  );
}
