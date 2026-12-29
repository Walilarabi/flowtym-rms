/** Contrats, résilience et écriture contrôlée des connecteurs. Toutes les réponses sont SYNTHÉTIQUES ; aucun réseau. */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { mapCloudbedsReservation, CloudbedsConnector } from '../../supabase/functions/revenue-api/_shared/connectivity/adapters/cloudbeds.ts';
import { FlowtymPmsConnector, FlowtymPmsWriteFormat } from '../../supabase/functions/revenue-api/_shared/connectivity/adapters/flowtymPms.ts';
import { FLOWTYM_PMS_CONTRACT, flowtymContractDocument, flowtymWriteSchema, schemaErrors } from '../../supabase/functions/revenue-api/_shared/connectivity/adapters/flowtymPmsContract.ts';
import { localDate, mapMewsReservation } from '../../supabase/functions/revenue-api/_shared/connectivity/adapters/mews.ts';
import { SIMULATED_PROVIDERS, simulatedConnector, simulatedHttp, type Scenario, type SimulatedProvider } from '../../supabase/functions/revenue-api/_shared/connectivity/adapters/syntheticFixtures.ts';
import type { ConnectorReadPort, HttpRequest, ReadPage, WriteBatch } from '../../supabase/functions/revenue-api/_shared/connectivity/connectorPorts.ts';
import { PROVIDERS } from '../../supabase/functions/revenue-api/_shared/connectivity/providers.ts';
import { ConnectorError, errorFromStatus, parseRetryAfter, retryDelaySeconds, withCallBudget } from '../../supabase/functions/revenue-api/_shared/connectivity/resilience.ts';
import { contentKey, outcomeOf, reconcileSnapshot, runRead } from '../../supabase/functions/revenue-api/_shared/connectivity/syncEngine.ts';
import { AuthorisedWriteTransport, SimulationWriteTransport, validateWriteBatch } from '../../supabase/functions/revenue-api/_shared/connectivity/writeTransport.ts';

const asOf = '2027-01-10T08:00:00.000Z', window = { from: '2027-02-01', to: '2027-03-02' };
const read = (p: SimulatedProvider, flow: ReadPageFlow = 'reservations', scenario: Scenario = 'nominal', attempt = 1, modifiedSince: string | null = null) =>
  runRead(simulatedConnector(p, simulatedHttp(p, { scenario, attempt, from: window.from, asOf }), asOf, 'Europe/Paris'), flow, { window, modifiedSince, asOf });
type ReadPageFlow = Parameters<ConnectorReadPort['readPage']>[0];
const isCode = (code: string) => (e: unknown) => e instanceof ConnectorError && e.code === code;

test('chaque adaptateur lit les mêmes séjours et produit des enregistrements canoniques valides', async () => {
  for (const p of SIMULATED_PROVIDERS) {
    const r = await read(p);
    assert.equal(r.records.length, 12, p); assert.equal(r.skipped.length, 0, p);
    assert.deepEqual(r.cursorAfter, { modifiedSince: asOf });
    assert.equal(r.records.reduce((s, x) => s + Number(x.data.room_revenue), 0), 3140, p);
    assert.ok(r.records.every((x) => x.data.revenue_basis === (p === 'cloudbeds' ? 'unknown' : 'net_of_tax')), p);
  }
  assert.equal((await read('mews')).pages, 2);
});

test('tout flux annoncé « simulé » au catalogue s’exécute ; les autres sont refusés', async () => {
  for (const p of PROVIDERS) for (const [flow, state] of Object.entries(p.reads)) {
    if (state === 'simulated') assert.ok((await read(p.id as SimulatedProvider, flow as ReadPageFlow)).records.length > 0, `${p.id} ${flow}`);
    else if ((SIMULATED_PROVIDERS as readonly string[]).includes(p.id)) await assert.rejects(read(p.id as SimulatedProvider, flow as ReadPageFlow), isCode('FLOW_NOT_VERIFIED'));
  }
  assert.ok(PROVIDERS.every((p) => p.status !== 'ready'), 'aucun fournisseur prouvé en environnement éditeur');
  assert.ok(PROVIDERS.filter((p) => p.status === 'blocked' || p.status === 'to_build').every((p) => !Object.values(p.reads).includes('simulated') && p.needs.length > 0));
});

