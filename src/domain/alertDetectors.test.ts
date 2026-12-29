import assert from 'node:assert/strict';
import test from 'node:test';
import { ALERT_RULE_CODES, curveAt, DEFAULT_THRESHOLDS, detectAlerts, monthLandings, parseThresholds, priorityOf, scoreAlert, type AlertInput, type AlertNight } from '../../supabase/functions/revenue-api/_shared/alertDetectors.ts';
import { shiftDate } from '../../supabase/functions/revenue-api/_shared/demandForecast.ts';
import { meetingPeriods, periodFigures, type SnapshotNight } from '../../supabase/functions/revenue-api/_shared/meetingSnapshot.ts';

const TODAY = '2027-03-01', AS_OF = '2027-03-01T10:00:00.000Z'; // un lundi
const night = (offset: number, o: Partial<AlertNight> = {}): AlertNight => ({ date: shiftDate(TODAY, offset), past: false, capacity: 40, rooms: 20, revenue: 3000, pickup7: 2, lastYearSameLead: { rooms: 20 }, lastYear: { capacity: 40 }, ...o });
const curves = Array.from({ length: 200 }, (_, i) => ({ arrivalDate: shiftDate(TODAY, -1 - i), points: [0, 7, 14, 21, 30, 45].map((lead, k) => ({ lead, rooms: 30 - 2 * k + (i % 3 === 0 ? 1 : 0) * (k % 2) })) }));
const input = (o: Partial<AlertInput> = {}): AlertInput => ({
  today: TODAY, asOf: AS_OF, currency: 'EUR', thresholds: DEFAULT_THRESHOLDS, disabledRules: [], nights: Array.from({ length: 28 }, (_, i) => night(i)),
  reservationsAsOf: '2027-03-01T06:00:00Z', reservationsUnavailable: null, forecast: Array.from({ length: 28 }, (_, i) => ({ date: shiftDate(TODAY, i), p50: 28, revenue: 4000, capacity: 40 })), forecastUnavailable: null,
  bookingCurves: curves, rates: [], ownReference: new Map(), ownReferenceLabel: 'Classique BAR', compset: [], compsetAsOf: '2027-03-01T06:00:00Z', compsetConfigured: true, parity: [], budget: [],
  cancellations: { last7: 5, previousWeeks: [4, 5, 6, 5, 4, 5, 6, 5] }, recommendations: [], failedJobs: [], missing: [], ...o,
});
const codes = (o: Partial<AlertInput>) => detectAlerts(input(o)).alerts.map((a) => a.rule_code);
const withNight = (offset: number, o: Partial<AlertNight>) => input().nights.map((n) => n.date === shiftDate(TODAY, offset) ? { ...n, ...o } : n);

