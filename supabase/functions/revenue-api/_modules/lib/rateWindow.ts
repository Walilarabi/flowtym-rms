/** Lecture groupée du calendrier tarifaire (RPC rate_calendar_window) et traduction vers les types purs. */
import { cellKey, type CalendarPlan, type CalendarRoomType, type CellState, type RateBound, type RateLock, type RoomDifferential } from "../../_shared/rateCalendar.ts";
import { DEFAULT_SETTINGS, type ChannelCommission, type PlanSettings, type TaxSettings } from "../../_shared/ratePlanPricing.ts";
import type { RatePlanRule } from "../../_shared/tariffRules.ts";
import { dbError, ko, type HotelContext, type ModuleResult } from "../types.ts";

const num = (v: unknown): number | null => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
// deno-lint-ignore no-explicit-any
type Row = any;

export type StoredPlan = CalendarPlan & { refundable: boolean | null; mealPlan: string | null; isPublic: boolean; currency: string };
export type StoredRule = RatePlanRule & { version: number | null; breakfastIncluded: boolean; cancellationPolicy: string | null; minStayDefault: number | null };
export type StoredSettings = PlanSettings & { version: number | null; maxStayDefault: number | null };
export type RateConfig = {
  fingerprint: string; roomTypes: Array<CalendarRoomType & { capacity: number | null; rank: number | null }>; plans: StoredPlan[]; rules: StoredRule[]; settings: Map<string, StoredSettings>;
  differentials: RoomDifferential[]; differentialRows: Row[]; bounds: Array<RateBound & { version: number | null }>; locks: RateLock[];
  taxes: (TaxSettings & { version: number }) | null; commissions: ChannelCommission[]; commissionRows: Row[]; referencePlanId: string | null;
};
export type RateWindow = {
  config: RateConfig;
  cells: Map<string, CellState & { updatedAt: string | null; origin: string | null }>;
  observations: Map<string, { rate: number | null; status: string; at: string; source: string }>;
  previous: Map<string, { rate: number | null; at: string }>;
  recommendations: Map<string, { id: string; rate: number | null; current: number | null; confidence: number | null; quality: string; at: string; engine: string }>;
  inventory: Map<string, { capacity: number | null; sold: number | null; at: string; source: string }>;
  competitors: Row[]; events: Array<{ title: string; category: string; from: string; to: string; score: number | null; date_status: string }>;
};

