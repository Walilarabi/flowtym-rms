import test from "node:test";
import assert from "node:assert/strict";
import {
  addDays, buildPublication, cellKey, copyOffsetDays, effectiveBounds, EMPTY_CELL, fillDerivedRates, findLock, revenueHypothesis, simulateChanges, weekdayOf,
  type CellState, type RateLock, type SimulationInput,
} from "../../supabase/functions/revenue-api/_shared/rateCalendar.ts";
import { applyRounding, currencyDecimals, expandDates, type RatePlanRule } from "./tariffRules";

const rule = (over: Partial<RatePlanRule> & { ratePlanId: string }): RatePlanRule => ({
  code: over.ratePlanId.toUpperCase(), name: over.ratePlanId, isActive: true, planNature: "independent", referenceRatePlanId: null, calculationMode: null,
  variationValue: null, roundingRule: "nearest_euro", floorAmount: null, ceilingAmount: null, relationActive: true, ...over,
});
const plan = (id: string, over = {}) => ({ id, code: id.toUpperCase(), name: id, roomTypeId: null, isActive: true, validFrom: null, validTo: null, ...over });
const cell = (rate: number | null, version: number | null = 1): CellState => ({ ...EMPTY_CELL, entryRate: rate, rate, source: "flowtym", version });
const lock = (over: Partial<RateLock> = {}): RateLock => ({ id: "l", roomTypeId: null, ratePlanId: null, stayFrom: "2027-03-01", stayTo: "2027-03-31", weekdays: [0, 1, 2, 3, 4, 5, 6], reason: "Salon", expiresOn: null, ...over });
const D = "2027-03-10";
const base = (over: Partial<SimulationInput> = {}): SimulationInput => ({
  today: "2027-01-01", decimals: 2,
  roomTypes: [{ id: "std", code: "STD", name: "Std", roomsCount: 30, isActive: true }, { id: "sup", code: "SUP", name: "Sup", roomsCount: 10, isActive: true }],
  plans: [plan("bar"), plan("nrf"), plan("bb")],
  rules: [rule({ ratePlanId: "bar", planNature: "reference" }), rule({ ratePlanId: "nrf", planNature: "derived", referenceRatePlanId: "bar", calculationMode: "percent_minus", variationValue: 10 }),
    rule({ ratePlanId: "bb", planNature: "derived", referenceRatePlanId: "nrf", calculationMode: "fixed_plus", variationValue: 15 })],
  differentials: [{ roomTypeId: "sup", referenceRoomTypeId: "std", mode: "percent_plus", value: 20, rounding: "nearest_euro" }],
  bounds: [], locks: [], cells: new Map([[cellKey("std", "bar", D), cell(100)], [cellKey("std", "nrf", D), cell(90)]]),
  targets: [{ roomTypeId: "std", stayDate: D }], ratePlanIds: ["bar"], operation: { type: "set", value: 150 }, restrictions: {}, rounding: "none", cascadePlans: true, cascadeCategories: false, ...over,
});
const find = (r: ReturnType<typeof simulateChanges>, room: string, p: string) => r.lines.find((l) => l.roomTypeId === room && l.ratePlanId === p);

test("propagation : plans dérivés puis typologies, chacune avec ses propres dérivés", () => {
  const r = simulateChanges(base({ cascadeCategories: true }));
  assert.deepEqual(r.lines.map((l) => [l.roomTypeId, l.ratePlanId, l.after.rate, l.kind]), [
    ["std", "bar", 150, "direct"], ["std", "nrf", 135, "derived_plan"], ["std", "bb", 150, "derived_plan"],
    ["sup", "bar", 180, "derived_category"], ["sup", "nrf", 162, "derived_plan"], ["sup", "bb", 177, "derived_plan"]]);
  assert.equal(r.changed, 6);
  assert.equal(find(r, "std", "bar")!.before.version, 1);
  assert.equal(find(r, "sup", "bar")!.before.version, null);
});

