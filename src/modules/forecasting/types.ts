import type { BucketDiagnostics } from '../../../supabase/functions/revenue-api/_shared/forecastBacktest.ts';
import type { ForecastNight } from '../../../supabase/functions/revenue-api/_shared/demandForecast.ts';
import type { DriftBucket, DriftStatus, ForecastRow, ForecastSummary } from '../../../supabase/functions/revenue-api/_shared/forecastDrift.ts';

export type Night = ForecastRow & Omit<ForecastNight, keyof ForecastRow>;
export type Evidence = { level: 'synthetique' | 'implemente'; text: string };
export type LiveForecast = {
  from: string; to: string; today: string; asOf: string; currency: string; canManage: boolean; modelVersion: string;
  nights: Night[]; months: ForecastSummary[]; total: ForecastSummary; diagnostics: { buckets: BucketDiagnostics[] } | null; evidence: Evidence;
  sources: { reservations: string | null; reservationsAsOf: string | null; historyFrom: string | null; historyThrough: string | null; historyNights: number; censoredNights: number; onTheBooksHistoryLeads: number };
  unavailable: Array<{ field: string; reason: string }>;
};
export type Backtest = { id: string; evaluatedAt: string; modelVersion: string; from: string; to: string; pairs: number; buckets: BucketDiagnostics[]; evidence: Evidence };
export type LatestBacktest = { latest: Backtest | null; reason: string | null; history: Array<{ id: string; evaluatedAt: string; modelVersion: string; pairs: number; wape: number | null }> };
export type Drift = { from: string; to: string; status: DriftStatus; buckets: DriftBucket[]; realisedNights: number; issuedForecasts: number; reference: { evaluatedAt: string } | null };
export type IssueHeader = { id: string; originDate: string; modelVersion: string; issuedAt: string; from: string; to: string; historyThrough: string | null; reservationsAsOf: string | null; nightsForecast: number | null };
export type IssueDetail = {
  issue: IssueHeader;
  nights: Array<{ date: string; leadDays: number; onTheBooks: number | null; p10: number | null; p50: number | null; p90: number | null; actualRooms: number | null; error: number | null; reason: string | null }>;
  comparison: { nights: number; conclusive: boolean; wape: number | null; biasPct: number | null };
};
