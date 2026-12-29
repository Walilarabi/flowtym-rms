import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultGuardrails, evaluateGuardrails, parseGuardrails, type Guardrails, type ProposedChange, type RateChange } from '../../supabase/functions/revenue-api/_shared/automationGuardrails.ts';
import { rollbackRun, simulateRun, type RunCandidate } from '../../supabase/functions/revenue-api/_shared/automationRunner.ts';

const NOW = '2027-03-01T10:00:00.000Z';
const HOUR = 3_600_000;
const G: Guardrails = {
  minRate: 80, maxRate: 300, maxChangePct: 8, maxCumulative24hPct: 12, minConfidence: 70, maxChangesPer24h: 3, maxDataAgeHours: 24,
  anomalyDeviationPct: 40, maxItemsPerRun: 50, minLeadDays: 1, lockedPeriods: [{ from: '2027-04-01', to: '2027-04-05', label: 'Salon' }], sensitiveDates: [{ date: '2027-05-01', label: '' }],
};
const CTX = { now: NOW, today: '2027-03-01', emergencyStop: false, alreadyAccepted: 0 };
const change = (o: Partial<ProposedChange> = {}): ProposedChange => ({
  stayDate: '2027-03-20', currency: 'EUR', hotelCurrency: 'EUR', currentRate: 150, proposedRate: 156, channelRate: 150, planFloor: null, planCeiling: null,
  confidence: 90, qualityStatus: 'valid', occupancyPct: 60, recommendationAt: '2027-03-01T08:00:00Z', reservationsAt: '2027-03-01T07:00:00Z', rateObservedAt: '2027-03-01T07:00:00Z',
  history: [], neighbourRates: [148, 150, 152, 149], ...o,
});
const blockedBy = (o: Partial<ProposedChange>, ctx = CTX, g = G) => evaluateGuardrails(change(o), g, ctx).rules.filter((r) => r.status === 'block').map((r) => r.code);
/** Générateur déterministe : un échec est rejouable. */
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };

test('un changement conforme passe toutes les règles', () => assert.deepEqual(blockedBy({}), []));
test('chaque règle bloque pour sa propre raison', () => {
  assert.deepEqual(blockedBy({}, { ...CTX, emergencyStop: true }), ['emergency_stop']);
  assert.deepEqual(blockedBy({}, { ...CTX, alreadyAccepted: 50 }), ['volume']);
  assert.deepEqual(blockedBy({ confidence: 69 }), ['confidence']);
  assert.deepEqual(blockedBy({ confidence: null }), ['confidence']);
  assert.deepEqual(blockedBy({ stayDate: '2027-04-03' }), ['locked_period']);
  assert.deepEqual(blockedBy({ stayDate: '2027-05-01' }), ['sensitive_date']);
  assert.deepEqual(blockedBy({ stayDate: '2027-03-01' }), ['lead_time']);
  assert.deepEqual(blockedBy({ proposedRate: 163 }), ['max_change']);
  assert.deepEqual(blockedBy({ planCeiling: 155 }), ['bounds']);
  assert.deepEqual(blockedBy({ qualityStatus: 'degraded' }), ['consistency']);
  assert.deepEqual(blockedBy({ currency: 'USD' }), ['consistency']);
  assert.deepEqual(blockedBy({ channelRate: 149 }), ['consistency']);
  assert.deepEqual(blockedBy({ neighbourRates: [90, 91, 92, 93] }), ['anomaly']);
  assert.deepEqual(blockedBy({ neighbourRates: [150] }), ['anomaly'], 'une anomalie non vérifiable bloque');
  const h = (n: number, from: number, to: number): RateChange => ({ at: new Date(Date.parse(NOW) - n * HOUR).toISOString(), from, to });
  assert.deepEqual(blockedBy({ history: [h(20, 150, 151), h(10, 151, 150), h(5, 150, 150)] }), ['frequency']);
  assert.deepEqual(blockedBy({ history: [h(10, 138, 150)] }), ['cumulative_24h']);
  assert.deepEqual(blockedBy({ history: [h(30, 100, 150)] }), [], 'un changement de plus de 24 h ne compte plus');
});

