import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Badge, EmptyState, Panel, Skeleton, buttonClass, type Tone } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import { age, inputCls, labelCls, moment, money, night, signedPct, sourceName, tdCls, thCls, type Parity, type ParityNight } from './compsetApi';

const STATE: Record<ParityNight['state'], { label: string; tone: Tone }> = {
  aligned: { label: 'Aligné', tone: 'positive' }, undercut: { label: 'Un canal est moins cher', tone: 'negative' }, direct_lower: { label: 'Direct moins cher', tone: 'neutral' }, unavailable: { label: 'Non comparable', tone: 'neutral' },
};

export const ParityPanel: React.FC<{ supabase: SupabaseClient; hotelId: string; params: Record<string, string | number | null>; from: string; to: string; currency: string; canManage: boolean; showToast: (m: string) => void }> = ({ supabase, hotelId, params, from, to, currency, canManage, showToast }) => {
  const p = useLoad(() => hotelGet<Parity>(supabase, hotelId, 'compset/parity', { from, to, ...params }), [supabase, hotelId, from, to, JSON.stringify(params)]);
  const [form, setForm] = useState({ stayDate: from, channel: '', direct: 'true', status: 'available', rate: '', conditions: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      await hotelPost(supabase, hotelId, 'compset/own-rates', { rows: [{ stayDate: form.stayDate, channel: form.channel, direct: form.direct === 'true', status: form.status, rate: form.status === 'available' ? form.rate.replace(',', '.') : null, los: p.data?.los ?? 1, guests: p.data?.guests ?? 2, conditions: form.conditions }] });
      showToast('Relevé enregistré');
      setForm({ ...form, channel: '', rate: '', direct: 'false' });
      p.reload();
    } catch (x) { setError(x instanceof Error ? x.message : String(x)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-6">
      <Panel title="Parité de vos tarifs" bodyClassName="p-0"
        subtitle={p.data ? `Votre tarif direct comparé à vos autres canaux, à ${p.data.los} nuit(s) et ${p.data.guests} personne(s). Tolérance ${p.data.tolerancePct} %, relevés de moins de ${age(p.data.maxAgeHours)}.` : undefined}>
        {p.loading && !p.data ? <div className="p-5"><Skeleton className="h-40" /></div> : p.error ? <EmptyState title="Parité indisponible" description={p.error} action={<button className={buttonClass.secondary} onClick={p.reload}>Réessayer</button>} />
          : !p.data!.nights.length ? <EmptyState title="Parité indisponible" description={p.data!.unavailable[0]?.reason} /> : (
            <div className="overflow-x-auto"><table className="w-full">
              <thead className="bg-slate-50 dark:bg-slate-800/60"><tr><th scope="col" className={thCls}>Nuit</th><th scope="col" className={thCls}>Constat</th><th scope="col" className={`${thCls} text-right`}>Direct</th><th scope="col" className={`${thCls} text-right`}>Autre canal le plus bas</th><th scope="col" className={thCls}>Relevés</th></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {p.data!.nights.map((n) => (
                  <tr key={n.date} className="align-top">
                    <th scope="row" className={`${tdCls} text-left font-medium`}>{night(n.date)}</th>
                    <td className={tdCls}><Badge tone={STATE[n.state].tone}>{STATE[n.state].label}</Badge>{n.reason && <span className="mt-1 block whitespace-normal text-xs text-slate-600 dark:text-slate-400">{n.reason}</span>}</td>
                    <td className={`${tdCls} text-right tabular-nums`}>{money(n.directRate, currency, 2)}</td><td className={`${tdCls} text-right tabular-nums`}>{money(n.lowestOther, currency, 2)}</td>
                    <td className={tdCls}><ul className="space-y-0.5 text-xs">{n.channels.map((c) => <li key={c.id}>{c.channel}{c.direct ? ' (direct)' : ''} : {c.status === 'available' ? money(c.rate, currency, 2) : c.status === 'sold_out' ? 'complet' : 'fermé'}{c.gapPct !== null && ` (${signedPct(c.gapPct)})`}, {moment(c.observedAt)}, {sourceName(c.source)}{c.conditions && `, ${c.conditions}`}{c.stale && ' : ancien, non compté'}</li>)}</ul></td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
      </Panel>
      {canManage && <Panel title="Ajouter un relevé de votre hôtel" subtitle={`Tarif constaté à l'instant sur un de vos canaux, pour ${p.data?.los ?? 1} nuit(s) et ${p.data?.guests ?? 2} personne(s). Un relevé enregistré ne se modifie pas : un nouveau relevé le remplace.`}>
        <form onSubmit={save} className="grid grid-cols-2 items-end gap-3 lg:grid-cols-4">
          <label className={labelCls}>Nuit<input type="date" required className={inputCls} value={form.stayDate} onChange={set('stayDate')} /></label>
          <label className={labelCls}>Canal<input required maxLength={80} className={inputCls} value={form.channel} onChange={set('channel')} placeholder="Site officiel" /></label>
          <label className={labelCls}>Type de canal<select className={inputCls} value={form.direct} onChange={set('direct')}><option value="true">Direct</option><option value="false">Distributeur</option></select></label>
          <label className={labelCls}>Disponibilité<select className={inputCls} value={form.status} onChange={set('status')}><option value="available">Disponible</option><option value="sold_out">Complet</option><option value="closed">Fermé</option></select></label>
          <label className={labelCls}>Tarif ({currency})<input inputMode="decimal" className={inputCls} required={form.status === 'available'} disabled={form.status !== 'available'} value={form.status === 'available' ? form.rate : ''} onChange={set('rate')} /></label>
          <label className={labelCls}>Conditions<input maxLength={200} className={inputCls} value={form.conditions} onChange={set('conditions')} placeholder="Flexible, sans petit-déjeuner" /></label>
          <div className="col-span-2 flex flex-wrap items-center gap-3"><button className={buttonClass.primary} disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>{error && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{error}</p>}</div>
        </form>
      </Panel>}
    </div>
  );
};
