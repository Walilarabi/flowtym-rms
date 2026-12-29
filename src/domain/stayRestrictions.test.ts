/** Restrictions de séjour, surréservation et protection : cas limites et propriétés. */
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  comparableStays, evaluateStay, findStrandedNights, indexRules, reviewDateFor, simulateRestriction, suggestRestrictions,
  type DemandNight, type ObservedStay, type RestrictionRule, type Stay,
} from "../../supabase/functions/revenue-api/_shared/stayRestrictions";
import { decideOverbooking, estimateNoShow, normalQuantile, optimalOverbooking, protectionByWeekday, type BookingRow } from "../../supabase/functions/revenue-api/_shared/overbooking";
import { shiftDate } from "../../supabase/functions/revenue-api/_shared/demandForecast";

const ctx = { roomTypeId: "std", ratePlanId: "bar", channel: null };
const rule = (over: Partial<RestrictionRule>): RestrictionRule => ({
  id: "r", source: "rule", dateFrom: "2028-02-29", dateTo: "2028-02-29", weekdays: null, roomTypeId: null, ratePlanId: null, channel: null,
  minStayArrival: null, minStayThrough: null, maxStay: null, closedToArrival: false, closedToDeparture: false, stopSell: false, ...over,
});
const sell = (rules: RestrictionRule[], arrival: string, nights: number, over: Partial<Stay> = {}) => evaluateStay({ ...ctx, arrival, nights, ...over }, indexRules(rules)).sellable;

test("durée minimale à l'arrivée contre sur séjour, 29 février et fin de mois", () => {
  const arr = [rule({ minStayArrival: 3 })], thr = [rule({ minStayThrough: 3 })];
  assert.equal(sell(arr, "2028-02-29", 2), false);
  assert.equal(sell(arr, "2028-02-29", 3), true);
  assert.equal(sell(arr, "2028-02-28", 2), true, "traverse le 29 sans y arriver");
  assert.equal(sell(thr, "2028-02-28", 2), false, "traverse le 29 : la règle sur séjour s'applique");
  assert.equal(sell(thr, "2028-02-27", 2), true, "part le 29 : la nuit du 29 n'est pas passée");
  assert.equal(sell(thr, "2028-02-28", 3), true);
  assert.equal(sell(thr, "2028-03-01", 1), true);
});
test("fermé à l'arrivée, au départ, à la vente ; durée maximale", () => {
  const d = "2026-01-31";
  assert.equal(sell([rule({ dateFrom: d, dateTo: d, closedToArrival: true })], d, 2), false);
  assert.equal(sell([rule({ dateFrom: d, dateTo: d, closedToArrival: true })], "2026-01-30", 3), true);
  const ctd = [rule({ dateFrom: "2026-02-01", dateTo: "2026-02-01", closedToDeparture: true })];
  assert.equal(sell(ctd, d, 1), false, "départ le 1er février");
  assert.equal(sell(ctd, d, 2), true);
  assert.equal(sell(ctd, "2026-02-01", 1), true, "arrivée ce jour-là permise");
  const stop = [rule({ dateFrom: d, dateTo: d, stopSell: true })];
  assert.equal(sell(stop, "2026-01-29", 4), false);
  assert.equal(sell(stop, "2026-01-29", 2), true, "part le jour fermé");
  const max = [rule({ dateFrom: d, dateTo: d, maxStay: 4 })];
  assert.equal(sell(max, d, 5), false);
  assert.equal(sell(max, "2026-01-30", 9), true, "lue à la date d'arrivée seulement");
  assert.throws(() => sell([], d, 0));
});
test("portée : jour, typologie, plan, canal (sans casse)", () => {
  const base = { dateFrom: "2026-05-01", dateTo: "2026-05-31", stopSell: true };
  assert.equal(sell([rule({ ...base, weekdays: [6] })], "2026-05-02", 1), false);
  assert.equal(sell([rule({ ...base, weekdays: [6] })], "2026-05-03", 1), true);
  assert.equal(sell([rule({ ...base, roomTypeId: "sup" })], "2026-05-02", 1), true);
  assert.equal(sell([rule({ ...base, ratePlanId: "nrf" })], "2026-05-02", 1), true);
  assert.equal(sell([rule({ ...base, channel: "Expedia" })], "2026-05-02", 1), true);
  assert.equal(sell([rule({ ...base, channel: "Expedia" })], "2026-05-02", 1, { channel: " expedia " }), false);
});
test("propriété : ajouter une restriction ne rend jamais vendable un séjour refusé", () => {
  let seed = 9; const r = () => (seed = seed * 16807 % 2147483647) / 2147483647, int = (a: number, b: number) => a + Math.floor(r() * (b - a + 1));
  for (let i = 0; i < 500; i++) {
    const make = () => { const f = shiftDate("2028-02-20", int(0, 20)); return rule({ dateFrom: f, dateTo: shiftDate(f, int(0, 5)), minStayArrival: r() < .4 ? int(2, 5) : null, minStayThrough: r() < .3 ? int(2, 4) : null, maxStay: r() < .2 ? int(5, 9) : null, closedToArrival: r() < .2, closedToDeparture: r() < .2, stopSell: r() < .1 }); };
    const list = [make(), make()], a = shiftDate("2028-02-18", int(0, 22)), n = int(1, 8);
    if (!sell(list, a, n)) assert.equal(sell([...list, make()], a, n), false);
  }
});