test('situation normale : aucune alerte ; chaque règle est évaluée ou expliquée', () => {
  const r = detectAlerts(input());
  assert.deepEqual(r.alerts, []);
  assert.deepEqual([...r.evaluated, ...r.skipped.map((s) => s.rule)].sort(), [...ALERT_RULE_CODES].sort());
  assert.ok(r.skipped.every((s) => s.reason.length > 5));
});
test('chaque situation déclenche sa règle, et elle seule', () => {
  assert.deepEqual(codes({ nights: withNight(10, { rooms: 42 }) }), ['overcapacity']);
  assert.deepEqual(codes({ nights: withNight(10, { pickup7: 14 }) }), ['pickup_strong']);
  assert.deepEqual(codes({ nights: withNight(10, { pickup7: -9 }) }), ['pickup_weak']);
  assert.deepEqual(codes({ nights: withNight(10, { rooms: 36 }) }), ['compression']);
  assert.deepEqual(codes({ nights: withNight(20, { rooms: 40 }) }), ['sold_out_early']);
  assert.deepEqual(codes({ nights: withNight(20, { rooms: null }) }), [], 'une nuit inconnue n\'alerte pas comme une nuit vide');
  assert.deepEqual(codes({ nights: input().nights.map((n, i) => i < 7 ? { ...n, lastYearSameLead: { rooms: 30 } } : n) }), ['pace_behind']);
  assert.deepEqual(codes({ nights: input().nights.map((n, i) => i < 7 ? { ...n, lastYearSameLead: { rooms: 10 } } : n) }), ['pace_ahead']);
  assert.deepEqual(codes({ forecast: [{ date: shiftDate(TODAY, 5), p50: 10, revenue: 1, capacity: 40 }] }), ['low_occupancy']);
  assert.deepEqual(codes({ cancellations: { last7: 40, previousWeeks: [4, 5, 6, 5, 4, 5, 6, 5] } }), ['cancellations_spike']);
  assert.deepEqual(codes({ reservationsAsOf: '2027-02-20T06:00:00Z' }), ['stale_source']);
  assert.deepEqual(codes({ missing: [{ key: 'budget', label: 'Budget', reason: 'absent', tab: 'budgets', critical: false }] }), ['missing_data']);
  assert.deepEqual(codes({ budget: [{ month: '2027-03-01', label: 'mars', target: 100, landing: 80, reason: null }] }), ['budget_gap']);
  assert.deepEqual(codes({ recommendations: [{ stayDate: shiftDate(TODAY, 2), deltaPct: 6, validUntil: null }, { stayDate: shiftDate(TODAY, 1), deltaPct: 0, validUntil: null }] }), ['recommendations_expiring']);
});
test('tarifs : compset, parité, bornes et restriction orpheline', () => {
  const d = shiftDate(TODAY, 9), ownReference = new Map([[d, 150]]);
  assert.deepEqual(codes({ ownReference, compset: [{ date: d, median: 100, available: 5, soldOut: 0 }] }), ['compset_gap']);
  assert.deepEqual(codes({ ownReference, compset: [{ date: d, median: 100, available: 2, soldOut: 0 }] }), [], 'compset trop petit');
  assert.deepEqual(codes({ ownReference, parity: [{ date: d, channel: 'Canal', seenRate: 140, observedAt: AS_OF }] }), ['parity_gap']);
  const cell = { date: d, roomTypeId: 'x', roomType: 'Classique', planId: 'p', plan: 'BAR', rate: 90, floor: 80, ceiling: 300, minStay: null, closedToArrival: false, stopSell: false };
  assert.deepEqual(codes({ rates: [cell] }), []);
  assert.deepEqual(codes({ rates: [{ ...cell, rate: 60 }] }), ['rate_bounds']);
  assert.deepEqual(codes({ rates: [{ ...cell, minStay: 2 }, { ...cell, date: shiftDate(d, 1), stopSell: true }] }), ['orphan_restrictions']);
});
test('une nuit pleine n\'est pas une remontée faible', () => assert.deepEqual(codes({ nights: withNight(5, { rooms: 40, pickup7: 0 }) }), []));
test('source absente : la règle est écartée, jamais jugée « tout va bien »', () => {
  const r = detectAlerts(input({ reservationsUnavailable: 'Aucun export PMS', forecast: null, forecastUnavailable: 'historique insuffisant', cancellations: null }));
  for (const c of ['overcapacity', 'pickup_weak', 'pace_behind', 'compression', 'low_occupancy', 'cancellations_spike'] as const) { assert.ok(!r.evaluated.includes(c)); assert.ok(r.skipped.some((s) => s.rule === c)); }
  assert.ok(detectAlerts(input({ bookingCurves: curves.slice(0, 5) })).skipped.some((s) => s.rule === 'pickup_strong' && /nuits comparables/.test(s.reason)));
});
test('clés stables : même semaine, même clé ; ordre et contenu déterministes', () => {
  const a = detectAlerts(input({ nights: withNight(10, { rooms: 42 }) })), b = detectAlerts(input({ nights: withNight(11, { rooms: 43 }) }));
  assert.equal(a.alerts[0].dedupe_key, b.alerts[0].dedupe_key);
  assert.deepEqual(a, detectAlerts(input({ nights: withNight(10, { rooms: 42 }) })));
  assert.equal(detectAlerts(input({ nights: withNight(10, { rooms: 42 }), disabledRules: ['overcapacity'] })).alerts.length, 0);
});
test('score : borné, croissant avec l\'ampleur et la proximité, égal à la somme de ses parts', () => {
  for (const n of ['observed', 'computed', 'forecast'] as const) for (let m = 0; m < 2; m += 0.1) for (const l of [0, 5, 10, 20, 60]) {
    const s = scoreAlert(m, l, n);
    assert.equal(s.score, s.parts.reduce((x, p) => x + p.points, 0));
    assert.ok(s.score >= 0 && s.score <= 100 && scoreAlert(m + 0.1, l, n).score >= s.score && scoreAlert(m, l + 1, n).score <= s.score);
  }
  assert.deepEqual([80, 60, 40, 10].map(priorityOf), ['critique', 'haute', 'moyenne', 'information']);
  const a = detectAlerts(input({ nights: withNight(10, { rooms: 42 }) })).alerts[0];
  assert.equal(a.score, a.score_parts.reduce((x, p) => x + p.points, 0));
});
test('plafonds : un signal favorable ou un mois presque fini ne devient jamais critique', () => {
  const ahead = detectAlerts(input({ nights: input().nights.map((n, i) => i < 7 ? { ...n, rooms: 34, lastYearSameLead: { rooms: 1 } } : n) })).alerts.find((a) => a.rule_code === 'pace_ahead')!;
  assert.equal(ahead.priority, 'haute');
  assert.equal(ahead.score, ahead.score_parts.reduce((x, p) => x + p.points, 0));
  const late = detectAlerts(input({ today: '2027-03-28', nights: [], budget: [{ month: '2027-03-01', label: 'mars', target: 100, landing: 10, reason: null }] })).alerts[0];
  assert.equal(late.rule_code, 'budget_gap'); assert.equal(late.priority, 'moyenne');
});
test('seuils : validation explicite', () => {
  assert.equal(parseThresholds({}).ok, true);
  assert.equal(parseThresholds({ paceGapPoints: 1000 }).ok, false);
  assert.equal(parseThresholds({ inconnu: 1 }).ok, false);
  const p = parseThresholds({ paceGapPoints: 12 });
  assert.ok(p.ok && p.value.paceGapPoints === 12 && Object.keys(p.overrides).length === 1);
});
test('courbe : interpolation seulement entre deux relevés proches', () => {
  const p = [{ lead: 30, rooms: 10 }, { lead: 14, rooms: 26 }];
  assert.equal(curveAt(p, 14), 26); assert.equal(curveAt(p, 22), 18);
  assert.equal(curveAt(p, 7), null); assert.equal(curveAt([{ lead: 90, rooms: 1 }, { lead: 14, rooms: 9 }], 40), null);
});
test('atterrissage : une nuit inconnue rend le mois indisponible', () => {
  const nights = Array.from({ length: 28 }, (_, i) => ({ date: shiftDate('2027-02-01', i), past: i < 14, revenue: 100, rooms: 1 }));
  const fc = nights.slice(14).map((n) => ({ date: n.date, revenue: 200 as number | null }));
  assert.equal(monthLandings([{ month: '2027-02-01', target: 1 }], nights, fc)[0].landing, 1400 + 2800);
  const gap = monthLandings([{ month: '2027-02-01', target: 1 }], nights, fc.slice(1))[0];
  assert.equal(gap.landing, null); assert.match(gap.reason!, /1 nuit/);
});

