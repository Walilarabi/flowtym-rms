/** Réponses de l'API du calendrier tarifaire (docs/api/rate-calendar.md, docs/api/rate-plans.md). */
import type { ChannelCommission, PlanIssue, PlanSettings, PlanType, TaxSettings } from '../../../supabase/functions/revenue-api/_shared/ratePlanPricing.ts';
import type { CalculationMode, PlanNature, RatePlanRule, RoundingRule } from '../../domain/tariffRules';

export type RoomType = { id: string; code: string; name: string; roomsCount: number | null; capacity: number | null; isActive: boolean; rank: number | null };
export type Bound = { id: string; roomTypeId: string | null; stayFrom: string | null; stayTo: string | null; floor: number | null; ceiling: number | null; label: string; version: number | null };
export type Lock = { id: string; roomTypeId: string | null; ratePlanId: string | null; stayFrom: string; stayTo: string; weekdays: number[]; reason: string; expiresOn: string | null; createdAt: string };
export type CalendarPlan = { id: string; code: string; name: string; roomTypeId: string | null; isActive: boolean; validFrom: string | null; validTo: string | null; planType: PlanType; nature: PlanNature; formula: string };
export type Config = { roomTypes: RoomType[]; referencePlanId: string | null; bounds: Bound[]; locks: Lock[]; plans: CalendarPlan[] };
export type Marker = { kind: 'event' | 'holiday' | 'bridge' | 'school'; label: string; detail: string | null };
export type Night = { date: string; past: boolean; compsetMedian: number | null; compsetCount: number; markers: Marker[] };
export type RateSource = 'flowtym' | 'pms' | 'derived' | null;
export type Cell = {
  roomTypeId: string; date: string; rate: number | null; source: RateSource; version: number | null; previousRate: number | null; previousAt: string | null; pmsRate: number | null;
  minStay: number | null; maxStay: number | null; cta: boolean; ctd: boolean; stop: boolean;
  recommendation: { id: string; rate: number | null; confidence: number | null; quality: string | null } | null;
  typeOccupancyPct: number | null; typeSold: number | null; typeCapacity: number | null;
};
export type Source = { source: string | null; asOf: string | null; nature: string };
export type Unavailable = { field: string; reason: string };
export type CalendarData = {
  from: string; to: string; today: string; currency: string; canEdit: boolean; ratePlanId: string | null; config: Config; nights: Night[]; cells: Cell[];
  compset: { configured: boolean; reason: string | null; referenceRoomTypeId: string | null; minimumHotels: number; label: string | null };
  sources: Record<'rates' | 'recommendations' | 'inventory' | 'compset', Source>; unavailable: Unavailable[];
};
export type DemandNight = { date: string; rooms: number | null; capacity: number | null; occupancyPct: number | null; overbooked: boolean; pickup7: number | null; forecastPct: number | null; forecastLowPct: number | null; forecastHighPct: number | null };
export type DemandData = { from: string; to: string; nights: DemandNight[]; sources: Record<'occupancy' | 'forecast', Source>; unavailable: Unavailable[] };

type Restr = { minStay: number | null; maxStay: number | null; cta: boolean; ctd: boolean; stop: boolean };
export type NightDetail = {
  date: string; today: string; currency: string; ratePlanId: string; roomType: RoomType;
  rate: Restr & { current: number | null; source: RateSource; updatedAt: string | null; origin: string | null; version: number | null; previous: number | null; previousAt: string | null; pms: { rate: number | null; status: string; observedAt: string; source: string } | null };
  plans: Array<{ id: string; code: string; name: string; rate: number | null; source: RateSource; formula: string }>;
  recommendation: { id: string; rate: number; confidence: number | null; quality: string | null; explanation: string | null; reasons: string[]; engine: string | null; calculatedAt: string } | null;
  demand: {
    hotel: { rooms: number | null; capacity: number | null; occupancyPct: number | null; pickup1: number | null; pickup7: number | null; pickup30: number | null; lastYear: { date: string; rooms: number | null } | null; source: string | null; asOf: string | null };
    roomType: { sold: number | null; capacity: number | null; occupancyPct: number | null; source: string | null; asOf: string | null };
    forecast: { p10: number | null; p50: number | null; p90: number | null; pct: number | null; model: string | null; basis: string | null; reason: string | null; version: string | null } | null;
  };
  compset: { median: number | null; count: number; observedAt: string | null; rates: Array<{ name: string; rate: number; observedAt: string; source: string }>; reason: string | null; label: string | null; comparable: boolean };
  markers: Marker[];
  constraints: { bounds: Bound[]; maxChangePct: number | null; locks: Array<{ id: string; active: boolean; stayFrom: string; stayTo: string; reason: string; expiresOn: string | null; createdAt: string; by: string | null; releasedAt: string | null; releasedBy: string | null; releaseReason: string | null }> };
  history: Array<{ id: string; at: string; before: Record<string, unknown> | null; after: Record<string, unknown> | null; origin: string; reason: string | null; by: string | null }>;
  decisions: Array<{ id: string; at: string; action: string; previous: number | null; suggested: number | null; final: number | null; reason: string | null; by: string | null }>;
  unavailable: Unavailable[];
};

export type SimLine = {
  roomTypeId: string; ratePlanId: string; stayDate: string; kind: 'direct' | 'derived_plan' | 'derived_category';
  before: Restr & { rate: number | null; source: RateSource }; after: Restr & { rate: number | null }; blocked: { code: string; message: string } | null; warning: string | null;
};
export type SimSummary = { changed: number; blocked?: number; unchanged?: number; derived?: number; from: string; to: string; hypothesis?: { amount: number | null; nights?: number; reason?: string | null } | null };
export type Simulation = { id: string; hash: string; expiresAt: string; lines: SimLine[]; summary: SimSummary; offsetDays: number | null };
export type Target = { roomTypeId: string; stayDate: string };

export type FullPlan = {
  id: string; code: string; name: string; roomTypeId: string | null; isActive: boolean; isPublic: boolean; refundable: boolean | null; mealPlan: string | null; validFrom: string | null; validTo: string | null;
  rule: RatePlanRule & { version: number | null; breakfastIncluded: boolean; cancellationPolicy: string | null; minStayDefault: number | null };
  settings: PlanSettings & { version: number | null; maxStayDefault: number | null };
};
export type Commission = ChannelCommission & { isActive: boolean };
export type Differential = { roomTypeId: string; rank: number | null; referenceRoomTypeId: string | null; mode: CalculationMode | null; value: number | null; rounding: RoundingRule; isActive: boolean };
export type PlansData = {
  today: string; currency: string; decimals: number; canEdit: boolean; referencePlanId: string | null; roomTypes: RoomType[]; plans: FullPlan[]; taxes: (TaxSettings & { version: number }) | null;
  commissions: Commission[]; differentials: Differential[]; samples: Array<{ roomTypeId: string; stayDate: string | null; rate: number | null }>; checkedNights: number; issues: PlanIssue[];
};
