/**
 * Contexte économique et stratégies d'un hôtel : paramètres saisis, valeurs mesurées sur
 * l'historique, élasticité et affectations actives. Chaque valeur porte sa provenance.
 */
// deno-lint-ignore-file no-explicit-any
import type { StrategyPlan } from "../../_shared/pricingEngine.ts";
import { DEFAULT_ELASTICITY, type Economics, type ElasticityRange } from "../../_shared/priceImpact.ts";
import { parseStrategyParams, resolveStrategy, type EffectiveStrategy, type StrategyAssignment, type StrategyDefinition } from "../../_shared/pricingStrategy.ts";
import { shiftDate } from "../../_shared/demandForecast.ts";
import { readAllPages } from "../../_shared/pagedRead.ts";
import { dbError, hotelToday, type HotelContext, type ModuleResult } from "../types.ts";
import { loadDemandForecast } from "./nightly.ts";

type Ctx = Pick<HotelContext, "supabase" | "hotel" | "now">;
const num = (v: unknown): number | null => v === null || v === undefined || v === "" || !Number.isFinite(Number(v)) ? null : Number(v);
const r2 = (n: number) => Math.round(n * 100) / 100;
const missing = (e: { code?: string } | null) => !!e && ["42P01", "PGRST205"].includes(e.code ?? "");

export type YieldSettings = {
  version: number | null; variableCostPerRoom: number | null; commissionPct: number | null; walkCost: number | null;
  elasticityLow: number | null; elasticityCentral: number | null; elasticityHigh: number | null; overbookingMaxPct: number; overbookingMinSample: number;
};
export type YieldContext = {
  settings: YieldSettings; economics: Economics; elasticity: ElasticityRange;
  sources: { commission: string | null; variableCost: string | null; ancillary: string | null };
  /** ADR hébergement mesuré sur 12 mois, avant commission. */
  adr: number | null;
};

export async function loadYieldContext(ctx: Ctx): Promise<{ ok: true; value: YieldContext } | { ok: false; result: ModuleResult }> {
  const { supabase, hotel } = ctx, today = hotelToday(ctx.now(), hotel.timezone);
  const [set, rule, profile, history] = await Promise.all([
    supabase.from("hotel_yield_settings").select("*").eq("hotel_id", hotel.id).maybeSingle(),
    supabase.from("hotel_calibration_rules").select("rule_key,rule_value,sample_count,valid_from,valid_to").eq("hotel_id", hotel.id)
      .eq("rule_type", "price_elasticity").eq("rule_status", "active").order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("hotel_parameters_profiles").select("distribution_cost_pct").eq("hotel_id", hotel.id).maybeSingle(),
    readAllPages(() => supabase.from("hotel_historical_daily").select("id,stay_date,rooms_sold,accommodation_revenue,total_revenue,distribution_cost").eq("hotel_id", hotel.id)
      .in("source_status", ["real", "imported"]).gte("stay_date", shiftDate(today, -365)).lt("stay_date", today).order("stay_date").order("id"), { maxRows: 5000 }),
  ]);
  if (set.error && !missing(set.error)) return { ok: false, result: dbError(set.error, "Lecture des paramètres économiques") };
  if (rule.error || profile.error || history.error) return { ok: false, result: dbError((rule.error ?? profile.error ?? history.error) as any, "Lecture des paramètres économiques") };
  const s = set.data;
  const settings: YieldSettings = {
    version: s?.version ?? null, variableCostPerRoom: num(s?.variable_cost_per_room), commissionPct: num(s?.commission_pct), walkCost: num(s?.walk_cost),
    elasticityLow: num(s?.elasticity_low), elasticityCentral: num(s?.elasticity_central), elasticityHigh: num(s?.elasticity_high),
    overbookingMaxPct: num(s?.overbooking_max_pct) ?? 5, overbookingMinSample: num(s?.overbooking_min_sample) ?? 200,
  };
  // Un ratio n'est mesuré que sur les nuits où numérateur ET dénominateur sont connus.
  const ratio = (top: (r: any) => number | null, bottom: (r: any) => number | null) => {
    let a = 0, b = 0, nights = 0;
    for (const r of history.rows as any[]) { const x = top(r), y = bottom(r); if (x !== null && y !== null && y > 0) { a += x; b += y; nights++; } }
    return nights >= 30 && b > 0 ? { value: a / b, nights } : null;
  };
  const diff = (a: number | null, b: number | null) => a === null || b === null ? null : a - b;
  const commission = ratio((r) => num(r.distribution_cost), (r) => num(r.accommodation_revenue));
  const ancillary = ratio((r) => diff(num(r.total_revenue), num(r.accommodation_revenue)), (r) => num(r.rooms_sold));
  const adr = ratio((r) => num(r.accommodation_revenue), (r) => num(r.rooms_sold));
  const profilePct = num(profile.data?.distribution_cost_pct);
  const [commissionPct, commissionSource] = settings.commissionPct !== null ? [settings.commissionPct, "saisie"]
    : commission ? [r2(commission.value * 100), `mesurée sur ${commission.nights} nuits (coût de distribution / revenu hébergement)`]
    : profilePct !== null ? [profilePct, "paramètres de l'hôtel"] : [null, null];
  const v = rule.data?.rule_value, ci = Array.isArray(v?.confidenceInterval95) ? v.confidenceInterval95.map(Number) : null;
  let elasticity: ElasticityRange = DEFAULT_ELASTICITY;
  if (num(v?.elasticity) !== null && Number(v.elasticity) < 0) {
    const e = Number(v.elasticity);
    elasticity = { central: r2(e), low: r2(ci && Number.isFinite(ci[1]) ? Math.min(-0.01, ci[1]) : e), high: r2(ci && Number.isFinite(ci[0]) ? Math.min(e, ci[0]) : e), basis: "measured",
      source: `essai tarifaire « ${rule.data.rule_key} », ${rule.data.sample_count} paires, intervalle à 95 %` };
  } else if (settings.elasticityCentral !== null) {
    elasticity = { low: settings.elasticityLow as number, central: settings.elasticityCentral, high: settings.elasticityHigh as number, basis: "hypothesis", source: "hypothèse saisie pour cet hôtel, non mesurée" };
  }
  return { ok: true, value: {
    settings, elasticity, adr: adr ? r2(adr.value) : null,
    economics: { commissionPct, variableCostPerRoom: settings.variableCostPerRoom, ancillaryPerRoom: ancillary ? r2(ancillary.value) : null },
    sources: { commission: commissionSource, variableCost: settings.variableCostPerRoom === null ? null : "saisie", ancillary: ancillary ? `mesurée sur ${ancillary.nights} nuits` : null },
  } };
}

