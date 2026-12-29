import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_THRESHOLDS } from "../../supabase/functions/revenue-api/_shared/alertDetectors.ts";
import { alertPriorities, expiringRecommendations, findOpportunities, groupPriorities, rankPriorities, type PriorityItem, type StoredAlert } from "../../supabase/functions/revenue-api/_shared/commandCenterActions.ts";

const today = "2026-12-29", asOf = "2026-12-29T08:00:00Z";
type Input = Parameters<typeof findOpportunities>[0];
const input = (nights: Array<{ date: string; p50: number | null; rooms?: number; rate?: number; median?: number; hotels?: number }>): Input => ({
  today, asOf, currency: "EUR", ownReferenceLabel: "Standard BAR", compsetAsOf: asOf,
  nights: nights.map((n) => ({ date: n.date, past: false, capacity: 100, rooms: n.rooms ?? 40 })) as unknown as Input["nights"],
  forecast: nights.map((n) => ({ date: n.date, p50: n.p50, capacity: 100 })) as unknown as Input["forecast"],
  ownReference: new Map(nights.flatMap((n) => n.rate ? [[n.date, n.rate] as const] : [])),
  compset: nights.flatMap((n) => n.median ? [{ date: n.date, median: n.median, available: n.hotels ?? 4, soldOut: 0 }] : []),
});
const alert = (o: Partial<StoredAlert> = {}): StoredAlert => ({ id: "a1", rule_code: "pace_behind", score: 60, priority: "haute", title: "t", summary: "s", facts: [], stay_from: null, stay_to: null, target_tab: "alerts", nature: "observed", source: "x", data_as_of: null, status: "open", ...o });
const item = (o: Partial<PriorityItem>): PriorityItem => ({ key: "k", kind: "alert", rule: "r", score: 50, priority: "moyenne", title: "", reason: "", figures: [], from: null, to: null, tab: "alerts", nature: "observed", source: "", asOf: null, ...o });

test("occasions : demande forte et tarif bas, regroupées par semaine, plafonnées sous « critique »", () => {
  const r = findOpportunities(input([{ date: "2027-01-05", p50: 90, rate: 100, median: 130 }, { date: "2027-01-06", p50: 85, rate: 100, median: 120 }, { date: "2027-01-07", p50: 79, rate: 100, median: 130 }]), []);
  assert.equal(r.items.length, 1); const i = r.items[0];
  assert.equal(i.kind, "raise"); assert.deepEqual([i.from, i.to, i.tab], ["2027-01-05", "2027-01-06", "ratecalendar"]); assert.match(i.title, /2 nuits/); assert.match(i.figures[2].value, /130 EUR \(−23 %\)/); assert.ok(i.score <= 74);
});
test("occasions : nuit creuse trop chère à 45 jours ou moins, pas au-delà", () => {
  assert.equal(findOpportunities(input([{ date: "2027-01-05", p50: 40, rate: 130, median: 100 }]), []).items[0].kind, "soft");
  assert.equal(findOpportunities(input([{ date: "2027-03-05", p50: 40, rate: 130, median: 100 }]), []).items.length, 0);
});
test("occasions : nuit complète, alerte équivalente, compset trop maigre, données absentes", () => {
  const strong = { date: "2027-01-05", p50: 95, rate: 100, median: 130 };
  assert.equal(findOpportunities(input([{ ...strong, p50: 100, rooms: 100 }]), []).items.length, 0);
  assert.equal(findOpportunities(input([strong]), [alert({ rule_code: "compset_gap", stay_from: "2027-01-04", stay_to: "2027-01-10" })]).items.length, 0);
  // Deux concurrents seulement : la référence devient le tarif habituel de l'hôtel, ici le même.
  assert.equal(findOpportunities(input([{ ...strong, hotels: 2 }]), []).items.length, 0);
  assert.match(findOpportunities({ ...input([strong]), forecast: null }, []).unavailable!, /Prévision/);
  assert.match(findOpportunities(input([{ date: "2027-01-05", p50: 95 }]), []).unavailable!, /Aucun tarif/);
});
test("groupes : options proches ou dépassées seulement", () => {
  const g = { id: "g", name: "Séminaire", arrival: "2027-02-01", departure: "2027-02-03", roomNights: 40, peakRooms: 20, optionDate: "2026-12-30", status: "option" };
  assert.equal(groupPriorities([g], today, 100, asOf)[0].tab, "groups");
  assert.ok(groupPriorities([{ ...g, optionDate: "2026-12-20" }], today, 100, asOf)[0].score >= 60);
  for (const o of [{ optionDate: "2027-01-20" }, { optionDate: null }, { status: "confirmed" }, { departure: today }]) assert.equal(groupPriorities([{ ...g, ...o }], today, 100, asOf).length, 0);
});
test("recommandations : pas de doublon avec l'alerte, sans effet nul", () => {
  const i = { today, asOf, thresholds: DEFAULT_THRESHOLDS, recommendations: [{ stayDate: "2026-12-30", deltaPct: 6, validUntil: null }, { stayDate: "2026-12-30", deltaPct: 0, validUntil: null }, { stayDate: "2027-02-01", deltaPct: 9, validUntil: null }] };
  assert.match(expiringRecommendations(i, [])[0].title, /^1 recommandation/);
  assert.equal(expiringRecommendations(i, [alert({ rule_code: "recommendations_expiring" })]).length, 0);
});
test("classement : score, date, clé ; ordre indépendant de l'entrée ; trois par règle, huit au plus", () => {
  const items = [item({ key: "b", score: 60, from: "2027-01-02", rule: "x" }), item({ key: "a", score: 60, from: "2027-01-02", rule: "y" }), item({ key: "c", score: 60, from: "2027-01-01", rule: "z" }), item({ key: "d", score: 80, rule: "w" })];
  const order = (l: PriorityItem[]) => rankPriorities(l).items.map((x) => x.key);
  assert.deepEqual(order(items), ["d", "c", "a", "b"]); assert.deepEqual(order([...items].reverse()), ["d", "c", "a", "b"]);
  assert.equal(rankPriorities(Array.from({ length: 6 }, (_, k) => item({ key: `s${k}` }))).items.length, 3);
  const many = rankPriorities(Array.from({ length: 20 }, (_, k) => item({ key: `m${k}`, rule: `r${k}` }))); assert.equal(many.items.length, 8); assert.equal(many.total, 20);
});
test("alertes : en pause exclues, fait déjà écrit non répété", () => {
  const r = alertPriorities([alert({ summary: "Le 4 : -3 chambres", facts: [{ label: "4 janv.", value: "-3 chambres" }, { label: "Nuits", value: "7" }] }), alert({ id: "z", status: "snoozed" })]);
  assert.equal(r.length, 1); assert.deepEqual(r[0].figures, [{ label: "Nuits", value: "7" }]);
});
