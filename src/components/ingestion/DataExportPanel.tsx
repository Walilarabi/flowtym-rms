import React, { useState } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Download, Loader2 } from 'lucide-react';
import { EXPORT_DATASETS, buildExport, type ExportDatasetId, type ExportFormat } from '../../domain/ingestion/exportData';
import { readAllPages, truncatedReadMessage } from '../../../supabase/functions/revenue-api/_shared/pagedRead.ts';
import type { IngestionHotel } from '../../services/manualIngestionRepository';
import { addDaysIso, buttonPrimary, cardClass, inputClass, todayIso } from '../planning/planningUi';
import { downloadText } from './ingestionUi';

const MAX_ROWS = 50_000;

/** Export des données de l'hôtel, lues avec les droits de l'utilisateur (RLS). */
export const DataExportPanel: React.FC<{ supabase: SupabaseClient; hotel: IngestionHotel }> = ({ supabase, hotel }) => {
  const [datasetId, setDatasetId] = useState<ExportDatasetId>('reservations');
  const [format, setFormat] = useState<ExportFormat>('xlsx');
  const [from, setFrom] = useState(() => addDaysIso(todayIso(), -30));
  const [to, setTo] = useState(() => addDaysIso(todayIso(), 60));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const dataset = EXPORT_DATASETS.find((d) => d.id === datasetId)!;
  const invalid = !from || !to || from > to ? 'La date de fin doit suivre la date de début.' : null;

  const run = async () => {
    setBusy(true); setMessage(null);
    try {
      const res = await readAllPages<Record<string, unknown>>(() => supabase.from(dataset.table).select(dataset.select).eq('hotel_id', hotel.id)
        .gte(dataset.dateColumn, from).lte(dataset.dateColumn, to).order(dataset.dateColumn).order(dataset.sort), { maxRows: MAX_ROWS });
      if (res.status === 'truncated') throw new Error(truncatedReadMessage(dataset.label, MAX_ROWS));
      if (res.status === 'error') throw new Error(`Lecture impossible : ${res.error?.message ?? 'erreur inconnue'}`);
      if (!res.rows.length) { setMessage({ tone: 'info', text: 'Aucune ligne sur cette période : aucun fichier créé.' }); return; }
      const { content, mime } = buildExport(format, res.rows, dataset.columns, dataset.label, [
        `${dataset.label} : ${hotel.name}`, `${dataset.dateLabel} du ${from} au ${to}`, `Exporté le ${new Date().toLocaleString('fr-FR')}`, dataset.description,
      ]);
      downloadText(`flowtym-${dataset.id}-${from}-${to}.${format}`, content, mime);
      setMessage({ tone: 'info', text: `${res.rows.length.toLocaleString('fr-FR')} ligne(s) exportée(s).` });
    } catch (e) {
      setMessage({ tone: 'error', text: e instanceof Error ? e.message : String(e) });
    } finally { setBusy(false); }
  };

  const label = 'text-xs font-semibold text-slate-700 dark:text-slate-300';
  return (
    <section className={`${cardClass} space-y-4 p-5`} aria-labelledby="export-title">
      <header>
        <h3 id="export-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">Exporter les données de l'hôtel</h3>
        <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">Fichier créé dans votre navigateur, avec vos droits de lecture. {MAX_ROWS.toLocaleString('fr-FR')} lignes au plus par fichier. Les textes qui ressemblent à une formule sont neutralisés.</p>
      </header>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className={label}>Données
          <select className={`${inputClass} mt-1 w-full`} value={datasetId} onChange={(e) => { setDatasetId(e.target.value as ExportDatasetId); setMessage(null); }}>
            {EXPORT_DATASETS.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
          </select>
        </label>
        <label className={label}>{dataset.dateLabel}, du<input type="date" className={`${inputClass} mt-1 w-full`} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className={label}>au (inclus)<input type="date" className={`${inputClass} mt-1 w-full`} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className={label}>Format
          <select className={`${inputClass} mt-1 w-full`} value={format} onChange={(e) => setFormat(e.target.value as ExportFormat)}>
            <option value="xlsx">Excel (.xlsx)</option><option value="csv">CSV (point-virgule, UTF-8)</option>
          </select>
        </label>
      </div>
      <p className="text-xs text-slate-600 dark:text-slate-400">{dataset.description}</p>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className={buttonPrimary} disabled={busy || !!invalid} onClick={() => void run()}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />} Exporter
        </button>
        <p role="status" className={`text-xs ${message?.tone === 'error' || invalid ? 'text-rose-700 dark:text-rose-300' : 'text-slate-600 dark:text-slate-300'}`}>{invalid ?? message?.text}</p>
      </div>
    </section>
  );
};