test("un verrou bloque la cellule et arrête la propagation de sa branche seulement", () => {
  const r = simulateChanges(base({ locks: [lock({ ratePlanId: "nrf" })] }));
  assert.equal(find(r, "std", "bar")!.blocked, null);
  assert.equal(find(r, "std", "nrf")!.blocked?.code, "LOCKED");
  assert.equal(find(r, "std", "bb"), undefined);
  assert.equal(simulateChanges(base({ locks: [lock()] })).changed, 0);
});

test("verrou : jours de semaine, expiration et portée", () => {
  assert.equal(weekdayOf("2027-03-13"), 6);
  const sat = [lock({ weekdays: [6], roomTypeId: "std" })];
  assert.ok(findLock(sat, "std", "bar", "2027-03-13", "2027-01-01"));
  assert.equal(findLock(sat, "std", "bar", "2027-03-12", "2027-01-01"), null);
  assert.equal(findLock(sat, "sup", "bar", "2027-03-13", "2027-01-01"), null);
  const temp = [lock({ expiresOn: "2027-02-01" })];
  assert.ok(findLock(temp, "std", "bar", D, "2027-02-01"));
  assert.equal(findLock(temp, "std", "bar", D, "2027-02-02"), null);
});

test("bornes : la plus stricte gagne, contrôlée après arrondi", () => {
  const bounds = [
    { id: "h", roomTypeId: null, stayFrom: null, stayTo: null, floor: 80, ceiling: 300, label: "Hôtel" },
    { id: "s", roomTypeId: "std", stayFrom: "2027-03-01", stayTo: "2027-03-31", floor: 120, ceiling: null, label: "Mars" }];
  assert.equal(effectiveBounds(bounds, "std", D).floor?.amount, 120);
  assert.equal(effectiveBounds(bounds, "sup", D).floor?.amount, 80);
  // 122 aux 5 € = 120 : accepté ; 117 = 115 : refusé ; 118 brut est sous le plancher mais arrondi à 120 : accepté.
  const set = (value: number) => simulateChanges(base({ bounds, rounding: "nearest_5", cascadePlans: false, operation: { type: "set", value } })).lines[0];
  assert.equal(set(122).after.rate, 120); assert.equal(set(122).blocked, null);
  assert.equal(set(118).after.rate, 120); assert.equal(set(118).blocked, null);
  assert.equal(set(117).blocked?.code, "BELOW_FLOOR");
  assert.equal(set(400).blocked?.code, "ABOVE_CEILING");
});

test("pourcentage : base inconnue ou nulle bloquée, jamais transformée en tarif", () => {
  const run = (c: CellState | null, value = 10) => simulateChanges(base({ cascadePlans: false, operation: { type: "delta_pct", value }, cells: new Map(c ? [[cellKey("std", "bar", D), c]] : []) })).lines[0];
  assert.equal(run(null).blocked?.code, "NO_BASE_RATE");
  assert.equal(run({ ...EMPTY_CELL, rate: 0, source: "pms" }).blocked?.code, "ZERO_BASE_RATE");
  assert.equal(run(cell(100)).after.rate, 110);
  assert.equal(run(cell(100), -100).blocked?.code, "NON_POSITIVE");
  // Base PMS sans saisie Flowtym : la variation part du tarif observé, la cellule est créée.
  const pms = run({ ...EMPTY_CELL, rate: 200, source: "pms" });
  assert.equal(pms.after.rate, 220); assert.equal(pms.before.version, null);
});

test("devise sans décimale (JPY) : aucun centime, ,99 ramené à l'unité", () => {
  assert.equal(currencyDecimals("JPY"), 0); assert.equal(currencyDecimals("EUR"), 2); assert.equal(currencyDecimals("KWD"), 2); assert.equal(currencyDecimals("??"), 2);
  assert.equal(applyRounding(12345.6, "none", 0), 12346);
  assert.equal(applyRounding(12345.6, "end_99", 0), 12346);
  assert.equal(applyRounding(12345.6, "end_99", 2), 12345.99);
  const r = simulateChanges(base({ decimals: 0, operation: { type: "set", value: 15555.5 } }));
  assert.ok(r.lines.every((l) => Number.isInteger(l.after.rate)));
});

