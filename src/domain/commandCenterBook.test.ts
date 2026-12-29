import assert from "node:assert/strict";
import test from "node:test";
import { commissionOnNet, dailyBook, directShare, distributionCost, isDirectChannel, lastYearCoverage, lastYearKeeper, matches, mixBy, nightlyRevenue, noShowRate, roomsBy, UNKNOWN, wasBookedAt } from "../../supabase/functions/revenue-api/_shared/commandCenterBook.ts";
import type { ReservationEventRow } from "../../supabase/functions/revenue-api/_shared/importedData.ts";

let n = 0;
const stay = (o: Partial<ReservationEventRow> = {}): ReservationEventRow => ({
  source_system: "pms", reservation_key: `r${String(++n).padStart(3, "0")}`, external_reservation_id: "x", status: "confirmed", booked_at: "2026-11-01T10:00:00Z", cancelled_at: null, arrival_date: "2027-01-01", departure_date: "2027-01-03",
  rooms_count: 1, room_type_id: "t1", room_revenue: 200, revenue_basis: "net_of_tax", currency: "EUR", channel: "Direct", segment: "loisir", observed_at: "2026-12-29T08:00:00Z", ...o,
});
const near = (a: number | null, b: number) => { assert.notEqual(a, null); assert.ok(Math.abs((a as number) - b) < 1e-9, `${a} ≠ ${b}`); };
const free = () => ({ pct: 0, reason: null });

