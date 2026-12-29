export type TeamMember = { id: string; name: string; role: string };
export type AlertItem = {
  id: string; rule_code: string; ruleLabel: string; priority: string; score: number; score_parts: Array<{ label: string; points: number; max: number }>;
  title: string; summary: string; stay_from: string | null; stay_to: string | null; facts: Array<{ label: string; value: string }>;
  suggested_action: string; target_tab: string; nature: string; source: string; data_as_of: string | null; status: 'open' | 'acknowledged' | 'snoozed' | 'resolved';
  assigned_to: string | null; assigneeName: string | null; snoozed_until: string | null; resolved_at: string | null; resolvedByName: string | null; resolution_kind: string | null; resolution_note: string | null;
  first_detected_at: string; last_detected_at: string; occurrences: number; version: number;
};
export type ThresholdSpec = { default: number; min: number; max: number; unit: string; label: string; rule: string };
export type AlertsResponse = {
  alerts: AlertItem[]; team: TeamMember[]; canManage: boolean; notifications: Array<{ channel: string; label: string; connected: boolean }>;
  lastEvaluation: { at: string; counts: { created: number; updated: number; autoResolved: number; keptResolved: number }; evaluated: string[]; unavailable: Array<{ rule: string; reason: string }> } | null;
  settings: { version: number; updatedAt: string | null; overrides: Record<string, number>; disabledRules: string[]; invalid: string[] | null; specs: Record<string, ThresholdSpec>; rules: Record<string, string> };
};
export type AlertEvent = { id: string; action: string; origin: string; at: string; note: string | null; detail: Record<string, unknown>; actor: string | null; assignee: string | null };
export const NATURE: Record<string, string> = { observed: 'Observé', computed: 'Calculé', forecast: 'Prévision' };
export const STATUS: Record<AlertItem['status'], string> = { open: 'À traiter', acknowledged: 'Prise en compte', snoozed: 'En pause', resolved: 'Résolue' };
