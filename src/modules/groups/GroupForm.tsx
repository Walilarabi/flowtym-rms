import React, { useState } from 'react';
import { buttonClass, cx, Panel } from '../../components/ui/primitives';
import { dayFr, Field, inputClass, num, ScrollTable, Segmented, table, toNumber } from '../commercial/ui';
import { cellKey, nightsOf, type Draft, type FieldKey, type RoomType } from './model';

type Props = { draft: Draft; onChange: (d: Draft) => void; roomTypes: RoomType[]; currency: string; hotelDistributionPct: number | null; disabled: boolean };

export const GroupForm: React.FC<Props> = ({ draft, onChange, roomTypes, currency, hotelDistributionPct, disabled }) => {
  const [fill, setFill] = useState('');
  const set = (key: FieldKey, value: string) => onChange({ ...draft, fields: { ...draft.fields, [key]: value } });
  const field = (key: FieldKey, label: string, options: { type?: 'date' | 'text'; hint?: React.ReactNode; placeholder?: string; numeric?: boolean; className?: string; required?: boolean } = {}) => (
    <Field label={label} hint={options.hint} className={options.className}>
      {(p) => <input {...p} type={options.type ?? 'text'} inputMode={options.numeric ? 'decimal' : undefined} placeholder={options.placeholder} required={options.required} disabled={disabled}
        value={draft.fields[key]} onChange={(e) => set(key, e.target.value)} />}
    </Field>
  );
  const nights = nightsOf(draft);
  const columns: Array<{ id: string | null; label: string; max: number | null }> = draft.byType ? roomTypes.map((t) => ({ id: t.id, label: t.name, max: t.rooms_count })) : [{ id: null, label: 'Chambres', max: null }];
  const total = (date: string) => columns.reduce((s, c) => s + (toNumber(draft.cells[cellKey(date, c.id)] ?? '') || 0), 0);
  const applyAll = () => {
    const cells = { ...draft.cells };
    for (const d of nights) cells[cellKey(d, columns[0].id)] = fill;
    onChange({ ...draft, cells });
  };
  return (
    <div className="space-y-4">
      <Panel title="Demande" subtitle="Aucun nom de personne, e-mail ou téléphone : un nom de dossier suffit.">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {field('name', 'Nom du dossier', { placeholder: 'Séminaire printemps', className: 'xl:col-span-2', required: true })}
          {field('reference', 'Référence interne', { placeholder: 'G-2027-014', className: 'xl:col-span-2' })}
          {field('arrival', 'Arrivée', { type: 'date', required: true })}
          {field('departure', 'Départ', { type: 'date', required: true })}
          {field('proposed_rate', `Tarif proposé (${currency} HT)`, { numeric: true, hint: 'Par chambre payante et par nuit. Vide : on calcule le minimum.' })}
          {field('free_room_nights', 'Nuitées gratuites', { numeric: true, hint: 'Comprises dans le bloc.' })}
        </div>
      </Panel>
      <Panel title="Chambres par nuit" subtitle={nights.length ? `${nights.length} nuit(s), ${num(nights.reduce((s, d) => s + total(d), 0))} nuitées` : "Renseignez d'abord les dates."}
        actions={roomTypes.length > 0 && <Segmented label="Détail du bloc" value={draft.byType ? 'type' : 'all'} onChange={(v) => onChange({ ...draft, byType: v === 'type' })} options={[{ id: 'all', label: 'Global', disabled }, { id: 'type', label: 'Par typologie', disabled }]} />} bodyClassName="p-0">
        {nights.length > 0 && <>
          {!disabled && <div className="flex flex-wrap items-end gap-2 px-5 py-3">
            <Field label={`Même nombre chaque nuit${draft.byType ? ` (${columns[0]?.label})` : ''}`} className="w-52">{(p) => <input {...p} inputMode="numeric" value={fill} onChange={(e) => setFill(e.target.value)} />}</Field>
            <button type="button" className={buttonClass.secondary} disabled={!fill || !(toNumber(fill) as number > 0)} onClick={applyAll}>Appliquer</button>
          </div>}
          <ScrollTable label="Chambres demandées par nuit">
            <thead><tr><th scope="col" className={table.thLeft}>Nuit du</th>{columns.map((c) => <th key={c.id ?? 'all'} scope="col" className={table.th}>{c.label}{c.max !== null && <span className="font-normal"> / {c.max}</span>}</th>)}{draft.byType && <th scope="col" className={table.th}>Total</th>}</tr></thead>
            <tbody>{nights.map((d) => <tr key={d}>
              <th scope="row" className={table.rowHead}>{dayFr(d)}</th>
              {columns.map((c) => <td key={c.id ?? 'all'} className={table.td}>
                <input aria-label={`${c.label}, nuit du ${dayFr(d)}`} inputMode="numeric" disabled={disabled} className={cx(inputClass, 'ml-auto h-8 max-w-24 text-right')} value={draft.cells[cellKey(d, c.id)] ?? ''}
                  onChange={(e) => onChange({ ...draft, cells: { ...draft.cells, [cellKey(d, c.id)]: e.target.value } })} />
              </td>)}
              {draft.byType && <td className={cx(table.td, 'font-semibold')}>{num(total(d))}</td>}
            </tr>)}</tbody>
          </ScrollTable>
        </>}
      </Panel>
      <Panel title="Économie du groupe" subtitle="Un champ vide est traité comme inconnu et signalé dans le résultat, jamais remplacé par une moyenne.">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {field('commission_pct', 'Commission du groupe (%)', { numeric: true, hint: 'Mettez 0 si le groupe est en direct.' })}
          {field('variable_cost_per_room', `Coût variable par chambre (${currency})`, { numeric: true, hint: 'Ménage, linge, accueil. Compté aussi pour les gratuités.' })}
          {field('transient_distribution_pct', 'Distribution des individuels (%)', { numeric: true, placeholder: hotelDistributionPct === null ? '' : `Hôtel : ${num(hotelDistributionPct, 1)}`, hint: "Vide : paramètre de l'hôtel, sinon coût mesuré." })}
          {field('transient_ancillary_margin', `Marge annexe d'un individuel (${currency})`, { numeric: true, hint: 'Petit-déjeuner, bar… par nuitée.' })}
          {field('meals_revenue', `CA restauration (${currency} HT)`, { numeric: true })}
          {field('meals_margin_pct', 'Marge restauration (%)', { numeric: true })}
          {field('meeting_revenue', `CA séminaire (${currency} HT)`, { numeric: true })}
          {field('meeting_margin_pct', 'Marge séminaire (%)', { numeric: true })}
        </div>
      </Panel>
      <Panel title="Échéances et conditions">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {field('option_date', "Fin d'option", { type: 'date' })}
          {field('cutoff_date', 'Liste des chambres due le', { type: 'date' })}
          {field('release_date', 'Rétrocession des invendus', { type: 'date' })}
          {field('max_negotiation_gap_pct', 'Écart négociable (%)', { numeric: true, hint: "Au-delà, l'analyse propose de refuser." })}
          {field('deposit_terms', "Conditions d'acompte", { placeholder: '30 % à la signature', className: 'xl:col-span-2' })}
          {field('notes', 'Notes', { className: 'xl:col-span-2' })}
        </div>
        <label className="mt-4 flex items-start gap-2 text-sm text-slate-700 dark:text-slate-200">
          <input type="checkbox" className="mt-0.5 h-4 w-4 accent-violet-600" checked={draft.inPms} disabled={disabled} onChange={(e) => onChange({ ...draft, inPms: e.target.checked })} />
          <span>Bloc déjà saisi dans le PMS<span className="block text-xs text-slate-500 dark:text-slate-400">Il est alors compté dans le carnet et n'est plus déduit une seconde fois des autres analyses.</span></span>
        </label>
      </Panel>
    </div>
  );
};