const sn = (date: string, o: Partial<SnapshotNight> = {}): SnapshotNight => ({ date, past: date < TODAY, capacity: 40, rooms: 20, revenue: 2000, pickup1: 1, pickup7: 3, lastYear: { rooms: 30, revenue: 3000, capacity: 40 }, lastYearSameLead: { rooms: 10, revenue: 900 }, ...o });
test('réunion : ratios recalculés sur les totaux, N-1 à la même date pour l\'avenir', () => {
  const def = { key: 'k', label: 'x', from: TODAY, to: shiftDate(TODAY, 1) };
  const f = periodFigures(def, [sn(TODAY), sn(shiftDate(TODAY, 1), { rooms: 40, revenue: 8000 })]);
  assert.equal(f.rooms, 60); assert.equal(f.occupancyPct, 75); assert.equal(f.adr, 10000 / 60); assert.equal(f.revpar, 125); assert.equal(f.pickup7, 6);
  assert.equal(f.comparison!.rooms, 20); assert.equal(f.nature, 'on_the_books');
  const past = periodFigures({ ...def, from: shiftDate(TODAY, -1), to: shiftDate(TODAY, -1) }, [sn(shiftDate(TODAY, -1))]);
  assert.equal(past.comparison!.rooms, 30); assert.equal(past.nature, 'observed'); assert.equal(past.pickup7, null);
});
test('réunion : période incomplète indisponible avec motif, jamais un total partiel', () => {
  const f = periodFigures({ key: 'k', label: 'x', from: TODAY, to: shiftDate(TODAY, 2) }, [sn(TODAY), sn(shiftDate(TODAY, 1), { rooms: null })]);
  assert.equal(f.rooms, null); assert.equal(f.revenue, null); assert.match(f.reason!, /2 nuit\(s\) sur 3/);
});
test('réunion : périodes selon la cadence, mois complets', () => {
  assert.equal(meetingPeriods('daily', TODAY).length, 4);
  const m = meetingPeriods('monthly', '2027-01-31');
  assert.deepEqual(m.map((p) => [p.from, p.to])[0], ['2026-12-01', '2026-12-31']);
  assert.deepEqual(m.map((p) => [p.from, p.to])[2], ['2027-02-01', '2027-02-28']);
});
