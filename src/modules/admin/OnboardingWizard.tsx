import React, { useRef, useState } from 'react';
import { ArrowLeft, Check, Circle, Minus, TriangleAlert } from 'lucide-react';
import type { OnboardingChecklist, OnboardingFacts, OnboardingStepId, StepStatus } from '../../../supabase/functions/revenue-api/_shared/onboarding';
import { buttonClass, Panel } from '../../components/ui/primitives';
import { orgGet, orgPost, useLoad } from '../api';
import type { ModuleViewProps } from '../types';
import { BoundsForm, CapacityForm, IdentityForm, ImportStep, SourcesForm, type StepProps } from './OnboardingForms';
import { ReferentialForm } from './ReferentialForm';
import { Load, Notice, TextField, useAction, type OrgHotel, type TabProps } from './shared';

type Data = { facts: OnboardingFacts; checklist: OnboardingChecklist };
const STATUS: Record<StepStatus, { label: string; icon: React.ReactNode; className: string }> = {
  done: { label: 'Fait', icon: <Check size={15} />, className: 'text-emerald-700 dark:text-emerald-300' },
  attention: { label: 'À vérifier', icon: <TriangleAlert size={15} />, className: 'text-amber-700 dark:text-amber-300' },
  todo: { label: 'À faire', icon: <Circle size={15} />, className: 'text-slate-500 dark:text-slate-400' },
  not_applicable: { label: 'Écarté', icon: <Minus size={15} />, className: 'text-slate-500 dark:text-slate-400' },
};
type Props = TabProps & { hotel: OrgHotel; visibleHotelIds: string[]; onClose: () => void } & Pick<ModuleViewProps, 'onNavigate' | 'onSelectHotel'>;

export const OnboardingWizard: React.FC<Props> = ({ supabase, hotel, visibleHotelIds, onClose, onNavigate, onSelectHotel, showToast }) => {
  const state = useLoad(() => orgGet<Data>(supabase, 'admin/onboarding', { hotelId: hotel.id }), [supabase, hotel.id]);
  return (
    <>
      <button type="button" className={buttonClass.secondary} onClick={onClose}><ArrowLeft size={15} /> Tous les hôtels</button>
      {state.data ? <Steps data={state.data} supabase={supabase} reload={state.reload} showToast={showToast}
        openImport={visibleHotelIds.includes(hotel.id) ? () => { onSelectHotel(hotel.id); onNavigate('sources'); } : null} />
        : <Panel title={hotel.name}><Load state={state}>{() => null}</Load></Panel>}
    </>
  );
};

