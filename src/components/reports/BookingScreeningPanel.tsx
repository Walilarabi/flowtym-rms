/**
 * Réservations écartées de la demande : ce que le tri retire, pourquoi, et la décision manuelle.
 * Données : /hotels/{id}/booking-screening (docs/BOOKING_SCREENING.md). Rien n'est envoyé au PMS.
 */
import React, { useMemo, useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hotelGet, hotelPost, useLoad } from '../../modules/api';
import { ErrorPanel, Field, fmtRange, fmtStamp, inputClass, LoadingPanel, Modal, Notice, selectClass, smallButton, td, th, useAction } from '../../modules/alerts/ui';
import { buttonClass, EmptyState, Panel } from '../ui/primitives';

type Booking = { sourceSystem: string; externalReservationId: string; channelReference: string | null; channel: string | null; ratePlan: string | null; arrivalDate: string; departureDate: string; rooms: number };
type Excluded = Booking & { reservationKey: string; reason: string; detail: string };
type StayRule = { label: string; channels: string[]; minNights: number; conditions: 'refundable' | 'any' };
type Settings = { enabled: boolean; fictitiousRoomTypes: string[]; stayRules: StayRule[]; absentFromPms: boolean; pmsEntryDelayHours: number; autoProfiles: boolean; arrivingSoonDays: number };
type Overview = {
  canManage: boolean; migrationApplied: boolean; settings: Settings; version: number; updatedAt: string | null;
  summary: { excludedBookings: number; excludedRoomNights: number; excludedCancelled: number } | null;
  excluded: Excluded[]; arrivingSoon: Excluded[]; counted: Booking[]; unavailable: Array<{ field: string; reason: string }>;
  cancelledInChannel: Array<{ pmsReservationId: string; channelReservationId: string; arrivalDate: string; departureDate: string; rooms: number }>;
};
type History = { decisions: Array<{ id: string; externalReservationId: string; sourceSystem: string; decision: string; reason: string; decidedAt: string; decidedBy: string | null }> };
type Decision = 'exclude' | 'keep' | 'auto';
const DECISIONS: Record<string, string> = { exclude: 'Écartée', keep: 'Comptée', auto: 'Remise en automatique' };
const PAGE = 25;
const splitList = (v: string) => [...new Set(v.split(/[,\n]/).map((x) => x.trim()).filter(Boolean))];

