import type { Provider, ProviderStatus } from '../../../supabase/functions/revenue-api/_shared/connectivity/providers.ts';
import type { FeedStatus } from '../../../supabase/functions/revenue-api/_shared/connectivity/syncStatus.ts';
import type { Tone } from '../../components/ui/primitives';

export type ProviderView = Provider & { simulatedReads: string[]; simulatedWrites: string[] };
export type JobStatus = 'queued' | 'running' | 'retry_scheduled' | 'succeeded' | 'dead_letter' | 'cancelled';
export type Job = {
  id: string; provider: string; providerName: string; flow: string; flowLabel: string; direction: 'read' | 'write'; scenario: string; status: JobStatus; attempts: number; maxAttempts: number;
  nextAttemptAt: string | null; error: { code: string; message: string; httpStatus: number | null } | null; cursor: { modifiedSince?: string } | null; createdAt: string; finishedAt: string | null; metrics: Record<string, number> | null;
};
export type Overview = {
  asOf: string; notice: string; canManage: boolean; docsCheckedOn: string; statuses: Record<ProviderStatus, { label: string; meaning: string }>; flows: Record<string, string>;
  providers: ProviderView[]; feeds: FeedStatus[];
  connections: Array<{ id: string; provider: string; name: string; status: string; hasSecretReference: boolean; lastSuccessAt: string | null; lastErrorAt: string | null; lastErrorCode: string | null }>;
  jobs: Job[]; simulatedFreshness: Array<{ provider: string; flow: string; flowLabel: string; direction: string; lastSuccessAt: string; ageHours: number }>;
  circuits: Array<{ provider: string; failures: number; openUntil: string | null }>;
};
export type JobDetail = {
  job: Job; request: Record<string, unknown>; result: { notice: string; sample: Array<Record<string, unknown>>; skipped?: Array<{ sourceId: string; reason: string }>; missingKeys?: string[] } | null;
  events: Array<{ id: string; kind: string; attempt: number; detail: Record<string, unknown>; at: string; by: string | null }>;
};
export type WritePreview = { items: number; shown: number; idempotencyKey: string; request: { method: string; url: string; body: unknown }; notice: string };

export const STATUS_TONE: Record<ProviderStatus, Tone> = { validated_locally: 'accent', ready: 'positive', partial: 'warning', blocked: 'negative', to_build: 'neutral' };
export const JOB_LABEL: Record<JobStatus, { label: string; tone: Tone }> = {
  queued: { label: 'En file', tone: 'neutral' }, running: { label: 'En cours', tone: 'accent' }, retry_scheduled: { label: 'Nouvel essai prévu', tone: 'warning' }, succeeded: { label: 'Réussi', tone: 'positive' }, dead_letter: { label: 'Échec définitif', tone: 'negative' }, cancelled: { label: 'Annulé', tone: 'neutral' },
};
export const EVENT_LABEL: Record<string, string> = { enqueued: 'Mis en file', succeeded: 'Réussi', retry_scheduled: 'Erreur passagère, nouvel essai prévu', dead_letter: 'Échec définitif', requeued: 'Relancé à la main', cancelled: 'Annulé' };
export const FLOW_STATE: Record<string, string> = { simulated: 'testé en simulation', documented: 'documenté, non écrit', unverified: 'non vérifié' };
export const SCENARIO_LABEL: Record<string, string> = { nominal: 'Réponse normale', rate_limited: 'Limite de débit, puis succès', outage: 'Panne du fournisseur', auth_refused: 'Accès refusé', invalid_rows: 'Lignes invalides' };
const METRIC: Array<[string, string]> = [['received', 'reçues'], ['rejected', 'écartées'], ['created', 'nouvelles'], ['modified', 'modifiées'], ['cancelled', 'annulées'], ['missing', 'absentes'], ['prepared', 'préparées'], ['sent', 'envoyées']];
export const metricsText = (m: Job['metrics']) => m ? METRIC.filter(([k]) => m[k] !== undefined && (m[k] > 0 || k === 'received' || k === 'sent')).map(([k, l]) => `${m[k]} ${l}`).join(', ') : '';
export const FEED_LABEL: Record<string, string> = { reservations: 'Réservations', daily_performance: 'Performance journalière', competitor_rates: 'Tarifs concurrents', market_demand: 'Demande du marché', budget_targets: 'Objectifs' };
export const moment = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }) : '—');
export const age = (h: number | null) => (h === null ? 'inconnu' : h < 1 ? 'moins d\'1 h' : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} j`);
export const input = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
export const label = 'block text-xs font-medium text-slate-600 dark:text-slate-300';
export const th = 'whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-slate-600 dark:text-slate-300';
export const td = 'px-3 py-2 align-top text-sm text-slate-800 dark:text-slate-200';
export const body = 'text-sm text-slate-700 dark:text-slate-200';
export const muted = 'text-xs text-slate-600 dark:text-slate-400';
