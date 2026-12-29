// Tri du carnet, sur DONNÉES SYNTHÉTIQUES. Garantie centrale : écarter n'est ni annuler, ni libérer une chambre.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SCREENING, heldRooms, parseScreeningSettings, screenReservations, type ManualDecision, type ScreeningSettings } from '../../supabase/functions/revenue-api/_shared/bookingScreening.ts';
import { compactReservationHistory } from '../../supabase/functions/revenue-api/_shared/reservationWindow.ts';
import { loadDemandWindow } from '../../supabase/functions/revenue-api/_shared/demandWindow.ts';
import { loadNightlyPosition } from '../../supabase/functions/revenue-api/_modules/lib/nightly.ts';
import { bookingScreeningModule } from '../../supabase/functions/revenue-api/_modules/bookingScreening.ts';
import { summarizeReservationPerformance, type ReservationEventRow } from '../../supabase/functions/revenue-api/_shared/importedData.ts';

const AS_OF = '2027-01-10T09:00:00.000Z', TODAY = '2027-01-10', EXPORT = '2027-01-10T06:00:00.000Z', OLD = '2027-01-03T06:00:00.000Z';
let seq = 0;
const row = (p: Partial<ReservationEventRow>): ReservationEventRow => {
  const id = p.external_reservation_id ?? `R${++seq}`;
  return { source_system: 'topsys', reservation_key: id, external_reservation_id: id, channel_reference: null, status: 'confirmed', booked_at: '2027-01-01T10:00:00Z', source_updated_at: null, cancelled_at: null,
    arrival_date: '2027-01-20', departure_date: '2027-01-22', rooms_count: 1, room_type_id: null, room_type_label: 'DBL', room_revenue: 200, revenue_basis: 'net_of_tax', currency: 'EUR', channel: 'Booking.com',
    segment: null, rate_plan_label: 'FLEX', observed_at: EXPORT, created_at: EXPORT, ...p } as ReservationEventRow;
};
const channel = (p: Partial<ReservationEventRow>) => row({ source_system: 'd_edge', room_type_label: null, ...p });
const settings = (p: Partial<ScreeningSettings>): ScreeningSettings => ({ ...DEFAULT_SCREENING, enabled: true, ...p });
const coverage = [{ sourceSystem: 'topsys', observedAt: EXPORT, coverageStart: '2027-01-10', coverageEnd: '2027-03-31' }];
const run = (events: ReservationEventRow[], s: ScreeningSettings, decisions: ManualDecision[] = [], exports = coverage) =>
  screenReservations(events, { asOf: AS_OF, today: TODAY, settings: s, decisions, referenceSource: 'topsys', exports });
const ids = (r: ReturnType<typeof run>) => r.excluded.map((e) => e.externalReservationId).sort();
const decide = (id: string, decision: ManualDecision['decision'], at = '2027-01-09T10:00:00Z'): ManualDecision => ({ source_system: 'topsys', external_reservation_id: id, decision, reason: 'Vu avec la réception', decided_at: at });
const longStay = { label: 'Longs séjours grossistes', channels: ['Agoda'], minNights: 7, conditions: 'refundable' as const };

test('sans réglage ni décision, rien ne change', () => {
  const events = [row({}), channel({})];
  assert.equal(run(events, DEFAULT_SCREENING).events, events);
});

test('ligne fictive : écartée, sans chambre tenue ; vraie chambre écartée : chambre toujours tenue', () => {
  const events = [row({ external_reservation_id: 'F', room_type_label: 'FICT' }), row({ external_reservation_id: 'V', channel: 'Agoda', departure_date: '2027-01-27' }), row({ external_reservation_id: 'N' })];
  const r = run(events, settings({ fictitiousRoomTypes: ['fict'], stayRules: [longStay] }));
  assert.deepEqual(ids(r), ['F', 'V']);
  const held = heldRooms(r.excluded, 'topsys');
  assert.equal(held.get('2027-01-20'), 1); assert.equal(held.get('2027-01-26'), 1); assert.equal(held.get('2027-01-27'), undefined);
  assert.equal(r.events.length, events.length, 'aucune ligne supprimée');
  const p = summarizeReservationPerformance(r.events, { asOf: AS_OF, startDate: '2027-01-20', endDate: '2027-01-20', configuredReference: 'topsys', hotelRoomCount: 45, hotelCurrency: 'EUR' });
  assert.equal(p.daily[0].roomNightsOtb, 1);
});

