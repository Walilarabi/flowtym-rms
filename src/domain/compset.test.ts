import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildParity, buildRateGrid, classify, compsetQuality, detectRateChanges, indexMappings, nightHistory, summarizePositioning,
  type CompsetCriteria, type CompsetMember, type CompsetObservation, type OwnChannelObservation, type OwnRate,
} from '../../supabase/functions/revenue-api/_shared/compset.ts';

const asOf = '2027-01-10T08:00:00Z', D = '2027-02-01';
const criteria: CompsetCriteria = { asOf, currency: 'EUR', maxAgeHours: 72, roomTypeId: 'rt-std', los: 1, guests: 2, channel: 'OTA', plan: 'BAR', referenceLabel: 'Standard', referenceRoomTypeId: 'rt-std' };
const members: CompsetMember[] = ['a', 'b', 'c'].map((competitorId) => ({ competitorId, name: competitorId.toUpperCase(), weight: 1, activeFrom: null, activeTo: null }));
let seq = 0;
const obs = (o: Partial<CompsetObservation>): CompsetObservation => ({
  id: `o${seq++}`, competitorId: 'a', competitorName: 'A', stayDate: D, observedAt: '2027-01-09T08:00:00Z', source: 'import', status: 'available', rate: 100, currency: 'EUR',
  roomLabel: 'Standard', planLabel: 'BAR', los: 1, guests: 2, channel: 'OTA', breakfast: null, refundable: null, ...o,
});
const own = (rate: number | null, stopSell = false): Map<string, OwnRate> => new Map([[D, { rate, source: 'planning', asOf, stopSell }]]);
const grid = (observations: CompsetObservation[], extra: Partial<Parameters<typeof buildRateGrid>[0]> = {}) =>
  buildRateGrid({ dates: [D], members, observations, mappings: [], own: own(120), criteria, minimumHotels: 3, ...extra });
const three = (a: number, b: number, c: number) => [obs({ rate: a }), obs({ competitorId: 'b', rate: b }), obs({ competitorId: 'c', rate: c })];

test('grille : médiane, extrêmes, rang (1 = le plus cher) et indice', () => {
  const [d] = grid(three(100, 110, 150)).days;
  assert.deepEqual([d.minimum, d.median, d.maximum, d.rank, d.rankOf], [100, 110, 150, 2, 4]);
  assert.ok(Math.abs(d.index! - 109.09) < 0.02);
  assert.equal(d.unavailableReason, null);
});

test('complet et absence de relevé restent distincts ; sous le minimum, ni rang ni indice', () => {
  const [d] = grid([obs({}), obs({ competitorId: 'b', status: 'sold_out', rate: null })]).days;
  assert.deepEqual(d.cells.map((c) => c.state), ['available', 'sold_out', 'missing']);
  assert.deepEqual([d.soldOut, d.missing, d.rank, d.index], [1, 1, null, null]);
  assert.match(d.unavailableReason!, /1 concurrent.*3 requis/);
});

test('relevé périmé : affiché mais exclu de la médiane', () => {
  const [d] = grid([...three(100, 110, 150).slice(0, 2), obs({ competitorId: 'c', rate: 900, observedAt: '2027-01-01T08:00:00Z' })]).days;
  assert.equal(d.cells[2].stale, true);
  assert.equal(d.maximum, 110);
  assert.equal(d.index, null);
});

test('tarif inconnu ou vente fermée : pas de position, la médiane reste', () => {
  for (const o of [own(null), own(120, true), new Map<string, OwnRate>()]) {
    const [d] = grid(three(100, 110, 150), { own: o }).days;
    assert.deepEqual([d.median, d.rank, d.index], [110, null, null]);
    assert.ok(d.unavailableReason);
  }
});

