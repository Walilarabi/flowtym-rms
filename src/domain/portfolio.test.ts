import assert from "node:assert/strict";
import test from "node:test";
import { consolidate, findRate, type FxRate, type HotelSummary } from "../../supabase/functions/revenue-api/_shared/portfolio.ts";
import { mapBounded } from "../../supabase/functions/revenue-api/_modules/portfolio.ts";

const c = (rooms: number | null, revenue: number | null, capacity: number | null) => ({ rooms, revenue, capacity });
const hotel = (o: Partial<HotelSummary>): HotelSummary => ({ hotelId: o.name ?? "a", name: "A", currency: "EUR", roomCount: 10, current: c(50, 5000, 100), landing: c(80, 8000, 100), lastYear: c(70, 6400, 100), budget: c(80, 10_000, 100), pickup7: 5, pickupRevenue7: 500, freshness: { reservationsAsOf: null, historyAsOf: null }, alerts: [], ...o });
const rate = (o: Partial<FxRate>): FxRate => ({ base_currency: "CHF", quote_currency: "EUR", rate: 1.05, rate_date: "2026-12-01", source: "BCE", ...o });

test("consolidation : sommes puis ratios, jamais une moyenne de moyennes", () => {
  // A : 80/100 à 100 € ; B : 300/900 à 200 €. Moyenne des ADR = 150 (faux) ; ADR consolidé = 68 000 / 380.
  const r = consolidate([hotel({}), hotel({ name: "B", landing: c(300, 60_000, 900), budget: c(null, null, null), lastYear: c(null, null, null), pickup7: null })], "EUR", [], "2026-12-29");
  assert.equal(r.status, "consolidated");
  const l = r.total!.blocks.landing.value!;
  assert.equal(l.adr, 68_000 / 380);
  assert.equal(l.occupancyPct, 38);
  assert.equal(l.revpar, 68);
  // Écart au budget sur les seuls hôtels qui en ont un : 8 000 contre 10 000.
  assert.deepEqual(r.total!.landingVsBudgetPct, { value: -20, hotels: 1 });
  assert.deepEqual(r.total!.landingVsLastYearPct, { value: 25, hotels: 1 });
  assert.deepEqual(r.total!.blocks.budget.excluded, ["B"]);
  assert.equal(r.total!.pickup7, 5);
});

test("devises : refus sans taux, conversion directe ou inversée, dernier taux applicable", () => {
  const hotels = [hotel({}), hotel({ name: "Z", currency: "CHF", landing: c(80, 1000, 100) })];
  const refused = consolidate(hotels, "EUR", [], "2026-12-29");
  assert.equal(refused.status, "per_currency");
  assert.equal(refused.total, null);
  assert.deepEqual(refused.missing, ["CHF"]);
  assert.deepEqual(refused.byCurrency.map((b) => [b.currency, b.blocks.landing.value!.revenue]), [["CHF", 1000], ["EUR", 8000]]);
  const done = consolidate(hotels, "EUR", [rate({}), rate({ rate: 1.1, rate_date: "2026-12-20" }), rate({ rate: 9, rate_date: "2027-01-05" })], "2026-12-29");
  assert.equal(done.total!.blocks.landing.value!.revenue, 9100);
  assert.deepEqual(done.total!.ratesUsed.map((u) => [u.currency, u.rate, u.rateDate]), [["CHF", 1.1, "2026-12-20"]]);
  assert.equal(findRate([rate({ rate: 2 })], "EUR", "CHF", "2026-12-29")!.rate, 0.5);
  assert.equal(findRate([rate({}), rate({ base_currency: "EUR", quote_currency: "USD" })], "CHF", "USD", "2026-12-29"), null);
  assert.equal(findRate([rate({}), rate({ rate: 1.2, created_at: "2026-12-02" })], "CHF", "EUR", "2026-12-29")!.rate, 1.2);
});

test("aucun hôtel, capacité nulle", () => {
  assert.equal(consolidate([], "EUR", [], "2026-12-29").total!.blocks.landing.value, null);
  const z = consolidate([hotel({ landing: c(0, 0, 0) })], "EUR", [], "2026-12-29").total!.blocks.landing.value!;
  assert.deepEqual([z.occupancyPct, z.adr, z.revpar], [null, null, null]);
});

test("lecture bornée : jamais plus de deux hôtels à la fois, ordre conservé", async () => {
  let live = 0, peak = 0;
  const out = await mapBounded([5, 1, 4, 2, 3], 2, async (n) => { live++; peak = Math.max(peak, live); await new Promise((r) => setTimeout(r, n)); live--; return n * 10; });
  assert.deepEqual(out, [50, 10, 40, 20, 30]);
  assert.equal(peak, 2);
});
