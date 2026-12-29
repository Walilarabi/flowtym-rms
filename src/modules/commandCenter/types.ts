/** Réponses des routes command-center/… (docs/api/command-center.md). */
import type { CommandNight, Comparison, ComparisonKey, Figures, HorizonKey, Period, PeriodLanding, Position } from '../../../supabase/functions/revenue-api/_shared/commandCenter.ts';
import type { MixRow } from '../../../supabase/functions/revenue-api/_shared/commandCenterBook.ts';
import type { PriorityItem } from '../../../supabase/functions/revenue-api/_shared/commandCenterActions.ts';
import type { KpiKey, KpiValue } from '../../../supabase/functions/revenue-api/_shared/commandCenterKpis.ts';

export type { CommandNight, Comparison, ComparisonKey, Figures, HorizonKey, KpiKey, KpiValue, MixRow, Period, PriorityItem };
export type Kpis = Partial<Record<KpiKey, KpiValue>>;
export type Filter = { roomTypeId: string; segment: string; channel: string };
export type Sources = { reservations: string | null; reservationsAsOf: string | null; historyAsOf: string | null };
export type Overview = {
  stage: 'position' | 'full'; today: string; period: Period; currency: string; filtered: boolean; canManage: boolean;
  position: Position; landing: PeriodLanding | null; comparison: Comparison & { label: string; pending: boolean };
  kpis: Kpis; nights: CommandNight[]; unavailable: Array<{ field: string; reason: string }>; meta: { computedAt: string; sources: Sources; forecastModel: string | null };
};
export type Detail = {
  period: Period; currency: string; filtered: boolean;
  options: { roomTypes: Array<{ id: string; name: string; rooms: number | null }>; segments: string[]; channels: string[] };
  pickupRevenue: Record<'1' | '7' | '30', number | null>; kpis: Kpis;
  mix: { segments: MixRow[]; channels: MixRow[]; reason: string | null; lastYearReason: string | null };
  meta: { reservationsAsOf: string | null };
};
export type LandingVariance = { rooms: number; revenue: number; revenuePct: number | null; adrPct: number | null; occupancyPoints: number | null; volumeEffect: number; priceEffect: number };
export type LandingMonth = {
  month: string; nights: number; knownNights: number; complete: boolean; missing: string[];
  realised: { rooms: number; revenue: number }; onTheBooks: { rooms: number; revenue: number };
  landing: Figures; low: Figures | null; high: Figures | null; budget: Figures | null; lastYear: Figures | null;
  kpis: Kpis; variances: { budget: LandingVariance | null; lastYear: LandingVariance | null };
};
export type Landing = { today: string; currency: string; budgetLabel: string | null; months: LandingMonth[] };
export type Priorities = { items: PriorityItem[]; total: number; evaluatedAt: string | null; canManage: boolean; opportunitiesUnavailable: string | null; horizonDays: number };
export type FreshSource = { key: string; label: string; at: string | null; through?: string | null; ageHours: number | null; state: 'fresh' | 'stale' | 'missing'; detail: string; tab: string };
export type Freshness = { today: string; sources: FreshSource[] };
