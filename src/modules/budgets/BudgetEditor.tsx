import React, { useEffect, useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Badge, buttonClass, EmptyState, Panel } from '../../components/ui/primitives';
import { downloadText } from '../../components/ingestion/ingestionUi';
import { monthsBetween, validateBudgetLines, type BudgetLine } from '../../../supabase/functions/revenue-api/_shared/budgetForecast';
import { hotelGet, hotelPost, useLoad } from '../api';
import { dateTimeFr, errorText, Field, LoadError, LoadingBlock, Notice, Segmented } from '../commercial/ui';
import { BudgetGrid } from './BudgetGrid';
import { GeneratePanel } from './GeneratePanel';
import type { BudgetVersion, VersionsResponse } from './model';

type Props = { supabase: SupabaseClient; hotelId: string; year: number; showToast: (m: string) => void; onDirty: (d: boolean) => void };
/** Version en cours d'édition ; id null = nouvelle version pas encore enregistrée. */
type Draft = { id: string | null; version: number | null; label: string; bySegment: boolean; assumptions: Record<string, unknown>; lines: BudgetLine[] };
const ACTIONS: Record<string, string> = { created: 'création', updated: 'modification', approved: 'approbation', discarded: 'brouillon écarté' };
const fromVersion = (v: BudgetVersion): Draft => ({ id: v.id, version: v.version, label: v.label, bySegment: v.by_segment, assumptions: v.assumptions, lines: v.lines });
const FIRST_SEGMENT = 'Non ventilé';

