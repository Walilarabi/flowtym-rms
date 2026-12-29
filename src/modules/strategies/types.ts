import type { Economics, ElasticityRange, ImpactEstimate, Range } from '../../../supabase/functions/revenue-api/_shared/priceImpact.ts';
import type { Candidate, StrategyKind, StrategyParams } from '../../../supabase/functions/revenue-api/_shared/pricingStrategy.ts';
import type { DayRestrictions, DemandNight, Pressure, RestrictionDraft, RestrictionRule, RestrictionSimulation, StrandedNight } from '../../../supabase/functions/revenue-api/_shared/stayRestrictions.ts';
import type { NoShowEstimate, OverbookingResult, Protection } from '../../../supabase/functions/revenue-api/_shared/overbooking.ts';

export type { Candidate, Economics, ElasticityRange, ImpactEstimate, NoShowEstimate, Protection, Range, RestrictionDraft, RestrictionSimulation, StrategyKind, StrategyParams };

export type RoomType = { id: string; code: string; name: string; rooms_count: number | null };
export type CatalogEntry = { kind: StrategyKind; label: string; description: string; params: StrategyParams; unavailableReason: string | null };
export type Strategy = { id: string; name: string; kind: StrategyKind; params: StrategyParams | null; invalid: boolean; version: number; updatedAt: string };
export type Assignment = { id: string; strategyId: string; roomTypeId: string | null; dateFrom: string | null; dateTo: string | null; weekdays: number[] | null; priority: number; version: number };
export type YieldSettings = {
  version: number | null; variableCostPerRoom: number | null; commissionPct: number | null; walkCost: number | null;
  elasticityLow: number | null; elasticityCentral: number | null; elasticityHigh: number | null; overbookingMaxPct: number; overbookingMinSample: number;
};
export type Overview = {
  engineVersion: string; strategyEngineVersion: string; canEdit: boolean; asOf: string; today: string; currency: string; catalog: CatalogEntry[]; strategies: Strategy[]; assignments: Assignment[];
  ambiguousOverlaps: Array<[string, string]>; roomTypes: RoomType[]; settings: YieldSettings;
  economics: Economics & { adr: number | null; sources: { commission: string | null; variableCost: string | null; ancillary: string | null } };
  elasticity: ElasticityRange; defaultElasticity: ElasticityRange;
};
export type PreviewCell = { roomTypeId: string; strategy: { id: string; name: string; version: number; reason: string; overridden: number } | null };
export type Preview = { from: string; to: string; roomTypes: RoomType[]; nights: Array<{ date: string; cells: PreviewCell[] }> };

type CellHead = { stayDate: string; roomType: { id: string; code: string; name: string } };
export type SimCell = CellHead & {
  status: 'recommendation' | 'hold'; strategyCode: string; sufficient: boolean; leadDays: number; current: number; proposed: number; deltaAmount: number; deltaPct: number;
  withoutStrategy: number | null; score: number | null; demandLevel: string | null; confidence: number; quality: string; occupancyPct: number | null; roomsRemaining: number | null;
  factors: Array<{ key: string; value: number | null; weight: number; contribution: number | null; missingReason: string | null }>;
  reasons: string[]; explanation: string; constraints: string[]; data: { rateAt: string | null; bookingsAt: string | null; inventoryAt: string | null };
  impact: ImpactEstimate | null; strategy: { id: string; name: string; version: number; selectedBecause: string; engineBar: number; candidates: Candidate[] } | null; engineVersion: string;
};
export type SkippedCell = CellHead & { status: 'skipped'; reason: string };
export type Simulation = {
  from: string; to: string; asOf: string; currency: string; ratePlan: { code: string; name: string }; elasticity: ElasticityRange; economics: Economics;
  summary: { cells: number; up: number; down: number; hold: number; skipped: number; impactKnown: number; revenue: Range | null; rooms: Range | null; netRevenue: Range | null; contribution: Range | null };
  cells: Array<SimCell | SkippedCell>;
};
export type WhatIf = { current: number; rate: number; engineProposal: number; warnings: string[]; impact: ImpactEstimate | null; engineImpact: ImpactEstimate | null; unavailable: Array<{ field: string; reason: string }> };

export type RatePlan = { id: string; code: string; name: string; discounted: boolean };
export type Rule = RestrictionRule & {
  label: string; status: 'proposed' | 'accepted' | 'rejected' | 'lifted'; storage: 'calendar' | 'rule' | null; origin: RestrictionDraft['origin']; reason: string; reviewDate: string; version: number; reviewDue: boolean;
  evidence: { simulation?: Omit<RestrictionSimulation, 'byLos'>; orphaned?: string[] } | null;
};
export type Suggestion =
  | { action: 'create'; key: string; draft: RestrictionDraft; simulation: RestrictionSimulation }
  | { action: 'lift'; key: string; ruleId: string; reason: string }
  | { action: 'review_calendar'; key: string; dates: string[]; reason: string };
export type LateProposal = { key: string; profile: string; explanation: string; options: string[]; risks: string[]; draft: RestrictionDraft | null };
export type RestrictionNight = DemandNight & { pressure: Pressure; loadPct: number | null; roomsLeft: number | null; restrictions: DayRestrictions };
export type RestrictionsData = {
  from: string; to: string; today: string; asOf: string; canEdit: boolean; selected: { roomTypeId: string; ratePlanId: string; channel: string | null };
  roomTypes: RoomType[]; ratePlans: RatePlan[]; channels: string[]; sources: { reservations: string | null; reservationsAsOf: string | null; forecastModel: string; commissionPct: number | null; commission: string | null };
  nights: RestrictionNight[]; stranded: StrandedNight[]; suggestions: Suggestion[]; rules: Rule[];
  lateCancellation: { judgedBookings: number; warnings: string[]; proposals: LateProposal[] } | null; unavailable: Array<{ field: string; reason: string }>;
};
export type DraftSimulation = { simulation: RestrictionSimulation; orphaned: string[]; comparable: { weeks: number; from: string | null; to: string | null }; pressure: Array<{ date: string; pressure: Pressure }> };
export type StayCheck = { arrival: string; departure: string; nights: number; sellable: boolean; violations: Array<{ code: string; date: string; message: string }>; alternatives: Array<{ arrival: string; nights: number }>; note: string };
export type OverbookingData = {
  from: string; to: string; asOf: string; canEdit: boolean; currency: string; estimate: NoShowEstimate; settings: { walkCost: number | null; maxPct: number; minSample: number };
  margin: { value: number | null; adr: number | null; commissionPct: number | null; commissionSource: string | null; variableCost: number | null };
  protection: Protection[]; protectionLeadDays: number; discountedPlans: RatePlan[];
  nights: Array<{ date: string; capacity: number | null; booked: number | null; unconstrained: number | null; roomsLeft: number | null; overbooking: OverbookingResult; protect: number; protectionTriggered: boolean }>;
  unavailable: Array<{ field: string; reason: string }>;
};
export type JournalEntry = { id: string; type: string; version: number; before: Record<string, unknown> | null; after: Record<string, unknown> | null; reason: string | null; at: string; author: string | null };
