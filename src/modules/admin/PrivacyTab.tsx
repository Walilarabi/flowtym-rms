import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { Badge, buttonClass, EmptyState, Panel, type Tone } from '../../components/ui/primitives';
import { orgGet, orgPost, useLoad } from '../api';
import { dangerButton, downloadJson, formatDate, formatDateTime, formatNumber, Load, Notice, tdClass, TextField, thClass, useAction, type TabProps } from './shared';

type Request = { id: string; kind: 'export' | 'deletion'; status: 'delivered' | 'waiting' | 'cancelled' | 'closed'; reason_text: string | null; requested_by_email: string | null; requested_at: string; not_before: string | null; closing_note: string | null };
type Exported = { requestId: string; totalRows: number; summary: Array<{ table: string; rows: number; nextOffset: number | null; error: string | null }>; export: { tables: Record<string, unknown[]> } };
const STATUS: Record<Request['status'], [string, Tone]> = { delivered: ['Livré', 'positive'], waiting: ['En délai d’attente', 'warning'], cancelled: ['Annulée', 'neutral'], closed: ['Traitée', 'negative'] };

export const PrivacyTab: React.FC<TabProps> = (props) => {
  const { supabase, organizationId, organizationName, me, showToast } = props;
  const list = useLoad(() => orgGet<{ requests: Request[]; waitingDays: number }>(supabase, 'admin/privacy', { organizationId }), [supabase, organizationId]);
  const exporting = useAction(), closing = useAction();
  const [progress, setProgress] = useState<string | null>(null);
  const [result, setResult] = useState<{ rows: number; tables: number; failed: string[] } | null>(null);
  const [note, setNote] = useState('');
  const waiting = list.data?.requests.find((r) => r.kind === 'deletion' && r.status === 'waiting');

  const runExport = async () => {
    setResult(null);
    const done = await exporting.run(async () => {
      setProgress('Lecture des données…');
      const first = await orgPost<Exported>(supabase, 'admin/privacy/export', { organizationId });
      let rows = first.totalRows;
      const { tables } = first.export;
      for (const t of first.summary) {
        for (let next = t.nextOffset; next !== null;) {
          setProgress(`${formatNumber(rows)} lignes lues…`);
          const more = await orgPost<{ rows: unknown[]; nextOffset: number | null }>(supabase, 'admin/privacy/export', { organizationId, requestId: first.requestId, table: t.table, offset: next });
          tables[t.table] = (tables[t.table] ?? []).concat(more.rows);
          rows += more.rows.length; next = more.nextOffset;
        }
      }
      const failed = first.summary.filter((t) => t.error).map((t) => t.table);
      downloadJson(`flowtym-export-${new Date().toISOString().slice(0, 10)}.json`, { ...first.export, incompleteTables: failed });
      return { rows, tables: Object.keys(tables).length, failed };
    });
    setProgress(null);
    if (done) setResult(done);
    list.reload();
  };
  const close = async (id: string, action: 'cancel' | 'close') => {
    if (await closing.run(() => orgPost(supabase, `admin/privacy/${action}`, { requestId: id, note }))) { showToast(action === 'cancel' ? 'Demande annulée' : 'Demande clôturée'); setNote(''); list.reload(); }
  };

  return (
    <>
      <Panel title="Exporter les données" subtitle="Un fichier JSON avec les données de l’organisation, ses membres et ses journaux. Dix exports par jour au plus.">
        <div className="space-y-3">
          <p className="max-w-prose text-sm text-slate-600 dark:text-slate-300">Le fichier contient des adresses e-mail et des données commerciales : conservez-le en lieu sûr. Les secrets de connexion et les jetons d’invitation en sont exclus.</p>
          <button type="button" className={buttonClass.primary} disabled={exporting.busy} onClick={() => void runExport()}><Download size={15} /> {exporting.busy ? 'Export en cours…' : 'Exporter en JSON'}</button>
          <div role="status" className="text-sm">{progress}{result && !result.failed.length && `Export complet : ${formatNumber(result.rows)} lignes, ${result.tables} tables.`}</div>
          {result && result.failed.length > 0 && <Notice tone="warning">Export incomplet. Tables illisibles : {result.failed.join(', ')}.</Notice>}
          {exporting.error && <Notice tone="error">{exporting.error}</Notice>}
        </div>
      </Panel>
      <Panel title="Supprimer l’organisation" subtitle="L’application n’efface rien elle-même. Après 30 jours, l’équipe FLOWTYM traite la demande à la main.">
        <Load state={list}>{() => waiting ? (
          <div className="space-y-4">
            <Notice tone="warning">Demande du {formatDateTime(waiting.requested_at)}. Aucun traitement avant le {formatDate(waiting.not_before)}. Vous pouvez l’annuler jusque-là ; tout continue de fonctionner.</Notice>
            <TextField className="max-w-lg" label={me.isPlatformAdmin ? 'Note (obligatoire pour clôturer : ce qui a été supprimé)' : 'Note (facultative)'} maxLength={1000} value={note} onChange={setNote} />
            {closing.error && <Notice tone="error">{closing.error}</Notice>}
            <div className="flex flex-wrap gap-2"><button type="button" className={buttonClass.secondary} disabled={closing.busy} onClick={() => void close(waiting.id, 'cancel')}>Annuler la demande</button>
              {me.isPlatformAdmin && <button type="button" className={dangerButton} disabled={closing.busy || note.trim().length < 10 || Date.parse(waiting.not_before!) > Date.now()} onClick={() => void close(waiting.id, 'close')}>Clôturer après suppression manuelle</button>}</div>
          </div>
        ) : <DeletionForm supabase={supabase} organizationId={organizationId} organizationName={organizationName} onDone={() => { showToast('Demande enregistrée'); list.reload(); }} />}</Load>
      </Panel>
      <Panel title="Historique des demandes" bodyClassName="">
        <Load state={list}>{({ requests }) => requests.length === 0 ? <EmptyState title="Aucune demande" /> : (
          <div className="relative overflow-x-auto"><table className="w-full min-w-[640px]"><thead className="border-b border-slate-100 dark:border-slate-800"><tr>{['Date', 'Type', 'État', 'Demandée par', 'Motif et note'].map((h) => <th key={h} scope="col" className={thClass}>{h}</th>)}</tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">{requests.map((r) => <tr key={r.id}><td className={`${tdClass} whitespace-nowrap tabular-nums`}>{formatDateTime(r.requested_at)}</td><td className={tdClass}>{r.kind === 'export' ? 'Export' : 'Suppression'}</td><td className={tdClass}><Badge tone={STATUS[r.status][1]}>{STATUS[r.status][0]}</Badge></td><td className={tdClass}>{r.requested_by_email ?? '-'}</td><td className={tdClass}>{[r.reason_text, r.closing_note].filter(Boolean).join(' / ') || '-'}</td></tr>)}</tbody></table></div>
        )}</Load>
      </Panel>
    </>
  );
};

const DeletionForm: React.FC<Pick<TabProps, 'supabase' | 'organizationId' | 'organizationName'> & { onDone: () => void }> = ({ supabase, organizationId, organizationName, onDone }) => {
  const [confirmation, setConfirmation] = useState('');
  const [reason, setReason] = useState('');
  const { busy, error, run } = useAction();
  const submit = async (e: React.FormEvent) => { e.preventDefault(); if (await run(() => orgPost(supabase, 'admin/privacy/deletion', { organizationId, confirmation, reason }))) onDone(); };
  return (
    <form onSubmit={submit} className="max-w-lg space-y-4">
      <p className="text-sm text-slate-600 dark:text-slate-300">Exportez vos données d’abord. Une fois la suppression faite, elles ne pourront pas être récupérées.</p>
      <TextField label="Motif" required minLength={5} maxLength={1000} value={reason} onChange={setReason} />
      <TextField label={`Saisissez « ${organizationName} » pour confirmer`} required value={confirmation} onChange={setConfirmation} autoComplete="off" />
      {error && <Notice tone="error">{error}</Notice>}
      <button type="submit" className={dangerButton} disabled={busy || confirmation.trim() !== organizationName}>Demander la suppression</button>
    </form>
  );
};