type Props = { supabase: SupabaseClient; hotelId: string; showToast: (m: string) => void };
export const BookingScreeningPanel: React.FC<Props> = ({ supabase, hotelId, showToast }) => {
  const { data, loading, error, reload } = useLoad(() => hotelGet<Overview>(supabase, hotelId, 'booking-screening'), [supabase, hotelId]);
  const [view, setView] = useState<'excluded' | 'counted'>('excluded');
  const [search, setSearch] = useState(''), [limit, setLimit] = useState(PAGE);
  const [target, setTarget] = useState<{ booking: Booking; decision: Decision } | null>(null);
  const [dialog, setDialog] = useState<'settings' | 'history' | null>(null);
  const rows = useMemo(() => {
    const q = search.trim().toLowerCase(), list: Array<Booking & Partial<Excluded>> = data ? data[view] : [];
    return q ? list.filter((b) => [b.externalReservationId, b.channelReference, b.channel, b.arrivalDate].some((v) => v?.toLowerCase().includes(q))) : list;
  }, [data, view, search]);
  if (loading && !data) return <LoadingPanel label="Chargement du tri du carnet" />;
  if (error || !data) return <ErrorPanel message={error ?? 'Réponse vide'} onRetry={reload} />;
  const s = data.summary;
  // Même réservation au canal et au PMS : une seule arrivée à annoncer.
  const soon = data.arrivingSoon.filter((b) => !data.arrivingSoon.some((o) => o !== b && o.channelReference === b.externalReservationId));
  const tab = (id: 'excluded' | 'counted', label: string) => (
    <button type="button" aria-pressed={view === id} onClick={() => { setView(id); setLimit(PAGE); }} className={`${smallButton} aria-pressed:border-violet-500 aria-pressed:text-violet-700 dark:aria-pressed:text-violet-300`}>{label}</button>
  );
  return (
    <Panel title="Réservations écartées de la demande"
      subtitle="Hors occupation, remontée, taux d’annulation, prévision et prix. Leur chambre reste occupée dans l’inventaire. Le PMS n’est jamais modifié."
      actions={data.migrationApplied && <><button type="button" className={smallButton} onClick={() => setDialog('history')}>Journal</button><button type="button" className={smallButton} onClick={() => setDialog('settings')}>Réglages</button></>}>
      <div className="space-y-4">
        {!data.migrationApplied && <Notice tone="warning">La base de cet hôtel n’a pas encore les tables du tri : aucune réservation n’est écartée.</Notice>}
        {data.migrationApplied && !data.settings.enabled && <Notice>Les règles automatiques sont éteintes pour cet hôtel. Seules les décisions prises à la main s’appliquent.</Notice>}
        {data.unavailable.map((u) => <Notice key={u.field} tone="warning">{u.reason}</Notice>)}
        {soon.length > 0 && <Notice tone="warning">
          <strong>{soon.length} réservation(s) écartée(s) arrivent sous {data.settings.arrivingSoonDays} jours.</strong> Gardez leur chambre : le client peut se présenter.
          {' '}{soon.slice(0, 8).map((b) => `${b.externalReservationId} (${fmtRange(b.arrivalDate, b.departureDate)})`).join(', ')}{soon.length > 8 ? '…' : '.'}
        </Notice>}
        {data.cancelledInChannel.length > 0 && <Notice tone="warning">
          <strong>{data.cancelledInChannel.length} chambre(s) à vérifier au PMS :</strong> la réservation est annulée au canal mais encore active au PMS. Elle reste comptée.
          {' '}{data.cancelledInChannel.slice(0, 8).map((b) => `${b.pmsReservationId} (${fmtRange(b.arrivalDate, b.departureDate)})`).join(', ')}{data.cancelledInChannel.length > 8 ? '…' : '.'}
        </Notice>}
        <div className="flex flex-wrap items-center gap-2">
          {tab('excluded', `Écartées (${data.excluded.length})`)}{tab('counted', `Comptées (${data.counted.length})`)}
          <input type="search" aria-label="Chercher une réservation" placeholder="Référence, canal ou date d’arrivée" className={`${inputClass} sm:max-w-xs`} value={search} onChange={(e) => { setSearch(e.target.value); setLimit(PAGE); }} />
          {s && <p className="text-xs text-slate-500 dark:text-slate-400">{s.excludedRoomNights.toLocaleString('fr-FR')} nuitée(s) écartée(s), toutes sources ; {s.excludedCancelled.toLocaleString('fr-FR')} annulation(s) sorties des taux.</p>}
        </div>
        {rows.length === 0 ? <EmptyState title={search ? 'Aucune réservation ne correspond' : view === 'excluded' ? 'Aucune réservation écartée' : 'Aucune réservation à venir'} description={search ? 'Modifiez la recherche.' : 'Les réservations viennent des exports importés.'} /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead><tr><th className={th}>Référence</th><th className={th}>Séjour</th><th className={th}>Canal et plan</th><th className={th}>{view === 'excluded' ? 'Motif' : 'Source'}</th><th className={th} aria-label="Action" /></tr></thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{rows.slice(0, limit).map((b) => (
                <tr key={`${b.sourceSystem}|${b.externalReservationId}|${b.arrivalDate}`}>
                  <td className={`${td} font-medium`}>{b.externalReservationId}{b.channelReference && b.channelReference !== b.externalReservationId ? <span className="block text-xs text-slate-500">canal {b.channelReference}</span> : null}</td>
                  <td className={`${td} tabular-nums`}>{fmtRange(b.arrivalDate, b.departureDate)}{b.rooms > 1 ? `, ${b.rooms} ch.` : ''}</td>
                  <td className={td}>{b.channel ?? 'Canal inconnu'}<span className="block text-xs text-slate-500">{b.ratePlan ?? 'Plan inconnu'}</span></td>
                  <td className={td}>{b.reason ? `${b.reason === 'manual' ? 'À la main : ' : ''}${b.detail}` : b.sourceSystem}</td>
                  <td className={`${td} text-right`}>{data.canManage && data.migrationApplied && <button type="button" className={smallButton} onClick={() => setTarget({ booking: b, decision: view === 'excluded' ? 'keep' : 'exclude' })}>{view === 'excluded' ? 'Compter' : 'Écarter'}</button>}</td>
                </tr>))}</tbody>
            </table>
            {rows.length > limit && <button type="button" className={`${smallButton} mt-3`} onClick={() => setLimit((n) => n + 100)}>Afficher plus ({rows.length - limit} restantes)</button>}
          </div>)}
      </div>
      {target && <DecisionDialog {...target} supabase={supabase} hotelId={hotelId} showToast={showToast} onClose={() => setTarget(null)} onSaved={() => { setTarget(null); reload(); }} />}
      {dialog === 'settings' && <SettingsDialog data={data} supabase={supabase} hotelId={hotelId} showToast={showToast} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); reload(); }} />}
      {dialog === 'history' && <HistoryDialog supabase={supabase} hotelId={hotelId} showToast={showToast} canManage={data.canManage} onClose={() => { setDialog(null); reload(); }} />}
    </Panel>
  );
};