export async function loadStrategies(ctx: Ctx): Promise<{ ok: true; strategies: StrategyDefinition[]; assignments: StrategyAssignment[]; strategyRows: any[]; assignmentRows: any[] } | { ok: false; missing: boolean; result: ModuleResult }> {
  const { supabase, hotel } = ctx;
  const [a, b] = await Promise.all([
    supabase.from("hotel_pricing_strategies").select("*").eq("hotel_id", hotel.id).eq("is_archived", false).order("name").limit(200),
    readAllPages(() => supabase.from("hotel_pricing_strategy_assignments").select("*").eq("hotel_id", hotel.id).eq("is_active", true).order("created_at").order("id"), { maxRows: 5000 }),
  ]);
  const error = (a.error ?? b.error) as any;
  if (error) return { ok: false, missing: missing(error), result: dbError(error, "Lecture des stratégies") };
  const strategies = (a.data as any[]).flatMap((r) => {
    const p = parseStrategyParams(r.kind, r.params);
    return p.ok ? [{ id: r.id, name: r.name, kind: r.kind, version: r.version, params: p.params }] : [];
  });
  const assignments = (b.rows as any[]).map((r) => ({
    id: r.id, strategyId: r.strategy_id, roomTypeId: r.room_type_id, dateFrom: r.date_from, dateTo: r.date_to, weekdays: r.weekdays, priority: r.priority, createdAt: r.created_at,
  }));
  return { ok: true, strategies, assignments, strategyRows: a.data, assignmentRows: b.rows };
}

/** Plan de stratégies pour le moteur. null = aucune stratégie active : le moteur reste inchangé et rien de plus n'est lu. */
export async function loadStrategyPlan(ctx: Ctx, from: string, to: string, forced: EffectiveStrategy | null): Promise<{ ok: true; plan: StrategyPlan | null } | { ok: false; result: ModuleResult }> {
  let resolve: StrategyPlan["resolve"];
  if (forced) resolve = () => forced;
  else {
    const loaded = await loadStrategies(ctx);
    if (!loaded.ok) return loaded.missing ? { ok: true, plan: null } : loaded;
    if (!loaded.assignments.length) return { ok: true, plan: null };
    resolve = (date, room) => resolveStrategy(loaded.assignments, loaded.strategies, date, room);
  }
  const pricing = await loadPricingContext(ctx, from, to);
  return pricing.ok ? { ok: true, plan: { ...pricing.value, resolve } } : pricing;
}

/** Demande, élasticité et économie de la période : ce qu'il faut pour estimer un impact, avec ou sans stratégie. */
export async function loadPricingContext(ctx: Ctx, from: string, to: string): Promise<{ ok: true; value: Omit<StrategyPlan, "resolve"> & { yield: YieldContext; modelVersion: string } } | { ok: false; result: ModuleResult }> {
  const [y, f] = await Promise.all([loadYieldContext(ctx), loadDemandForecast(ctx, from, to)]);
  if (!y.ok) return y;
  if (!f.ok) return f;
  // Carnet inconnu = demande restante inconnue : la nuit est absente du plan, jamais comptée à zéro réservation.
  const booked = new Map(f.position.nights.map((n) => [n.date, n.expectedRooms ?? n.rooms]));
  return { ok: true, value: {
    yield: y.value, modelVersion: f.value.modelVersion, elasticity: y.value.elasticity, economics: y.value.economics,
    demandByDate: new Map(f.value.nights.flatMap((n) => {
      const b = booked.get(n.date) ?? null;
      return b === null ? [] : [[n.date, { capacity: n.capacity, booked: b, unconstrained: n.unconstrained, p10: n.p10, p50: n.p50, p90: n.p90 }] as const];
    })),
  } };
}