test("CA par nuit : base fiscale, devise et montant contrôlés", () => {
  assert.equal(nightlyRevenue(stay(), "EUR"), 100);
  for (const o of [{ revenue_basis: "gross" }, { currency: "USD" }, { room_revenue: null }, { departure_date: "2027-01-01" }]) assert.equal(nightlyRevenue(stay(o), "EUR"), null);
});
test("carnet par nuit : options et annulations exclues, bornes de période, montant inconnu", () => {
  const b = dailyBook([stay(), stay({ status: "tentative" }), stay({ status: "cancelled" }), stay({ rooms_count: 3, room_revenue: 600, arrival_date: "2026-12-30", departure_date: "2027-01-02" })], "2027-01-01", "2027-01-03", "EUR");
  assert.deepEqual([...b.values()], [{ rooms: 4, revenue: 300 }, { rooms: 1, revenue: 100 }, { rooms: 0, revenue: 0 }]);
  const unknown = dailyBook([stay(), stay({ room_revenue: null })], "2027-01-01", "2027-01-01", "EUR").get("2027-01-01")!;
  assert.deepEqual(unknown, { rooms: 2, revenue: null });
});
test("filtres : typologie, segment, canal et valeur non renseignée", () => {
  const f = { roomTypeId: null, segment: null, channel: null };
  assert.equal(matches(stay(), { ...f, roomTypeId: "t1", channel: "Direct" }), true);
  assert.equal(matches(stay({ segment: " " }), { ...f, segment: UNKNOWN }), true);
  assert.equal(matches(stay(), { ...f, segment: "groupe" }), false);
});
test("N-1 reconstitué : dates de réservation et d'annulation, jamais l'état final", () => {
  const at = Date.parse("2025-12-30T09:00:00Z");
  assert.equal(wasBookedAt(stay({ booked_at: "2025-12-29T10:00:00Z", status: "checked_out" }), at), true);
  assert.equal(wasBookedAt(stay({ booked_at: "2025-12-31T10:00:00Z", status: "checked_out" }), at), false);
  assert.equal(wasBookedAt(stay({ booked_at: "2025-12-01T10:00:00Z", status: "cancelled", cancelled_at: "2026-01-02T00:00:00Z" }), at), true);
  assert.equal(wasBookedAt(stay({ booked_at: "2025-12-01T10:00:00Z", status: "cancelled", cancelled_at: "2025-12-15T00:00:00Z" }), at), false);
  assert.equal(wasBookedAt(stay({ booked_at: "2025-12-01T10:00:00Z", status: "no_show" }), at), true);
  assert.equal(wasBookedAt(stay({ booked_at: null }), at), false);
  // Nuit déjà passée cette année : comparée au séjour N-1 réalisé.
  const keep = lastYearKeeper("2026-12-29", Date.parse("2026-12-29T09:00:00Z"));
  assert.equal(keep(stay({ status: "cancelled", booked_at: "2025-11-01T00:00:00Z", cancelled_at: "2026-06-01T00:00:00Z" }), "2025-12-01"), false);
  assert.equal(keep(stay({ status: "checked_out", booked_at: "2025-11-01T00:00:00Z" }), "2025-12-01"), true);
});
test("N-1 : un export incomplet est refusé au lieu de donner une part biaisée", () => {
  const book = new Map([["2026-01-01", { rooms: 30, revenue: 1 }], ["2026-01-02", { rooms: 30, revenue: 1 }]]);
  assert.equal(lastYearCoverage(book, new Map([["2026-01-01", 30], ["2026-01-02", 31]])).ok, true);
  assert.match(lastYearCoverage(book, new Map([["2026-01-01", 40], ["2026-01-02", 41]])).reason!, /60 nuitées retrouvées pour 81/);
  assert.equal(lastYearCoverage(book, new Map([["2026-01-01", 30]])).ok, false);
});
test("canaux directs et commissions", () => {
  for (const c of ["Direct", "Site officiel", "Walk-in", "Téléphone", "direct web"]) assert.equal(isDirectChannel(c), true, c);
  for (const c of ["Booking.com", "WebBeds", "Hotelbeds", "GDS"]) assert.equal(isDirectChannel(c), false, c);
  const list = [{ code: "booking_com", label: "Booking.com", pct: 15, basis: "ttc" as const }, { code: "gds", label: "GDS", pct: 10, basis: "ht" as const }];
  near(commissionOnNet("Booking.com", list, 10).pct, 16.5);
  assert.match(commissionOnNet("Booking.com", list, null).reason!, /TVA/);
  assert.equal(commissionOnNet("GDS", list, null).pct, 10);
  assert.equal(commissionOnNet("Direct", list, null).pct, 0);
  assert.equal(commissionOnNet("Expedia", list, 10).pct, null); assert.equal(commissionOnNet(UNKNOWN, list, 10).pct, null);
});
test("répartition : parts, ADR net après commission, évolution N-1", () => {
  const rate = (c: string) => c === "Booking.com" ? { pct: 20, reason: null } : c === "Direct" ? { pct: 0, reason: null } : { pct: null, reason: "Commission du canal non saisie" };
  const s = [stay({ rooms_count: 3, room_revenue: 900, channel: "Booking.com" }), stay(), stay({ channel: "GDS", segment: "affaires", arrival_date: "2026-12-31", departure_date: "2027-01-02", room_revenue: 300 })];
  const rows = mixBy("channel", s, "2027-01-01", "2027-01-31", "EUR", rate, new Map([["Booking.com", 5], ["Direct", 5]]));
  assert.deepEqual(rows.map((r) => [r.key, r.rooms, r.adr, r.netAdr]), [["Booking.com", 6, 150, 120], ["Direct", 2, 100, 100], ["GDS", 1, 150, null]]);
  near(rows[0].sharePct, 600 / 9); near(rows[0].sharePoints, 600 / 9 - 50); assert.equal(rows[2].lastYearRooms, 0); assert.match(rows[2].netReason!, /non saisie/);
  // Un segment dont un canal n'a pas de commission connue n'a pas d'ADR net.
  assert.equal(mixBy("segment", s, "2027-01-01", "2027-01-31", "EUR", rate, null).find((r) => r.key === "affaires")!.netAdr, null);
  assert.deepEqual(mixBy("channel", [], "2027-01-01", "2027-01-31", "EUR", free, null), []);
  assert.equal(roomsBy("channel", s, "2027-01-01", "2027-01-01", () => true).get("Booking.com"), 3);
});
test("part du direct : refusée au-delà de 5 % de nuitées sans canal", () => {
  const mix = (s: ReservationEventRow[]) => directShare(mixBy("channel", s, "2027-01-01", "2027-01-31", "EUR", free, null));
  assert.equal(mix([stay(), stay({ channel: "Booking.com" })]).pct, 50);
  assert.equal(mix([stay(), stay({ channel: null })]).pct, null);
  const few = mix([stay({ rooms_count: 10 }), stay({ rooms_count: 29, channel: "Booking.com" }), stay({ channel: null })]);
  near(few.pct, 1000 / 39); assert.match(few.note!, /sans canal/); assert.equal(mix([]).pct, null);
});
test("no-show : zéro n'est affiché que si l'export connaît ce statut", () => {
  assert.equal(noShowRate([stay({ status: "checked_out" })], "2027-01-01", "2027-01-31").pct, null);
  near(noShowRate([stay({ status: "checked_out", rooms_count: 3 }), stay({ status: "no_show" })], "2027-01-01", "2027-01-31").pct, 25);
  assert.equal(noShowRate([stay({ status: "no_show", arrival_date: "2027-03-01", departure_date: "2027-03-02" }), stay({ status: "checked_out" })], "2027-01-01", "2027-01-31").pct, 0);
});
test("coût de distribution : importé, puis commissions, puis taux général, sinon inconnu", () => {
  const past = { past: true, revenue: 1000, cost: 90 }, future = { past: false, revenue: 2000, cost: null };
  assert.deepEqual([distributionCost([past], null, null, null).cost, distributionCost([past], null, null, null).nature], [90, "observed"]);
  assert.deepEqual([distributionCost([past, future], 250, null, 12).cost, distributionCost([past, future], 250, null, 12).nature], [340, "computed"]);
  const h = distributionCost([past, future], null, "Commission du canal non saisie", 12); assert.equal(h.cost, 330); assert.equal(h.nature, "hypothesis"); assert.match(h.note, /12 %/);
  assert.equal(distributionCost([future], null, null, null).cost, null);
  assert.equal(distributionCost([{ ...future, revenue: null }], null, null, 12).cost, null); assert.equal(distributionCost([], 0, null, 12).cost, null);
});
