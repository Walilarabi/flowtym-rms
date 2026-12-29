import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { PLAN_TYPE_LABELS } from '../../../supabase/functions/revenue-api/_shared/ratePlanPricing.ts';
import { Badge, buttonClass, cx, EmptyState, Panel, Skeleton } from '../../components/ui/primitives';
import { formulaLabel } from '../../domain/tariffRules';
import { hotelGet, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import PlanDrawer from './PlanDrawer';
import PricingSettingsPanel from './PricingSettingsPanel';
import type { FullPlan, PlansData } from './types';
import { Alert, muted, shortDate, td, th } from './calendarUi';

export default function PlansTab({ supabase, hotel, showToast }: ModuleViewProps) {
  const { data: d, error, reload } = useLoad(() => hotelGet<PlansData>(supabase, hotel.id, 'rate-plans'), [supabase, hotel.id]);
  const [edit, setEdit] = useState<FullPlan | 'new' | null>(null);
  if (error) return <Alert>{error} <button type="button" className={buttonClass.link} onClick={reload}>Réessayer</button></Alert>;
  if (!d) return <div className="space-y-3" aria-busy="true" aria-label="Chargement des plans"><Skeleton className="h-40" /><Skeleton className="h-60" /></div>;
  const rules = new Map(d.plans.map((p) => [p.id, p.rule])), code = new Map(d.plans.map((p) => [p.id, p.code])), errors = d.issues.filter((i) => i.severity === 'error').length;
  const done = (m: string) => { setEdit(null); showToast(m); reload(); };
  const channels = (p: FullPlan) => p.settings.channels.map((c) => c === 'direct' ? 'Direct' : d.commissions.find((x) => x.code === c)?.label ?? c).join(', ') || 'Non précisés';
  const window_ = (p: FullPlan) => { const { minLeadDays: a, maxLeadDays: b } = p.settings; return a !== null && b !== null ? `${a} à ${b} jours avant` : a !== null ? `${a} jours avant au moins` : b !== null ? `${b} jours avant au plus` : 'Sans limite'; };
  return (
    <div className="space-y-5">
      <Panel title="Contrôles de cohérence" subtitle={`Réglages et tarifs des ${d.checkedNights} prochaines nuits.`} bodyClassName="px-5 py-3">
        {!d.issues.length ? <p className="text-sm">Aucune anomalie.</p> : <ul className="space-y-1.5 text-sm" aria-label={`${errors} erreur(s), ${d.issues.length - errors} avertissement(s)`}>{d.issues.map((i) => <li key={(i.planId ?? '') + i.message} className="flex flex-wrap items-baseline gap-2"><Badge tone={i.severity === 'error' ? 'negative' : 'warning'}>{i.severity === 'error' ? 'Erreur' : 'À vérifier'}</Badge>{i.planId && <strong className="font-medium">{code.get(i.planId)}</strong>}<span>{i.message}</span></li>)}</ul>}
      </Panel>
      <Panel title="Plans tarifaires" subtitle="Un plan dérivé se recalcule depuis sa référence quand un lot modifie celle-ci." bodyClassName="p-0" actions={d.canEdit && <button type="button" className={buttonClass.primary} onClick={() => setEdit('new')}><Plus size={15} /> Nouveau plan</button>}>
        {!d.plans.length ? <EmptyState title="Aucun plan tarifaire" description="Commencez par le BAR, le tarif de référence de l'hôtel." /> :
          <div className="relative overflow-x-auto"><table className="w-full min-w-[58rem]"><caption className="sr-only">Plans tarifaires de l'hôtel</caption><thead className="border-b border-slate-200 dark:border-slate-800"><tr>{['Plan', 'Type', 'Calcul', 'Validité', 'Réservation', 'Canaux', 'État'].map((h) => <th key={h} scope="col" className={th}>{h}</th>)}<th scope="col" className={th}><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{d.plans.map((p) => <tr key={p.id} className="border-b border-slate-100 last:border-0 dark:border-slate-800"><th scope="row" className={cx(td, 'text-left font-semibold')}>{p.code}<span className={cx('block font-normal', muted)}>{p.name}</span></th><td className={td}>{PLAN_TYPE_LABELS[p.settings.planType]}</td><td className={cx(td, 'tabular-nums')}>{formulaLabel(p.rule, rules)}</td><td className={cx(td, 'tabular-nums')}>{p.validFrom || p.validTo ? `${p.validFrom ? `du ${shortDate(p.validFrom)}` : ''} ${p.validTo ? `au ${shortDate(p.validTo)}` : ''}` : 'Permanente'}</td><td className={td}>{window_(p)}</td><td className={td}>{channels(p)}</td><td className={td}><Badge tone={p.isActive ? 'positive' : 'neutral'}>{p.isActive ? 'Actif' : 'Inactif'}</Badge></td><td className={cx(td, 'text-right')}><button type="button" className={buttonClass.link} onClick={() => setEdit(p)}>{d.canEdit ? 'Modifier' : 'Consulter'}</button></td></tr>)}</tbody></table></div>}
      </Panel>
      <PricingSettingsPanel key={`${d.taxes?.version ?? 0}`} supabase={supabase} hotelId={hotel.id} data={d} onSaved={done} />
      {edit && <PlanDrawer supabase={supabase} hotelId={hotel.id} data={d} plan={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={done} />}
    </div>
  );
}