test('règle de séjour : canal, durée et conditions doivent tous correspondre', () => {
  const base = { channel: 'Agoda', departure_date: '2027-01-27' };
  const r = run([row({ ...base, external_reservation_id: 'OUI' }), row({ ...base, external_reservation_id: 'NRF', rate_plan_label: 'NRF' }), row({ ...base, external_reservation_id: 'COURT', departure_date: '2027-01-26' }),
    row({ ...base, external_reservation_id: 'AUTRE', channel: 'Site web' }), row({ ...base, external_reservation_id: 'INCONNU', rate_plan_label: null })], settings({ stayRules: [longStay] }));
  assert.deepEqual(ids(r), ['OUI']);
});

test('une annulation du même profil sort aussi des annulations', () => {
  const r = run([row({ channel: 'Agoda', departure_date: '2027-01-27', status: 'cancelled', cancelled_at: '2027-01-05T10:00:00Z' })], settings({ stayRules: [longStay] }));
  assert.equal(r.excludedCancelled, 1); assert.equal(r.events[0].status, 'screened'); assert.equal(r.events[0].cancelled_at, null);
});

test('absente du PMS : douteuse, sauf si récente, hors période couverte ou export sans référence', () => {
  const linked = row({ external_reservation_id: 'P1', channel_reference: 'C1' });
  const events = [linked, channel({ external_reservation_id: 'C1' }), channel({ external_reservation_id: 'ABS' }), channel({ external_reservation_id: 'NEUVE', booked_at: '2027-01-10T01:00:00Z' }),
    channel({ external_reservation_id: 'LOIN', arrival_date: '2027-06-01', departure_date: '2027-06-03' })];
  assert.deepEqual(ids(run(events, settings({ absentFromPms: true }))), ['ABS']);
  const noRef = run([row({}), channel({ external_reservation_id: 'ABS' })], settings({ absentFromPms: true }));
  assert.equal(noRef.excluded.length, 0); assert.equal(noRef.unavailable[0].field, 'absentes du PMS');
  assert.equal(run(events, settings({ absentFromPms: true }), [], []).excluded.length, 0);
});

test('décision manuelle : prioritaire, réversible, dernière en date, et valable sans réglage actif', () => {
  const events = [row({ external_reservation_id: 'A' }), row({ external_reservation_id: 'F', room_type_label: 'FICT' })];
  assert.deepEqual(ids(run(events, DEFAULT_SCREENING, [decide('A', 'exclude')])), ['A']);
  assert.deepEqual(ids(run(events, settings({ fictitiousRoomTypes: ['FICT'] }), [decide('F', 'keep')])), []);
  assert.deepEqual(ids(run(events, DEFAULT_SCREENING, [decide('A', 'auto', '2027-01-09T11:00:00Z'), decide('A', 'exclude')])), []);
  assert.deepEqual(ids(run(events, DEFAULT_SCREENING, [decide('A', 'exclude', '2027-01-11T10:00:00Z')])), [], 'une décision future ne change pas un calcul passé');
});

test('une réservation du canal écartée l\'est aussi au PMS, sans doubler', () => {
  const r = run([row({ external_reservation_id: 'P1', channel_reference: 'C1', channel: null, rate_plan_label: null, departure_date: '2027-01-27' }),
    channel({ external_reservation_id: 'C1', channel: 'Agoda', departure_date: '2027-01-27' })], settings({ stayRules: [longStay] }));
  assert.deepEqual(ids(r), ['C1', 'P1']); assert.equal(heldRooms(r.excluded, 'topsys').get('2027-01-21'), 1);
});