test('propriété : jamais un tarif hors bornes, au-delà de la variation, ni invalide', () => {
  const r = rng(7);
  let allowed = 0;
  for (let i = 0; i < 20_000; i++) {
    const cur = [null, 0, -5, NaN, 60 + r() * 280][r() < 0.08 ? Math.floor(r() * 4) : 4] as number | null;
    const next = r() < 0.05 ? [null, NaN, Infinity, -1][Math.floor(r() * 4)] as number | null : (cur ?? 100) * (0.85 + r() * 0.3);
    const planFloor = r() < 0.3 ? 60 + r() * 100 : null, planCeiling = r() < 0.3 ? 150 + r() * 200 : null;
    const d = evaluateGuardrails(change({ currentRate: cur, channelRate: cur, proposedRate: next, planFloor, planCeiling, neighbourRates: [150, 160, 170, 180, 200] }), G, CTX);
    if (!d.allow) continue;
    allowed++;
    assert.ok(next! >= G.minRate && next! <= G.maxRate && next! >= (planFloor ?? 0) && next! <= (planCeiling ?? Infinity));
    assert.ok(Math.abs(next! / cur! - 1) * 100 <= G.maxChangePct + 1e-6);
  }
  assert.ok(allowed > 500, `trop peu de cas acceptés pour conclure (${allowed})`);
});

test('propriété : une donnée critique absente, ancienne ou datée du futur bloque toujours', () => {
  const r = rng(11);
  const bad = [null, 'pas une date', '2027-02-27T00:00:00Z', '2027-03-02T10:00:00Z', ''];
  for (let i = 0; i < 5000; i++) {
    const field = (['recommendationAt', 'reservationsAt', 'rateObservedAt'] as const)[Math.floor(r() * 3)];
    const d = evaluateGuardrails(change({ [field]: bad[Math.floor(r() * bad.length)], proposedRate: 145 + r() * 10, confidence: 100 }), { ...G, maxDataAgeHours: 24, minConfidence: 0, maxChangePct: 50 }, CTX);
    assert.equal(d.allow, false);
    assert.ok(d.rules.some((x) => x.code === 'freshness' && x.status === 'block'));
  }
});

test('propriété : sur toute séquence, deux tarifs en place à moins de 24 h ne s\'écartent jamais de plus que le cumul', () => {
  for (let seed = 1; seed <= 60; seed++) {
    const r = rng(seed), history: RateChange[] = [], rates: Array<{ from: number; to: number; rate: number }> = [];
    let rate = 150, t = Date.parse(NOW), since = t - 48 * HOUR, applied = 0;
    for (let i = 0; i < 200; i++) {
      t += r() * 6 * HOUR;
      const at = new Date(t).toISOString(), next = Math.round(rate * (0.9 + r() * 0.2) * 100) / 100;
      const d = evaluateGuardrails(change({ stayDate: '2027-12-20', currentRate: rate, channelRate: rate, proposedRate: next, history: [...history], recommendationAt: at, reservationsAt: at, rateObservedAt: at, neighbourRates: [150, 150, 150, 150] }),
        { ...G, maxChangesPer24h: 24 }, { ...CTX, now: at, today: at.slice(0, 10) });
      if (!d.allow) continue;
      rates.push({ from: since, to: t, rate }); history.push({ at, from: rate, to: next }); rate = next; since = t; applied++;
      for (const old of rates) if (t - old.to < 24 * HOUR) assert.ok(Math.abs(rate / old.rate - 1) * 100 <= G.maxCumulative24hPct + 1e-6, `graine ${seed}`);
      assert.ok(history.filter((h) => t - Date.parse(h.at) < 24 * HOUR).length <= 24);
    }
    assert.ok(applied > 10);
  }
});

test('parseGuardrails refuse un réglage absent, incohérent ou hors limites', () => {
  assert.equal(parseGuardrails({}).ok, false);
  assert.equal(parseGuardrails(G).ok, true);
  assert.equal(parseGuardrails({ ...G, minRate: 300, maxRate: 200 }).ok, false);
  assert.equal(parseGuardrails({ ...G, maxChangePct: 80 }).ok, false);
  assert.equal(parseGuardrails({ ...G, lockedPeriods: [{ from: '2027-04-05', to: '2027-04-01' }] }).ok, false);
});

