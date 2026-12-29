import React, { useState } from 'react';
import { Badge, Panel, cx } from '../../components/ui/primitives';
import { FLOW_STATE, STATUS_TONE, body, muted, type Overview, type ProviderView } from './connectorsApi';

const KIND: Record<string, string> = { pms: 'PMS', channel_manager: 'Channel manager', rate_shopper: 'Veille tarifaire' };

const Flows: React.FC<{ title: string; states: Partial<Record<string, string>>; names: Record<string, string>; empty: string }> = ({ title, states, names, empty }) => (
  <div><h4 className="text-xs font-medium text-slate-600 dark:text-slate-300">{title}</h4>
    {Object.keys(states).length ? <ul className={cx('mt-1 space-y-0.5', body)}>{Object.entries(states).map(([f, s]) => <li key={f}>{names[f]} : <span className={s === 'simulated' ? 'font-medium' : 'text-slate-600 dark:text-slate-400'}>{FLOW_STATE[s!]}</span></li>)}</ul> : <p className={cx('mt-1', body)}>{empty}</p>}
  </div>
);

export const ProvidersPanel: React.FC<{ data: Overview }> = ({ data }) => {
  const [openId, setOpenId] = useState<string>(data.providers[0].id);
  const p: ProviderView = data.providers.find((x) => x.id === openId) ?? data.providers[0];
  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
      <Panel title="Fournisseurs" subtitle="Aucun n'est branché à un système réel." bodyClassName="p-2">
        <ul>{data.providers.map((x) => (
          <li key={x.id}><button aria-pressed={x.id === p.id} onClick={() => setOpenId(x.id)} className={cx('flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm focus-visible:outline-2 focus-visible:outline-violet-500', x.id === p.id ? 'bg-violet-50 font-medium text-violet-900 dark:bg-violet-950/50 dark:text-violet-100' : 'text-slate-800 hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800')}>
            <span className="min-w-0">{x.name}<span className={cx('block font-normal', muted)}>{KIND[x.kind]}</span></span><Badge tone={STATUS_TONE[x.status]}>{data.statuses[x.status].label}</Badge>
          </button></li>
        ))}</ul>
      </Panel>
      <div className="space-y-6">
        <Panel title={p.name} subtitle={data.statuses[p.status].meaning} actions={<Badge tone={STATUS_TONE[p.status]}>{data.statuses[p.status].label}</Badge>}>
          <div className="space-y-5">
            <p className={body}>{p.summary}</p>
            <div className="grid gap-5 sm:grid-cols-2"><Flows title="Lecture" states={p.reads} names={data.flows} empty="Aucun flux" /><Flows title="Écriture" states={p.writes} names={data.flows} empty="Aucune écriture prévue" /></div>
            <div><h4 className="text-xs font-medium text-slate-600 dark:text-slate-300">Ce qu'il faut obtenir</h4><ul className={cx('mt-1 list-disc space-y-0.5 pl-5', body)}>{p.needs.map((n) => <li key={n}>{n}</li>)}</ul></div>
            {p.limits && <p className={body}><span className="font-medium">Limites annoncées :</span> {p.limits}</p>}
            <div className={muted}>{p.docs.length ? <>Sources consultées le {new Date(data.docsCheckedOn).toLocaleDateString('fr-FR')} : <ul className="mt-1 space-y-0.5">{p.docs.map((d) => <li key={d} className="break-all">{d.startsWith('http') ? <a className="text-violet-700 underline dark:text-violet-300" href={d} target="_blank" rel="noreferrer">{d}</a> : d}</li>)}</ul></> : 'Aucune documentation officielle trouvée.'}</div>
          </div>
        </Panel>
        <Panel title="Sens des statuts"><dl className="space-y-2">{Object.entries(data.statuses).map(([id, s]) => <div key={id}><dt className="text-sm font-medium text-slate-900 dark:text-white">{s.label}</dt><dd className={muted}>{s.meaning}</dd></div>)}</dl></Panel>
      </div>
    </div>
  );
};