test("nuits orphelines : trou plus court que la durée exigée, trou simple, fermeture voulue ignorée", () => {
  const from = "2026-06-01", to = "2026-06-10";
  const remaining = new Map(Array.from({ length: 10 }, (_, i) => [shiftDate(from, i), 5]));
  remaining.set("2026-06-03", 0); remaining.set("2026-06-06", 0); // libres : 1-2, 4-5, 7-10
  const min3 = rule({ dateFrom: from, dateTo: to, minStayArrival: 3 });
  const found = findStrandedNights({ from, to, remaining, ctx, index: indexRules([min3]) });
  assert.deepEqual(found.filter((f) => f.cause === "restrictions").map((f) => f.date), ["2026-06-04", "2026-06-05"], "le 1er et le 2 restent achetables depuis mai");
  assert.equal(found[0].gapNights, 2); assert.equal(found[0].shortestNeeded, 3);
  assert.deepEqual(findStrandedNights({ from, to, remaining, ctx, index: indexRules([]) }).map((f) => f.cause), ["gap", "gap"]);
  assert.equal(findStrandedNights({ from, to, remaining, ctx, index: indexRules([rule({ dateFrom: from, dateTo: to, stopSell: true })]) }).length, 0);
});

const night = (date: string, load: number | null): DemandNight => ({ date, capacity: 50, booked: 10, p50: load === null ? null : Math.min(50, load * 50), unconstrained: load === null ? null : load * 50 });
test("compression : proposition vers la nuit d'épaule, rien sans compression ni sans prévision, levée quand la tension disparaît", () => {
  const s = (loads: Array<number | null>, rules: RestrictionRule[] = []) => suggestRestrictions({ nights: loads.map((l, i) => night(shiftDate("2026-06-01", i), l)), rules, ctx, today: "2026-05-01", stranded: [] });
  const one = s([0.6, 1.1, 0.5]);
  assert.equal(one.length, 1);
  assert.ok(one[0].action === "create" && one[0].draft.minStayArrival === 2 && one[0].draft.dateFrom === "2026-06-02" && one[0].draft.reviewDate === "2026-05-11");
  const before = s([0.6, 1.1, 0.9]);
  assert.ok(before[0].action === "create" && before[0].draft.minStayThrough === 2);
  assert.equal(s([1.1, 1.1, 1.1, 1.1, 0.5]).length, 0, "pic long : aucune durée minimale utile");
  assert.equal(s([0.6, 0.7, 0.5]).length, 0);
  assert.equal(s([null, null, null]).length, 0);
  const own = rule({ id: "x", dateFrom: "2026-06-02", dateTo: "2026-06-02", minStayArrival: 2 });
  assert.equal(s([0.6, 1.1, 0.5], [own]).length, 0, "déjà couvert");
  assert.deepEqual(s([0.6, 0.6, 0.5], [own]).map((x) => x.action), ["lift"]);
  assert.equal(reviewDateFor("2026-06-01", "2026-06-01", "2026-06-01"), "2026-06-01");
});

