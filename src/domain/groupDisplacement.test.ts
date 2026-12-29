import assert from "node:assert/strict";
import test from "node:test";
import { analyzeGroup, dateAlternatives, groupScenarios, scaleGroup, transientDemand, type GroupInputs, type GroupNightContext } from "../../supabase/functions/revenue-api/_shared/groupDisplacement.ts";
import { parseGroup } from "../../supabase/functions/revenue-api/_modules/groups.ts";

const fc = (o: Partial<NonNullable<GroupNightContext["forecast"]>> = {}) => ({ p10: 35, p50: 45, p90: 50, unconstrained: 45, adr: 100, reason: null, ...o });
const night = (date: string, o: Partial<GroupNightContext> = {}): GroupNightContext => ({ date, capacity: 50, booked: 25, otherConfirmed: 0, otherOptions: 0, forecast: fc(), ...o });
const input = (o: Partial<GroupInputs> = {}): GroupInputs => ({
  arrival: "2027-03-01", departure: "2027-03-02", blocks: [{ date: "2027-03-01", room_type_id: null, rooms: 20 }], proposedRate: 80, freeRoomNights: 1,
  commissionPct: 8, variableCostPerRoom: 20, mealsRevenue: 500, mealsMarginPct: 30, meetingRevenue: null, meetingMarginPct: null,
  transientDistributionPct: 10, transientAncillaryMargin: 0, maxNegotiationGapPct: 25, ...o,
});

// Calcul à la main. Individuel net = 100 × 0,90 − 20 = 70.
// Central : demande 45, sans groupe 45 logés, avec groupe 30 → 15 déplacés → 1 050.
// Prudent : P90 bloqué à la capacité → 45 + max(5, 10) = 55 → 50 − 30 = 20 déplacés → 1 400.
// Groupe : 19 × 80 = 1 520 ; × 0,92 = 1 398,40 ; − 20 × 20 = 998,40 ; + 500 × 30 % = 1 148,40.
test("groupe : chiffres vérifiés à la main", () => {
  const a = analyzeGroup(input(), [night("2027-03-01")]);
  assert.equal(a.cases?.central.displacedRooms, 15);
  assert.equal(a.cases?.central.displacedContribution, 1050);
  assert.equal(a.cases?.prudent.displacedRooms, 20);
  assert.equal(a.cases?.prudent.displacedContribution, 1400);
  assert.equal(a.group.netContribution, 1148.4);
  assert.equal(a.cases?.central.netValue, 98.4);
  assert.equal(a.cases?.prudent.netValue, -251.6);
  // (1050 + 400 − 150) / (19 × 0,92) = 74,37 ; (1400 + 250) / 17,48 = 94,39 ; seuil sans déplacement 250 / 17,48 = 14,30.
  assert.equal(a.cases?.central.minimumRate, 74.37);
  assert.equal(a.cases?.prudent.minimumRate, 94.39);
  assert.equal(a.group.breakEvenRate, 14.3);
  assert.equal(a.proposal, "negotiate");
  assert.equal(a.targetRate, 95);
});

test("groupe : le tarif minimal annule exactement la valeur nette", () => {
  const ctx = [night("2027-03-01")];
  const min = analyzeGroup(input(), ctx).cases!.prudent.minimumRate!;
  const at = analyzeGroup(input({ proposedRate: min }), ctx);
  assert.ok(Math.abs(at.cases!.prudent.netValue!) < 0.1);
  assert.equal(analyzeGroup(input({ proposedRate: 95 }), ctx).proposal, "accept");
});

test("groupe : refus si l'écart dépasse le seuil, si le bloc ne tient pas, ou données manquantes", () => {
  assert.equal(analyzeGroup(input({ proposedRate: 55 }), [night("2027-03-01")]).proposal, "decline"); // 74,37 / 55 = +35 %
  const full = analyzeGroup(input(), [night("2027-03-01", { booked: 40 })]);
  assert.equal(full.proposal, "decline");
  assert.equal(full.nights[0].shortfall, 10);
  assert.equal(full.maxFeasibleRooms, 10);
  const unknown = analyzeGroup(input(), [night("2027-03-01", { forecast: fc({ p10: null, p50: null, p90: null, unconstrained: null, adr: null, reason: "historique insuffisant" }) })]);
  assert.equal(unknown.proposal, "insufficient");
  assert.equal(unknown.cases, null);
  assert.match(unknown.reasons[0], /historique insuffisant/);
  assert.equal(analyzeGroup(input(), []).proposal, "insufficient");
  assert.equal(analyzeGroup(input(), [night("2027-03-01", { booked: null })]).proposal, "insufficient");
});