test('arrivée proche écartée : signalée ; séjour déjà commencé : compté', () => {
  const p = { channel: 'Agoda' };
  const r = run([row({ ...p, external_reservation_id: 'AUJ', arrival_date: TODAY, departure_date: '2027-01-17' }), row({ ...p, external_reservation_id: 'EN', arrival_date: '2027-01-08', departure_date: '2027-01-15' })], settings({ stayRules: [longStay] }));
  assert.deepEqual(ids(r), ['AUJ']); assert.deepEqual(r.arrivingSoon.map((e) => e.externalReservationId), ['AUJ']);
});

test('annulée au canal, active au PMS : listée, jamais écartée d\'office', () => {
  const r = run([row({ external_reservation_id: 'P1', channel_reference: 'C1' }), channel({ external_reservation_id: 'C1', status: 'cancelled', cancelled_at: '2027-01-05T00:00:00Z' })], settings({}));
  assert.equal(r.excluded.length, 0); assert.equal(r.cancelledInChannel[0].pmsReservationId, 'P1');
});

test('réglages : une valeur invalide ou inconnue est refusée', () => {
  assert.ok(parseScreeningSettings({ enabled: true, stayRules: [longStay] }).ok);
  for (const bad of [null, [], { enabled: 'oui' }, { autre: 1 }, { arrivingSoonDays: 90 }, { stayRules: [{ ...longStay, channels: [] }] }, { stayRules: [{ ...longStay, minNights: 0 }] }]) assert.ok(!parseScreeningSettings(bad).ok, JSON.stringify(bad));
});

// --- Lecture complète, client de base simulé ---
type Tables = Record<string, unknown[] | { error: { code: string } }>;
const client = (events: ReservationEventRow[], tables: Tables) => {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  return { calls, rpc: async (name: string, args: Record<string, string | null>) => {
    calls.push({ name, args });
    if (name !== 'reservation_events_engine_window') return { data: { version: 1 }, error: null };
    const w = compactReservationHistory(events, { startDate: args.p_start!, endDate: args.p_end!, asOf: args.p_as_of!, sinceIso: args.p_since });
    const cut = w.counts.baseline;
    return { error: null, data: { baseline: w.events.slice(0, cut), changes: w.events.slice(cut), counts: w.counts,
      exports: w.exports.map((x) => ({ source_system: x.sourceSystem, observed_at: x.observedAt, coverage_start: x.coverageStart, coverage_end: x.coverageEnd, rows: x.rows })),
      source_stats: w.sourceStats.map((s) => ({ source_system: s.sourceSystem, exports: s.exports, last_observed_at: s.lastObservedAt })) } };
  }, from: (t: string) => {
    const v = tables[t] ?? [], bad = Array.isArray(v) ? null : v.error, rows = Array.isArray(v) ? v : [];
    const q: any = new Proxy({}, { get: (_o, k) => k === 'maybeSingle' || k === 'single' ? async () => ({ data: rows[0] ?? null, error: bad })
      : k === 'range' ? async (a: number, b: number) => ({ data: bad ? null : rows.slice(a, b + 1), error: bad })
      : k === 'then' ? (f: (x: unknown) => unknown) => Promise.resolve({ data: bad ? null : rows, error: bad }).then(f) : () => q });
    return q;
  } };
};
const hotel = { id: 'h', organization_id: 'o', name: 'H', room_count: 3, timezone: 'Europe/Paris', currency: 'EUR', rate_floor: null, rate_ceiling: null, max_rate_change_pct: null, segment: null };
const config = (s: unknown, decisions: unknown[] = []): Tables => ({ hotel_booking_screening_settings: [{ settings: s, version: 1, updated_at: AS_OF }], hotel_booking_screening_decisions: decisions,
  hotel_parameters_profiles: [{ demand_thresholds: { pricing_v1: { reservation_reference_source_system: 'topsys' } } }] });
