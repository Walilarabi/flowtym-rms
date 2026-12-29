import assert from "node:assert/strict";
import test from "node:test";
import {
  budgetByMonth, daysInMonth, decomposeVariance, generateBudget, landMonth, monthEnd, monthsBetween, scenarioTotals, shiftMonth, shockedNight, sumLandings, sumVariances,
  totalDeviation, validateBudgetLines, type LandingNight,
} from "../../supabase/functions/revenue-api/_shared/budgetForecast.ts";

const past = (date: string, rooms: number | null, revenue: number | null): LandingNight => ({ date, past: true, capacity: 10, rooms, revenue, p10: null, p50: null, p90: null, forecastRevenue: null, forecastAdr: null, sameLeadRooms: null, sameLeadRevenue: null });
const future = (date: string, o: Partial<LandingNight> = {}): LandingNight => ({ date, past: false, capacity: 10, rooms: 2, revenue: 200, p10: 4, p50: 6, p90: 9, forecastRevenue: 600, forecastAdr: 100, sameLeadRooms: 3, sameLeadRevenue: 270, ...o });
const dates = (month: string) => Array.from({ length: daysInMonth(month) }, (_, i) => `${month.slice(0, 7)}-${String(i + 1).padStart(2, "0")}`);
/** Février 2027 : 14 nuits réalisées (5 ch., 450 €) puis 14 nuits futures. */
const february = () => dates("2027-02-01").map((d, i) => i < 14 ? past(d, 5, 450) : future(d));

test("calendrier : année bissextile, bornes de mois et d'exercice", () => {
  assert.equal(daysInMonth("2028-02-01"), 29);
  assert.equal(daysInMonth("2027-02-01"), 28);
  assert.equal(daysInMonth("2100-02-01"), 28);
  assert.equal(monthEnd("2028-02-01"), "2028-02-29");
  assert.equal(shiftMonth("2028-01-01", -1), "2027-12-01");
  assert.equal(monthsBetween("2026-12-01", 12)[11], "2027-11-01");
});

test("budget généré : 29 février, croissance, capacité, base inconnue", () => {
  // Base 280 nuitées sur 28 jours à 100 € → 290 sur 29 jours ; +10 % → 319 ; ADR +5 % → 105.
  const base = new Map([["2028-02-01", { rooms: 280, revenue: 28_000, basis: "réalisé", days: 28 }], ["2028-03-01", { rooms: 310, revenue: 31_000, basis: "réalisé", days: 31 }]]);
  const g = generateBudget(2028, base, { roomsPct: 10, adrPct: 5 }, 11);
  assert.deepEqual(g[1], { month: "2028-02-01", rooms: 319, revenue: 33_495, capped: false, basis: "réalisé" });
  const capped = generateBudget(2028, base, { roomsPct: 50, adrPct: 0 }, 11)[2];
  assert.equal(capped.rooms, 341); // 11 × 31
  assert.equal(capped.capped, true);
  assert.equal(g[0].rooms, null);
  assert.equal(g.length, 12);
  assert.equal(generateBudget(2028, new Map([["2028-01-01", { rooms: 0, revenue: 0, basis: "fermé", days: 31 }]]), { roomsPct: 0, adrPct: 0 }, 11)[0].revenue, 0);
});

test("budget : validation et somme des segments", () => {
  const l = (o = {}) => ({ month: "2027-02-01", segment: "total", rooms_sold: 280, room_revenue: 28_000, ...o });
  assert.deepEqual(validateBudgetLines([l()], 2027, false, 10), []);
  assert.match(validateBudgetLines([l({ rooms_sold: 281 })], 2027, false, 10)[0], /capacité \(280\)/);
  assert.deepEqual(validateBudgetLines([l({ month: "2028-02-01", rooms_sold: 290 })], 2028, false, 10), []);
  assert.equal(validateBudgetLines([l(), l()], 2027, false, 10).length, 1);
  assert.equal(validateBudgetLines([l({ rooms_sold: 0 })], 2027, false, 10).length, 1);
  assert.equal(validateBudgetLines([l({ month: "2026-02-01" })], 2027, false, 10).length, 1);
  assert.equal(validateBudgetLines([l({ segment: "=HYPERLINK(1)" })], 2027, true, 10).length, 1);
  assert.equal(validateBudgetLines([l()], 2027, true, 10).length, 1);
  assert.deepEqual(budgetByMonth([l({ segment: "Loisir", rooms_sold: 100, room_revenue: 9_000.1 }), l({ segment: "Affaires", rooms_sold: 50, room_revenue: 6_000.2 })]).get("2027-02-01"), { rooms: 150, revenue: 15_000.3 });
});

test("atterrissage : réalisé + carnet + à venir = total", () => {
  const l = landMonth("2027-02-01", february());
  assert.deepEqual(l.realised, { rooms: 70, revenue: 6300 });
  assert.deepEqual(l.onTheBooks, { rooms: 28, revenue: 2800 });
  assert.deepEqual(l.toCome, { rooms: 56, revenue: 5600 });
  assert.equal(l.landing.rooms, 154);
  assert.equal(l.landing.revenue, 14_700);
  assert.ok(Math.abs(l.landing.occupancyPct! - 55) < 1e-9); // 154 / 280
  assert.equal(l.landing.revpar, 52.5);
  assert.equal(l.complete, true);
  assert.deepEqual(l.pace, { nights: 14, futureNights: 14, rooms: 28, revenue: 2800, lastYearRooms: 42, lastYearRevenue: 3780 });
});

