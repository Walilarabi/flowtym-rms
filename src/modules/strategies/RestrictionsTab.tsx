import React, { useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge, buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import { hotelGet, hotelPost, useLoad } from '../api';
import type { TabProps } from './StrategiesView';
import type { RestrictionsData, Rule } from './types';
import { dateFr, day, instant, Loaded, muted, Notice, num, periodText, SelectField, TextField } from './ui';
import { ConfirmDialog } from './StrategiesTab';
import { RestrictionForm, restrictionText, SimulationResult, type RestrictionTarget } from './RestrictionForm';
import { RestrictionGrid } from './RestrictionGrid';
import { RulesPanel } from './RulesPanel';
import { StayCheckPanel } from './StayCheckPanel';
import { Journal } from './Journal';

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
export type Decision = { rule: Pick<Rule, 'id' | 'version' | 'label' | 'storage'> & Partial<Rule>; action: 'accept' | 'reject' | 'lift' };
const VERB = { accept: ['Accepter la restriction', 'Restriction acceptée'], reject: ['Rejeter la restriction', 'Restriction rejetée'], lift: ['Lever la restriction', 'Restriction levée'] } as const;

export function RestrictionsTab({ supabase, hotel, onNavigate, showToast, ov }: TabProps) {
  const [from, setFrom] = useState(ov.today), [length, setLength] = useState('31'), [ctx, setCtx] = useState({ roomTypeId: ov.roomTypes[0]?.id ?? '', ratePlanId: '', channel: '' });
  const [target, setTarget] = useState<RestrictionTarget | null>(null), [decision, setDecision] = useState<Decision | null>(null), [stamp, setStamp] = useState(0);
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && from >= ov.today, to = valid ? addDays(from, Number(length) - 1) : '';
  const state = useLoad(() => valid ? hotelGet<RestrictionsData>(supabase, hotel.id, 'restrictions', { from, to, ...ctx }) : Promise.reject(new Error('Choisissez une date à partir d\'aujourd\'hui.')),
    [supabase, hotel.id, from, to, ctx.roomTypeId, ctx.ratePlanId, ctx.channel]);
  const set = (k: keyof typeof ctx) => (v: string) => setCtx({ ...ctx, [k]: v });
  const done = (m: string) => { showToast(m); setStamp((s) => s + 1); state.reload(); };
  const d = state.data;
  return (
    <div className="space-y-5">
      <Panel>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <TextField label="À partir du" type="date" value={from} min={ov.today} onChange={setFrom} />
          <SelectField label="Durée" value={length} onChange={setLength} options={[['14', '2 semaines'], ['31', '1 mois'], ['62', '2 mois'], ['92', '3 mois']].map(([value, label]) => ({ value, label }))} />
          <SelectField label="Typologie" value={ctx.roomTypeId} onChange={set('roomTypeId')} options={ov.roomTypes.map((r) => ({ value: r.id, label: r.name }))} />
          <SelectField label="Plan tarifaire" value={ctx.ratePlanId || d?.selected.ratePlanId || ''} onChange={set('ratePlanId')} options={(d?.ratePlans ?? []).map((r) => ({ value: r.id, label: `${r.code}, ${r.name}` }))} />
          <SelectField label="Canal" value={ctx.channel} onChange={set('channel')} options={[{ value: '', label: 'Hors règles par canal' }, ...(d?.channels ?? []).map((c) => ({ value: c, label: c }))]} />
        </div>
      </Panel>
      <Loaded state={state} lines={10}>{(data) => (
        <div className="space-y-5">
          {data.unavailable.length > 0 && <Notice tone="warning">{data.unavailable.map((u) => `${u.field[0].toUpperCase()}${u.field.slice(1)} : ${u.reason}`).join(' ')}</Notice>}
          <RestrictionGrid data={data} />
          <SuggestionsPanel data={data} currency={ov.currency} examine={setTarget} lift={(ruleId) => { const r = data.rules.find((x) => x.id === ruleId); if (r) setDecision({ rule: r, action: 'lift' }); }} openCalendar={() => onNavigate('planning')} />
          <RulesPanel data={data} currency={ov.currency} decide={(rule, action) => setDecision({ rule, action })} edit={(r) => setTarget({ id: r.id, version: r.version, key: undefined, draft: r })} actions={data.canEdit && <button type="button" className={buttonClass.primary} onClick={() => setTarget({ draft: { roomTypeId: ctx.roomTypeId, dateFrom: from, dateTo: from } })}><Plus size={14} aria-hidden />Nouvelle</button>} />
          <StayCheckPanel supabase={supabase} hotelId={hotel.id} data={data} />
          <Journal key={stamp} supabase={supabase} hotelId={hotel.id} path="restrictions/history" title="Journal des restrictions" />
        </div>
      )}</Loaded>
      {target && d && <RestrictionForm target={target} scope={d} currency={ov.currency} supabase={supabase} hotelId={hotel.id} onClose={() => setTarget(null)} onSaved={() => { setTarget(null); done('Proposition enregistrée, à accepter ou rejeter'); }} />}
      {decision && <ConfirmDialog title={VERB[decision.action][0]} confirm={VERB[decision.action][0].split(' ')[0]} onClose={() => setDecision(null)}
        text={`« ${decision.rule.label} ». ${decision.action === 'accept' ? 'Elle s\'applique dans FLOWTYM. Rien n\'est transmis au PMS ni aux canaux : reportez-la vous-même.' : decision.action === 'lift' ? decision.rule.storage === 'calendar' ? 'Le calendrier retrouve ses valeurs d\'avant, sauf les cases modifiées depuis. Pensez au PMS et aux canaux.' : 'La règle cesse de s\'appliquer dans FLOWTYM. Pensez au PMS et aux canaux.' : 'La proposition est écartée et conservée au journal.'}`}
        onConfirm={async (reason) => { await hotelPost(supabase, hotel.id, 'restrictions/decide', { id: decision.rule.id, action: decision.action, expectedVersion: decision.rule.version, reason }); const m = VERB[decision.action][1]; setDecision(null); done(m); }} />}
    </div>
  );
}

function SuggestionsPanel({ data, currency, examine, lift, openCalendar }: { data: RestrictionsData; currency: string; examine: (t: RestrictionTarget) => void; lift: (ruleId: string) => void; openCalendar: () => void }) {
  const late = data.lateCancellation, n = data.suggestions.length + (late?.proposals.length ?? 0);
  const Item: React.FC<{ title: string; badge: string; children: React.ReactNode; action?: React.ReactNode }> = ({ title, badge, children, action }) => (
    <li className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-start sm:justify-between"><div className="min-w-0 space-y-2"><p className="flex flex-wrap items-center gap-2 text-sm font-medium">{title}<Badge>{badge}</Badge></p>{children}</div>{action && <div className="shrink-0">{action}</div>}</li>
  );
  return (
    <Panel title={`Suggestions${n ? ` (${num(n)})` : ''}`} bodyClassName="p-0" subtitle={`Tirées de la prévision de demande et des réservations du ${instant(data.sources.reservationsAsOf)}. Aucune ne s'applique sans votre accord.`}>
      {n ? <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {data.suggestions.map((s) => s.action === 'create' ? (
          <Item key={s.key} title={`${s.draft.label}, ${periodText(s.draft.dateFrom, s.draft.dateTo)}`} badge={restrictionText(s.draft)} action={data.canEdit && <button type="button" className={buttonClass.secondary} onClick={() => examine({ key: s.key, draft: s.draft })}>Examiner</button>}>
            <p className="text-sm text-slate-700 dark:text-slate-200">{s.draft.reason}</p><p className={muted}>À réexaminer le {dateFr(s.draft.reviewDate)}.</p>
            <details className="text-sm"><summary className="cursor-pointer text-xs font-medium text-violet-700 focus-visible:outline-2 focus-visible:outline-violet-500 dark:text-violet-300">Effet simulé sur les séjours de l'an passé</summary><div className="mt-2"><SimulationResult s={s.simulation} currency={currency} /></div></details>
          </Item>
        ) : s.action === 'lift' ? (
          <Item key={s.key} title={data.rules.find((r) => r.id === s.ruleId)?.label ?? 'Restriction en vigueur'} badge="à lever" action={data.canEdit && <button type="button" className={buttonClass.secondary} onClick={() => lift(s.ruleId)}>Lever</button>}><p className="text-sm text-slate-700 dark:text-slate-200">{s.reason}</p></Item>
        ) : (
          <Item key={s.key} title="Restriction saisie dans le calendrier tarifaire" badge="à revoir" action={<button type="button" className={buttonClass.secondary} onClick={openCalendar}>Ouvrir le planning</button>}><p className="text-sm text-slate-700 dark:text-slate-200">{s.reason}</p><p className={muted}>{s.dates.slice(0, 8).map(day).join(', ')}{s.dates.length > 8 ? ` et ${s.dates.length - 8} autre(s)` : ''}</p></Item>
        ))}
        {late?.proposals.map((p) => (
          <Item key={p.key} title={`Annulations tardives : ${p.profile}`} badge="à étudier" action={data.canEdit && p.draft && <button type="button" className={buttonClass.secondary} onClick={() => examine({ key: p.key, draft: p.draft! })}>Examiner</button>}>
            <p className="text-sm text-slate-700 dark:text-slate-200">{p.explanation}</p>
            <ul className={`list-disc space-y-0.5 pl-5 ${muted}`}>{[...p.options, ...p.risks.map((r) => `Risque : ${r}`)].map((x) => <li key={x}>{x}</li>)}</ul>
          </Item>
        ))}
      </ul> : <EmptyState compact title="Aucune suggestion sur cette période" description="Une durée minimale n'est suggérée que pour une nuit à 95 % de demande ou plus, encore à vendre et voisine de nuits plus creuses. Aucune restriction en vigueur n'est à lever." />}
      {late && <p className={`border-t border-slate-100 px-5 py-3 dark:border-slate-800 ${muted}`}>{num(late.judgedBookings)} réservations étudiées pour les annulations tardives. {late.warnings.join(' ')}</p>}
    </Panel>
  );
}