test('contrat FLOWTYM PMS : schéma publié identique au code, ligne hors contrat écartée, enveloppe fautive refusée', async () => {
  assert.deepEqual(JSON.parse(readFileSync(new URL('../../docs/api/flowtym-pms-1.0.schema.json', import.meta.url), 'utf8')), JSON.parse(JSON.stringify(flowtymContractDocument())));
  const r = await read('flowtym_pms', 'reservations', 'invalid_rows');
  assert.equal(r.records.length, 10);
  assert.match(r.skipped.map((s) => s.reason).join(), /manquant.*champ non prévu/);
  const connector = (body: unknown) => new FlowtymPmsConnector({ baseUrl: 'https://x.invalid', propertyId: 'P', token: 't' }, async () => ({ status: 200, headers: {}, body }), () => new Date(asOf));
  const req = { window, modifiedSince: null, asOf }, page = { contract: FLOWTYM_PMS_CONTRACT, propertyId: 'P', flow: 'rates', generatedAt: '2027-01-01T00:00:00Z', nextCursor: null, items: [] };
  assert.deepEqual((await connector(page).readPage('rates', req, null)).records, []);
  for (const bad of [null, { ...page, contract: 'flowtym-pms/2.0' }, { ...page, flow: 'history' }, { ...page, items: 'x' }, { ...page, extra: 1 }]) await assert.rejects(connector(bad).readPage('rates', req, null), isCode('CONTRACT_VIOLATION'));
});

test('Mews : date locale de l’hôtel, non-présentation, devises mêlées, états non repris', () => {
  assert.equal(localDate('2027-02-01T23:30:00Z', 'Europe/Paris'), '2027-02-02');
  const r = { Id: 'r', State: 'Canceled', CancellationReason: 'NoShow', ScheduledStartUtc: '2027-02-01T14:00:00Z', ScheduledEndUtc: '2027-02-03T10:00:00Z' };
  const item = (Currency: string, extra = {}) => ({ Id: Currency, ServiceOrderId: 'r', Type: 'SpaceOrder', AccountingState: 'Open', Amount: { Currency, NetValue: 100, GrossValue: 110 }, ...extra });
  const map = (items: ReturnType<typeof item>[], patch = {}) => { const m = mapMewsReservation({ ...r, ...patch }, items, 'Europe/Paris'); assert.ok('record' in m); return m.record.data; };
  assert.equal(map([]).status, 'no_show');
  assert.equal(map([]).room_revenue, null);
  assert.equal(map([item('EUR'), item('EUR', { AccountingState: 'Canceled' }), item('EUR', { Type: 'ProductOrder' })]).room_revenue, 100);
  assert.deepEqual([map([item('EUR'), item('USD')]).room_revenue, map([item('EUR'), item('USD')]).revenue_basis], [null, 'unknown']);
  assert.ok('skipped' in mapMewsReservation({ ...r, State: 'Requested' }, [], 'Europe/Paris'));
});

test('Cloudbeds : une ligne par chambre, chambre annulée seule, success=false refusé', async () => {
  const m = mapCloudbedsReservation({ reservationID: '1', status: 'confirmed', dateCancelledUTC: '', reservationCheckIn: '2027-02-01', reservationCheckOut: '2027-02-03', propertyCurrency: 'EUR', rooms: [{ subReservationID: '1-1', detailedRoomRates: { a: 80, b: '90' } }, { subReservationID: '1-2', roomStatus: 'cancelled' }] });
  assert.deepEqual(m.records.map((x) => [x.key, x.data.status, x.data.room_revenue]), [['1-1', 'confirmed', 170], ['1-2', 'cancelled', null]]);
  const c = new CloudbedsConnector({ baseUrl: 'https://x.invalid', propertyId: '1', apiKey: 'k', currency: 'EUR' }, async () => ({ status: 200, headers: {}, body: { success: false, message: 'x' } }), () => new Date(asOf));
  await assert.rejects(c.readPage('reservations', { window, modifiedSince: null, asOf }, null), isCode('REQUEST_REFUSED'));
});

