import assert from 'node:assert/strict';
import test from 'node:test';
import { daysBetween, forecastDemand, shiftDate, type DemandForecastInput, type HistoryNight, type PickupObservation } from '../../supabase/functions/revenue-api/_shared/demandForecast.ts';
import { buildSeries, dayNumber, expectedDemandAbove, predict, weekdayOf } from '../../supabase/functions/revenue-api/_shared/forecastModels.ts';
import { backtest, HORIZON_BUCKETS, type ReplayedForecast } from '../../supabase/functions/revenue-api/_shared/forecastBacktest.ts';
import { evaluateDrift, summarizeForecast } from '../../supabase/functions/revenue-api/_shared/forecastDrift.ts';
import { generateSyntheticHotel, SYNTHETIC_PROFILES } from './synthetic/hotelProfiles.ts';

const TODAY = '2026-12-29';
/** Historique régulier : occupation = base du jour de semaine × saison, sans hasard. */
const occ = (date: string) => {
  const d = new Date(`${date}T00:00:00Z`);
  return 0.55 + 0.05 * d.getUTCDay() / 6 + 0.2 * Math.sin((d.getTime() / 86_400_000 % 364) / 364 * 2 * Math.PI);
};
function regular(nights: number, origin = TODAY, capacity = 100): Pick<DemandForecastInput, 'history' | 'pickup'> {
  const history: HistoryNight[] = [], pickup: PickupObservation[] = [];
  for (let i = nights; i >= 1; i--) {
    const date = shiftDate(origin, -i), sold = Math.round(occ(date) * capacity);
    history.push({ date, sold, capacity, revenue: sold * 100 });
    if (i <= 400) for (const l of [1, 3, 7, 14, 30, 60, 90]) pickup.push({ arrivalDate: date, leadDays: l, rooms: Math.round(sold * (1 - l / 100)) });
  }
  return { history, pickup };
}
const run = (over: Partial<DemandForecastInput>, days = 365, capacity = 100) => {
  const originDate = over.originDate ?? TODAY;
  const from = over.from ?? originDate, to = over.to ?? shiftDate(originDate, days);
  const capacityByDate = over.capacityByDate ?? new Map(Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => [shiftDate(from, i), capacity] as [string, number]));
  return forecastDemand({ originDate, from, to, capacityByDate, history: [], pickup: [], onTheBooks: [], ...over });
};
const synthetic = (index: number) => {
  const h = generateSyntheticHotel(SYNTHETIC_PROFILES[index], { asOf: `${TODAY}T09:00:00.000Z` });
  const past = h.days.filter((d) => d.date < TODAY), future = h.days.filter((d) => d.date >= TODAY);
  return {
    history: past.map((d) => ({ date: d.date, sold: d.sold, capacity: d.capacity, revenue: d.revenue })),
    pickup: past.filter((d) => d.date >= shiftDate(TODAY, -400)).flatMap((d) => Object.entries(d.otb).map(([l, rooms]) => ({ arrivalDate: d.date, leadDays: Number(l), rooms }))),
    onTheBooks: future.map((d) => ({ date: d.date, rooms: d.sold, revenue: d.revenue, expectedRooms: null })),
    capacityByDate: new Map(future.map((d) => [d.date, d.capacity])),
  };
};

test('prévision : bornes, quantiles ordonnés, 366 nuits, sur les cinq hôtels synthétiques', () => {
  SYNTHETIC_PROFILES.forEach((_, i) => {
    const input = synthetic(i), r = run(input), otb = new Map(input.onTheBooks.map((o) => [o.date, o.rooms]));
    assert.equal(r.nights.length, 366);
    for (const n of r.nights) {
      assert.ok(n.p10 !== null && n.p50 !== null && n.p90 !== null, `${n.date} ${n.reason}`);
      assert.ok(n.p10 <= n.p50 && n.p50 <= n.p90 && n.p90 <= n.capacity, n.date);
      assert.ok(n.p10 >= Math.min(n.capacity, otb.get(n.date)!) - 1e-9, `${n.date} sous le carnet`);
      assert.ok(n.unconstrained! >= n.p50 - 1e-9);
      assert.ok(Math.abs(n.adr! * n.p50 - n.revenue!) < 1e-6);
    }
  });
});