test("restrictions seules : le tarif ne bouge pas et rien n'est propagé", () => {
  const r = simulateChanges(base({ operation: { type: "none" }, restrictions: { minStay: 3, cta: true } }));
  assert.equal(r.lines.length, 1);
  assert.deepEqual(r.lines[0].after, { rate: 100, minStay: 3, maxStay: null, cta: true, ctd: false, stop: false });
  assert.equal(simulateChanges(base({ operation: { type: "none" }, restrictions: { minStay: 5, maxStay: 2 } })).lines[0].blocked?.code, "STAY_CONFLICT");
  assert.equal(simulateChanges(base({ operation: { type: "none" }, restrictions: {} })).unchanged, 1);
});

test("nuit passée, plan hors validité, plan d'une autre typologie", () => {
  assert.equal(simulateChanges(base({ today: "2027-04-01" })).lines[0].blocked?.code, "PAST_NIGHT");
  const plans = [plan("bar", { validTo: "2027-02-28" }), plan("nrf"), plan("bb", { roomTypeId: "sup" })];
  assert.equal(simulateChanges(base({ plans })).lines[0].blocked?.code, "OUT_OF_VALIDITY");
  assert.equal(simulateChanges(base({ plans, ratePlanIds: ["bb"] })).lines.length, 0);
});

test("copie : même jour de semaine, année bissextile, source absente", () => {
  assert.equal(copyOffsetDays("2028-03-01", "2027-03-01", false), 366);
  const off = copyOffsetDays("2028-03-01", "2027-03-01", true);
  assert.equal(off, 364);
  assert.equal(weekdayOf(addDays("2028-03-04", -off)), 6);
  assert.equal(addDays("2028-02-28", 1), "2028-02-29"); assert.equal(addDays("2027-02-28", 1), "2027-03-01");
  const cells = new Map([[cellKey("std", "bar", addDays(D, -7)), { ...cell(200), minStay: 2 }]]);
  const op = { type: "copy" as const, offsetDays: 7, adjustPct: 5, includeRestrictions: true };
  const r = simulateChanges(base({ cells, cascadePlans: false, operation: op }));
  assert.equal(r.lines[0].after.rate, 210); assert.equal(r.lines[0].after.minStay, 2);
  assert.equal(simulateChanges(base({ cells: new Map(), operation: op })).lines[0].blocked?.code, "NO_SOURCE_RATE");
});

test("périodes : changements d'heure, 29 février et masque de jours", () => {
  // 28/03/2027 et 31/10/2027 : changements d'heure en France. Aucune date perdue ni doublée.
  assert.deepEqual(expandDates("2027-03-27", "2027-03-30"), ["2027-03-27", "2027-03-28", "2027-03-29", "2027-03-30"]);
  assert.equal(new Set(expandDates("2027-10-25", "2027-11-05")).size, 12);
  assert.equal(expandDates("2028-01-01", "2028-12-31").length, 366);
  assert.deepEqual(expandDates("2027-03-01", "2027-03-14", [5, 6]), ["2027-03-05", "2027-03-06", "2027-03-12", "2027-03-13"]);
  assert.deepEqual(expandDates("2027-03-02", "2027-03-01"), []);
});