test('erreurs : passagères relancées, définitives non ; seules les pannes comptent pour le disjoncteur', () => {
  const now = new Date(asOf), kind = (s: number) => { const e = errorFromStatus('X', s, null, now); return [e.code, e.retryable, e.outage]; };
  assert.deepEqual(kind(429), ['RATE_LIMITED', true, false]); assert.deepEqual(kind(503), ['UNAVAILABLE', true, true]); assert.deepEqual(kind(408), ['UNAVAILABLE', true, true]);
  assert.deepEqual(kind(401), ['AUTH_REFUSED', false, false]); assert.deepEqual(kind(422), ['REQUEST_REFUSED', false, false]);
  assert.equal(parseRetryAfter('30', now), 30); assert.equal(parseRetryAfter('Sun, 10 Jan 2027 08:01:00 GMT', now), 60); assert.equal(parseRetryAfter('x', now), null);
});

test('relance : délai exponentiel plafonné, jamais sous Retry-After ; échec définitif à la dernière tentative', async () => {
  assert.deepEqual([1, 2, 3].map((n) => retryDelaySeconds(n, 0)), [15, 30, 60]);
  assert.equal(retryDelaySeconds(1, 1), 23); assert.equal(retryDelaySeconds(20, 1), 3600); assert.equal(retryDelaySeconds(1, 0, { retryAfter: 90 }), 90);
  const fail = async (scenario: Scenario, attempt: number) => { try { await read('mews', 'reservations', scenario, attempt); } catch (e) { return outcomeOf(e, attempt, 3, 0); } return null; };
  assert.equal((await fail('rate_limited', 1))!.outcome, 'retry'); assert.equal(await fail('rate_limited', 2), null);
  assert.deepEqual([(await fail('outage', 2))!.outcome, (await fail('outage', 3))!.outcome], ['retry', 'dead_letter']);
  assert.deepEqual([(await fail('auth_refused', 1))!.outcome, (await fail('auth_refused', 1))!.retryInSeconds], ['dead_letter', null]);
  const internal = outcomeOf(new Error('secret interne'), 1, 3, 0);
  assert.equal(internal.outcome, 'dead_letter'); assert.doesNotMatch(internal.error.message, /secret/);
});

test('moteur : pagination, doublons, boucle de jeton, plafonds de pages, de fenêtre et d’appels', async () => {
  const port = (pages: ReadPage[], loop = false): ConnectorReadPort => { let i = 0; return { providerId: 'x', flows: ['rates'], readPage: async () => loop ? { records: [], skipped: [], next: 'même' } : pages[i++] }; };
  const req = { window, modifiedSince: null, asOf }, rec = (key: string, v: number) => ({ key, data: { v } });
  const r = await runRead(port([{ records: [rec('a', 1), rec('b', 1)], skipped: [], next: '2' }, { records: [rec('a', 2)], skipped: [], next: null }]), 'rates', req);
  assert.deepEqual([r.records.length, r.duplicates, r.pages, r.records[0].data.v], [2, 1, 2, 2]);
  await assert.rejects(runRead(port([], true), 'rates', req), isCode('CONTRACT_VIOLATION'));
  await assert.rejects(runRead(port([{ records: [], skipped: [], next: '2' }]), 'rates', req, { maxPages: 1 }), isCode('TOO_MANY_PAGES'));
  await assert.rejects(runRead(port([]), 'rates', { ...req, window: { from: '2027-01-01', to: '2027-12-31' } }), isCode('WINDOW_TOO_LARGE'));
  const b = withCallBudget(async () => ({ status: 200, headers: {}, body: null }), 1), any = { method: 'GET', url: '', headers: {} } as HttpRequest;
  await b.http(any); await assert.rejects(b.http(any), isCode('CALL_BUDGET_EXHAUSTED')); assert.equal(b.calls(), 1);
});

test('incrément et rapprochement : créé, modifié, annulé ; une absence n’est signalée que sur une photo complète', async () => {
  for (const p of SIMULATED_PROVIDERS) {
    const full = await read(p), delta = await read(p, 'reservations', 'nominal', 1, '2027-01-09T08:00:00.000Z');
    const { summary, state } = reconcileSnapshot(full.records, delta.records, 'delta');
    assert.deepEqual([summary.created, summary.modified, summary.cancelled, summary.missing, state.length], [1, 1, 1, 0, 13], p);
    assert.equal(reconcileSnapshot(full.records, full.records, 'full').summary.unchanged, 12);
    assert.equal(reconcileSnapshot(full.records, full.records.slice(1), 'full').summary.missing, 1);
  }
});