type DialogProps = Props & { onClose: () => void };
const DecisionDialog: React.FC<DialogProps & { booking: Booking; decision: Decision; onSaved: () => void }> = ({ booking: b, decision, supabase, hotelId, showToast, onClose, onSaved }) => {
  const [reason, setReason] = useState('');
  const { busy, run, error } = useAction(showToast);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = { decisions: [{ sourceSystem: b.sourceSystem, reservationId: b.externalReservationId, decision, reason }] };
    if (await run(() => hotelPost(supabase, hotelId, 'booking-screening/decisions', body), decision === 'exclude' ? 'Réservation écartée' : 'Réservation comptée')) onSaved();
  };
  return (
    <Modal title={decision === 'exclude' ? 'Écarter de la demande' : 'Compter dans la demande'} error={error} onClose={onClose} footer={<>
      <button type="button" className={buttonClass.secondary} onClick={onClose}>Annuler</button>
      <button type="submit" form="screening-decision" disabled={busy || !reason.trim()} className={buttonClass.primary}>{decision === 'exclude' ? 'Écarter' : 'Compter'}</button></>}>
      <form id="screening-decision" onSubmit={save} className="space-y-4">
        <p className="text-sm">{b.externalReservationId}, {fmtRange(b.arrivalDate, b.departureDate)}, {b.channel ?? 'canal inconnu'}.</p>
        {decision === 'exclude' && <Notice>La chambre reste occupée dans l’inventaire. Pour la libérer, annulez la réservation dans le PMS.</Notice>}
        <Field label="Motif (sans nom de client)" hint="Enregistré au journal avec votre nom et la date.">{(id, h) => <input id={id} aria-describedby={h} required maxLength={500} className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </form>
    </Modal>
  );
};

