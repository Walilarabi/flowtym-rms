import type { BudgetLine, Performance, Totals, Variance } from '../../../supabase/functions/revenue-api/_shared/budgetForecast';
export type RefKey = 'budget' | 'reforecast' | 'lastYear' | 'twoYears';
export const REF_LABEL: Record<RefKey, string> = { budget: 'Budget', reforecast: 'Reprévision', lastYear: 'N-1', twoYears: 'N-2' };
export type Scenarios = { pessimistic: Performance; central: Performance; optimistic: Performance } | null;
type Common = { complete: boolean; knownNights: number; nights: number; realised: Totals; onTheBooks: Totals; toCome: Totals; landing: Performance; custom: Performance; scenarios: Scenarios };
export type MonthRow = Common & {
  month: string; missing: string[]; references: Record<RefKey, Performance | null>; variances: Record<RefKey, Variance | null>;
  pace: { nights: number; futureNights: number; rooms: number; revenue: number | null; lastYearRooms: number; lastYearRevenue: number | null } | null;
};
export type LandingResponse = {
  view: 'year' | 'rolling'; year: number | null; today: string; currency: string; roomCount: number | null;
  meta: { computedAt: string; forecastModel: string | null; sources: { reservations: string | null; reservationsAsOf: string | null; historyAsOf: string | null }; unavailable: Array<{ field: string; reason: string }> };
  references: Record<RefKey, { label: string | null; reason: string | null; months: number }>;
  months: MonthRow[];
  total: Common & { variances: Record<RefKey, (Variance & { months: number; actual: Performance; reference: Performance }) | null> };
  scenario: { rho: number; rhoIsDefault: boolean; shock: { occupancyPoints: number; adrPct: number; from: string; to: string } | null };
};
export type BudgetVersion = { id: string; budget_year: number; version_number: number; label: string; status: 'draft' | 'approved'; by_segment: boolean; assumptions: Record<string, unknown>; version: number; approved_at: string | null; updated_at: string; lines: BudgetLine[] };
export type VersionsResponse = { year: number; currency: string; roomCount: number | null; canManage: boolean; versions: BudgetVersion[]; events: Array<{ id: string; action: string; reason: string | null; at: string; label: string; actor: string | null }> };
export type GeneratedResponse = { assumptions: Record<string, unknown>; missing: number; months: Array<{ month: string; rooms: number | null; revenue: number | null; capped: boolean; basis: string }> };
export type ScenarioInput = { rho: number; occupancyPoints: number; adrPct: number; shockFrom: string; shockTo: string };