test("atterrissage : une nuit inconnue rend le mois incomplet, jamais nul", () => {
  const nights = february(); nights[3] = past("2027-02-04", null, null); nights[20] = future("2027-02-21", { p50: null, forecastRevenue: null });
  const l = landMonth("2027-02-01", nights);
  assert.equal(l.complete, false);
  assert.equal(l.knownNights, 26);
  assert.equal(l.landing.occupancyPct, null);
  assert.equal(l.missing.length, 2);
  const empty = landMonth("2027-02-01", []);
  assert.equal(empty.landing.revenue, null);
  assert.equal(sumLandings([l, landMonth("2027-02-01", february())]).complete, false);
  assert.equal(sumLandings([empty]).landing.revenue, null);
});

test("écarts : volume + prix = total, occupation + capacité = volume", () => {
  // 90 nuitées à 110 contre 100 à 100 : volume −1 000, prix +900.
  const v = decomposeVariance({ rooms: 90, revenue: 9900, capacity: 150 }, { rooms: 100, revenue: 10_000, capacity: 200 });
  assert.equal(v.revenue, -100);
  assert.equal(v.volumeEffect, -1000);
  assert.equal(v.priceEffect, 900);
  assert.equal(v.capacityEffect, -2500); // 50 ch. de moins × 50 % × 100
  assert.equal(v.occupancyEffect, 1500);
  assert.equal(v.occupancyPoints, 10);
  for (let i = 1; i < 200; i++) {
    const a = { rooms: i * 7 % 53, revenue: Math.round(i * 1234.567) / 100 }, b = { rooms: i * 11 % 47, revenue: Math.round(i * 987.654) / 100 };
    const x = decomposeVariance(a, b);
    assert.ok(Math.abs(x.volumeEffect + x.priceEffect - x.revenue) < 0.006, `${i}`);
  }
});

test("écarts : dénominateurs nuls", () => {
  assert.deepEqual([decomposeVariance({ rooms: 10, revenue: 1000 }, { rooms: 0, revenue: 0 })].map((v) => [v.volumeEffect, v.priceEffect, v.revenuePct, v.adrPct])[0], [1000, 0, null, null]);
  assert.deepEqual([decomposeVariance({ rooms: 0, revenue: 0 }, { rooms: 10, revenue: 1000 })].map((v) => [v.volumeEffect, v.priceEffect])[0], [-1000, 0]);
  const zero = decomposeVariance({ rooms: 0, revenue: 0, capacity: 0 }, { rooms: 0, revenue: 0, capacity: 0 });
  assert.equal(zero.revenue, 0);
  assert.equal(zero.occupancyPoints, null);
});

test("écart annuel : somme des mois, total exact", () => {
  const pairs = [[{ rooms: 90, revenue: 9900 }, { rooms: 100, revenue: 10_000 }], [{ rooms: 50, revenue: 10_000 }, { rooms: 40, revenue: 8400 }]] as const;
  const t = sumVariances(pairs.map(([a, b]) => decomposeVariance(a, b)), { rooms: 140, revenue: 19_900 }, { rooms: 140, revenue: 18_400 });
  assert.equal(t.volumeEffect, 1100); // −1 000 + 10 × 210
  assert.equal(t.priceEffect, 400);
  assert.equal(t.volumeEffect + t.priceEffect, t.revenue);
});

test("scénarios : le P10 d'un total n'est pas la somme des P10", () => {
  assert.equal(totalDeviation(14 * 2, 14 * 4, 1), 28); // corrélation 1 = somme des écarts
  assert.ok(Math.abs(totalDeviation(28, 56, 0) - Math.sqrt(56)) < 1e-9); // nuits indépendantes
  assert.ok(Math.abs(totalDeviation(28, 56, 0.5) - Math.sqrt(28 + 392)) < 1e-9);
  const l = landMonth("2027-02-01", february());
  const s = scenarioTotals(l.landing, l.spread, 1);
  assert.equal(s.pessimistic.rooms, 154 - 28);
  assert.equal(s.optimistic.rooms, 154 + 42);
  assert.equal(s.pessimistic.revenue, 14_700 - 2800);
  const half = scenarioTotals(l.landing, l.spread, 0.5);
  assert.ok(half.pessimistic.rooms > s.pessimistic.rooms && half.pessimistic.rooms < 154);
});

test("scénario personnalisé : plancher au carnet, plafond à la capacité, prix sur les seules chambres à vendre", () => {
  const shock = (occupancyPoints: number, adrPct: number) => ({ occupancyPoints, adrPct, from: "2027-02-01", to: "2027-02-28" });
  assert.deepEqual(shockedNight(future("2027-02-20"), null), { rooms: 6, revenue: 600 });
  // +10 points sur 10 chambres = +1 ; 4 + 1 chambres à vendre à +10 € : 600 + 100 + 50.
  const up = shockedNight(future("2027-02-20"), shock(10, 10));
  assert.equal(up.rooms, 7);
  assert.equal(Math.round(up.revenue as number), 750);
  assert.deepEqual(shockedNight(future("2027-02-20"), shock(-50, 0)), { rooms: 2, revenue: 200 });
  assert.equal(shockedNight(future("2027-02-20"), shock(50, 0)).rooms, 10);
  assert.equal(shockedNight(future("2027-03-01"), shock(50, 0)).rooms, 6);
  assert.equal(landMonth("2027-02-01", february(), shock(10, 0)).custom.rooms, 168);
});