const SettingsDialog: React.FC<DialogProps & { data: Overview; onSaved: () => void }> = ({ data, supabase, hotelId, showToast, onClose, onSaved }) => {
  const [v, setV] = useState(data.settings);
  const [types, setTypes] = useState(data.settings.fictitiousRoomTypes.join(', '));
  const [rules, setRules] = useState(() => data.settings.stayRules.map((r) => ({ ...r, channelText: r.channels.join(', ') })));
  const { busy, run, error } = useAction(showToast);
  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    const settings = { ...v, fictitiousRoomTypes: splitList(types), stayRules: rules.map(({ channelText, ...r }) => ({ ...r, channels: splitList(channelText) })) };
    if (await run(() => hotelPost(supabase, hotelId, 'booking-screening/settings', { settings, version: data.version }), 'Réglages enregistrés')) onSaved();
  };
  const setRule = (i: number, p: Partial<(typeof rules)[number]>) => setRules(rules.map((r, k) => k === i ? { ...r, ...p } : r));
  const check = (k: 'enabled' | 'absentFromPms' | 'autoProfiles', label: string, hint: string) => (
    <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-violet-600" checked={v[k]} onChange={(e) => setV({ ...v, [k]: e.target.checked })} /><span>{label}<span className="block text-xs text-slate-500 dark:text-slate-400">{hint}</span></span></label>
  );
  const number = (k: 'pmsEntryDelayHours' | 'arrivingSoonDays', label: string, max: number) => (
    <Field label={label}>{(id) => <input id={id} type="number" required min={0} max={max} step={1} className={inputClass} value={v[k]} onChange={(e) => setV({ ...v, [k]: Number(e.target.value) })} />}</Field>
  );
  return (
    <Modal wide title="Réglages du tri du carnet" error={error} onClose={onClose} footer={<>
      <button type="button" className={buttonClass.secondary} onClick={onClose}>Fermer</button>
      {data.canManage && <button type="submit" form="screening-settings" disabled={busy} className={buttonClass.primary}>Enregistrer</button>}</>}>
      <form id="screening-settings" onSubmit={save}><fieldset disabled={!data.canManage} className="space-y-5">
        <Notice>Ces règles ne concernent que cet hôtel. Une décision prise à la main l’emporte toujours.</Notice>
        {check('enabled', 'Activer les règles automatiques', 'Éteintes, seules les décisions manuelles comptent.')}
        <Field label="Types de chambre fictifs du PMS" hint="Séparés par une virgule, par exemple FICT. Ces lignes n’occupent aucune vraie chambre.">{(id, h) => <input id={id} aria-describedby={h} className={inputClass} value={types} onChange={(e) => setTypes(e.target.value)} />}</Field>
        {check('absentFromPms', 'Écarter ce qui n’est pas saisi au PMS', 'Réservations du canal absentes du dernier export PMS. Demande un export PMS avec la référence du canal.')}
        {check('autoProfiles', 'Écarter les profils massivement annulés', 'Appris sur les arrivées récentes : conditions, canal et durée. Jamais la nationalité ni le nom.')}
        <div className="grid gap-4 sm:grid-cols-2">{number('pmsEntryDelayHours', 'Délai de saisie au PMS (heures)', 240)}{number('arrivingSoonDays', 'Signaler une arrivée écartée (jours avant)', 60)}</div>
        <div className="space-y-3">
          <h3 className="text-sm font-semibold">Règles de séjour</h3>
          {rules.map((r, i) => (
            <div key={i} className="grid gap-3 rounded-xl border border-slate-200 p-3 sm:grid-cols-2 dark:border-slate-700">
              <Field label="Nom de la règle">{(id) => <input id={id} required maxLength={120} className={inputClass} value={r.label} onChange={(e) => setRule(i, { label: e.target.value })} />}</Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Nuits minimum">{(id) => <input id={id} type="number" required min={1} max={365} className={inputClass} value={r.minNights} onChange={(e) => setRule(i, { minNights: Number(e.target.value) })} />}</Field>
                <Field label="Tarifs">{(id) => <select id={id} className={selectClass} value={r.conditions} onChange={(e) => setRule(i, { conditions: e.target.value as StayRule['conditions'] })}><option value="refundable">Remboursables</option><option value="any">Tous</option></select>}</Field>
              </div>
              <Field className="sm:col-span-2" label="Canaux" hint="Séparés par une virgule, écrits comme dans l’export.">{(id, h) => <textarea id={id} aria-describedby={h} required rows={2} className={inputClass} value={r.channelText} onChange={(e) => setRule(i, { channelText: e.target.value })} />}</Field>
              <div className="sm:col-span-2"><button type="button" className={smallButton} onClick={() => setRules(rules.filter((_, k) => k !== i))}>Supprimer la règle</button></div>
            </div>))}
          {rules.length < 20 && <button type="button" className={smallButton} onClick={() => setRules([...rules, { label: '', channels: [], channelText: '', minNights: 7, conditions: 'refundable' }])}>Ajouter une règle</button>}
        </div>
      </fieldset></form>
    </Modal>
  );
};

const HistoryDialog: React.FC<DialogProps & { canManage: boolean }> = ({ supabase, hotelId, showToast, canManage, onClose }) => {
  const { data, loading, error, reload } = useLoad(() => hotelGet<History>(supabase, hotelId, 'booking-screening/history'), [supabase, hotelId]);
  const { busy, run, error: actionError } = useAction(showToast);
  const seen = new Set<string>();
  return (
    <Modal wide title="Journal des décisions" error={actionError} onClose={onClose}>
      {loading && !data ? <LoadingPanel label="Chargement du journal" /> : error || !data ? <ErrorPanel message={error ?? 'Réponse vide'} onRetry={reload} /> : data.decisions.length === 0 ? <EmptyState title="Aucune décision manuelle" description="Les réservations écartées ou comptées à la main apparaîtront ici." /> : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800">{data.decisions.map((d) => {
          // Seule la dernière décision d'une réservation est en vigueur.
          const key = `${d.sourceSystem}|${d.externalReservationId}`, current = !seen.has(key); seen.add(key);
          return (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
              <span><strong>{d.externalReservationId}</strong> : {DECISIONS[d.decision] ?? d.decision}, « {d.reason} »<span className="block text-xs text-slate-500">{fmtStamp(d.decidedAt)}, {d.decidedBy ?? 'auteur inconnu'}{current ? '' : ', remplacée depuis'}</span></span>
              {canManage && current && d.decision !== 'auto' && <button type="button" disabled={busy} className={smallButton} onClick={async () => {
                if (await run(() => hotelPost(supabase, hotelId, 'booking-screening/decisions', { decisions: [{ sourceSystem: d.sourceSystem, reservationId: d.externalReservationId, decision: 'auto', reason: 'Décision manuelle retirée' }] }), 'Décision retirée')) reload();
              }}>Retirer</button>}
            </li>);
        })}</ul>)}
    </Modal>
  );
};