const range = { startDate: TODAY, endDate: '2027-02-28', asOf: AS_OF, sinceIso: AS_OF };

test('lecture : tri appliqué, brut conservé ; migration absente = aucun tri ; réglage invalide = refus', async () => {
  const events = [row({ external_reservation_id: 'F', room_type_label: 'FICT' }), row({}), channel({ external_reservation_id: 'ABS' }), row({ external_reservation_id: 'L', channel_reference: 'X' })];
  const load = (t: Tables) => loadDemandWindow(client(events, t), hotel, range, 'topsys');
  const a = await load(config({ enabled: true, fictitiousRoomTypes: ['FICT'], absentFromPms: true }));
  assert.ok(a.status === 'ok');
  assert.deepEqual(a.window.screening.excluded.map((e) => e.externalReservationId).sort(), ['ABS', 'F'], 'la couverture du dernier export PMS est relue même en lecture « état courant »');
  assert.ok(a.window.rawEvents.every((e) => e.status === 'confirmed'));
  const none = await load({ hotel_booking_screening_settings: { error: { code: 'PGRST205' } }, hotel_booking_screening_decisions: { error: { code: 'PGRST205' } } });
  assert.ok(none.status === 'ok' && none.window.screening.excluded.length === 0);
  assert.equal((await load(config({ enabled: 'x' }))).status, 'error');
  assert.equal((await load({ hotel_booking_screening_settings: { error: { code: '57014' } } })).status, 'error');
});

test('position nuit par nuit : demande sans la réservation, chambre toujours tenue, pickup sans fausse baisse', async () => {
  const visa = { external_reservation_id: 'V', channel: 'Agoda', departure_date: '2027-01-27' }, n = { external_reservation_id: 'N' };
  const events = [row({ ...visa, observed_at: OLD }), row({ ...n, observed_at: OLD }), row(visa), row(n)];
  const pos = await loadNightlyPosition({ supabase: client(events, config({ enabled: true, stayRules: [longStay] })), hotel, now: () => new Date(AS_OF) }, '2027-01-20', '2027-01-23', { withLastYear: false });
  assert.ok(pos.ok);
  assert.deepEqual(pos.value.nights.map((x) => [x.rooms, x.heldRooms, x.pickup7]), [[1, 1, 0], [1, 1, 0], [0, 1, 0], [0, 1, 0]]);
});

test('module : droits, motif obligatoire, réglage refusé, aucune donnée nominative', async () => {
  const events = [row({ external_reservation_id: 'F', room_type_label: 'FICT' }), row({ external_reservation_id: 'N' })];
  const sb = client(events, config({ enabled: true, fictitiousRoomTypes: ['FICT'] }));
  const call = (method: 'GET' | 'POST', path: string, body: unknown = {}, role = 'revenue_manager') => bookingScreeningModule({ supabase: sb, profile: { id: 'u', organization_id: 'o', role, email: null }, aal: 'aal1', method, path,
    searchParams: new URLSearchParams(), headers: new Headers(), readJson: async () => body, now: () => new Date(AS_OF), hotel });
  const g = (await call('GET', ''))!;
  assert.equal(g.status, 200);
  assert.deepEqual([(g.body.excluded as unknown[]).length, (g.body.counted as unknown[]).length], [1, 1]);
  assert.ok(!/guest|raw_payload|name/i.test(JSON.stringify(g.body)));
  const d = { sourceSystem: 'topsys', reservationId: 'N', decision: 'exclude', reason: 'Visa' };
  assert.equal((await call('POST', 'decisions', { decisions: [d] }, 'analyst'))!.status, 403);
  assert.equal((await call('POST', 'decisions', { decisions: [{ ...d, reason: ' ' }] }))!.status, 400);
  assert.equal((await call('POST', 'decisions', { decisions: [d] }))!.status, 200);
  assert.equal((await call('POST', 'settings', { settings: { enabled: 1 }, version: 1 }))!.status, 400);
  assert.equal(await call('GET', 'inconnu'), null);
});
