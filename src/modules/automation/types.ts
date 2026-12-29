import type { Guardrails, GUARDRAIL_LIMITS, RuleResult } from '../../../supabase/functions/revenue-api/_shared/automationGuardrails';
import type { Tone } from '../../components/ui/primitives';

export type { Guardrails, RuleResult };
export type Mode = 'observation' | 'assistance' | 'autopilot';
export type Counts = Record<string, number | undefined>;
export type Run = { id: string; kind: 'run' | 'rollback'; parent_run_id: string | null; mode: Mode; status: string; counts: Counts; reconciliation: Record<string, unknown>; actorName: string | null; created_at: string; rolledBack: boolean };
export type AutomationResponse = {
  mode: Mode; version: number; emergencyStop: { at: string; reason: string | null; by: string | null } | null; guardrails: Partial<Guardrails>; guardrailsSavedAt: string | null; limits: typeof GUARDRAIL_LIMITS;
  prerequisites: Array<{ code: string; ok: boolean; label: string; detail: string }>; autopilotAvailable: boolean; confirmationText: string; runs: Run[];
  events: Array<{ id: string; action: string; detail: Record<string, unknown>; created_at: string; actorName: string | null }>; simulatedRates: number; canManage: boolean; aal: string; currency: string;
};
export type RunItem = { id: string; roomType: string; plan: string; stay_date: string; currency: string; previous_rate: number | null; proposed_rate: number | null; outcome: string; rules: RuleResult[]; reconciliation: string | null; channel_rate_after: number | null; recommendationStatus: string | null };
export type RunDetail = { run: Run; items: RunItem[] };
export const MODES: Record<Mode, { label: string; text: string }> = {
  observation: { label: 'Observation', text: 'FLOWTYM calcule et explique. Aucune validation groupée.' },
  assistance: { label: 'Assistance', text: 'Vous validez en une fois les propositions qui passent tous les garde-fous.' },
  autopilot: { label: 'Autopilote', text: 'Des tarifs seraient envoyés sans validation humaine. Désactivé tant que les prérequis manquent.' },
};
export const RUN_STATUS: Record<string, { label: string; tone: Tone }> = { completed: { label: 'Terminée', tone: 'positive' }, rolled_back: { label: 'Annulée', tone: 'warning' }, rollback_partial: { label: 'Annulée en partie', tone: 'negative' } };
export const OUTCOME: Record<string, { label: string; tone: Tone }> = { would_apply: { label: 'Autorisée', tone: 'positive' }, blocked: { label: 'Bloquée', tone: 'warning' }, unchanged: { label: 'Déjà en place', tone: 'neutral' }, restored: { label: 'Tarif rétabli', tone: 'positive' }, restore_conflict: { label: 'Conflit, non rétabli', tone: 'negative' } };
export const RECONCILIATION: Record<string, string> = { not_applicable: 'sans objet', matched: 'conforme', mismatch: 'écart constaté', rolled_back: 'annulée avec le lot' };