test("simulation : seuls les effets propres à la proposition comptent, moyenne par semaine", () => {
  const today = "2026-06-01", target = "2026-07-04";
  const stay = (arrival: string, nights: number, rooms = 1): ObservedStay => ({ ...ctx, arrival, nights, rooms, nightlyRevenue: 100 });
  // Même samedi l'an passé (364 jours) et la semaine d'avant ; historique depuis le 20 juin 2025.
  const stays = [stay("2025-06-20", 1), stay(shiftDate(target, -364), 1, 2), stay(shiftDate(target, -364), 3), stay(shiftDate(target, -371), 1)];
  const comparable = comparableStays(stays, target, target, today);
  assert.equal(comparable.weeks, 6);
  assert.equal(comparableStays(stays, "2027-07-04", "2027-07-04", today).weeks, 0, "aucune donnée future utilisée");
  const nights = [night(target, 1.02)];
  const sim = simulateRestriction({ comparable, baseline: [], candidate: [rule({ dateFrom: target, dateTo: target, minStayArrival: 2 })], nights, commissionPct: 20 });
  assert.equal(sim.sample, 3); assert.equal(sim.conclusive, false);
  assert.equal(sim.refusedStays, 0.5); assert.equal(sim.refusedNightsOnTight, 0.5);
  assert.equal(sim.netRevenue.low, -40);
  assert.equal(sim.netRevenue.high, 0, "un excédent d'une chambre reprend les 0,5 libérées");
  const already = simulateRestriction({ comparable, baseline: [rule({ dateFrom: target, dateTo: target, minStayArrival: 2 })], candidate: [rule({ dateFrom: target, dateTo: target, minStayArrival: 2 })], nights, commissionPct: null });
  assert.equal(already.refusedStays, 0); assert.equal(already.netRevenue.low, null);
});