const candidate = (key: string, o: Partial<ProposedChange> = {}): RunCandidate => { const { channelRate: _, ...c } = change(o); return { key, recommendationId: `r-${key}`, change: c }; };
const channel = () => new Map([['a', 150], ['b', 150], ['c', 150]]);
const ctx = { now: NOW, today: '2027-03-01', emergencyStop: false };

test('simulation : applique, bloque, rapproche, et rejouer ne change plus rien', () => {
  const lot = [candidate('a'), candidate('b', { confidence: 10 }), candidate('c', { proposedRate: 145 })], before = channel();
  const run = simulateRun(lot, G, ctx, before);
  assert.deepEqual(run.counts, { candidates: 3, wouldApply: 2, blocked: 1, unchanged: 0 });
  assert.deepEqual(run.reconciliation, { written: 2, matched: 2, mismatched: 0, rolledBack: 0 });
  assert.deepEqual([...run.channel], [['a', 156], ['b', 150], ['c', 145]]);
  assert.equal(before.get('a'), 150, 'le canal fourni ne doit pas être modifié');
  assert.equal(simulateRun(lot, G, ctx, run.channel).counts.wouldApply, 0);
});
test('simulation : un écart de relecture annule tout le lot', () => {
  for (const fault of ['rejected', 'wrong_value'] as const) {
    const run = simulateRun([candidate('a'), candidate('b')], G, ctx, channel(), fault);
    assert.equal(run.status, 'rolled_back');
    assert.deepEqual([...run.channel], [...channel()]);
    assert.deepEqual(run.reconciliation, { written: 2, matched: 1, mismatched: 1, rolledBack: 2 });
  }
});
test('simulation : volume, arrêt d\'urgence, canal inconnu et doublon', () => {
  assert.equal(simulateRun([candidate('a'), candidate('b'), candidate('c')], { ...G, maxItemsPerRun: 2 }, ctx, channel()).counts.wouldApply, 2);
  assert.equal(simulateRun([candidate('a')], G, { ...ctx, emergencyStop: true }, channel()).counts.wouldApply, 0);
  assert.equal(simulateRun([candidate('z')], G, ctx, channel()).counts.blocked, 1);
  assert.equal(simulateRun([candidate('a'), candidate('a', { proposedRate: 158 })], G, ctx, channel()).counts.wouldApply, 1);
});
test('retour arrière : exact, et prudent si le canal a changé depuis', () => {
  const run = simulateRun([candidate('a'), candidate('c')], G, ctx, channel());
  const done = run.items.map((i) => ({ key: i.key, previousRate: i.previousRate, proposedRate: i.proposedRate }));
  const full = rollbackRun(done, run.channel);
  assert.equal(full.status, 'rolled_back');
  assert.deepEqual([...full.channel], [...channel()]);
  const partial = rollbackRun(done, new Map([...run.channel, ['a', 170]]));
  assert.equal(partial.status, 'rollback_partial');
  assert.equal(partial.channel.get('a'), 170, 'un tarif modifié depuis ne doit pas être écrasé');
  assert.equal(partial.channel.get('c'), 150);
});

test("garde-fous relus de la base : l'ordre des clés ne change pas la comparaison", () => {
  const base = { ...defaultGuardrails(80, 300), lockedPeriods: [{ from: "2027-01-05", to: "2027-01-06", label: "x" }], sensitiveDates: [{ date: "2027-01-08", label: "y" }] };
  const jsonb = { ...Object.fromEntries(Object.entries(base).reverse()), lockedPeriods: [{ to: "2027-01-06", from: "2027-01-05", label: "x" }], sensitiveDates: [{ label: "y", date: "2027-01-08" }] };
  assert.equal(JSON.stringify(parseGuardrails(jsonb)), JSON.stringify(parseGuardrails(base)));
});