export function mapConfig(c: Row, hotel: { rate_floor: number | null; rate_ceiling: number | null }): RateConfig {
  const rank = new Map<string, number | null>(c.differentials.map((d: Row) => [d.room_type_id, num(d.category_rank)]));
  const settings = new Map<string, StoredSettings>(c.settings.map((s: Row) => [s.rate_plan_id, {
    planType: s.plan_type, validFrom: s.valid_from, validTo: s.valid_to, minLeadDays: num(s.min_lead_days), maxLeadDays: num(s.max_lead_days), maxStayDefault: num(s.max_stay_default),
    channels: s.channels ?? [], baseAdults: Number(s.base_adults), singleAdjustMode: s.single_adjust_mode, singleAdjustValue: num(s.single_adjust_value),
    extraAdultAmount: num(s.extra_adult_amount), extraChildAmount: num(s.extra_child_amount), supplements: s.supplements ?? [], version: Number(s.version),
  }]));
  const ruleOf = new Map<string, Row>(c.rules.map((r: Row) => [r.rate_plan_id, r]));
  const plans: StoredPlan[] = c.plans.map((p: Row) => ({
    id: p.id, code: p.code, name: p.name, roomTypeId: p.room_type_id, isActive: p.is_active !== false, isPublic: p.is_public !== false, refundable: p.refundable, mealPlan: p.meal_plan, currency: p.currency,
    validFrom: settings.get(p.id)?.validFrom ?? null, validTo: settings.get(p.id)?.validTo ?? null,
  }));
  const rules: StoredRule[] = plans.map((p) => {
    const r = ruleOf.get(p.id);
    return {
      ratePlanId: p.id, code: p.code, name: p.name, isActive: p.isActive, planNature: r?.plan_nature ?? "independent", referenceRatePlanId: r?.reference_rate_plan_id ?? null,
      calculationMode: r?.calculation_mode ?? null, variationValue: num(r?.variation_value), roundingRule: r?.rounding_rule ?? "none", floorAmount: num(r?.floor_amount), ceilingAmount: num(r?.ceiling_amount),
      relationActive: r?.relation_active ?? true, version: r?.version ?? null, breakfastIncluded: r?.breakfast_included ?? false, cancellationPolicy: r?.cancellation_policy ?? null, minStayDefault: num(r?.min_stay_default),
    };
  });
  const bounds: RateConfig["bounds"] = c.bounds.map((b: Row) => ({ id: b.id, roomTypeId: b.room_type_id, stayFrom: b.stay_from, stayTo: b.stay_to, floor: num(b.floor_amount), ceiling: num(b.ceiling_amount), label: b.label, version: b.version }));
  const floor = num(hotel.rate_floor), ceiling = num(hotel.rate_ceiling);
  if (floor !== null || ceiling !== null) bounds.unshift({ id: "hotel", roomTypeId: null, stayFrom: null, stayTo: null, floor, ceiling, label: "Bornes générales de l'hôtel", version: null });
  const active = rules.filter((r) => r.isActive);
  return {
    fingerprint: c.fingerprint, plans, rules, settings, bounds,
    roomTypes: c.room_types.map((r: Row) => ({ id: r.id, code: r.code, name: r.name, roomsCount: num(r.rooms_count), capacity: num(r.capacity), isActive: r.is_active !== false, rank: rank.get(r.id) ?? null })),
    differentialRows: c.differentials, commissionRows: c.commissions,
    differentials: c.differentials.filter((d: Row) => d.is_active && d.reference_room_type_id).map((d: Row) => ({ roomTypeId: d.room_type_id, referenceRoomTypeId: d.reference_room_type_id, mode: d.calculation_mode, value: Number(d.variation_value), rounding: d.rounding_rule })),
    locks: c.locks.map((l: Row) => ({ id: l.id, roomTypeId: l.room_type_id, ratePlanId: l.rate_plan_id, stayFrom: l.stay_from, stayTo: l.stay_to, weekdays: l.weekdays, reason: l.reason, expiresOn: l.expires_on, createdAt: l.created_at })),
    taxes: c.taxes ? { pricesIncludeVat: c.taxes.prices_include_vat, vatPct: num(c.taxes.vat_pct), touristTaxMode: c.taxes.tourist_tax_mode, touristTaxValue: num(c.taxes.tourist_tax_value), touristTaxCap: num(c.taxes.tourist_tax_cap), touristTaxChildren: c.taxes.tourist_tax_children, version: c.taxes.version } : null,
    commissions: c.commissions.filter((x: Row) => x.is_active).map((x: Row) => ({ code: x.channel_code, label: x.label, pct: Number(x.commission_pct), basis: x.commission_basis })),
    referencePlanId: (active.find((r) => r.planNature === "reference") ?? active.find((r) => settings.get(r.ratePlanId)?.planType === "bar") ?? active.find((r) => r.code.toUpperCase() === "BAR"))?.ratePlanId ?? null,
  };
}
export const settingsOf = (c: RateConfig, planId: string): StoredSettings => c.settings.get(planId) ?? { ...DEFAULT_SETTINGS, version: null, maxStayDefault: null };

export async function loadRateConfig(ctx: Pick<HotelContext, "supabase" | "hotel">): Promise<{ ok: true; value: RateConfig } | { ok: false; result: ModuleResult }> {
  const { data, error } = await ctx.supabase.rpc("rate_calendar_config", { p_hotel_id: ctx.hotel.id });
  return error ? { ok: false, result: dbError(error, "Lecture des plans tarifaires") } : { ok: true, value: mapConfig(data, ctx.hotel) };
}

