import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { landMonth, performance, type LandingNight } from "../../supabase/functions/revenue-api/_shared/budgetForecast.ts";
import { compareBudget, compareNights, landPeriod, pickupOf, positionOf, resolvePeriod, sumKnown, wholeMonths, type CommandNight } from "../../supabase/functions/revenue-api/_shared/commandCenter.ts";
import { KPIS } from "../../supabase/functions/revenue-api/_shared/commandCenterKpis.ts";
import { shiftDate } from "../../supabase/functions/revenue-api/_shared/demandForecast.ts";

const near = (a: number | null, b: number, e = 1e-9) => { assert.notEqual(a, null); assert.ok(Math.abs((a as number) - b) <= e, `${a} ≠ ${b}`); };
const night = (date: string, o: Partial<CommandNight> = {}): CommandNight => ({
  date, past: false, capacity: 10, rooms: 4, revenue: 400, p10: 5, p50: 7, p90: 9, forecastRevenue: 770, forecastAdr: 110, sameLeadRooms: 3, sameLeadRevenue: 270,
  expectedRooms: 4, pickup1: 0, pickup7: 1, pickup30: null, lastYear: { date: shiftDate(date, -364), rooms: 6, revenue: 540, capacity: 10 }, ...o,
});
const range = (from: string, n: number, o: Partial<CommandNight> = {}) => Array.from({ length: n }, (_, i) => night(shiftDate(from, i), o));

test("horizons : jours glissants depuis aujourd'hui, périodes civiles entières", () => {
  const at = (h: string, today = "2026-12-29") => { const r = resolvePeriod(h, today); assert.ok(r.ok); return [r.value.from, r.value.to, r.value.nights]; };
  assert.deepEqual(at("today"), ["2026-12-29", "2026-12-29", 1]);
  assert.deepEqual(at("tomorrow"), ["2026-12-30", "2026-12-30", 1]);
  assert.deepEqual(at("d7"), ["2026-12-29", "2027-01-04", 7]);
  assert.deepEqual(at("d30"), ["2026-12-29", "2027-01-27", 30]);
  assert.deepEqual(at("month", "2028-02-10"), ["2028-02-01", "2028-02-29", 29]);
  assert.deepEqual(at("quarter"), ["2026-10-01", "2026-12-31", 92]);
  assert.deepEqual(at("quarter", "2026-01-01"), ["2026-01-01", "2026-03-31", 90]);
  assert.deepEqual(at("year", "2028-06-01"), ["2028-01-01", "2028-12-31", 366]);
});
test("horizon personnalisé : dates vérifiées, bornes de durée et de prévision", () => {
  const custom = (from?: string, to?: string) => resolvePeriod("custom", "2026-12-29", from, to);
  assert.equal(custom("2026-12-01", "2026-12-10").ok, true);
  for (const [a, b] of [[undefined, undefined], ["2026-02-30", "2026-03-01"], ["2026-12-10", "2026-12-01"], ["2026-01-01", "2027-01-02"], ["2027-12-01", "2027-12-31"]]) assert.equal(custom(a, b).ok, false, `${a} ${b}`);
  assert.equal(resolvePeriod("d45", "2026-12-29").ok, false);
});

test("position : l'ADR d'une période est pondéré, jamais moyenné", () => {
  const p = positionOf([night("2027-01-01", { capacity: 50, rooms: 40, revenue: 8000 }), night("2027-01-02", { capacity: 50, rooms: 5, revenue: 500 })]);
  near(p.adr, 8500 / 45); near(p.occupancyPct, 45); near(p.revpar, 85); assert.equal(p.remaining, 55);
});
test("position : une nuit inconnue rend le total inconnu, pas minoré", () => {
  const p = positionOf([night("2027-01-01"), night("2027-01-02", { rooms: null, revenue: null })]);
  assert.deepEqual([p.rooms, p.revenue, p.occupancyPct, p.adr, p.revpar, p.remaining, p.unknownNights], [null, null, null, null, null, null, 1]);
  const noPrice = positionOf([night("2027-01-01"), night("2027-01-02", { revenue: null })]);
  assert.equal(noPrice.rooms, 8); near(noPrice.occupancyPct, 40); assert.equal(noPrice.adr, null);
});
test("position : période vide, dénominateur nul, surcapacité", () => {
  assert.equal(positionOf([]).rooms, null); assert.equal(sumKnown([], () => 1), null);
  const closed = positionOf([night("2027-01-01", { capacity: 0, rooms: 0, revenue: 0 })]);
  assert.deepEqual([closed.occupancyPct, closed.adr, closed.revpar, closed.rooms], [null, null, null, 0]);
  const over = positionOf([night("2027-01-01", { rooms: 12 })]);
  assert.equal(over.occupancyPct, null); assert.equal(over.overCapacityNights, 1); assert.equal(over.remaining, 0);
});
test("chambres restantes et remontée : nuits à venir seulement", () => {
  const list = [night("2026-12-28", { past: true, rooms: 2, pickup7: null }), night("2026-12-29")];
  assert.equal(positionOf(list).remaining, 6); assert.equal(pickupOf(list, 7), 1); assert.equal(pickupOf(list, 30), null);
  assert.equal(pickupOf([night("2026-12-28", { past: true })], 7), null);
});