test('anti-fuite : modifier tout ce qui suit l’origine ne change rien', () => {
  const input = synthetic(0), origin = shiftDate(TODAY, -120);
  const book = [{ date: shiftDate(origin, 10), rooms: 12, revenue: 1500, expectedRooms: 11 }];
  const clean = run({ originDate: origin, history: input.history, pickup: input.pickup, onTheBooks: book }, 365, 45);
  const tampered = run({
    originDate: origin, onTheBooks: book,
    history: input.history.map((h) => h.date >= origin ? { ...h, sold: 0, capacity: 1, revenue: 9e9 } : h),
    // Photos de nuits non réalisées à l'origine, donc prises ou vérifiables seulement après.
    pickup: input.pickup.map((p) => p.arrivalDate >= origin ? { ...p, rooms: 9999 } : p),
  }, 365, 45);
  assert.deepEqual(tampered, clean);
  const truncated = run({ originDate: origin, onTheBooks: book, history: input.history.filter((h) => h.date < origin), pickup: input.pickup.filter((p) => p.arrivalDate < origin) }, 365, 45);
  assert.deepEqual(truncated, clean);
});

test('anti-fuite interne : la prédiction d’un modèle à une origine passée ignore les nuits suivantes', () => {
  const input = synthetic(2), cut = shiftDate(TODAY, -200), o = dayNumber(cut);
  const altered = input.history.map((h) => h.date >= cut ? { ...h, sold: 1 } : h);
  const a = buildSeries(TODAY, input.history, input.pickup), b = buildSeries(TODAY, altered, input.pickup), c = buildSeries(cut, input.history, input.pickup);
  for (const lead of [0, 1, 6, 7, 8, 30, 90, 180, 350, 354, 363, 364, 365]) for (const key of ['seasonal_naive_364', 'weekday_ma', 'smoothing_weekly_annual', 'pickup_additive', 'pickup_multiplicative'] as const) {
    const [x, y, z] = [a, b, c].map((s) => predict(s, key, o + lead, o, 0.3));
    assert.equal(x, y, `${key} J-${lead}`);
    assert.equal(x, z, `${key} J-${lead} (série tronquée)`);
  }
});

test('anti-fuite du backtest : poids, choix et intervalles rejoués ignorent le réalisé postérieur à l’origine', () => {
  const input = synthetic(0), cut = shiftDate(TODAY, -100), o = dayNumber(cut);
  const replay = (history: HistoryNight[]) => { const out: ReplayedForecast[] = []; backtest(buildSeries(TODAY, history, input.pickup), (r) => out.push(r)); return out.filter((r) => r.origin <= o); };
  const clean = replay(input.history);
  assert.ok(clean.length > 3000 && clean.some((r) => r.low !== null));
  assert.deepEqual(replay(input.history.map((h) => h.date >= cut ? { ...h, sold: h.sold > 20 ? 10 : 45 } : h)), clean);
});

test('déterminisme et indépendance à l’ordre des lignes', () => {
  const input = synthetic(1);
  assert.deepEqual(run({ ...input, history: [...input.history].reverse(), pickup: [...input.pickup].reverse() }), run(input));
});

test('29 février : prévu comme les autres nuits, comparé au même jour de semaine', () => {
  const origin = '2028-01-15', r = run({ originDate: origin, ...regular(1095, origin) }, 120);
  const leap = r.nights.find((n) => n.date === '2028-02-29')!;
  assert.equal(r.nights.length, 121);
  assert.ok(leap.p50 !== null && Math.abs(leap.p50 - 100 * occ('2028-02-29')) < 8);
  assert.equal(weekdayOf(dayNumber('2028-02-29')), 2);
  // Historique contenant un 29 février : aucune nuit perdue ni doublée.
  const s = buildSeries('2028-06-01', regular(300, '2028-06-01').history, []);
  assert.equal(s.known, 300);
});

test('changement d’heure : résultat identique quel que soit le fuseau du serveur', () => {
  const origin = '2026-03-20', input = { originDate: origin, ...regular(900, origin) }, before = process.env.TZ;
  try {
    const results = ['Europe/Paris', 'America/New_York', 'Pacific/Auckland', 'UTC'].map((tz) => { process.env.TZ = tz; return run(input, 30); });
    for (const r of results) assert.deepEqual(r, results[0]);
    assert.deepEqual(results[0].nights.map((n) => n.leadDays), Array.from({ length: 31 }, (_, i) => i));
  } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
});