export const BudgetEditor: React.FC<Props> = ({ supabase, hotelId, year, showToast, onDirty }) => {
  const { data, loading, error, reload } = useLoad(() => hotelGet<VersionsResponse>(supabase, hotelId, 'budgets/versions', { year }), [supabase, hotelId, year]);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [touched, setTouched] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [notes, setNotes] = useState<{ tone: 'info' | 'error'; lines: string[] } | null>(null);
  const [reason, setReason] = useState('');
  useEffect(() => { onDirty(touched); }, [touched, onDirty]);
  const versions = data?.versions ?? [];
  useEffect(() => {
    if (!data || touched) return;
    const v = data.versions.find((x) => x.id === selected) ?? data.versions[data.versions.length - 1];
    setSelected(v?.id ?? null); setDraft(v ? fromVersion(v) : null);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  const segments = useMemo(() => [...new Set((draft?.lines ?? []).map((l) => l.segment))].filter((s) => s !== 'total').sort((a, b) => a.localeCompare(b, 'fr')), [draft]);
  if (error) return <LoadError message={error} onRetry={reload} />;
  if (!data) return <LoadingBlock label="Chargement des versions" />;

  const current = versions.find((v) => v.id === draft?.id) ?? null;
  const locked = !data.canManage || current?.status === 'approved';
  const hasDraft = versions.some((v) => v.status === 'draft') || draft?.id === null;
  const edit = (patch: Partial<Draft>) => { if (draft) { setDraft({ ...draft, ...patch }); setTouched(true); } };
  const pick = (id: string) => { if (touched && !window.confirm('Abandonner les modifications non enregistrées ?')) return; const v = versions.find((x) => x.id === id); if (v) { setSelected(id); setDraft(fromVersion(v)); setTouched(false); setNotes(null); setProblem(null); } };
  const start = (lines: BudgetLine[], assumptions: Record<string, unknown>) => { setDraft({ id: null, version: null, label: versions.length === 0 ? 'Budget initial' : `Reprévision ${Math.max(...versions.map((v) => v.version_number)) + 1}`, bySegment: false, assumptions, lines }); setTouched(true); };
  const run = async (action: () => Promise<void>) => { setBusy(true); setProblem(null); try { await action(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const save = () => run(async () => {
    if (!draft) return;
    const r = await hotelPost<{ version: { id: string } }>(supabase, hotelId, 'budgets/versions/save', { ...draft, year });
    setTouched(false); setSelected(r.version.id); setNotes(null); showToast('Budget enregistré'); reload();
  });
  const close = (action: 'approve' | 'discard') => run(async () => {
    if (!draft) return;
    setNotes(null);
    if (draft.id === null) { setDraft(null); setTouched(false); const v = versions[versions.length - 1]; if (v) { setSelected(v.id); setDraft(fromVersion(v)); } return; }
    if (!window.confirm(action === 'approve' ? 'Approuver verrouille définitivement cette version. Continuer ?' : 'Écarter ce brouillon ? Il restera au journal, sans être utilisé.')) return;
    await hotelPost(supabase, hotelId, `budgets/versions/${draft.id}/${action}`, { version: draft.version, reason: reason.trim() || null });
    setTouched(false); setReason(''); showToast(action === 'approve' ? 'Version approuvée et verrouillée' : 'Brouillon écarté'); reload();
  });
  const importFile = (file: File) => run(async () => {
    const { importBudget } = await import('./budgetFile');
    const r = importBudget(new Uint8Array(await file.arrayBuffer()), file.name, year, data.roomCount);
    const errors = r.errors.length ? r.errors : validateBudgetLines(r.lines, year, r.bySegment, data.roomCount);
    if (errors.length) { setNotes({ tone: 'error', lines: [`Import refusé : ${errors.length} erreur(s), rien n'a été modifié.`, ...errors.slice(0, 8)] }); return; }
    const base = draft && !locked ? draft : null, assumptions = { source: 'import', file: file.name.slice(0, 120), importedAt: new Date().toISOString() };
    if (base) { setDraft({ ...base, bySegment: r.bySegment, lines: r.lines, assumptions }); setTouched(true); } else { start(r.lines, assumptions); setDraft((d) => d && { ...d, bySegment: r.bySegment }); }
    const months = new Set(r.lines.map((l) => l.month)).size;
    setNotes({ tone: 'info', lines: [`${r.lines.length} ligne(s) lue(s), ${months} mois sur 12. Vérifiez puis enregistrez.`, ...r.notes] });
  });
  const exportAs = (format: 'csv' | 'xlsx') => run(async () => {
    if (!draft) return;
    const f = await import('./budgetFile'), name = `budget-${year}-${draft.label.toLowerCase().replace(/[^a-z0-9]+/gi, '-')}`;
    if (format === 'csv') downloadText(`${name}.csv`, f.budgetCsv(draft.lines));
    else { const url = URL.createObjectURL(new Blob([f.budgetXlsx(draft.lines) as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); const a = document.createElement('a'); a.href = url; a.download = `${name}.xlsx`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
  });
  const toggleSegments = (on: boolean) => {
    if (!draft || on === draft.bySegment) return;
    if (on) edit({ bySegment: true, lines: draft.lines.map((l) => ({ ...l, segment: FIRST_SEGMENT })) });
    else {
      if (segments.length > 1 && !window.confirm('Regrouper les segments en un seul total ? Le détail sera perdu à l’enregistrement.')) return;
      edit({ bySegment: false, lines: monthsBetween(`${year}-01-01`, 12).flatMap((month) => { const ls = draft.lines.filter((l) => l.month === month); return ls.length ? [{ month, segment: 'total', rooms_sold: ls.reduce((s, l) => s + l.rooms_sold, 0), room_revenue: Math.round(ls.reduce((s, l) => s + l.room_revenue, 0) * 100) / 100 }] : []; }) });
    }
  };
  const filled = new Set(draft?.lines.map((l) => l.month)).size;
  const fileInput = data.canManage && (!hasDraft || !locked) && <label className={`${buttonClass.secondary} cursor-pointer focus-within:outline-2 focus-within:outline-violet-500`}>Importer CSV ou Excel<input type="file" accept=".csv,.xlsx,.xls,.txt" className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importFile(f); }} /></label>;
  return (
    <div className="space-y-4" aria-busy={loading || busy}>
      {problem && <Notice tone="error">{problem}</Notice>}
      {notes && <Notice tone={notes.tone}><ul>{notes.lines.map((l) => <li key={l}>{l}</li>)}</ul></Notice>}
      {versions.length > 0 && <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Version affichée" value={draft?.id ?? ''} onChange={pick} options={[...versions.map((v) => ({ id: v.id, label: `${v.label}${v.status === 'draft' ? ' (brouillon)' : ''}` })), ...(draft?.id === null ? [{ id: '', label: `${draft.label} (nouveau)` }] : [])]} />
        {!data.canManage && <p className="text-sm text-slate-600 dark:text-slate-300">Consultation seule pour votre rôle.</p>}
      </div>}
      {data.canManage && !hasDraft && <GeneratePanel supabase={supabase} hotelId={hotelId} year={year} first={versions.length === 0} onReady={(lines, assumptions, missing) => { start(lines, assumptions); setNotes({ tone: 'info', lines: [missing ? `${missing} mois sans base connue : laissés vides, à saisir.` : 'Proposition prête. Ce sont des hypothèses : corrigez les mois avant d’enregistrer.'] }); }} extra={fileInput} />}
      {!draft ? versions.length === 0 && !data.canManage && <Panel><EmptyState title={`Aucun budget pour ${year}`} description="Un administrateur ou un revenue manager peut le créer." /></Panel> : (
        <Panel title={<span className="flex flex-wrap items-center gap-2">{draft.label} {year}{current?.status === 'approved' ? <Badge tone="positive">Approuvé le {dateTimeFr(current.approved_at)}</Badge> : <Badge tone="warning">{draft.id ? 'Brouillon' : 'Non enregistré'}</Badge>}</span>}
          subtitle={`${filled} mois sur 12 renseignés. ADR = CA / nuitées.`} bodyClassName="p-0"
          actions={<div className="hidden flex-wrap gap-2 sm:flex"><button type="button" className={buttonClass.secondary} disabled={busy || !draft.lines.length} onClick={() => exportAs('csv')}>CSV</button><button type="button" className={buttonClass.secondary} disabled={busy || !draft.lines.length} onClick={() => exportAs('xlsx')}>Excel</button></div>}>
          {!locked && <div className="flex flex-wrap items-end gap-3 px-5 py-3">
            <Field label="Nom de la version" className="w-full sm:w-60">{(p) => <input {...p} maxLength={80} value={draft.label} onChange={(e) => edit({ label: e.target.value })} />}</Field>
            <Segmented label="Niveau de détail" value={draft.bySegment ? 'segment' : 'total'} onChange={(v) => toggleSegments(v === 'segment')} options={[{ id: 'total', label: 'Global' }, { id: 'segment', label: 'Par segment' }]} />
            {draft.id !== null && fileInput}
          </div>}
          <BudgetGrid year={year} currency={data.currency} roomCount={data.roomCount} lines={draft.lines} bySegment={draft.bySegment} segments={segments} locked={locked} onChange={(lines) => edit({ lines })} />
          {!locked && <div className="flex flex-wrap items-end gap-3 border-t border-slate-100 px-5 py-4 dark:border-slate-800">
            <button type="button" className={buttonClass.primary} disabled={busy || !touched || !draft.lines.length} onClick={save}>Enregistrer le brouillon</button>
            {draft.id !== null && <>
              <Field label="Motif ou validation (facultatif)" className="w-full sm:w-64">{(p) => <input {...p} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
              <button type="button" className={buttonClass.secondary} disabled={busy || touched || filled < 12} title={touched ? 'Enregistrez d’abord' : filled < 12 ? 'Les 12 mois sont nécessaires' : undefined} onClick={() => close('approve')}>Approuver et verrouiller</button></>}
            <button type="button" className={buttonClass.secondary} disabled={busy} onClick={() => close('discard')}>{draft.id ? 'Écarter' : 'Abandonner'}</button>
            <p className="w-full text-xs text-slate-500 dark:text-slate-400">Une fois approuvé, le budget initial devient l'objectif mensuel affiché au Flowboard. Pour le corriger ensuite, créez une reprévision.</p>
          </div>}
        </Panel>)}
      {data.events.length > 0 && <Panel title="Journal" bodyClassName="px-5 py-2"><ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto text-sm dark:divide-slate-800" tabIndex={0} aria-label="Journal du budget">{data.events.map((e) => <li key={e.id} className="flex flex-wrap justify-between gap-x-4 py-2"><span className="text-slate-800 dark:text-slate-100">{e.label} : {ACTIONS[e.action]}{e.reason && ` (${e.reason})`}</span><span className="text-xs text-slate-500 dark:text-slate-400">{dateTimeFr(e.at)}, {e.actor ?? 'utilisateur'}</span></li>)}</ul></Panel>}
    </div>
  );
};
