import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { buttonClass } from '../../components/ui/primitives';
import type { StepProps } from './OnboardingForms';
import { inputClass } from './shared';

type Kind = 'room_types' | 'rate_plans' | 'competitors';
type Row = Record<string, string> & { _saved: string };
type Column = { key: string; label: string; required?: boolean; type?: 'number' | 'select'; options?: Array<[string, string]>; max?: number; maxLength?: number; width?: string };
const COLUMNS: Record<Kind, Column[]> = {
  room_types: [{ key: 'code', label: 'Code', required: true, maxLength: 20, width: 'w-28' }, { key: 'name', label: 'Nom', required: true, maxLength: 120 }, { key: 'capacity', label: 'Personnes', type: 'number', max: 20, width: 'w-28' }, { key: 'roomsCount', label: 'Chambres', type: 'number', max: 10000, width: 'w-28' }],
  rate_plans: [{ key: 'code', label: 'Code', required: true, maxLength: 20, width: 'w-28' }, { key: 'name', label: 'Nom', required: true, maxLength: 120 }, { key: 'refundable', label: 'Annulable', type: 'select', options: [['', 'Non précisé'], ['true', 'Oui'], ['false', 'Non']], width: 'w-36' }, { key: 'mealPlan', label: 'Repas', maxLength: 60, width: 'w-40' }],
  competitors: [{ key: 'name', label: 'Hôtel', required: true, maxLength: 120 }, { key: 'stars', label: 'Étoiles', type: 'number', max: 5, width: 'w-28' }],
};
const NOUN: Record<Kind, string> = { room_types: 'une typologie', rate_plans: 'un plan', competitors: 'un concurrent' };
const HELP: Record<Kind, string> = {
  room_types: 'La somme des chambres doit égaler la capacité de l’hôtel.',
  rate_plans: 'Reprenez les codes de votre PMS : ils servent à rattacher les imports.',
  competitors: 'Trois hôtels au moins pour qu’une médiane de marché ait un sens.',
};
const text = (v: unknown) => (v === null || v === undefined ? '' : String(v));

export const ReferentialForm: React.FC<StepProps & { kind: Kind }> = ({ kind, facts, busy, disabled, save, saveItems }) => {
  const columns = COLUMNS[kind];
  const blank = (): Row => ({ ...Object.fromEntries(columns.map((c) => [c.key, ''])), _saved: '' }) as Row;
  const [rows, setRows] = useState<Row[]>(() => {
    const source = (kind === 'room_types' ? facts.roomTypes : kind === 'rate_plans' ? facts.ratePlans : facts.competitors) as Array<Record<string, unknown>>;
    const existing = source.map((r) => ({ ...Object.fromEntries(columns.map((c) => [c.key, text(r[c.key])])), _saved: text(r[columns[0].key]) }) as Row);
    return existing.length || disabled ? existing : [blank()];
  });
  const set = (i: number, key: string, v: string) => setRows((r) => r.map((x, k) => (k === i ? { ...x, [key]: v } : x)));
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    void save(() => saveItems(kind, rows.map((r) => Object.fromEntries(columns.map((c) => [c.key, c.type === 'number' ? (r[c.key] === '' ? null : Number(r[c.key])) : c.key === 'refundable' ? (r[c.key] === '' ? null : r[c.key] === 'true') : r[c.key].trim()])))));
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <p className="text-xs text-slate-600 dark:text-slate-300">{HELP[kind]}</p>
      {rows.length === 0 ? <p className="text-sm text-slate-500">Rien d’enregistré.</p> : (
        <div className="relative overflow-x-auto"><table className="w-full min-w-[520px]">
          <thead><tr>{columns.map((c) => <th key={c.key} scope="col" className="pb-1.5 pr-2 text-left text-xs font-semibold text-slate-600 dark:text-slate-300">{c.label}</th>)}<th scope="col"><span className="sr-only">Action</span></th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>{columns.map((c, ci) => (
              <td key={c.key} className={`py-1 pr-2 ${c.width ?? 'min-w-40'}`}>{c.type === 'select'
                ? <select aria-label={`${c.label}, ligne ${i + 1}`} className={inputClass} disabled={disabled} value={r[c.key]} onChange={(e) => set(i, c.key, e.target.value)}>{c.options!.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select>
                : <input aria-label={`${c.label}, ligne ${i + 1}`} className={inputClass} disabled={disabled} readOnly={ci === 0 && !!r._saved} required={c.required} type={c.type ?? 'text'} min={c.type ? 1 : undefined} max={c.max} maxLength={c.maxLength} pattern={c.key === 'code' ? '[A-Za-z0-9_\\-]{1,20}' : undefined} title={c.key === 'code' ? 'Lettres, chiffres, tiret ou souligné' : undefined} value={r[c.key]} onChange={(e) => set(i, c.key, e.target.value)} />}</td>))}
              <td className="py-1">{!disabled && !r._saved && <button type="button" className={buttonClass.secondary} aria-label={`Retirer la ligne ${i + 1}`} onClick={() => setRows((x) => x.filter((_, k) => k !== i))}>Retirer</button>}</td>
            </tr>))}</tbody>
        </table></div>
      )}
      {!disabled && <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass.secondary} disabled={rows.length >= 100} onClick={() => setRows((r) => [...r, blank()])}><Plus size={15} /> Ajouter {NOUN[kind]}</button><button type="submit" className={buttonClass.primary} disabled={busy || rows.length === 0}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></div>}
      {!disabled && rows.some((r) => r._saved) && <p className="text-xs text-slate-500 dark:text-slate-400">L’assistant ajoute et modifie ; il ne supprime rien.</p>}
    </form>
  );
};
