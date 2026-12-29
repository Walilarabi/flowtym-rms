import type { CompsetCriteria, CompsetMember, HistoryPoint, ParityNight, Positioning, QualityRow, RateChange, RateDay } from '../../../supabase/functions/revenue-api/_shared/compset.ts';

export type { HistoryPoint, ParityNight, RateChange, RateCell, RateDay } from '../../../supabase/functions/revenue-api/_shared/compset.ts';
export type Unavailable = { field: string; reason: string };
export type CompsetGroupRef = { id: string | null; name: string; kind: string; implicit: boolean };
export type Analysis = {
  from: string; to: string; today: string; asOf: string; group: CompsetGroupRef; members: CompsetMember[]; criteria: CompsetCriteria & { ownPlan: string | null };
  minimumHotels: number; thresholdPct: number; lookbackDays: number; days: RateDay[]; changes: RateChange[];
  positioning: Array<Positioning & { horizon: number; complete: boolean }>;
  quality: {
    rows: QualityRow[]; coveragePct: number | null; freshPct: number | null; comparablePct: number | null; observations: number; comparable: number; approximate: number; unspecified: number; outsideGroup: number;
    exclusions: Array<{ reason: string; label: string; count: number }>;
  };
  sources: string[]; unavailable: Unavailable[];
};
export type NightHistory = { date: string; asOf: string; series: Array<{ competitorId: string; name: string; points: HistoryPoint[] }>; own: Array<{ observedAt: string; rate: number; source: string }> };
export type Parity = { from: string; to: string; asOf: string; los: number; guests: number; tolerancePct: number; maxAgeHours: number; nights: ParityNight[]; unavailable: Unavailable[] };
export type GroupKind = 'primary' | 'secondary' | 'custom';
export type GroupMember = { competitorId: string; weight: number; activeFrom: string | null; activeTo: string | null };
export type Group = { id: string; name: string; kind: GroupKind; description: string | null; isActive: boolean; version: number; members: GroupMember[] };
export type Mapping = { label: string; roomTypeId: string | null; quality: 'comparable' | 'approximate' | 'not_comparable' };
export type Competitor = { id: string; name: string; stars: number | null; roomCount: number | null; distanceMeters: number | null; isActive: boolean; mappingsUpdatedAt: string | null; mappings: Mapping[]; observedLabels: Array<{ label: string; count: number }> };
export type Settings = {
  canManage: boolean; roomTypes: Array<{ id: string; code: string; name: string }>; channels: string[]; reference: { label: string | null; roomTypeId: string | null };
  defaults: { roomTypeId: string | null; los: number | null; guests: number | null; channel: string | null; plan: string | null; maxAgeHours: number };
  groups: Group[]; competitors: Competitor[]; unmatchedNames: Array<{ name: string; count: number }>;
  audit: Array<{ id: string; action: string; at: string; by: string | null; name: string | null }>;
};

export const KIND_LABEL: Record<string, string> = { primary: 'Principal', secondary: 'Secondaire', custom: 'Personnalisé', implicit: 'Par défaut' };
export const AUDIT_LABEL: Record<string, string> = { group_created: 'Groupe créé', group_updated: 'Groupe modifié', competitor_created: 'Concurrent ajouté', mappings_updated: 'Correspondances modifiées' };
export const SOURCE_LABEL: Record<string, string> = { manual: 'Saisie manuelle', lighthouse: 'Lighthouse', spreadsheet: 'Fichier' };
export const sourceName = (s: string | null) => (s ? SOURCE_LABEL[s] ?? s : '—');

const cache = new Map<string, Intl.NumberFormat>();
export function money(v: number | null | undefined, currency: string, digits = 0): string {
  if (v === null || v === undefined) return '—';
  const key = `${currency}${digits}`;
  if (!cache.has(key)) cache.set(key, new Intl.NumberFormat('fr-FR', { style: 'currency', currency, minimumFractionDigits: 0, maximumFractionDigits: digits }));
  return cache.get(key)!.format(v);
}
export const num = (v: number | null | undefined, digits = 0) => (v === null || v === undefined ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: digits }).format(v));
export const signedPct = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1, signDisplay: 'exceptZero' }).format(v)} %`);
export const night = (iso: string, withYear = false) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: '2-digit', ...(withYear ? { year: 'numeric' as const } : {}), timeZone: 'UTC' });
export const isWeekend = (iso: string) => [5, 6].includes(new Date(`${iso}T12:00:00Z`).getUTCDay());
export const moment = (iso: string | null) => (iso ? new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' }) : '—');
export function age(hours: number | null): string {
  if (hours === null) return '—';
  return hours < 48 ? `${Math.round(hours)} h` : `${Math.round(hours / 24)} j`;
}

export const inputCls = 'mt-1 block w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus-visible:outline-2 focus-visible:outline-violet-500 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100';
export const labelCls = 'block text-xs font-medium text-slate-600 dark:text-slate-300';
export const thCls = 'whitespace-nowrap px-3 py-2 text-left text-xs font-medium text-slate-600 dark:text-slate-300';
export const tdCls = 'whitespace-nowrap px-3 py-2 text-sm text-slate-800 dark:text-slate-200';