const batch: WriteBatch = { flow: 'rates', items: [{ stayDate: '2027-02-01', roomTypeCode: 'STD', ratePlanCode: 'BAR', amount: 120, currency: 'EUR' }] };
const format = new FlowtymPmsWriteFormat({ baseUrl: 'https://x.invalid', propertyId: 'P' }), bounds = { minRate: 80, maxRate: 400 }, opts = { idempotencyKey: 'cle-de-test', dryRun: false };

test('écriture simulée : demande conforme au contrat, marquée essai, jamais envoyée, sans secret', async () => {
  const r = await new SimulationWriteTransport(format, bounds).write(batch, opts);
  assert.equal(r.sent, false); assert.equal((r.request.body as { dryRun: boolean }).dryRun, true); assert.equal(r.request.headers['idempotency-key'], 'cle-de-test');
  assert.deepEqual(schemaErrors(flowtymWriteSchema('rates'), r.request.body), []);
  assert.ok(!('authorization' in r.request.headers));
});

test('écriture : bornes, doublons et durées incohérentes refusés', async () => {
  const items = batch.items as Extract<WriteBatch, { flow: 'rates' }>['items'];
  assert.match(validateWriteBatch({ flow: 'rates', items: [{ ...items[0], amount: 50 }] }, bounds).join(), /plancher/);
  assert.match(validateWriteBatch({ flow: 'rates', items: [items[0], items[0]] }, bounds).join(), /double/);
  assert.match(validateWriteBatch({ flow: 'restrictions', items: [{ stayDate: '2027-02-01', roomTypeCode: 'S', ratePlanCode: 'B', minStay: 4, maxStay: 2, closedToArrival: false, closedToDeparture: false, stopSell: false }] }, bounds).join(), /durée minimale/);
  await assert.rejects(new SimulationWriteTransport(format, bounds).write({ flow: 'rates', items: [] }, opts), isCode('INVALID_COMMAND'));
});

test('écriture réelle : refusée sans autorisation, périmée, ou sans client HTTP', async () => {
  let sent = 0; const http = async () => { sent++; return { status: 200, headers: {}, body: { accepted: 1 } }; }, now = () => new Date(asOf);
  const auth = { hotelAgreementRef: 'A', providerCertificationRef: 'C', approvedByUserId: 'U', expiresAt: '2027-02-01T00:00:00Z' };
  for (const [a, h] of [[null, http], [{ ...auth, expiresAt: '2027-01-01T00:00:00Z' }, http], [{ ...auth, providerCertificationRef: '' }, http], [auth, null]] as const) await assert.rejects(new AuthorisedWriteTransport(format, bounds, a, h, now).write(batch, opts), isCode('WRITE_NOT_AUTHORISED'));
  assert.equal(sent, 0);
  assert.equal((await new AuthorisedWriteTransport(format, bounds, auth, http, now).write(batch, opts)).sent, true); assert.equal(sent, 1);
});

test('clé d’idempotence : stable à contenu égal, différente sinon', async () => {
  assert.equal(await contentKey('w', { a: 1, b: 2 }), await contentKey('w', { b: 2, a: 1 }));
  assert.notEqual(await contentKey('w', { a: 1 }), await contentKey('w', { a: 2 }));
});

test('aucun accès réseau dans les connecteurs, et l’API ne construit jamais d’envoi autorisé', () => {
  const root = new URL('../../supabase/functions/revenue-api/', import.meta.url);
  const files = ['_shared/connectivity/', '_shared/connectivity/adapters/'].flatMap((d) => readdirSync(new URL(d, root)).filter((f) => f.endsWith('.ts')).map((f) => d + f)).concat('_modules/connectors.ts');
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(f, root), 'utf8'), /(?<![.\w"'`])fetch\s*\(|Deno\.env/, f);
  assert.match(readFileSync(new URL('_modules/connectors.ts', root), 'utf8'), /new AuthorisedWriteTransport\(format, bounds, null, null, ctx\.now\)/);
});