const Steps: React.FC<Pick<TabProps, 'supabase' | 'showToast'> & { data: Data; reload: () => void; openImport: (() => void) | null }> = ({ data, supabase, reload, showToast, openImport }) => {
  const { facts, checklist } = data;
  const saved = facts.progress?.currentStep;
  // Reprise : l'étape quittée si elle reste à faire, sinon la première incomplète.
  const [current, setCurrent] = useState<OnboardingStepId>(() => (saved && checklist.steps.some((s) => s.id === saved && s.status === 'todo') ? saved : checklist.nextStep ?? 'identity'));
  const { busy, error, run, clearError } = useAction();
  const step = checklist.steps.find((s) => s.id === current)!;
  const index = checklist.steps.indexOf(step);
  const notApplicable: Record<string, string> = facts.progress?.notApplicable ?? {};
  const declared = facts.progress?.declaredSources ?? [];
  // Version tenue à jour par chaque réponse : deux enregistrements rapprochés n'entrent pas en conflit.
  const version = useRef(0);
  version.current = Math.max(version.current, facts.progress?.version ?? 0);

  const saveProgress = (id: OnboardingStepId, patch: Partial<{ notApplicable: Record<string, string>; declaredSources: OnboardingSources }> = {}) =>
    orgPost<{ version: number }>(supabase, 'admin/onboarding/progress', { hotelId: facts.hotel.id, step: id, notApplicable, declaredSources: declared, version: version.current, ...patch }).then((r) => { version.current = r.version; return r; });
  const go = async (id: OnboardingStepId) => {
    clearError(); setCurrent(id);
    if (facts.canManage && id !== saved && await run(() => saveProgress(id))) reload();
  };
  const props: StepProps = {
    facts, busy, disabled: !facts.canManage,
    save: async (action) => { if (await run(action)) { showToast('Enregistré'); reload(); } },
    saveFields: (fields) => orgPost(supabase, 'admin/hotels/update', { hotelId: facts.hotel.id, fields, expectedUpdatedAt: facts.hotel.updatedAt, reason: 'Assistant de démarrage' }),
    saveItems: (kind, rows) => orgPost(supabase, 'admin/onboarding/items', { hotelId: facts.hotel.id, kind, rows }),
    saveSources: (declaredSources) => saveProgress(current, { declaredSources }),
  };
  const skipped = notApplicable[current];
  const setSkipped = (reason: string | null) => {
    const { [current]: _, ...rest } = notApplicable;
    return props.save(() => saveProgress(current, { notApplicable: reason ? { ...rest, [current]: reason } : rest }));
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[20rem_1fr] lg:items-start">
      <Panel title={facts.hotel.name} subtitle={`${checklist.doneCount} étapes sur ${checklist.totalCount}. ${checklist.ready ? 'L’essentiel est en place.' : 'Des étapes obligatoires manquent.'}`} bodyClassName="p-2">
        <ol>{checklist.steps.map((s) => (
          <li key={s.id}><button type="button" aria-current={s.id === current ? 'step' : undefined} onClick={() => void go(s.id)} className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left focus-visible:outline-2 focus-visible:outline-violet-500 ${s.id === current ? 'bg-violet-50 dark:bg-violet-950/40' : 'hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
            <span aria-hidden="true" className={`mt-0.5 ${STATUS[s.status].className}`}>{STATUS[s.status].icon}</span>
            <span className="min-w-0"><span className="block text-sm font-semibold text-slate-900 dark:text-white">{s.label}{!s.required && <span className="font-normal text-slate-500 dark:text-slate-400"> (facultatif)</span>}</span><span className={`block text-xs ${STATUS[s.status].className}`}>{STATUS[s.status].label}</span></span>
          </button></li>))}</ol>
      </Panel>
      <Panel title={step.label} subtitle={step.detail}>
        <div className="space-y-5">
          {!facts.canManage && <Notice>Lecture seule : il faut l’accès « Revenue manager de l’hôtel » pour modifier.</Notice>}
          {error && <Notice tone="error">{error}</Notice>}
          <div key={current + JSON.stringify([facts.hotel, facts.parameters, facts.roomTypes, facts.ratePlans, facts.competitors, declared])}>
            {current === 'identity' && <IdentityForm {...props} />}
            {current === 'capacity' && <CapacityForm {...props} />}
            {current === 'room_types' && <ReferentialForm {...props} kind="room_types" />}
            {current === 'rate_plans' && <ReferentialForm {...props} kind="rate_plans" />}
            {current === 'bounds' && <BoundsForm {...props} />}
            {current === 'compset' && <ReferentialForm {...props} kind="competitors" />}
            {current === 'sources' && <SourcesForm {...props} />}
            {current === 'first_import' && <ImportStep {...props} openImport={openImport} />}
          </div>
          {!step.required && facts.canManage && step.status !== 'done' && <SkipForm busy={busy} skipped={skipped} onSkip={(r) => void setSkipped(r)} />}
          <div className="flex justify-between gap-2 border-t border-slate-100 pt-4 dark:border-slate-800">
            <button type="button" className={buttonClass.secondary} disabled={busy || index === 0} onClick={() => void go(checklist.steps[index - 1].id)}>Précédent</button>
            <button type="button" className={buttonClass.secondary} disabled={busy || index === checklist.steps.length - 1} onClick={() => void go(checklist.steps[index + 1].id)}>Suivant</button>
          </div>
        </div>
      </Panel>
    </div>
  );
};
type OnboardingSources = Array<{ kind: string; name: string; mode: string }>;

const SkipForm: React.FC<{ busy: boolean; skipped?: string; onSkip: (reason: string | null) => void }> = ({ busy, skipped, onSkip }) => {
  const [reason, setReason] = useState('');
  if (skipped) return <button type="button" className={buttonClass.secondary} disabled={busy} onClick={() => onSkip(null)}>Rétablir cette étape</button>;
  return (
    <form onSubmit={(e) => { e.preventDefault(); onSkip(reason.trim()); }} className="flex flex-col gap-3 border-t border-slate-100 pt-4 sm:flex-row sm:items-end dark:border-slate-800">
      <TextField className="flex-1" label="Cette étape ne vous concerne pas ? Motif" required minLength={3} maxLength={300} value={reason} onChange={setReason} />
      <button type="submit" className={`${buttonClass.secondary} self-start sm:self-auto`} disabled={busy || reason.trim().length < 3}>Écarter l’étape</button>
    </form>
  );
};