test('comparabilité : dimensions, devise, futur, catégorie', () => {
  const none = indexMappings([]);
  const reason = (o: Partial<CompsetObservation>, m = none) => { const r = classify(obs(o), criteria, m); return r.ok ? 'ok' : r.reason; };
  assert.equal(reason({}), 'ok');
  assert.equal(reason({ los: 3 }), 'los');
  assert.equal(reason({ guests: 1 }), 'guests');
  assert.equal(reason({ channel: 'Autre' }), 'channel');
  assert.equal(reason({ planLabel: 'NR' }), 'plan');
  assert.equal(reason({ currency: 'USD' }), 'currency');
  assert.equal(reason({ observedAt: '2027-01-11T08:00:00Z' }), 'future');
  assert.equal(reason({ status: 'unknown', rate: null }), 'status');
  assert.equal(reason({ roomLabel: 'Suite' }), 'category_unmapped');
  assert.equal(reason({ roomLabel: 'suite ' }, indexMappings([{ competitorId: 'a', label: 'Suite', roomTypeId: 'rt-std', quality: 'approximate' }])), 'ok');
  assert.equal(reason({ roomLabel: 'Suite' }, indexMappings([{ competitorId: 'a', label: 'Suite', roomTypeId: 'rt-sup', quality: 'comparable' }])), 'category_other');
  assert.equal(reason({}, indexMappings([{ competitorId: 'a', label: 'Standard', roomTypeId: null, quality: 'not_comparable' }])), 'category_not_comparable');
  const open = classify(obs({ los: null, roomLabel: null }), criteria, none);
  assert.ok(open.ok && open.unspecified.join() === 'durée,catégorie');
});

test('dates d’activité et pondération des membres', () => {
  const m = [{ ...members[0], weight: 3 }, members[1], { ...members[2], activeFrom: '2027-03-01' }];
  const [d] = grid(three(100, 200, 500), { members: m, minimumHotels: 2 }).days;
  assert.equal(d.cells[2].state, 'inactive');
  assert.deepEqual([d.weightedAverage, d.maximum], [125, 200]);
});

test('variations depuis le relevé précédent, seuil et changement de disponibilité', () => {
  const before = '2027-01-08T08:00:00Z';
  const { days } = grid([
    obs({ rate: 110 }), obs({ rate: 100, observedAt: before }),
    obs({ competitorId: 'b', status: 'sold_out', rate: null }), obs({ competitorId: 'b', rate: 90, observedAt: before }),
    obs({ competitorId: 'c', rate: 101 }), obs({ competitorId: 'c', rate: 100, observedAt: before }),
  ]);
  const changes = detectRateChanges(days, 3);
  assert.deepEqual(changes.map((c) => [c.competitorId, c.kind, c.changePct]), [['b', 'sold_out', null], ['a', 'increase', 10]]);
  assert.equal(detectRateChanges(days, 0).length, 3);
});

test('positionnement et qualité ne comptent que les nuits calculables', () => {
  const { days } = grid(three(100, 100, 100), { dates: [D, '2027-02-02'] });
  assert.deepEqual(summarizePositioning(days), { nights: 2, compared: 1, averageIndex: 120, above: 1, aligned: 0, below: 0 });
  assert.equal(summarizePositioning([]).averageIndex, null);
  const q = compsetQuality(days, members);
  assert.deepEqual([q[0].expected, q[0].observed, q[0].coveragePct, q[0].medianAgeHours], [2, 1, 50, 24]);
});

test('historique d’une nuit : ordre chronologique, un point par instant, prix le plus bas', () => {
  const [a] = nightHistory([obs({ rate: 130 }), obs({ rate: 120 }), obs({ rate: 100, observedAt: '2027-01-02T08:00:00Z' }), obs({ rate: 1, los: 2 })], members, [], criteria);
  assert.deepEqual(a.points.map((p) => p.rate), [100, 120]);
});

test('parité : sous-cotation, tolérance, et aucun verdict sans canal direct frais', () => {
  const row = (o: Partial<OwnChannelObservation>): OwnChannelObservation => ({ id: 'x', stayDate: D, channel: 'Site', observedAt: '2027-01-09T08:00:00Z', rate: 100, status: 'available', los: 1, guests: 2, source: 'manual', conditions: null, direct: true, ...o });
  const run = (rows: OwnChannelObservation[]) => buildParity(rows, { asOf, maxAgeHours: 72, tolerancePct: 1, los: 1, guests: 2 })[0];
  const under = run([row({}), row({ channel: 'OTA', direct: false, rate: 92 })]);
  assert.equal(under.state, 'undercut');
  assert.equal(under.channels.find((c) => !c.direct)!.gapPct, -8);
  assert.equal(run([row({}), row({ channel: 'OTA', direct: false, rate: 100.5 })]).state, 'aligned');
  assert.equal(run([row({}), row({ channel: 'OTA', direct: false, rate: 110 })]).state, 'direct_lower');
  const none = run([row({ observedAt: '2027-01-01T08:00:00Z' }), row({ channel: 'OTA', direct: false })]);
  assert.equal(none.state, 'unavailable');
  assert.match(none.reason!, /direct/);
  assert.equal(run([row({ los: 2 })]), undefined);
});