test("atterrissage : un mois entier donne exactement le résultat du module budget", () => {
  const nights = range("2027-02-01", 28).map((n, i) => i < 14 ? { ...n, past: true, rooms: 5, revenue: 450 } : n);
  const month = landMonth("2027-02-01", nights as LandingNight[]), p = landPeriod(nights);
  assert.deepEqual({ ...p.figures }, { ...month.landing });
  // 14 × 5 + 14 × 7 = 168 nuitées ; 14 × 450 + 14 × 770 = 17 080.
  assert.equal(p.figures.rooms, 168); assert.equal(p.figures.revenue, 17_080); near(p.figures.occupancyPct, 60);
  assert.equal(p.toCome.rooms, 42); assert.ok(p.low!.rooms! < 168 && p.high!.rooms! > 168);
});
test("atterrissage : horizon à cheval sur deux mois, nuit sans prévision", () => {
  const p = landPeriod(range("2026-12-29", 30));
  assert.equal(p.figures.rooms, 210); assert.equal(p.knownNights, 30);
  const partial = landPeriod([...range("2026-12-29", 5), night("2027-01-03", { p50: null, forecastRevenue: null })]);
  assert.equal(partial.figures.rooms, null); assert.equal(partial.low, null); assert.match(partial.missing[0], /1 nuit\(s\) à venir sans prévision/);
  assert.equal(landPeriod([]).figures.revenue, null);
});

test("comparaison : seules les nuits connues des deux côtés, retirées des deux", () => {
  const c = compareNights("pace", [night("2027-01-01"), night("2027-01-02", { rooms: 9, revenue: 5000, sameLeadRooms: null, sameLeadRevenue: null })]);
  assert.deepEqual([c.comparedNights, c.nights, c.current.rooms, c.reference.rooms, c.variation.rooms], [1, 2, 4, 3, 1]);
  near(c.variation.occupancyPoints, 10); near(c.variation.adrPct, (100 - 90) / 90 * 100); near(c.variation.revenuePct, 130 / 270 * 100);
});
test("comparaison : le final N-1 est comparé à l'atterrissage, jamais au carnet", () => {
  const c = compareNights("last_year", [night("2027-01-01"), night("2026-12-28", { past: true, rooms: 8, revenue: 800 })]);
  assert.equal(c.basis, "landing"); assert.equal(c.current.rooms, 15); assert.equal(c.reference.rooms, 12); assert.equal(c.current.revenue, 1570);
  assert.equal(compareNights("forecast", [night("2027-01-01")]).variation.rooms, -3);
});
test("comparaison : aucune paire, revenu N-1 absent, référence nulle", () => {
  const none = compareNights("pace", [night("2027-01-01", { sameLeadRooms: null })]);
  assert.equal(none.comparedNights, 0); assert.ok(none.reason); assert.equal(none.variation.rooms, null);
  const noRevenue = compareNights("pace", [night("2027-01-01", { sameLeadRevenue: null })]);
  assert.equal(noRevenue.variation.rooms, 1); assert.equal(noRevenue.variation.revenuePct, null); assert.equal(noRevenue.variation.adrPct, null);
  assert.equal(compareNights("pace", [night("2027-01-01", { sameLeadRooms: 0, sameLeadRevenue: 0 })]).variation.roomsPct, null);
});
test("budget : mois entiers seulement, jamais réparti par nuit", () => {
  assert.deepEqual(wholeMonths("2026-10-01", "2026-12-31"), ["2026-10-01", "2026-11-01", "2026-12-01"]);
  assert.equal(wholeMonths("2026-12-29", "2027-01-27"), null); assert.equal(wholeMonths("2026-12-01", "2026-12-30"), null);
  const nights = range("2027-02-01", 28), period = { from: "2027-02-01", to: "2027-02-28" };
  const c = compareBudget(nights, period, new Map([["2027-02-01", performance(200, 22_000, 280)]]));
  assert.equal(c.variation.rooms, -4); assert.equal(c.variation.revenue, 28 * 770 - 22_000); near(c.variation.occupancyPoints, 70 - 200 / 280 * 100);
  assert.match(compareBudget(nights, period, new Map()).reason!, /Aucun budget/);
  assert.match(compareBudget(nights.slice(1), { from: "2027-02-02", to: "2027-02-28" }, new Map()).reason!, /mensuel/);
  assert.match(compareBudget([...nights.slice(1), night("2027-02-01", { p50: null })], period, new Map([["2027-02-01", performance(200, 22_000, 280)]])).reason!, /incomplet/);
});

test("documentation : chaque indicateur affiché est défini dans docs/KPI_DEFINITIONS.md avec sa formule", () => {
  const doc = readFileSync(new URL("../../docs/KPI_DEFINITIONS.md", import.meta.url), "utf8");
  for (const [key, k] of Object.entries(KPIS)) { assert.ok(doc.includes(`### ${k.label}`), `${key} absent`); for (const part of [k.definition, k.formula, k.source, k.unavailable]) assert.ok(doc.includes(part), `${key} : texte différent (${part.slice(0, 40)})`); }
});
