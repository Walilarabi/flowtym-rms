/** Stratégies et impact : exemples et propriétés, données synthétiques à graine fixe. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  ENGINE_VERSION, generateRoomTypeRecommendations, parsePricingConfig, STRATEGY_ENGINE_VERSION,
  type CellRecommendation, type EngineInput, type StrategyPlan,
} from "../../supabase/functions/revenue-api/_shared/pricingEngine";
import { DEFAULT_ELASTICITY, estimateImpact, residualForRoomType, type ImpactContext } from "../../supabase/functions/revenue-api/_shared/priceImpact";
import {
  ambiguousOverlaps, chooseStrategyPrice, parseStrategyParams, resolveStrategy, roundWithin, STRATEGY_CATALOG, STRATEGY_KINDS,
  type EffectiveStrategy, type StrategyAssignment, type StrategyDefinition, type StrategyKind, type StrategyParams,
} from "../../supabase/functions/revenue-api/_shared/pricingStrategy";

function rng(seed: number) { let a = seed; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const between = (r: () => number, a: number, b: number) => a + (b - a) * r();
const pick = <T,>(r: () => number, l: T[]) => l[Math.floor(r() * l.length)];

const NIGHT = "2026-03-12", ASOF = "2026-03-10T08:00:00Z";
const params = (kind: StrategyKind, over: Partial<StrategyParams> = {}): StrategyParams => ({ ...STRATEGY_CATALOG[kind].params, ...(kind === "occupancy" ? { floor: 70 } : {}), ...over });
const strategy = (kind: StrategyKind, over: Partial<StrategyParams> = {}): EffectiveStrategy =>
  ({ id: kind, name: kind, kind, version: 3, params: params(kind, over), assignmentId: "a", reason: "test", overridden: [] });

type World = { rooms: number; booked: number; current: number; demand: number; yesterday: number | null; median: number; maxChange: number };
const world = (r: () => number): World => {
  const rooms = Math.round(between(r, 10, 60));
  return { rooms, booked: Math.round(between(r, 0, rooms)), current: Math.round(between(r, 75, 390) * 100) / 100, demand: between(r, 0, rooms * 1.6),
    yesterday: r() < 0.3 ? Math.round(between(r, 75, 390)) : null, median: Math.round(between(r, 60, 420)), maxChange: pick(r, [3, 8, 15]) };
};
function run(w: World, s: EffectiveStrategy | null, econ = { commissionPct: 15 as number | null, variableCostPerRoom: 20 as number | null, ancillaryPerRoom: 12 as number | null }) {
  const cfg = parsePricingConfig({
    base_rate_plan_code: "BAR", weights: { occupancy: 50, pickup: 0, compset: 50 }, thresholds: { normal: 45, high: 62, exceptional: 82 },
    rate_adjustments_pct: { low: -5, normal: 0, high: 6, exceptional: 12 }, max_observation_age_hours: 48, max_inventory_age_hours: 48, max_pickup_snapshot_age_hours: 36,
    minimum_sources: 1, minimum_weight_coverage_pct: 30, compset_los: 1, compset_pos: 1, minimum_compset_hotels: 3, compset_gap_scale_pct: 20,
    compset_room_type: "s", compset_rate_plan: "b", compset_channel: "c",
  }, { floor: 60, ceiling: 400, maxChangePct: w.maxChange });
  if (!cfg.ok) throw new Error(cfg.error);
  const rate = (at: string, amount: number) => ({ room_type_id: "rt", stay_date: NIGHT, snapshot_at: at, rate_amount: amount, availability_status: "available", source_status: "imported" });
  const input: EngineInput = {
    asOf: ASOF, dates: [NIGHT], currency: "EUR", hotelRoomCount: w.rooms, roomTypes: [{ id: "rt", code: "STD", name: "Standard", rooms_count: w.rooms }],
    ratePlan: { id: "bar", code: "BAR", name: "BAR" }, rateObservations: [...(w.yesterday ? [rate("2026-03-09T06:00:00Z", w.yesterday)] : []), rate("2026-03-10T06:00:00Z", w.current)],
    inventorySnapshots: [], reservationSnapshots: [{ room_type_id: "rt", stay_date: NIGHT, snapshot_at: "2026-03-10T06:00:00Z", source_status: "imported", rooms_otb: w.booked }],
    competitorRates: [-5, 0, 5].map((d, i) => ({ stay_date: NIGHT, competitor_id: `c${i}`, rate_amount: w.median + d, observed_at: "2026-03-10T05:00:00Z", source_status: "imported" })),
    marketObservations: [], eventImpacts: [], allowedSourceStatuses: ["imported"],
  };
  const u = Math.max(w.booked, w.demand);
  const plan: StrategyPlan | null = s && {
    resolve: () => s, elasticity: DEFAULT_ELASTICITY, economics: econ,
    demandByDate: new Map([[NIGHT, { capacity: w.rooms, booked: w.booked, unconstrained: u, p10: Math.min(w.rooms, u * 0.8), p50: Math.min(w.rooms, u), p90: Math.min(w.rooms, u * 1.2) }]]),
  };
  return generateRoomTypeRecommendations(input, cfg.config, plan)[0];
}
const reco = (c: ReturnType<typeof run>) => c.status === "recommendation" ? c as CellRecommendation : null;

test("sans stratégie : résultat et version inchangés", () => {
  const r = rng(1);
  for (let i = 0; i < 100; i++) {
    const w = world(r), a = run(w, null), b = reco(a);
    if (b) { assert.equal(b.evidence.engineVersion, ENGINE_VERSION); assert.equal(b.evidence.strategy, undefined); assert.ok(!b.explanation.includes("Stratégie")); }
  }
});

test("propriété : équilibré donne exactement les prix du moteur, sous une autre version", () => {
  const r = rng(2);
  for (let i = 0; i < 200; i++) {
    const w = world(r), a = reco(run(w, null)), b = reco(run(w, strategy("balanced")));
    assert.equal(b?.decision.suggestedBar, a?.decision.suggestedBar);
    if (b) assert.equal(b.evidence.engineVersion, STRATEGY_ENGINE_VERSION);
  }
});

test("propriété : bornes de l'hôtel et de la stratégie respectées après arrondi, déterminisme", () => {
  const r = rng(3); let moved = 0;
  for (let i = 0; i < 1500; i++) {
    const w = world(r), kind = pick(r, [...STRATEGY_KINDS]);
    const over: Partial<StrategyParams> = { rounding: pick(r, ["cent", "euro", "five"]), ...(r() < 0.4 ? { floor: Math.round(between(r, 62, 150)), ceiling: Math.round(between(r, 200, 380)) } : {}), ...(r() < 0.3 ? { maxChangePct: 4 } : {}) };
    const s = strategy(kind, over), cell = run(w, s), c = reco(cell);
    assert.deepEqual(cell, run(w, s));
    if (!c) { assert.equal(cell.status === "skipped" && cell.reason, "current_rate_outside_strategy_bounds"); continue; }
    const p = c.decision.suggestedBar, max = Math.min(w.maxChange, s.params.maxChangePct ?? 100);
    assert.ok(p >= Math.max(60, s.params.floor ?? 0) - 1e-9 && p <= Math.min(400, s.params.ceiling ?? 1e9) + 1e-9, `${p}`);
    assert.ok(Math.abs(p - w.current) <= w.current * max / 100 + 0.0051, `${w.current} -> ${p} (max ${max} %)`);
    if (w.yesterday && Math.abs(p - w.yesterday) > Math.abs(w.current - w.yesterday)) assert.ok(Math.abs(p - w.yesterday) <= w.yesterday * max / 100 + 0.0051, "cumul 24 h");
    if (p !== w.current) moved++;
  }
  assert.ok(moved > 300, `trop peu de mouvements testés : ${moved}`);
});

test("propriété : prudent jamais plus agressif que dynamique, équilibré entre les deux", () => {
  const r = rng(4);
  for (let i = 0; i < 1000; i++) {
    const w = world(r), rounding = pick(r, ["cent", "euro", "five"] as const);
    const d = (k: StrategyKind) => reco(run(w, strategy(k, { rounding })))?.decision.deltaAmount;
    const [p, b, x] = [d("prudent"), d("balanced"), d("dynamic")];
    if (p === undefined || b === undefined || x === undefined) { assert.ok(p === b && b === x); continue; }
    assert.ok(Math.abs(p) <= Math.abs(b) + 1e-9 && Math.abs(b) <= Math.abs(x) + 1e-9, `${JSON.stringify(w)} ${p} ${b} ${x}`);
    assert.ok(p * x >= 0);
  }
});

// Seule exception, voulue : au passage de MIN_RESIDUAL_DEMAND, l'objectif commence ou cesse d'être évalué.
test("propriété : plus de demande prévue ou de carnet ne baisse jamais le prix", () => {
  const r = rng(5), evaluated = (c: { evidence: unknown }) => (c.evidence as { strategy?: { choice?: { evaluated: boolean } } }).strategy?.choice?.evaluated;
  let compared = 0;
  for (let i = 0; i < 800; i++) {
    const w = { ...world(r), yesterday: null }, kind = pick(r, [...STRATEGY_KINDS]), s = strategy(kind);
    const more = { ...w, demand: w.demand + between(r, 0, w.rooms * 0.6) };
    const a = reco(run(w, s)), b = reco(run(more, s));
    if (a && b && evaluated(a) === evaluated(b) && ++compared) assert.ok(b.decision.suggestedBar >= a.decision.suggestedBar - 1e-9, `${kind} ${JSON.stringify(w)} ${a.decision.suggestedBar} -> ${b.decision.suggestedBar}`);
    const u = Math.max(w.demand, w.rooms), fuller = { ...w, demand: u, booked: Math.min(w.rooms, w.booked + 3) };
    const c = reco(run({ ...w, demand: u }, s)), e = reco(run(fuller, s));
    if (c && e && kind !== "occupancy" && !(e.roomsRemaining === 0)) assert.ok(e.decision.score! >= c.decision.score!);
  }
  assert.ok(compared > 400, `${compared} comparaisons`);
});

test("demande restante quasi nulle : aucun objectif ne s'écarte du moteur", () => {
  for (const objective of ["occupancy", "revpar"] as const) assert.equal(choose(objective, impact({ residualDemand: { low: 0, central: 0.2, high: 1 } })).price, 100);
});

test("un maintien imposé par les données n'est jamais déplacé par un objectif", () => {
  const w: World = { rooms: 20, booked: 25, current: 120, demand: 40, yesterday: null, median: 150, maxChange: 15 };
  const c = reco(run(w, strategy("revpar")))!;
  assert.equal(c.decision.deltaAmount, 0);
  assert.match(c.explanation, /Objectif non appliqué/);
});

const impact = (over: Partial<ImpactContext> = {}): ImpactContext =>
  ({ currentRate: 100, roomsLeft: 10, residualDemand: { low: 6, central: 8, high: 10 }, elasticity: DEFAULT_ELASTICITY, economics: { commissionPct: 20, variableCostPerRoom: 30, ancillaryPerRoom: null }, ...over });
const choose = (kind: StrategyKind, i: ImpactContext | null, base = 100, over: Partial<StrategyParams> = {}, cutAllowed = true) =>
  chooseStrategyPrice({ current: 100, base, lower: 85, upper: 115, cutAllowed, params: params(kind, over), impact: i, currency: "EUR" });

test("objectifs : nuit saturée → hausse ; nuit creuse et élasticité supposée → pas de pari", () => {
  const full = impact({ residualDemand: { low: 20, central: 25, high: 30 } });
  assert.equal(choose("revpar", full).price, 110);
  assert.equal(choose("revpar", impact()).price, 100);
  assert.match(choose("revpar", impact()).explanation, /aucun ne fait mieux/);
  // La même nuit avec une élasticité MESURÉE forte autorise la baisse.
  const measured = { low: -1.8, central: -2, high: -2.2, basis: "measured" as const, source: "essai" };
  assert.ok(choose("revpar", impact({ elasticity: measured, residualDemand: { low: 3, central: 4, high: 5 } })).price < 100);
});
test("occupation : baisse jusqu'au remplissage, jamais sous le tarif minimal ni sous le marché", () => {
  assert.equal(choose("occupancy", impact({ residualDemand: { low: 1, central: 2, high: 3 } })).price, 90);
  assert.equal(choose("occupancy", impact({ residualDemand: { low: 1, central: 2, high: 3 } }), 100, {}, false).price, 100);
  assert.equal(choose("occupancy", impact(), 106).price >= 100, true);
});
test("revenu net : même prix que RevPAR quand la commission est un pourcentage uniforme", () => {
  const r = rng(6);
  for (let i = 0; i < 200; i++) { const c = impact({ residualDemand: { low: 5, central: between(r, 5, 30), high: 30 } }); assert.equal(choose("net_revenue", c).price, choose("revpar", c).price); }
});
test("rentabilité : jamais moins chère que le RevPAR ; indisponible sans coût variable", () => {
  const measured = { low: -1.8, central: -2, high: -2.2, basis: "measured" as const, source: "essai" };
  const c = impact({ elasticity: measured, residualDemand: { low: 3, central: 4, high: 5 }, economics: { commissionPct: 20, variableCostPerRoom: 45, ancillaryPerRoom: null } });
  assert.ok(choose("profit", c).price >= choose("revpar", c).price);
  const none = choose("profit", impact({ economics: { commissionPct: 20, variableCostPerRoom: null, ancillaryPerRoom: null } }), 104);
  assert.equal(none.price, 104); assert.equal(none.evaluated, false); assert.match(none.explanation, /non renseigné/);
});

test("impact : prix inchangé → zéro ; capacité jamais dépassée ; fourchette ordonnée", () => {
  const zero = estimateImpact(impact(), 100);
  assert.deepEqual(zero.delta.revenue, { low: 0, central: 0, high: 0 });
  const r = rng(7);
  for (let i = 0; i < 500; i++) {
    const c = impact({ roomsLeft: Math.round(between(r, 0, 40)), residualDemand: { low: 3, central: between(r, 3, 30), high: 40 } });
    const x = estimateImpact(c, between(r, 60, 180));
    assert.ok(x.proposed.rooms <= c.roomsLeft + 0.005);
    for (const k of ["rooms", "revenue", "netRevenue"] as const) assert.ok(x.delta[k]!.low <= x.delta[k]!.central + 0.011 && x.delta[k]!.central <= x.delta[k]!.high + 0.011);
  }
  // Calcul à la main : 8 × 1,1^-1,2 = 7,135 chambres à 110.
  const up = estimateImpact(impact(), 110);
  assert.ok(Math.abs(up.proposed.revenue - 8 * Math.pow(1.1, -1.2) * 110) < 0.01);
  assert.equal(estimateImpact(impact({ economics: { commissionPct: null, variableCostPerRoom: 5, ancillaryPerRoom: null } }), 110).delta.netRevenue, null);
});
test("répartition par typologie : la somme des parts redonne l'hôtel ; prévision absente → null", () => {
  const night = { capacity: 40, booked: 10, unconstrained: 34, p10: 28, p50: 34, p90: 40 };
  const parts = [[25, 20], [15, 10]].map(([n, left]) => residualForRoomType({ ...night, roomTypeRooms: n, roomTypeLeft: left })!);
  assert.ok(Math.abs(parts[0].residualDemand.central + parts[1].residualDemand.central - 24) < 1e-9);
  assert.equal(residualForRoomType({ ...night, unconstrained: null, roomTypeRooms: 25, roomTypeLeft: 20 }), null);
});

test("arrondi : reste dans les bornes même quand aucun multiple n'y tient", () => {
  assert.equal(roundWithin(101.6, 101, 103, "euro"), 102);
  assert.equal(roundWithin(104, 100, 103.7, "five"), 100);
  assert.equal(roundWithin(102, 101.2, 103.7, "five"), 102);
  assert.equal(roundWithin(103.72, 101.2, 103.7, "cent"), 103.7);
});

test("réglages : clé inconnue, hors bornes ou contradictoires refusés", () => {
  assert.equal(parseStrategyParams("prudent", { intensity: 9 }).ok, false);
  assert.equal(parseStrategyParams("prudent", { foo: 1 }).ok, false);
  assert.equal(parseStrategyParams("prudent", { objective: "profit" }).ok, false);
  assert.equal(parseStrategyParams("occupancy", {}).ok, false);
  assert.equal(parseStrategyParams("custom", { objective: "revpar", floor: 200, ceiling: 100 }).ok, false);
  const good = parseStrategyParams("custom", { objective: "occupancy", floor: 90 });
  assert.ok(good.ok && good.params.floor === 90 && good.params.robustness === "no_regret");
});

test("affectations : priorité, précision, durée, récence ; bissextile et jours de semaine", () => {
  const defs = ["a", "b", "c"].map((id) => ({ id, name: id, kind: "balanced", version: 1, params: params("balanced") }) as StrategyDefinition);
  const as = (id: string, strategyId: string, over: Partial<StrategyAssignment> = {}): StrategyAssignment =>
    ({ id, strategyId, roomTypeId: null, dateFrom: null, dateTo: null, weekdays: null, priority: 0, createdAt: "2026-01-01", ...over });
  const all = as("1", "a"), feb = as("2", "b", { dateFrom: "2028-02-28", dateTo: "2028-03-01" }), sun = as("3", "c", { weekdays: [0] });
  const who = (list: StrategyAssignment[], d: string, rt = "x") => resolveStrategy(list, defs, d, rt)?.id ?? null;
  assert.equal(who([all, feb], "2028-02-29"), "b");
  assert.equal(who([all, feb], "2028-03-02"), "a");
  assert.equal(who([all, sun], "2026-03-01"), "c"); // dimanche
  assert.equal(who([all, sun], "2026-03-02"), "a");
  assert.equal(who([feb, { ...sun, priority: 5 }], "2028-02-29"), "b"); // mardi
  assert.equal(who([{ ...all, priority: 9 }, feb], "2028-02-29"), "a");
  assert.equal(who([feb, as("4", "c", { dateFrom: "2028-02-29", dateTo: "2028-02-29" })], "2028-02-29"), "c");
  assert.equal(who([as("5", "c", { roomTypeId: "y" })], "2028-02-29"), null);
  assert.deepEqual(ambiguousOverlaps([all, as("6", "b")]), [["1", "6"]]);
  assert.deepEqual(ambiguousOverlaps([all, feb]), []);
  // L'ordre de lecture ne change rien.
  assert.equal(resolveStrategy([all, as("6", "b")], defs, "2026-03-02", "x")?.id, resolveStrategy([as("6", "b"), all], defs, "2026-03-02", "x")?.id);
});
