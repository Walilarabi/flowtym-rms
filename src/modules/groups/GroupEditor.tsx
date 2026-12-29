import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { buttonClass } from '../../components/ui/primitives';
import { hotelGet, hotelPost } from '../api';
import type { ModuleViewProps } from '../types';
import { errorText, LoadError, LoadingBlock, Notice } from '../commercial/ui';
import { GroupDecision } from './GroupDecision';
import { GroupForm } from './GroupForm';
import { GroupResult } from './GroupResult';
import { draftFrom, emptyDraft, OPEN, shiftDraft, toPayload, type AnalysisResult, type DetailResponse, type Draft, type ListResponse } from './model';

type Props = Pick<ModuleViewProps, 'supabase' | 'hotel' | 'showToast'> & { id: string | null; list: ListResponse; onClose: () => void; onSaved: (id: string) => void };
type Shown = { result: AnalysisResult; storedId: string | null; basis: string; key: number };

export const GroupEditor: React.FC<Props> = ({ supabase, hotel, showToast, id, list, onClose, onSaved }) => {
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [baseline, setBaseline] = useState(() => JSON.stringify(emptyDraft()));
  const [shown, setShown] = useState<Shown | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async (target: string, keepResult = false) => {
    const d = await hotelGet<DetailResponse>(supabase, hotel.id, `groups/${target}`);
    const next = draftFrom(d.request), text = JSON.stringify(next);
    setDetail(d); setDraft(next); setBaseline(text);
    if (!keepResult) setShown(d.analysis && d.analysis.inputs_version === d.request.inputs_version ? { result: d.analysis.result, storedId: d.analysis.id, basis: text, key: Date.now() } : null);
    return text;
  }, [supabase, hotel.id]);
  useEffect(() => { if (id && detail?.request.id !== id) { setLoadError(null); load(id).catch((e) => setLoadError(errorText(e))); } }, [id, load, detail?.request.id]);

  if (id && loadError) return <LoadError message={loadError} onRetry={() => { setLoadError(null); load(id).catch((e) => setLoadError(errorText(e))); }} />;
  if (id && detail?.request.id !== id) return <LoadingBlock label="Chargement du dossier" />;

  const request = detail?.request ?? null, text = JSON.stringify(draft), dirty = text !== baseline;
  const locked = request !== null && !OPEN.includes(request.status) && request.status !== 'confirmed';
  const run = async (label: string, action: () => Promise<void>) => {
    setBusy(label); setError(null);
    try { await action(); } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const payloadOr = (): Record<string, unknown> | null => { const p = toPayload(draft); if ('error' in p) { setError(p.error); return null; } return p.payload; };
  const simulate = (options: Record<string, unknown> = {}) => run('simulate', async () => {
    const payload = payloadOr(); if (!payload) return;
    const r = await hotelPost<AnalysisResult>(supabase, hotel.id, 'groups/analyze', { ...payload, id: request?.id, ...options });
    // Changer la grille de scénarios ne change pas l'analyse enregistrée du dossier.
    setShown((s) => ({ result: r, storedId: s && s.basis === text ? s.storedId : null, basis: text, key: Date.now() }));
  });
  const store = async (requestId: string, version: number, basis: string) => {
    const r = await hotelPost<AnalysisResult & { analysisId: string }>(supabase, hotel.id, `groups/${requestId}/analyze`, { version });
    setShown({ result: r, storedId: r.analysisId, basis, key: Date.now() });
  };
  const save = () => run('save', async () => {
    const payload = payloadOr(); if (!payload) return;
    let current = request;
    if (dirty || !request) {
      const r = await hotelPost<{ request: DetailResponse['request'] }>(supabase, hotel.id, 'groups/save', { ...payload, id: request?.id, version: request?.version });
      current = r.request; showToast('Dossier enregistré');
    }
    if (!current) return;
    const basis = await load(current.id, true);
    onSaved(current.id);
    if (draft.inPms) { setShown(null); return; }
    await store(current.id, current.version, basis);
  });
  const act = (path: string, body: Record<string, unknown>, toast: string) => run(path, async () => {
    if (!request) return;
    await hotelPost(supabase, hotel.id, `groups/${request.id}/${path}`, { ...body, version: request.version });
    showToast(toast); onSaved(request.id); await load(request.id);
  });
  const a = shown?.result.analysis;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button type="button" className={buttonClass.secondary} onClick={() => { if (!dirty || window.confirm('Des modifications ne sont pas enregistrées. Quitter ce dossier ?')) onClose(); }}><ArrowLeft size={16} aria-hidden /> Tous les dossiers</button>
        {!locked && <div className="flex flex-wrap gap-2">
          <button type="button" className={buttonClass.secondary} disabled={busy !== null} onClick={() => simulate()}>{busy === 'simulate' ? 'Calcul…' : 'Simuler sans enregistrer'}</button>
          {list.canManage && <button type="button" className={buttonClass.primary} disabled={busy !== null} onClick={save}>{busy === 'save' ? 'Enregistrement…' : dirty || !request ? 'Enregistrer et analyser' : "Relancer l'analyse"}</button>}
        </div>}
      </div>
      {error && <Notice tone="error">{error}</Notice>}
      {locked && <Notice>Dossier clos : rouvrez-le pour le modifier.</Notice>}
      {request?.decision && dirty && <Notice tone="warning">Enregistrer ces changements annulera la décision en vigueur.</Notice>}
      {request && <GroupDecision key={`${request.version}-${shown?.storedId}`} request={request} events={detail?.events ?? []} canManage={list.canManage} busy={busy !== null}
        suggestedRate={a?.targetRate ?? request.proposed_rate}
        blocked={dirty ? 'Enregistrez vos modifications avant de décider.' : !shown?.storedId ? "Lancez l'analyse de cette version avant de décider : la décision y est rattachée." : null}
        onDecide={(decision, rate, reason) => act('decision', { decision, rate, reason, analysisId: shown?.storedId }, 'Décision enregistrée')}
        onStatus={(status, reason) => act('status', { status, reason }, 'Statut mis à jour')} />}
      {shown && <GroupResult key={shown.key} result={shown.result} stored={shown.storedId !== null} stale={shown.basis !== text} busy={busy !== null} canShift={!locked}
        onShift={(days) => { setDraft(shiftDraft(draft, days)); showToast('Dates remplacées dans la saisie : relancez l’analyse'); }}
        onScenarios={(scenarioRates, scenarioSizes) => simulate({ scenarioRates, scenarioSizes })} />}
      <GroupForm draft={draft} onChange={setDraft} roomTypes={list.roomTypes} currency={list.currency} hotelDistributionPct={list.hotelDistributionPct} disabled={locked || !list.canManage && request !== null} />
    </div>
  );
};