test("groupe : coûts inconnus signalés et non comptés, sans tarif proposé on donne une cible", () => {
  const a = analyzeGroup(input({ variableCostPerRoom: null, commissionPct: null, transientDistributionPct: null, transientAncillaryMargin: null, mealsMarginPct: null, proposedRate: null }), [night("2027-03-01")]);
  assert.equal(a.dataGaps.length, 5);
  assert.equal(a.group.netContribution, null);
  assert.equal(a.cases?.prudent.netValue, null);
  assert.equal(a.cases?.prudent.minimumRate, 105.26); // 20 × 100 / 19
  assert.equal(a.proposal, "negotiate");
  assert.equal(a.targetRate, 106);
});

test("groupe : autres groupes confirmés dans les deux cas, options dans le seul cas prudent", () => {
  // Capacité utile 40 (confirmé 10) : central 40 − 20 = 20 ; prudent 30 − 10 = 20.
  const a = analyzeGroup(input(), [night("2027-03-01", { booked: 10, otherConfirmed: 10, otherOptions: 10 })]);
  assert.equal(a.cases?.central.displacedRooms, 20);
  assert.equal(a.cases?.prudent.displacedRooms, 20);
  assert.equal(a.nights[0].free, 30);
});

test("groupe à cheval sur deux mois et un 29 février, chambres variables par nuit", () => {
  const a = analyzeGroup(input({ arrival: "2028-02-28", departure: "2028-03-02", freeRoomNights: 0, blocks: [
    { date: "2028-02-28", room_type_id: null, rooms: 5 }, { date: "2028-02-29", room_type_id: null, rooms: 10 }, { date: "2028-03-01", room_type_id: null, rooms: 20 }] }),
  ["2028-02-28", "2028-02-29", "2028-03-01"].map((d) => night(d)));
  assert.deepEqual(a.nights.map((n) => n.date), ["2028-02-28", "2028-02-29", "2028-03-01"]);
  // Central : 45 logés contre 45, 40, 30 → 0 + 5 + 15.
  assert.deepEqual(a.nights.map((n) => n.displacedRooms.central), [0, 5, 15]);
  assert.equal(a.roomNights, 35);
});

test("demande prudente : écart mesuré quand le P90 n'est pas bloqué, jamais sous la médiane", () => {
  assert.deepEqual(transientDemand(fc({ p90: 48 }), 60), { central: 45, prudent: 48 });
  assert.deepEqual(transientDemand(fc({ unconstrained: 58, p50: 50, p10: 48 }), 50), { central: 58, prudent: 60 });
  assert.deepEqual(transientDemand(null, 50), { central: null, prudent: null });
});

test("scénarios et dates : la date creuse passe en tête, la grille suit tailles et tarifs", () => {
  const ctx = [night("2027-02-28", { forecast: fc({ p10: 5, p50: 10, p90: 15, unconstrained: 10 }), booked: 5 }), night("2027-03-01"), night("2027-03-02", { booked: 45 })];
  const alts = dateAlternatives(input(), ctx, 1, "2027-01-01");
  assert.deepEqual(alts.map((a) => a.shift), [-1, 0, 1]);
  assert.equal(alts[0].displacedRooms, 0);
  assert.equal(alts[2].feasible, false);
  assert.equal(dateAlternatives(input(), ctx, 1, "2027-03-01").length, 2);
  const grid = groupScenarios(input(), ctx, [70, 100], [50, 100]);
  assert.deepEqual(grid.map((r) => [r.sizePct, r.roomNights, r.cells.length]), [[50, 10, 2], [100, 20, 2]]);
  assert.equal(grid[1].cells[1].proposal, "accept");
  assert.deepEqual(grid.map((r) => r.peakRooms), [10, 20]);
  assert.ok(grid[0].cells[0].netValue.prudent! > grid[1].cells[0].netValue.prudent!); // moins de chambres sous le minimum = moins de perte
  assert.equal(scaleGroup(input(), 0.05).blocks[0].rooms, 1);
  assert.equal(scaleGroup(input(), 0.05).freeRoomNights, 0);
});

test("saisie : valeurs hors limites, e-mail et nuit hors séjour refusés", () => {
  const body = { name: "Congrès", arrival: "2027-03-01", departure: "2027-03-03", blocks: [{ date: "2027-03-01", room_type_id: null, rooms: 10 }], proposed_rate: "90" };
  const good = parseGroup(body);
  assert.ok(good.ok && good.input.proposedRate === 90 && good.input.commissionPct === null);
  for (const bad of [{ name: "a@b.fr" }, { departure: "2027-03-01" }, { commission_pct: 100 }, { free_room_nights: 10 }, { blocks: [] }, { blocks: [{ date: "2027-03-03", rooms: 2 }] }, { blocks: [{ date: "2027-03-01", rooms: 1.5 }] }, { arrival: "2027-02-30" }]) {
    assert.equal(parseGroup({ ...body, ...bad }).ok, false, JSON.stringify(bad));
  }
  assert.equal(parseGroup(null).ok, false);
});