test('nuits complètes : demande censurée, estimation non contrainte au-dessus de la capacité', () => {
  const { history } = regular(800);
  const full = history.map((h) => new Date(`${h.date}T00:00:00Z`).getUTCDay() === 6 && Number(h.date.slice(8)) % 2 === 0 ? { ...h, sold: 100 } : h);
  const s = buildSeries(TODAY, full, []);
  assert.ok(s.censoredNights > 20);
  let above = 0;
  for (let i = 0; i < s.length; i++) { if (s.share[i] === 1) { assert.ok(s.demand[i] >= 1 && s.demand[i] <= 1.5); if (s.demand[i] > 1) above++; } else assert.equal(s.demand[i], s.share[i]); }
  assert.ok(above > 20);
  assert.ok(expectedDemandAbove(0.9, 0.1, 1) > 1.03 && expectedDemandAbove(0.9, 0.1, 1) < 1.1);
  const always = run({ history: history.map((h) => ({ ...h, sold: 100 })) }, 60);
  for (const n of always.nights) { assert.equal(n.p50, 100); assert.ok(n.unconstrained! >= 100); }
});

test('démarrage à froid : rien sous 60 nuits, 90 jours au plus sous un an', () => {
  const none = run({}, 10);
  assert.ok(none.nights.every((n) => n.p50 === null && /insuffisant/.test(n.reason!)));
  assert.equal(none.diagnostics, undefined);
  assert.ok(run(regular(59), 30).nights.every((n) => n.p50 === null));
  const young = run(regular(200), 365);
  assert.ok(young.nights.filter((n) => n.leadDays <= 90).every((n) => n.p50 !== null));
  assert.ok(young.nights.filter((n) => n.leadDays > 90).every((n) => n.p50 === null && /moins d'un an/.test(n.reason!)));
});

test('peu de nuits évaluées : non concluant, méthode de référence, intervalle marqué « échantillons »', () => {
  const r = run(regular(70), 60), b = r.diagnostics!.buckets.find((x) => x.bucket === '31-90')!;
  assert.equal(b.conclusive, false);
  assert.match(b.chosenReason, /Non concluant/);
  const n = r.nights.find((x) => x.leadDays === 40)!;
  assert.equal(n.intervalBasis, 'samples');
});

test('capacité nulle ou inconnue : indisponible avec motif, jamais zéro inventé', () => {
  const d = [0, 1, 2].map((i) => shiftDate(TODAY, i));
  const r = run({ ...regular(500), capacityByDate: new Map([[d[0], 0], [d[2], 50]]) }, 2);
  assert.equal(r.nights[0].p50, null); assert.match(r.nights[0].reason!, /aucune chambre vendable/);
  assert.equal(r.nights[1].p50, null); assert.match(r.nights[1].reason!, /capacité inconnue/);
  assert.ok(r.nights[2].p50! > 0 && r.nights[2].p90! <= 50);
  assert.ok(run({ ...regular(200), history: regular(200).history.map((h) => ({ ...h, capacity: 0 })) }, 5).nights.every((n) => n.p50 === null));
});

test('plancher au carnet attendu, plafond à la capacité même en surréservation', () => {
  const r = run({ ...regular(800), onTheBooks: [
    { date: TODAY, rooms: 97, revenue: 9700, expectedRooms: 95 }, { date: shiftDate(TODAY, 1), rooms: 130, revenue: 13000, expectedRooms: 120 },
  ] }, 1);
  assert.ok(r.nights[0].p10! >= 95);
  assert.equal(r.nights[1].p50, 100); assert.ok(r.nights[1].unconstrained! >= 120);
});

test('ADR : prix du carnet pour les chambres vendues, référence saisonnière pour le reste', () => {
  const date = shiftDate(TODAY, 40);
  const r = run({ ...regular(1095), onTheBooks: [{ date, rooms: 20, revenue: 4000, expectedRooms: 18 }], from: date, to: date }).nights[0];
  assert.equal(r.adrBasis, 'carnet_et_reference');
  assert.ok(Math.abs(r.revenue! - (20 * 200 + (r.p50! - 20) * 100)) < 1e-6);
  assert.equal(run({ ...regular(1095), history: regular(1095).history.map((h) => ({ ...h, revenue: null })), from: date, to: date }).nights[0].revenue, null);
});

test('backtest : mêmes nuits pour tous, choix justifié, poids sommant à 1, couverture mesurée', () => {
  const input = synthetic(0), d = backtest(buildSeries(TODAY, input.history, input.pickup));
  assert.deepEqual(d.buckets.map((b) => b.bucket), HORIZON_BUCKETS.map((b) => b.key));
  for (const b of d.buckets) {
    const m = Object.values(b.metrics);
    assert.ok(b.conclusive && m.length >= 4);
    for (const x of m) { assert.equal(x!.pairs, m[0]!.pairs); assert.equal(x!.nights, m[0]!.nights); assert.ok(x!.rmse! >= x!.mae!); }
    assert.equal(b.procedure.pairs, m[0]!.pairs);
    assert.ok(Math.abs(Object.values(b.weights).reduce((a, w) => a + w!, 0) - 1) < 1e-9);
    const reference = b.metrics[b.bestReference!]!.wape!, chosen = b.metrics[b.chosen]!.wape!;
    assert.ok(b.chosen === b.bestReference || chosen < reference * 0.99 + 1e-9);
    assert.ok(b.procedure.coveragePct! > 50 && b.procedure.coveragePct! <= 100);
  }
});

test('sans carnet historique : les modèles de remontée sont écartés, pas simulés', () => {
  const r = run({ ...regular(1095), pickup: [], onTheBooks: [{ date: shiftDate(TODAY, 5), rooms: 10, revenue: null, expectedRooms: null }] }, 30);
  for (const b of r.diagnostics!.buckets) { assert.equal(b.withOnTheBooks, false); assert.ok(!('pickup_additive' in b.metrics)); }
  assert.ok(r.nights.every((n) => n.p50 !== null && !n.model!.startsWith('pickup')));
});

test('temps de calcul : trois ans d’historique et 366 nuits en moins de 1,5 s', () => {
  const input = synthetic(3), t = performance.now();
  run(input);
  assert.ok(performance.now() - t < 1500);
});

test('dérive : normal, dérive, effectif insuffisant, référence absente', () => {
  const issue = (n: number, error: number) => Array.from({ length: n }, (_, i) => ({ stayDate: shiftDate(TODAY, -1 - i), leadDays: 5, p10: 40, p50: 50 + error, p90: 60 }));
  const real = new Map(Array.from({ length: 30 }, (_, i) => [shiftDate(TODAY, -1 - i), 50]));
  assert.equal(evaluateDrift(issue(25, 5), real, { '0-7': 8 }).status, 'normal');
  const bad = evaluateDrift(issue(25, 8), real, { '0-7': 8 });
  assert.equal(bad.status, 'derive'); assert.ok(Math.abs(bad.buckets[0].wape! - 16) < 1e-9); assert.equal(bad.buckets[0].coveragePct, 100);
  assert.equal(evaluateDrift(issue(19, 20), real, { '0-7': 8 }).status, 'effectif_insuffisant');
  assert.equal(evaluateDrift(issue(25, 5), real, {}).status, 'reference_absente');
  assert.equal(evaluateDrift([], real, { '0-7': 8 }).status, 'effectif_insuffisant');
});

test('synthèse : ratios sur les sommes, comparaison limitée aux nuits communes', () => {
  const row = (date: string, p50: number | null, ly: number | null) => ({ date, capacity: 10, onTheBooks: 2, expectedOnTheBooks: 2, p10: p50, p50, p90: p50, adr: 100, revenue: p50 === null ? null : p50 * 100, lastYear: ly === null ? null : { rooms: ly, revenue: ly * 80, capacity: 10 } });
  const s = summarizeForecast('m', [row('2027-01-01', 6, 5), row('2027-01-02', 8, null), row('2027-01-03', null, 5)]);
  assert.equal(s.nights, 3); assert.equal(s.forecastNights, 2); assert.equal(s.roomNights, 14); assert.equal(s.occupancyPct, 70);
  assert.equal(s.comparedNights, 1); assert.equal(Math.round(s.roomNightsVariationPct!), 20); assert.equal(Math.round(s.adrVariationPct!), 25);
  assert.equal(summarizeForecast('v', [row('2027-01-03', null, 5)]).roomNights, null);
});