test("no-show : seules les réservations encore actives la veille sont jugées", () => {
  const b = (status: string, booked: string, cancelled: string | null = null): BookingRow => ({ status, booked_at: booked, cancelled_at: cancelled, arrival_date: "2026-05-10", departure_date: "2026-05-12" });
  const e = estimateNoShow([
    b("checked_out", "2026-04-01T10:00:00Z"), b("no_show", "2026-04-01T10:00:00Z"), b("cancelled", "2026-04-01T10:00:00Z", "2026-05-09T18:00:00Z"),
    b("cancelled", "2026-04-01T10:00:00Z", "2026-05-01T18:00:00Z"), b("checked_out", "2026-05-09T12:00:00Z"), b("cancelled", "2026-04-01T10:00:00Z"),
  ], { asOfDate: "2026-06-01" });
  assert.deepEqual([e.judged, e.noShows, e.lateCancellations, e.undated], [3, 1, 1, 1]);
});
test("surréservation : optimum vérifié par énumération ; 0 avec motif si une donnée manque", () => {
  const brute = (C: number, p: number, m: number, w: number, max: number) => {
    const choose = (n: number, k: number) => { let r = 1; for (let i = 0; i < k; i++) r = r * (n - i) / (i + 1); return r; };
    let best = 0, top = -Infinity;
    for (let x = 0; x <= max; x++) { let v = 0; for (let k = 0; k <= C + x; k++) { const s = C + x - k; v += choose(C + x, k) * p ** k * (1 - p) ** s * (m * Math.min(s, C) - w * Math.max(0, s - C)); } if (v > top + 1e-9) { top = v; best = x; } }
    return best;
  };
  for (const [C, p, m, w] of [[40, 0.05, 100, 250], [40, 0.1, 120, 120], [20, 0.03, 90, 400], [60, 0.08, 150, 200]] as const) {
    assert.equal(optimalOverbooking({ capacity: C, lossRate: p, margin: m, walkCost: w, maxRooms: 12 }).rooms, brute(C, p, m, w, 12));
  }
  // Plus le délogement coûte cher, moins on surréserve.
  const at = (w: number) => optimalOverbooking({ capacity: 50, lossRate: 0.08, margin: 100, walkCost: w, maxRooms: 20 }).rooms;
  assert.ok(at(50) >= at(150) && at(150) >= at(500));
  const estimate = { judged: 500, lost: 30, noShows: 20, lateCancellations: 10, rate: 0.06, low: 0.042, high: 0.084, from: null, to: null, undated: 0 };
  const ok = { capacity: 50, unconstrained: 55, estimate, minSample: 200, netRoomMargin: 100, walkCost: 250, maxPct: 5 };
  assert.ok(decideOverbooking(ok).rooms >= 1 && decideOverbooking(ok).rooms <= 2);
  assert.match(decideOverbooking({ ...ok, walkCost: null }).reason, /délogement/);
  assert.match(decideOverbooking({ ...ok, minSample: 600 }).reason, /Effectif/);
  assert.match(decideOverbooking({ ...ok, unconstrained: 40 }).reason, /inférieure/);
  assert.match(decideOverbooking({ ...ok, netRoomMargin: null }).reason, /Marge/);
  assert.equal(decideOverbooking({ ...ok, unconstrained: null }).rooms, 0);
});
test("protection : quantile normal, Littlewood, et 0 quand la demande tardive ne vaut pas plus", () => {
  assert.ok(Math.abs(normalQuantile(0.975) - 1.959964) < 1e-5 && Math.abs(normalQuantile(0.01) + 2.326348) < 1e-5 && Math.abs(normalQuantile(0.5)) < 1e-9);
  const today = "2026-06-01", rows = (lateRate: number): BookingRow[] => Array.from({ length: 180 }, (_, i) => shiftDate(today, -1 - i)).flatMap((d, i) =>
    Array.from({ length: 4 + i % 3 }, (): BookingRow => ({ status: "checked_out", booked_at: `${shiftDate(d, -2)}T10:00:00Z`, arrival_date: d, departure_date: shiftDate(d, 1), room_revenue: lateRate }))
      .concat({ status: "checked_out", booked_at: `${shiftDate(d, -40)}T10:00:00Z`, arrival_date: d, departure_date: shiftDate(d, 1), room_revenue: 100 }));
  const high = protectionByWeekday(rows(200), { asOfDate: today, commissionPct: 15, capacity: 40 });
  assert.equal(high.length, 7); assert.ok(high.every((p) => p.rooms >= 4 && p.rooms <= 5), JSON.stringify(high[0]));
  assert.ok(protectionByWeekday(rows(90), { asOfDate: today, commissionPct: 15, capacity: 40 }).every((p) => p.rooms === 0));
  assert.match(protectionByWeekday([], { asOfDate: today, commissionPct: 15, capacity: 40 })[0].reason, /Moins de/);
});

test("compression : une nuit déjà complète ne déclenche aucune durée minimale", () => {
  const night = (date: string, booked: number, unconstrained: number) => ({ date, capacity: 40, booked, p50: Math.min(40, unconstrained), unconstrained });
  const run = (booked: number) => suggestRestrictions({ nights: [night("2027-05-05", booked, 42), night("2027-05-06", 20, 28)], rules: [], ctx: { roomTypeId: "a", ratePlanId: "b", channel: null }, today: "2027-04-01", stranded: [] });
  assert.equal(run(40).length, 0);
  assert.equal(run(35).length, 1);
});
