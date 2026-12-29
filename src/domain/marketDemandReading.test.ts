import test from "node:test";
import assert from "node:assert/strict";
import { generateRoomTypeRecommendations, parsePricingConfig, readMarketDemand, type CellRecommendation } from "../../supabase/functions/revenue-api/_shared/pricingEngine.ts";

const AS_OF = "2027-01-05T08:00:00Z", OBS = "2027-01-05T06:00:00Z";
const day = (i: number) => new Date(Date.UTC(2027, 0, 10 + i)).toISOString().slice(0, 10);
const NIGHTS = Array.from({ length: 29 }, (_, i) => day(i)), NIGHT = day(14);
const src = { source_status: "imported" };

function run(index: (i: number) => number | null, median: number, over: Record<string, unknown> = {}, nights = NIGHTS): CellRecommendation {
  const parsed = parsePricingConfig({
    base_rate_plan_code: "BAR", weights: { occupancy: 35, pickup: 0, event: 0, compset: 40, market_demand: 25 },
    thresholds: { normal: 45, high: 62, exceptional: 82 }, rate_adjustments_pct: { low: -5, normal: 0, high: 6, exceptional: 12 },
    minimum_sources: 2, minimum_weight_coverage_pct: 50, max_observation_age_hours: 48, max_inventory_age_hours: 48, max_pickup_snapshot_age_hours: 48,
    compset_los: 1, compset_pos: 2, compset_room_type: "x", compset_rate_plan: "x", compset_channel: "x", minimum_compset_hotels: 3, compset_gap_scale_pct: 20,
    market_demand_source_channel: "x", market_demand_los: 1, market_demand_guests: 2,
    occupancy_pace_curve: [{ lead_days: 0, expected_occupancy_pct: 60 }, { lead_days: 90, expected_occupancy_pct: 30 }], ...over,
  }, { floor: 50, ceiling: 500, maxChangePct: 15 });
  assert.ok(parsed.ok, parsed.ok ? "" : parsed.error);
  const cells = generateRoomTypeRecommendations({
    asOf: AS_OF, dates: [NIGHT], currency: "EUR", hotelRoomCount: 40, roomTypes: [{ id: "a", code: "A", name: "A", rooms_count: 40 }], ratePlan: { id: "p", code: "BAR", name: "BAR" },
    rateObservations: [{ room_type_id: "a", stay_date: NIGHT, snapshot_at: OBS, rate_amount: 200, availability_status: "available", ...src }],
    inventorySnapshots: [], reservationSnapshots: [{ room_type_id: "a", stay_date: NIGHT, snapshot_at: OBS, rooms_otb: 4, source_system: "pms", ...src }],
    competitorRates: ["1", "2", "3"].map((id) => ({ stay_date: NIGHT, competitor_id: id, rate_amount: median, observed_at: OBS, ...src })),
    marketObservations: nights.flatMap((d, i) => { const v = index(i); return v === null ? [] : [{ stay_date: d, observed_at: OBS, demand_index: v, ...src }]; }),
    eventImpacts: [], allowedSourceStatuses: ["imported"],
  }, parsed.config);
  assert.equal(cells[0].status, "recommendation");
  return cells[0] as CellRecommendation;
}

test("indice égal à celui des nuits voisines : signal neutre, même si l'indice est bas", () => {
  const c = run(() => 27, 210);
  assert.equal(c.signals.market_demand.value, 50);
  assert.equal(c.signals.market_demand.detail.reference, 27);
  assert.equal(run(() => 27, 210, { market_demand_reading: "absolute" }).signals.market_demand.value, 27);
});

test("une nuit plus demandée que ses voisines ressort, une nuit creuse aussi", () => {
  assert.ok((run((i) => (i === 14 ? 56 : 27), 210).signals.market_demand.value ?? 0) > 60);
  assert.ok((run((i) => (i === 14 ? 12 : 27), 210).signals.market_demand.value ?? 100) < 30);
});

test("trop peu de nuits voisines : lecture brute, déclarée", () => {
  const c = run(() => 27, 210, {}, [NIGHT, day(13), day(15)]);
  assert.equal(c.signals.market_demand.value, 27);
  assert.equal(c.signals.market_demand.detail.mode, "absolute");
});

test("lecture bornée et croissante, sans division par zéro", () => {
  const n = Array(12).fill(27);
  let last = -1;
  for (let i = 0; i <= 100; i++) { const { value } = readMarketDemand(i, n); assert.ok(value >= last && value >= 0 && value <= 100); last = value; }
  assert.deepEqual(readMarketDemand(5, Array(12).fill(0)), { value: 5, reference: null });
});

test("déjà sous la médiane : jamais de baisse, même demande très faible ; au-dessus : baisse possible", () => {
  const low = (i: number) => (i === 14 ? 2 : 27);
  const held = run(low, 204);
  assert.equal(held.decision.deltaAmount, 0);
  assert.equal(held.decision.strategyCode, "HOLD_CUT_ALREADY_BELOW_MARKET");
  assert.ok(run(low, 190).decision.deltaAmount < 0);
  assert.ok(run(low, 204, { allow_cut_below_compset_median: true }).decision.deltaAmount < 0);
});