export async function loadRateWindow(
  ctx: Pick<HotelContext, "supabase" | "hotel">, from: string, to: string, options: { planId?: string | null; roomTypeId?: string | null; market?: boolean } = {},
): Promise<{ ok: true; value: RateWindow } | { ok: false; result: ModuleResult }> {
  const { data, error } = await ctx.supabase.rpc("rate_calendar_window", {
    p_hotel_id: ctx.hotel.id, p_from: from, p_to: to, p_rate_plan_id: options.planId ?? null, p_room_type_id: options.roomTypeId ?? null, p_market: options.market !== false,
  });
  if (error) return { ok: false, result: dbError(error, "Lecture du calendrier tarifaire") };
  if (!data) return { ok: false, result: ko("Calendrier tarifaire illisible", 400) };
  const observations: RateWindow["observations"] = new Map(data.observations.map((o: Row) => [cellKey(o.r, o.p, o.d), { rate: o.status === "available" ? num(o.rate) : null, status: o.status, at: o.at, source: o.src }]));
  const cells: RateWindow["cells"] = new Map();
  for (const e of data.entries) {
    const key = cellKey(e.r, e.p, e.d), entryRate = num(e.rate), pms = observations.get(key)?.rate ?? null;
    cells.set(key, { entryRate, rate: entryRate ?? pms, source: entryRate !== null ? "flowtym" : pms !== null ? "pms" : null, minStay: num(e.min), maxStay: num(e.max), cta: !!e.cta, ctd: !!e.ctd, stop: !!e.stop, version: e.v, updatedAt: e.at, origin: e.origin });
  }
  for (const [key, o] of observations) if (!cells.has(key)) cells.set(key, { entryRate: null, rate: o.rate, source: o.rate === null ? null : "pms", minStay: null, maxStay: null, cta: false, ctd: false, stop: false, version: null, updatedAt: null, origin: null });
  const overrides = new Map<string, Row>(data.overrides.map((o: Row) => [`${o.r}|${o.d}`, o]));
  const inventory: RateWindow["inventory"] = new Map(data.inventory.map((i: Row) => {
    const o = overrides.get(`${i.r}|${i.d}`);
    // Même priorité que l'écran Inventaire : ajustement saisi, sinon dernière photo importée.
    return [`${i.r}|${i.d}`, { capacity: o?.stop ? num(i.sellable) : num(o?.sellable) ?? num(i.sellable), sold: num(i.sold), at: i.at, source: i.src }];
  }));
  return { ok: true, value: {
    config: mapConfig(data.config, ctx.hotel), cells, observations, inventory, competitors: data.competitors, events: data.events,
    previous: new Map(data.previous.map((p: Row) => [cellKey(p.r, p.p, p.d), { rate: num(p.rate), at: p.at }])),
    recommendations: new Map(data.recommendations.map((r: Row) => [cellKey(r.r, r.p, r.d), { id: r.id, rate: num(r.rate), current: num(r.current), confidence: num(r.confidence), quality: r.quality, at: r.at, engine: r.engine }])),
  } };
}

const MESSAGES: Record<string, [number, string]> = {
  VERSION_CONFLICT: [409, "Ces tarifs ou réglages ont été modifiés entre-temps. Rien n'a été écrit : rechargez, puis recommencez."],
  CONFIG_CHANGED: [409, "Les plans, bornes ou typologies ont changé depuis la simulation. Rien n'a été écrit : relancez la simulation."],
  RECOMMENDATION_CHANGED: [409, "Une recommandation a été recalculée depuis la simulation. Rien n'a été écrit : relancez la simulation."],
  SIMULATION_EXPIRED: [409, "Simulation de plus de 30 minutes : relancez-la avant d'appliquer."],
  HASH_MISMATCH: [409, "Cette simulation n'est pas celle affichée à l'écran : relancez-la."],
  ALREADY_APPLIED: [409, "Cette simulation a déjà été appliquée."],
  ALREADY_UNDONE: [409, "Ce lot a déjà été annulé."],
  NOTHING_TO_APPLY: [422, "Aucune modification applicable dans cette simulation."],
  "no longer pending": [409, "Une recommandation a déjà été décidée. Rien n'a été écrit : rechargez le calendrier."],
  REASON_REQUIRED: [422, "Un motif d'au moins 3 caractères est obligatoire."],
  RATE_PLAN_CYCLE: [422, "Cette référence créerait une dépendance circulaire entre plans."],
  REFERENCE_PLAN_INVALID: [422, "Le plan de référence doit être un plan actif de cet hôtel."],
  RATE_BELOW_PLAN_FLOOR: [422, "Tarif sous le plancher du plan."], RATE_ABOVE_PLAN_CEILING: [422, "Tarif au-dessus du plafond du plan."],
};
/** Erreurs métier des RPC du calendrier ; le reste suit dbError. */
export function rateError(error: { code?: string; message?: string; hint?: string | null; details?: unknown }, action: string): ModuleResult {
  const text = error.message ?? "";
  const known = Object.keys(MESSAGES).find((k) => text.includes(k));
  if (known) {
    let cells: unknown = undefined;
    if (known === "VERSION_CONFLICT" && typeof error.details === "string") { try { cells = JSON.parse(error.details); } catch { /* détail libre */ } }
    return ko(MESSAGES[known][1], MESSAGES[known][0], { code: known, ...(Array.isArray(cells) ? { cells } : {}) });
  }
  if (error.hint && ["RATE_LOCKED", "RATE_BELOW_FLOOR", "RATE_ABOVE_CEILING"].includes(error.hint)) return ko(text, 409, { code: error.hint });
  if (error.code === "P0002") return ko("Élément introuvable pour cet hôtel", 404);
  if (error.code === "23514" || error.code === "22P02" || error.code === "23502" || error.code === "22007") return ko(`${action} refusée : une valeur est hors des limites autorisées`, 422, { code: "INVALID_VALUE" });
  if (error.code === "23503") return ko(`${action} refusée : typologie ou plan inconnu pour cet hôtel`, 422);
  return dbError(error, action);
}