test("recommandation : reprise telle quelle, bornée par les mêmes contrôles", () => {
  const items = new Map([[cellKey("std", "bar", D), { id: "r1", decision: "accept" as const, rate: 131.4 }]]);
  const r = simulateChanges(base({ operation: { type: "recommendation", items }, rounding: "nearest_euro" }));
  assert.equal(r.lines[0].after.rate, 131.4); assert.equal(r.lines[0].decision, "accept"); assert.equal(r.lines[0].origin, "recommendation");
  // Accepter une recommandation égale au tarif actuel reste une décision à enregistrer.
  const same = new Map([[cellKey("std", "bar", D), { id: "r1", decision: "accept" as const, rate: 100 }]]);
  assert.equal(simulateChanges(base({ operation: { type: "recommendation", items: same }, cascadePlans: false })).lines.length, 1);
});

test("hypothèse de revenu : demande restante × écart pondéré, ou motif d'absence", () => {
  const sim = simulateChanges(base());
  const rooms = base().roomTypes;
  assert.deepEqual(revenueHypothesis(sim.lines, "bar", rooms, new Map([[D, { p50: 30, booked: 10 }]])), { amount: 750, nights: 1, nightsWithoutForecast: 0 });
  assert.equal(revenueHypothesis(sim.lines, "bar", rooms, new Map()).amount, null);
  assert.equal(revenueHypothesis(sim.lines, "bar", rooms, new Map([[D, { p50: 8, booked: 10 }]])).amount, 0);
});

test("publication : borne dépassée exclue, observation ancienne signalée, identique ignorée", () => {
  const make = (date: string, rate: number, pmsRate: number | null, pmsAt: string | null) => ({ roomTypeId: "std", ratePlanId: "bar", stayDate: date, state: cell(rate), updatedAt: "2027-01-01T00:00:00Z", pmsRate, pmsAt, pmsStatus: "available", pendingRecommendation: null });
  const p = buildPublication({ roomTypes: base().roomTypes, plans: base().plans, locks: [lock()], today: "2027-01-01", nowIso: "2027-01-10T00:00:00Z", currency: "EUR", maxObservationAgeHours: 72, onlyDifferences: true,
    bounds: [{ id: "h", roomTypeId: null, stayFrom: null, stayTo: null, floor: 80, ceiling: null, label: "Hôtel" }],
    cells: [make("2027-03-10", 150, 140, "2027-01-09T12:00:00Z"), make("2027-03-11", 60, 140, "2027-01-09T12:00:00Z"), make("2027-03-12", 150, 140, "2027-01-02T00:00:00Z"), make("2027-03-13", 140, 140, "2027-01-09T00:00:00Z"), make("2026-12-01", 140, 100, null)] });
  assert.equal(p.ready, 2); assert.equal(p.excluded, 1); assert.equal(p.identical, 1); assert.equal(p.withWarnings, 1);
  assert.equal(p.lines[0].delta, 10); assert.equal(p.lines[0].info.length, 1);
});

test("un plan dérivé sans tarif est calculé pour l'affichage, sans écraser une saisie ni une validité", () => {
  const cells = new Map([[cellKey("std", "bar", D), cell(100)], [cellKey("std", "nrf", "2027-03-11"), cell(77)], [cellKey("std", "bar", "2027-03-11"), cell(100)], [cellKey("std", "bar", "2027-03-12"), cell(100)]]);
  const { rules } = base(), plans = [plan("bar"), plan("nrf"), plan("bb", { validTo: "2027-03-10" })];
  fillDerivedRates(cells, [...rules].reverse(), plans, ["std", "sup"], [D, "2027-03-11"], 2);
  assert.deepEqual([cells.get(cellKey("std", "nrf", D))!.rate, cells.get(cellKey("std", "nrf", D))!.source, cells.get(cellKey("std", "nrf", D))!.entryRate], [90, "derived", null]);
  assert.equal(cells.get(cellKey("std", "bb", D))!.rate, 105); // calculé depuis NRF, lui-même calculé
  assert.equal(cells.get(cellKey("std", "nrf", "2027-03-11"))!.rate, 77);
  assert.equal(cells.has(cellKey("std", "bb", "2027-03-11")), false); // hors validité
  assert.equal(cells.has(cellKey("sup", "nrf", D)), false); // pas de référence : rien n'est inventé
});
